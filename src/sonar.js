// Finds SteelSeries Sonar's local web server and talks to it.
//
// Discovery: GG writes coreProps.json with the address of its own HTTPS API. That API's /subApps
// lists Sonar with a plain-HTTP webServerAddress, which changes every time GG restarts.
// GG's HTTPS API uses a self-signed certificate, so that one loopback request skips certificate
// checks. Node's fetch rejects it (DEPTH_ZERO_SELF_SIGNED_CERT), which is why other plugins fail.

const fs = require('fs')
const path = require('path')
const http = require('http')
const https = require('https')

class SonarError extends Error {
    /** @param {'no_gg'|'not_running'|'unreachable'|'http'|'readonly'|'parse'} code */
    constructor(code, message, status) {
        super(message)
        this.code = code
        this.status = status || null
    }
}

const ROLES = ['game', 'chatRender', 'chatCapture', 'media', 'aux']

function corePropsCandidates(env = process.env) {
    const base = env.PROGRAMDATA || env.ProgramData || 'C:\\ProgramData'
    return [
        path.join(base, 'SteelSeries', 'GG', 'coreProps.json'),
        path.join(base, 'SteelSeries', 'SteelSeries Engine 3', 'coreProps.json'),
    ]
}

function isLoopback(hostPort) {
    const host = String(hostPort).replace(/:\d+$/, '').replace(/^\[|\]$/g, '')
    return host === '127.0.0.1' || host === 'localhost' || host === '::1'
}

/** Raw HTTP(S) request. Resolves { status, body }; rejects only on transport errors. */
function request(method, url, { timeoutMs = 3000, insecureLoopback = false } = {}) {
    return new Promise((resolve, reject) => {
        const u = new URL(url)
        const mod = u.protocol === 'https:' ? https : http
        const opts = { method, timeout: timeoutMs }
        if (u.protocol === 'https:' && insecureLoopback) {
            if (!isLoopback(u.host)) return reject(new Error(`refusing unverified TLS to ${u.host}`))
            opts.rejectUnauthorized = false
        }
        const req = mod.request(u, opts, (res) => {
            let body = ''
            res.setEncoding('utf8')
            res.on('data', (c) => { body += c })
            res.on('end', () => resolve({ status: res.statusCode, body }))
        })
        req.on('timeout', () => req.destroy(new Error('timeout')))
        req.on('error', reject)
        req.end()
    })
}

/** Pick Sonar's web server address out of GG's /subApps response. */
function sonarAddressFromSubApps(json) {
    const sonar = json && json.subApps && json.subApps.sonar
    if (!sonar) throw new SonarError('not_running', 'GG does not list Sonar')
    if (!sonar.isEnabled) throw new SonarError('not_running', 'Sonar is turned off in GG')
    const addr = sonar.metadata && sonar.metadata.webServerAddress
    if (!sonar.isRunning || !addr) throw new SonarError('not_running', 'Sonar is not running')
    return String(addr).replace(/\/+$/, '')
}

async function discover({ readFile = fs.promises.readFile, req = request, env } = {}) {
    let props = null
    for (const p of corePropsCandidates(env)) {
        try {
            props = JSON.parse(await readFile(p, 'utf8'))
            break
        } catch (e) { /* try the next location */ }
    }
    const gg = props && props.ggEncryptedAddress
    if (!gg) throw new SonarError('no_gg', 'SteelSeries GG is not installed or has never run')
    let res
    try {
        res = await req('GET', `https://${gg}/subApps`, { insecureLoopback: true })
    } catch (e) {
        throw new SonarError('no_gg', `SteelSeries GG is not running (${e.message})`)
    }
    if (res.status !== 200) throw new SonarError('no_gg', `GG answered HTTP ${res.status}`)
    let json
    try { json = JSON.parse(res.body) } catch (e) { throw new SonarError('parse', 'GG /subApps was not JSON') }
    return sonarAddressFromSubApps(json)
}

/** Sonar accepts volumes as 0..1; send at most 4 decimals. */
function fmt(v) {
    const n = Math.min(1, Math.max(0, Number(v) || 0))
    return String(Math.round(n * 10000) / 10000)
}

function fmtBalance(b) {
    const n = Math.min(1, Math.max(-1, Number(b) || 0))
    return String(Math.round(n * 10000) / 10000)
}

