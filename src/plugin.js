const { plugin, logger } = require('@eniac/flexdesigner')
const { SonarClient } = require('./sonar')
const { KEYS, sliderValue, channelValue, isOurs } = require('./keys')

const DEFAULT_POLL_MS = 1000
const MIN_POLL_MS = 500
const DOWN_RETRY_MS = 5000
const MAX_DOWN_RETRY_MS = 30000
// After the user moves a slider, ignore polled values for that channel this long, so the slider
// does not jump back while a drag is still being written.
const HOLD_MS = 1500
const READONLY_NOTICE_GAP_MS = 4000
const NO_KEYS_WARN_MS = 5 * 60 * 1000
const SET_LOG_SETTLE_MS = 1500

const client = new SonarClient()

const state = {
    config: { pollMs: DEFAULT_POLL_MS, streamerTarget: 'monitoring' },
    keys: new Map(),     // serialNumber -> Map(uid -> key)
    sent: new Map(),     // `${sn}:${uid}` -> slider value last sent
    snap: null,          // last good snapshot
    snapAt: 0,
    status: 'starting',  // 'up' | error code; logged only when it changes
    downFor: 0,
    pollTimer: null,
    hold: new Map(),     // channel -> time until which polled values are ignored
    pending: new Map(),  // channel -> latest requested value (0..1, or balance -1..1)
    inflight: new Set(), // channels with a write in progress
    writeErrLogged: new Map(), // `${channel}:${code}` -> time last logged
    lastReadonlyNotice: 0,
    setLogTimers: new Map(), // channel -> timer that logs the settled value of a drag
}

/** The slider position from a plugin.data payload; the SDK types it as a number. */
function sliderEventValue(data) {
    const raw = data.value !== undefined ? data.value : data.state
    const n = typeof raw === 'string' ? parseFloat(raw) : raw
    return typeof n === 'number' && Number.isFinite(n) ? n : null
}

function pollMs() {
    const n = Number(state.config.pollMs)
    return Math.max(MIN_POLL_MS, Number.isFinite(n) ? n : DEFAULT_POLL_MS)
}

function hasKeys() {
    for (const m of state.keys.values()) if (m.size) return true
    return false
}

// SDK errors can embed whole payloads, so keep log lines short.
function short(e) {
    const m = String((e && e.message) || e)
    return m.length > 200 ? m.slice(0, 200) + '…' : m
}

// ---------- slider sync ----------

async function pushSliders(force = false) {
    if (!state.snap) return
    const now = Date.now()
    for (const [sn, keys] of state.keys) {
        for (const key of keys.values()) {
            const spec = KEYS[key.cid]
            if (!spec) continue
            if ((state.hold.get(spec.channel) || 0) > now) continue
            const v = sliderValue(spec, state.snap)
            if (v == null) continue
            const id = `${sn}:${key.uid}`
            if (!force && state.sent.get(id) === v) continue
            state.sent.set(id, v)
            try {
                await plugin.setSlider(sn, key, v)
            } catch (e) {
                state.sent.delete(id)
                logger.error(`setSlider failed for ${key.cid}/${key.uid}: ${short(e)}`)
            }
        }
    }
}

// ---------- polling ----------

function schedule(ms) {
    clearTimeout(state.pollTimer)
    state.pollTimer = setTimeout(poll, ms)
}

function setStatus(next, detail) {
    if (next === state.status) return
    const prev = state.status
    state.status = next
    if (next === 'up') logger.info(`Connected to Sonar at ${client.base}${prev !== 'starting' ? ` (was: ${prev})` : ''}`)
    else logger.warn(`Sonar unavailable: ${detail}`)
}

async function poll() {
    if (!hasKeys()) return schedule(DOWN_RETRY_MS)
    let next = pollMs()
    try {
        const snap = await client.snapshot(state.config.streamerTarget)
        logChanges(state.snap, snap)
        state.snap = snap
        state.snapAt = Date.now()
        state.downFor = 0
        setStatus('up')
        await pushSliders()
    } catch (e) {
        state.downFor++
        next = Math.min(MAX_DOWN_RETRY_MS, DOWN_RETRY_MS * Math.pow(2, Math.min(state.downFor - 1, 3)))
        setStatus(e.code || 'error', e.message)
    }
    schedule(next)
}

