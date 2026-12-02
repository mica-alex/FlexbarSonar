# Flexbar Sonar

A [FlexDesigner](https://flexdocumentation.readthedocs.io/en/latest/) plugin that controls
SteelSeries Sonar from an ENIAC Flexbar.

## Keys

All keys are sliders. Volume sliders run 0–100 %.

| Key | Sonar channel |
| --- | --- |
| **Master Volume** | Master |
| **Game Audio** | Game |
| **Chat Audio** | Chat (what you hear from voice chat) |
| **Media Audio** | Media |
| **Auxiliary Audio** | Aux |
| **Microphone Volume** | Mic |
| **Chat / Game Mix** | ChatMix: 0 is all game, 50 is even, 100 is all chat |

The sliders follow changes made in Sonar itself (checked every second by default).

**Chat / Game Mix** is read-only while a headset's own ChatMix dial controls the mix, as on the
Arctis Nova Pro: Sonar refuses every app's changes then (`state: finiteWheel`). The slider shows
the dial's position, and dragging it snaps back with a short note. With an output where Sonar
allows changes, it works as a normal slider.

**Sonar's own window lags behind.** Changes from the Flexbar take effect at once (Windows'
volume flyout shows them), but in Classic mode Sonar publishes no per-channel volume event, so its
window keeps showing the old level until it reloads. Moving that stale slider in Sonar sets the
volume from where Sonar *thinks* it is. Any app using Sonar's API has the same limitation.

**Streamer mode** is supported: the sliders control the Monitoring mix by default, or the Streaming
mix if you pick that in the plugin settings.

## How it finds Sonar

SteelSeries GG writes `%PROGRAMDATA%\SteelSeries\GG\coreProps.json` (older installs:
`SteelSeries Engine 3\coreProps.json`). Its `ggEncryptedAddress` is GG's local HTTPS API, whose
`/subApps` gives Sonar's local web server address. That address changes whenever GG restarts, so
the plugin finds it again when Sonar stops answering.

GG's HTTPS API uses a self-signed certificate, which Node's `fetch` rejects
(`DEPTH_ZERO_SELF_SIGNED_CERT`). The plugin skips the certificate check on that one request, and
only when the host is loopback.

Sonar's API is undocumented. The routes used, as published by SteelSeries GG's
`SoundStage.Api.dll` (checked 2026-12-02):

| Use | Route |
| --- | --- |
| Mode | `GET /mode` → `"classic"` or `"stream"` |
| Read volumes | `GET /volumeSettings/classic`, `GET /volumeSettings/streamer` |
| Set master | `PUT /volumeSettings/classic/Master/Volume/{0..1}` |
| Set channel | `PUT /volumeSettings/classic/{game,chatRender,chatCapture,media,aux}/Volume/{0..1}` |
| Streamer mode | `PUT /volumeSettings/streamer/{monitoring,streaming}/{master,role}/volume/{0..1}` |
| Chat mix | `GET /v1/chatMix`, `PUT /v1/chatMix?balance={-1..1}` (403 `readonly` while a dial owns it) |

## Logging

The plugin logs only when its connection to Sonar changes (connected, lost, back), and at most
one line a minute per failing control. A plugin that logs on every poll can fill a disk: the
previous Sonar plugin for FlexDesigner wrote 23 GB of stack traces.

## Development

Requires Node 20+ and FlexDesigner running.

```sh
npm install
npm test               # Sonar client and key mapping tests (no Sonar needed)
npm run manifest       # regenerate manifest.json from scripts/make-manifest.js
npm run build          # bundle src/ into com.micatechnologies.flexbarsonar.plugin/backend
npm run dev            # link into FlexDesigner, rebuild and restart on change
npm run plugin:pack    # build a .flexplugin
npm run plugin:install # install the packed .flexplugin into FlexDesigner
```

`@eniac/flexcli` 1.0.7 uses JSON import assertions, which Node 22+ rejects, so the `plugin:*`
scripts run it under Node 20 through `npx node@20`.
