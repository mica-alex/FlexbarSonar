const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('path')
const {
    SonarClient, discover, sonarAddressFromSubApps, volumePath, readVolumes, fmt, fmtBalance, isLoopback,
    corePropsCandidates,
} = require('../src/sonar')
const { KEYS, sliderValue, channelValue } = require('../src/keys')

// Shapes captured from Sonar on GG with an Arctis Nova Pro Wireless (2026-12-02).
const CLASSIC = {
    masters: { stream: {}, classic: { volume: 1.0, muted: false } },
    devices: {
        game: { stream: {}, classic: { volume: 0.96, muted: false } },
        chatRender: { stream: {}, classic: { volume: 0.37, muted: false } },
        chatCapture: { stream: {}, classic: { volume: 1.0, muted: false } },
        media: { stream: {}, classic: { volume: 1.0, muted: false } },
        aux: { stream: {}, classic: { volume: 1.0, muted: false } },
    },
}
const sv = (s, m) => ({ streaming: { volume: s, muted: false }, monitoring: { volume: m, muted: false } })
const STREAMER = {
    masters: { stream: sv(0.9, 0.8), classic: { volume: 0, muted: false } },
    devices: {
        game: { stream: sv(0.5, 0.6), classic: { volume: 0 } },
        chatRender: { stream: sv(0.4, 0.3), classic: { volume: 0 } },
        chatCapture: { stream: sv(1, 1), classic: { volume: 0 } },
        media: { stream: sv(0.2, 0.1), classic: { volume: 0 } },
        aux: { stream: sv(0.7, 0.7), classic: { volume: 0 } },
    },
}

test('coreProps is looked up in GG first, then the Engine 3 folder', () => {
    const c = corePropsCandidates({ PROGRAMDATA: 'C:\\ProgramData' })
    assert.equal(c[0], path.join('C:\\ProgramData', 'SteelSeries', 'GG', 'coreProps.json'))
    assert.equal(c[1], path.join('C:\\ProgramData', 'SteelSeries', 'SteelSeries Engine 3', 'coreProps.json'))
})

test('Sonar address comes from GG /subApps', () => {
    const ok = { subApps: { sonar: { isEnabled: true, isRunning: true, metadata: { webServerAddress: 'http://127.0.0.1:61591/' } } } }
    assert.equal(sonarAddressFromSubApps(ok), 'http://127.0.0.1:61591')
    assert.throws(() => sonarAddressFromSubApps({ subApps: {} }), { code: 'not_running' })
    const off = { subApps: { sonar: { isEnabled: false, isRunning: false, metadata: {} } } }
    assert.throws(() => sonarAddressFromSubApps(off), /turned off/)
})

test('discover reads coreProps, then asks GG over loopback HTTPS', async () => {
    const seen = []
    const base = await discover({
        env: { PROGRAMDATA: 'X' },
        readFile: async (p) => {
            if (!p.includes(path.join('SteelSeries', 'GG'))) throw new Error('ENOENT')
            return JSON.stringify({ ggEncryptedAddress: '127.0.0.1:6327' })
        },
        req: async (m, url, opts) => {
            seen.push([m, url, opts])
            return { status: 200, body: JSON.stringify({ subApps: { sonar: { isEnabled: true, isRunning: true, metadata: { webServerAddress: 'http://127.0.0.1:5000' } } } }) }
        },
    })
    assert.equal(base, 'http://127.0.0.1:5000')
    assert.deepEqual(seen, [['GET', 'https://127.0.0.1:6327/subApps', { insecureLoopback: true }]])
})

test('discover reports a missing GG', async () => {
    await assert.rejects(discover({ env: {}, readFile: async () => { throw new Error('ENOENT') } }), { code: 'no_gg' })
})

test('unverified TLS is allowed only for loopback hosts', () => {
    assert.ok(isLoopback('127.0.0.1:6327'))
    assert.ok(isLoopback('localhost:1'))
    assert.ok(!isLoopback('api.steelseries.com:443'))
})

test('volume paths match the Sonar API routes', () => {
    assert.equal(volumePath('classic', 'master', 0.5), '/volumeSettings/classic/Master/Volume/0.5')
    assert.equal(volumePath('classic', 'chatCapture', 0.123456), '/volumeSettings/classic/chatCapture/Volume/0.1235')
    assert.equal(volumePath('stream', 'master', 1, 'monitoring'), '/volumeSettings/streamer/monitoring/master/volume/1')
    assert.equal(volumePath('stream', 'game', 0.25, 'streaming'), '/volumeSettings/streamer/streaming/game/volume/0.25')
})

test('values are clamped before sending', () => {
    assert.equal(fmt(1.7), '1')
    assert.equal(fmt(-3), '0')
    assert.equal(fmtBalance(-2), '-1')
    assert.equal(fmtBalance(0.59000003), '0.59')
})

test('volumes are read for the current mode', () => {
    assert.deepEqual(readVolumes('classic', CLASSIC), { master: 1, game: 0.96, chatRender: 0.37, chatCapture: 1, media: 1, aux: 1 })
    assert.deepEqual(readVolumes('stream', STREAMER, 'monitoring'), { master: 0.8, game: 0.6, chatRender: 0.3, chatCapture: 1, media: 0.1, aux: 0.7 })
    assert.equal(readVolumes('stream', STREAMER, 'streaming').game, 0.5)
    assert.equal(readVolumes('classic', {}).master, null)
})