/** Log what changed on Sonar's side since the last poll. Bounded by real changes, not by polls. */
function logChanges(prev, snap) {
    if (!prev) {
        const cm = snap.chatMix
        logger.info(`Sonar ${snap.mode}: ${fmtVolumes(snap.volumes)}; chat mix ${cm ? `${Math.round(cm.balance * 100)} (${cm.state}, ${cm.writable ? 'writable' : 'read-only'})` : 'unavailable'}`)
        return
    }
    if (prev.mode !== snap.mode) logger.info(`Sonar mode is now ${snap.mode}`)
    const moved = []
    for (const [ch, v] of Object.entries(snap.volumes)) {
        const before = prev.volumes[ch]
        if (typeof v === 'number' && typeof before === 'number' && Math.round(v * 100) !== Math.round(before * 100)) {
            moved.push(`${ch} ${Math.round(before * 100)}→${Math.round(v * 100)}`)
        }
    }
    if (moved.length) logger.info(`Sonar changed: ${moved.join(', ')}`)
    const a = prev.chatMix, b = snap.chatMix
    if (!!a !== !!b || (a && b && (a.state !== b.state || a.writable !== b.writable))) {
        logger.info(`Chat mix is now ${b ? `${b.state}, ${b.writable ? 'writable' : 'read-only'}` : 'unavailable'}`)
    }
}

function fmtVolumes(v) {
    return Object.entries(v).map(([k, x]) => `${k} ${x == null ? '--' : Math.round(x * 100)}`).join(', ')
}

// ---------- writes ----------

function logWriteError(channel, e) {
    const k = `${channel}:${e.code || 'error'}`
    const now = Date.now()
    if (now - (state.writeErrLogged.get(k) || 0) < 60000) return
    state.writeErrLogged.set(k, now)
    logger.warn(`Could not set ${channel}: ${e.message}`)
}

/** Send the latest requested value for a channel; drags fold into one request at a time. */
async function pump(channel) {
    if (state.inflight.has(channel)) return
    state.inflight.add(channel)
    let last = null
    let ok = false
    try {
        while (state.pending.has(channel)) {
            const value = state.pending.get(channel)
            state.pending.delete(channel)
            last = value
            ok = false
            try {
                if (!state.snap) state.snap = await client.snapshot(state.config.streamerTarget)
                if (channel === 'chatMix') {
                    await client.setChatMix(value)
                    if (state.snap.chatMix) state.snap.chatMix.balance = value
                } else {
                    await client.setVolume(state.snap.mode, channel, value, state.config.streamerTarget)
                    state.snap.volumes[channel] = value
                }
                ok = true
            } catch (e) {
                logWriteError(channel, e)
                if (e.code === 'readonly' && state.snap && state.snap.chatMix) state.snap.chatMix.writable = false
            }
            state.hold.set(channel, Date.now() + HOLD_MS)
        }
    } finally {
        state.inflight.delete(channel)
    }
    // One line per drag, once it settles: where it ended up.
    if (ok && last != null) {
        clearTimeout(state.setLogTimers.get(channel))
        state.setLogTimers.set(channel, setTimeout(() => {
            state.setLogTimers.delete(channel)
            logger.info(`Set ${channel} to ${Math.round(last * 100)}`)
        }, SET_LOG_SETTLE_MS))
    }
}

async function snapBack(sn, key, message) {
    const now = Date.now()
    if (now - state.lastReadonlyNotice > READONLY_NOTICE_GAP_MS) {
        state.lastReadonlyNotice = now
        plugin.showFlexbarSnackbarMessage(sn, message, 'info', 'audio', 2500).catch(() => {})
    }
    state.sent.delete(`${sn}:${key.uid}`)
    // Let the touch end first, or the device keeps the dragged position.
    setTimeout(() => { pushSliders(true) }, 300)
}

