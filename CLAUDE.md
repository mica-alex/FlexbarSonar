# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Purpose

A FlexDesigner plugin (ENIAC Flexbar) with seven slider keys that control SteelSeries Sonar:
master, Game, Chat, Media, Aux and Mic volumes, and the Chat/Game mix.

## Commands

```sh
npm install
npm test                                  # all tests (node --test)
node --test --test-name-pattern "streamer" test/   # a single test by name
npm run manifest                          # regenerate the manifest from scripts/make-manifest.js
npm run build                             # bundle to com.micatechnologies.flexbarsonar.plugin/backend/plugin.cjs
npm run plugin:pack && npm run plugin:install   # install into the running FlexDesigner
```

## Architecture

- `src/sonar.js`: discovery (coreProps.json → GG `/subApps` over loopback HTTPS → Sonar address)
  and `SonarClient` (snapshot, volume and chat-mix writes). I/O is injectable for tests.
- `src/keys.js`: the one table mapping key cids to Sonar channels and slider ranges.
- `src/plugin.js`: FlexDesigner events, polling, slider sync, write coalescing (one request in
  flight per channel; the latest value wins), and a hold that stops polled values fighting a drag.
- The plugin's logs go to `%APPDATA%\FlexDesigner\data\plugins\com.micatechnologies.flexbarsonar\logs`.

## Conventions & gotchas

- `manifest.json` is generated: edit `scripts/make-manifest.js`, then run `npm run manifest`. The
  PR workflow fails if the two disagree.
- Releases are CI-only (`build-plugin-release-pre-release-main.yml`: a pre-release on every push to
  `main`, a full release by dispatch). CI writes the tag into the manifest's `version`; the
  committed `1.0.0` is a placeholder. The manifest's `repo` drives FlexDesigner's update check
  against the latest full release, so keep it pointing at this repository.
- Log on state changes only, never once per poll (the previous third-party Sonar plugin logged
  23 GB of stack traces).
- Never skip TLS verification except on the loopback GG request.
- When testing against a live Sonar, only write back values you have just read: the user is
  probably wearing the headset.
- The Arctis Nova Pro's dial owns the chat mix (`state: finiteWheel`); Sonar answers 403
  `readonly` to writes then.