function fakeSonar(routes) {
    const calls = []
    const req = async (method, url) => {
        const p = url.replace('http://sonar', '')
        calls.push(`${method} ${p}`)
        const r = routes[`${method} ${p}`]
        if (!r) return { status: 404, body: '' }
        return typeof r === 'function' ? r() : r
    }
    return { client: new SonarClient({ req, discoverFn: async () => 'http://sonar' }), calls }
}

const ok = (j) => ({ status: 200, body: JSON.stringify(j) })

test('snapshot reads mode, volumes and the chat mix; the dial-owned mix is read-only', async () => {
    const { client } = fakeSonar({
        'GET /mode': ok('classic'),
        'GET /volumeSettings/classic': ok(CLASSIC),
        'GET /v1/chatMix': ok({ balance: 0.59000003, state: 'finiteWheel' }),
    })
    const s = await client.snapshot()
    assert.equal(s.mode, 'classic')
    assert.equal(s.volumes.chatRender, 0.37)
    assert.deepEqual(s.chatMix, { balance: 0.59000003, state: 'finiteWheel', writable: false })
})

test('a 403 readonly answer marks the chat mix read-only until its state changes', async () => {
    let state = 'enabled'
    const { client } = fakeSonar({
        'GET /mode': ok('classic'),
        'GET /volumeSettings/classic': ok(CLASSIC),
        'GET /v1/chatMix': () => ok({ balance: 0, state }),
        'PUT /v1/chatMix?balance=0.5': { status: 403, body: '{"Message":"ChatMix balance - Cannot be modified while in readonly mode"}' },
    })
    assert.equal((await client.snapshot()).chatMix.writable, true)
    await assert.rejects(client.setChatMix(0.5), { code: 'readonly' })
    assert.equal((await client.snapshot()).chatMix.writable, false)
    state = 'otherState'
    assert.equal((await client.snapshot()).chatMix.writable, true)
})

test('a missing /v1/chatMix leaves the other keys working', async () => {
    const { client } = fakeSonar({ 'GET /mode': ok('classic'), 'GET /volumeSettings/classic': ok(CLASSIC) })
    const s = await client.snapshot()
    assert.equal(s.chatMix, null)
    assert.equal(s.volumes.master, 1)
})

test('streamer mode reads and writes the streamer routes', async () => {
    const { client, calls } = fakeSonar({
        'GET /mode': ok('stream'),
        'GET /volumeSettings/streamer': ok(STREAMER),
        'PUT /volumeSettings/streamer/monitoring/game/volume/0.4': ok({}),
    })
    const s = await client.snapshot()
    assert.equal(s.mode, 'stream')
    assert.equal(s.volumes.game, 0.6)
    await client.setVolume(s.mode, 'game', 0.4, 'monitoring')
    assert.ok(calls.includes('PUT /volumeSettings/streamer/monitoring/game/volume/0.4'))
    assert.ok(!calls.some((c) => c.includes('/classic/')))
})

test('a dead Sonar address is forgotten so the next call re-discovers it', async () => {
    let n = 0
    const client = new SonarClient({
        discoverFn: async () => { n++; return 'http://sonar' },
        req: async () => { throw new Error('ECONNREFUSED') },
    })
    await assert.rejects(client.snapshot(), { code: 'unreachable' })
    await assert.rejects(client.snapshot(), { code: 'unreachable' })
    assert.equal(n, 2)
})

test('every key maps between slider and Sonar values', () => {
    const snap = { volumes: readVolumes('classic', CLASSIC), chatMix: { balance: -0.25 } }
    const byId = (id) => KEYS[`com.micatechnologies.flexbarsonar.${id}`]
    assert.equal(sliderValue(byId('master'), snap), 100)
    assert.equal(sliderValue(byId('game'), snap), 96)
    assert.equal(sliderValue(byId('chat'), snap), 37)
    assert.equal(sliderValue(byId('mic'), snap), 100)
    assert.equal(sliderValue(byId('media'), snap), 100)
    assert.equal(sliderValue(byId('aux'), snap), 100)
    // Chat mix slider: 0 all game, 50 even, 100 all chat; Sonar's balance is -1..1.
    assert.equal(sliderValue(byId('chatmix'), snap), 38)
    assert.equal(sliderValue(byId('chatmix'), { chatMix: { balance: 0.59000003 } }), 80)
    assert.equal(sliderValue(byId('chatmix'), { chatMix: { balance: -1 } }), 0)
    assert.equal(channelValue(byId('game'), 42), 0.42)
    assert.equal(channelValue(byId('chatmix'), 0), -1)
    assert.equal(channelValue(byId('chatmix'), 50), 0)
    assert.equal(channelValue(byId('chatmix'), 100), 1)
    assert.equal(channelValue(byId('chatmix'), 250), 1)
    assert.equal(Object.keys(KEYS).length, 7)
})