/** Path that sets one volume. `channel` is 'master' or one of ROLES. */
function volumePath(mode, channel, value, streamerTarget = 'monitoring') {
    if (mode === 'classic') {
        return channel === 'master'
            ? `/volumeSettings/classic/Master/Volume/${fmt(value)}`
            : `/volumeSettings/classic/${channel}/Volume/${fmt(value)}`
    }
    return channel === 'master'
        ? `/volumeSettings/streamer/${streamerTarget}/master/volume/${fmt(value)}`
        : `/volumeSettings/streamer/${streamerTarget}/${channel}/volume/${fmt(value)}`
}

/** Flatten a /volumeSettings response into { master, game, ... } volumes (0..1, null when absent). */
function readVolumes(mode, json, streamerTarget = 'monitoring') {
    const pick = (node) => {
        if (!node) return null
        const v = mode === 'classic' ? node.classic : node.stream && node.stream[streamerTarget]
        return v && typeof v.volume === 'number' ? v.volume : null
    }
    const out = { master: pick(json && json.masters) }
    for (const r of ROLES) out[r] = pick(json && json.devices && json.devices[r])
    return out
}

// The headset's own ChatMix dial owns the mix in this state, and Sonar refuses writes.
const READONLY_CHATMIX_STATES = new Set(['finiteWheel'])

class SonarClient {
    constructor({ req = request, discoverFn = discover } = {}) {
        this.req = req
        this.discoverFn = discoverFn
        this.base = null
        this.chatMixReadonly = false // set when Sonar answers 403 readonly; cleared when the state changes
        this.lastChatMixState = null
    }

    async ensure() {
        if (!this.base) this.base = await this.discoverFn()
        return this.base
    }

    forget() { this.base = null }

    async call(method, p) {
        const base = await this.ensure()
        let res
        try {
            res = await this.req(method, base + p)
        } catch (e) {
            this.forget() // the port moves when GG restarts
            throw new SonarError('unreachable', `Sonar did not answer (${e.message})`)
        }
        if (res.status === 403 && /readonly/i.test(res.body)) {
            throw new SonarError('readonly', 'Sonar says this is read-only right now', 403)
        }
        if (res.status < 200 || res.status >= 300) {
            if (res.status === 404) this.forget()
            throw new SonarError('http', `Sonar answered HTTP ${res.status} for ${method} ${p}`, res.status)
        }
        if (!res.body) return null
        try { return JSON.parse(res.body) } catch (e) { throw new SonarError('parse', `Sonar sent non-JSON for ${p}`) }
    }

    /** Read everything the keys show. */
    async snapshot(streamerTarget = 'monitoring') {
        const modeRaw = await this.call('GET', '/mode')
        const mode = modeRaw === 'classic' ? 'classic' : 'stream'
        const vs = await this.call('GET', mode === 'classic' ? '/volumeSettings/classic' : '/volumeSettings/streamer')
        let chatMix = null
        try {
            const cm = await this.call('GET', '/v1/chatMix')
            if (cm && typeof cm.balance === 'number') {
                if (cm.state !== this.lastChatMixState) {
                    this.lastChatMixState = cm.state
                    this.chatMixReadonly = false
                }
                chatMix = {
                    balance: cm.balance,
                    state: cm.state || null,
                    writable: !this.chatMixReadonly && !READONLY_CHATMIX_STATES.has(cm.state),
                }
            }
        } catch (e) {
            if (e.code === 'unreachable') throw e
            // Older Sonar builds lack /v1/chatMix; the other keys still work.
        }
        return { mode, volumes: readVolumes(mode, vs, streamerTarget), chatMix }
    }

    setVolume(mode, channel, value, streamerTarget) {
        return this.call('PUT', volumePath(mode, channel, value, streamerTarget))
    }

    async setChatMix(balance) {
        try {
            return await this.call('PUT', `/v1/chatMix?balance=${fmtBalance(balance)}`)
        } catch (e) {
            if (e.code === 'readonly') this.chatMixReadonly = true
            throw e
        }
    }
}

module.exports = {
    SonarClient,
    SonarError,
    ROLES,
    discover,
    request,
    corePropsCandidates,
    sonarAddressFromSubApps,
    volumePath,
    readVolumes,
    fmt,
    fmtBalance,
    isLoopback,
}
