// Writes the plugin's manifest.json from one key table, so the seven keys stay consistent.
// Run with `npm run manifest` after changing a key here.

const fs = require('fs')
const path = require('path')

const UUID = 'com.micatechnologies.flexbarsonar'
const OUT = path.join(__dirname, '..', `${UUID}.plugin`, 'manifest.json')

const volume = { min: 0, max: 100, decimals: 0, format: '%0.0f %%' }
const keys = [
    { id: 'master', icon: 'mdi mdi-tune-vertical-variant', color: '#5168f4', slider: volume,
        title: 'Master Volume', tip: 'Sonar master volume.' },
    { id: 'game', icon: 'mdi mdi-gamepad-variant', color: '#e8772e', slider: volume,
        title: 'Game Audio', tip: 'Sonar Game channel volume.' },
    { id: 'chat', icon: 'mdi mdi-message-text', color: '#27a660', slider: volume,
        title: 'Chat Audio', tip: 'Sonar Chat channel volume (what you hear from voice chat).' },
    { id: 'media', icon: 'mdi mdi-movie-open', color: '#c043b9', slider: volume,
        title: 'Media Audio', tip: 'Sonar Media channel volume.' },
    { id: 'aux', icon: 'mdi mdi-audio-input-stereo-minijack', color: '#3c8fd6', slider: volume,
        title: 'Auxiliary Audio', tip: 'Sonar Aux channel volume.' },
    { id: 'mic', icon: 'mdi mdi-microphone', color: '#c9a227', slider: volume,
        title: 'Microphone Volume', tip: 'Sonar Mic channel volume.' },
    { id: 'chatmix', icon: 'mdi mdi-scale-balance', color: '#7b5ce0',
        slider: { min: 0, max: 100, decimals: 0, format: '%0.0f' },
        title: 'Chat / Game Mix',
        tip: 'Sonar ChatMix: 0 is all game, 50 is even, 100 is all chat. Read-only while a headset dial (such as the Arctis Nova Pro\'s) controls the mix.' },
]

const local = { PluginName: 'Flexbar Sonar', Keys: {}, Config: {
    Title: 'Flexbar Sonar',
    PollMs: 'Check Sonar every (milliseconds, min 500)',
    StreamerTarget: 'In Streamer mode, sliders control',
    Monitoring: 'Monitoring mix (what you hear)',
    Streaming: 'Streaming mix (what your stream hears)',
    Saved: 'Settings saved',
} }

const children = keys.map((k) => {
    local.Keys[k.id] = { Title: k.title, Tip: k.tip }
    return {
        title: `$Keys.${k.id}.Title`,
        tip: `$Keys.${k.id}.Tip`,
        cid: `${UUID}.${k.id}`,
        config: { keyType: 'slider', platform: ['windows'] },
        style: {
            icon: k.icon,
            width: 360,
            bgColor: k.color,
            slider: { color: '#ffffff', width: 260, ...k.slider },
        },
        data: {},
    }
})

const manifest = {
    name: 'Flexbar Sonar',
    uuid: UUID,
    version: '1.0.0',
    author: 'Mica Technologies',
    entry: 'backend/plugin.cjs',
    description: 'Controls SteelSeries Sonar from the Flexbar: master, Game, Chat, Media, Aux and Mic volumes, and the Chat/Game mix.',
    repo: 'https://github.com/mica-alex/FlexbarSonar',
    sdk: { version: '1.0.0' },
    software: { minimumVersion: '1.0.0' },
    os: [{ platform: 'windows', minimumVersion: '10' }],
    device: [{ name: 'flexbar', version: '1.0.0' }],
    configPage: 'global_config',
    keyLibrary: { title: '$PluginName', style: { icon: 'mdi mdi-headphones' }, children },
    local: { en: local },
}

fs.writeFileSync(OUT, JSON.stringify(manifest, null, 4) + '\n')
console.log(`wrote ${path.relative(process.cwd(), OUT)} with ${children.length} keys`)