// ---------- events ----------

plugin.on('plugin.alive', async (payload) => {
    const sn = payload.serialNumber
    const map = new Map()
    for (const key of payload.keys || []) if (isOurs(key)) map.set(key.uid, key)
    state.keys.set(sn, map)
    for (const id of [...state.sent.keys()]) if (id.startsWith(`${sn}:`)) state.sent.delete(id)
    logger.info(`Keys alive on ${sn}: ${map.size}`)
    if (map.size) {
        await pushSliders(true)
        schedule(0)
    }
})

plugin.on('plugin.dead', (payload) => {
    const sn = payload && payload.serialNumber
    if (sn) state.keys.delete(sn)
})

plugin.on('device.status', (devices) => {
    for (const d of devices || []) if (d.status === 'disconnected') state.keys.delete(d.serialNumber)
})

plugin.on('plugin.data', async (payload) => {
    const sn = payload.serialNumber
    const data = payload.data || {}
    const key = data.key
    if (!isOurs(key)) return
    const value = sliderEventValue(data)
    if (value == null) {
        if (state.badEventLogged) return
        state.badEventLogged = true
        logger.warn(`Slider event without a usable value for ${key.cid}: ${short(JSON.stringify({ ...data, key: undefined }))}`)
        return
    }
    const map = state.keys.get(sn) || new Map()
    if (!map.has(key.uid)) logger.info(`Learned key ${key.cid}/${key.uid} from a touch (${map.size + 1} known on ${sn})`)
    map.set(key.uid, key)
    state.keys.set(sn, map)

    const spec = KEYS[key.cid]
    if (spec.channel === 'chatMix') {
        // Decide on Sonar's current answer, not a snapshot that may be a poll old.
        if (!state.snap || Date.now() - state.snapAt > 1000) {
            try {
                state.snap = await client.snapshot(state.config.streamerTarget)
                state.snapAt = Date.now()
            } catch (e) { /* fall back to the last snapshot */ }
        }
        const cm = state.snap && state.snap.chatMix
        if (!cm) return snapBack(sn, key, 'Chat mix is not available from Sonar')
        if (!cm.writable) return snapBack(sn, key, 'Chat mix follows the headset dial')
    }
    state.sent.set(`${sn}:${key.uid}`, value)
    state.hold.set(spec.channel, Date.now() + HOLD_MS)
    state.pending.set(spec.channel, channelValue(spec, value))
    pump(spec.channel)
})

plugin.on('plugin.config.updated', (payload) => {
    applyConfig(payload)
    schedule(0)
})

// The docs show the config wrapped as { config: {...} }; the SDK types it as the bare object.
function applyConfig(payload) {
    const cfg = payload && typeof payload === 'object' && payload.config && typeof payload.config === 'object'
        ? payload.config : payload
    if (cfg && typeof cfg === 'object') {
        state.config = {
            pollMs: Number(cfg.pollMs) || DEFAULT_POLL_MS,
            streamerTarget: cfg.streamerTarget === 'streaming' ? 'streaming' : 'monitoring',
        }
    }
}

plugin.start()

// plugin.start() connects asynchronously, so retry until the socket is open.
;(async () => {
    for (let attempt = 1; attempt <= 20; attempt++) {
        try {
            applyConfig(await plugin.getConfig())
            break
        } catch (e) {
            if (attempt === 20) logger.warn(`Could not load plugin config, using defaults: ${short(e)}`)
            await new Promise((r) => setTimeout(r, 500))
        }
    }
    schedule(0)
})()

// After a hidden start at login, FlexDesigner can take hours to send plugin.alive. Say so once.
setTimeout(() => {
    if (!hasKeys()) {
        logger.warn('No keys reported by FlexDesigner after 5 minutes; nothing will update until it sends '
            + 'plugin.alive. Opening the FlexDesigner window usually triggers it.')
    }
}, NO_KEYS_WARN_MS)
