// One table drives every key: which Sonar channel it controls and how slider values map.

const UUID = 'com.micatechnologies.flexbarsonar'

/** Volume sliders run 0..100 (percent); the chat mix slider runs -100 (all game) .. 100 (all chat). */
const KEYS = {
    [`${UUID}.master`]: { channel: 'master', kind: 'volume' },
    [`${UUID}.game`]: { channel: 'game', kind: 'volume' },
    [`${UUID}.chat`]: { channel: 'chatRender', kind: 'volume' },
    [`${UUID}.media`]: { channel: 'media', kind: 'volume' },
    [`${UUID}.aux`]: { channel: 'aux', kind: 'volume' },
    [`${UUID}.mic`]: { channel: 'chatCapture', kind: 'volume' },
    [`${UUID}.chatmix`]: { channel: 'chatMix', kind: 'balance' },
}

function isOurs(key) {
    return !!key && Object.prototype.hasOwnProperty.call(KEYS, key.cid)
}

/** Slider position for a key from a snapshot, or null when Sonar did not report it. */
function sliderValue(spec, snap) {
    if (!snap) return null
    if (spec.kind === 'balance') {
        const b = snap.chatMix && snap.chatMix.balance
        return typeof b === 'number' ? Math.round(b * 100) : null
    }
    const v = snap.volumes && snap.volumes[spec.channel]
    return typeof v === 'number' ? Math.round(v * 100) : null
}

/** Sonar value for a slider position: 0..1 for volumes, -1..1 for the chat mix balance. */
function channelValue(spec, slider) {
    const n = Number(slider) || 0
    if (spec.kind === 'balance') return Math.min(1, Math.max(-1, n / 100))
    return Math.min(1, Math.max(0, n / 100))
}

module.exports = { UUID, KEYS, isOurs, sliderValue, channelValue }
