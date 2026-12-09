---
npm/@mpgd/cli: minor (Added)
npm/@mpgd/adapter-capacitor: minor (Changed)
---

`mpgd target init capacitor` and the native target builds now support Capacitor 9 shells next to Capacitor 8. The initializer accepts `@capacitor/core` 8.x or 9.x with `@capacitor/app` on the same major. It adds the scene delegate's cold-start notification forwarding to Capacitor 9's SwiftUI layout. On a Capacitor 9 shell it picks `@capacitor/local-notifications` 9.0.0. It installs the shell with pnpm's global virtual store turned off, because Capacitor 9's `cap sync` edits plugin files in `node_modules`. It warns when a Capacitor 9 iOS project keeps a Capacitor 8 scene delegate that creates its own window or handles URLs. When an existing shell's pins differ from the game's, the error now names both versions. Target builds no longer refuse Capacitor 9's `ios/App/CapApp-SPM/symlinks` link; the staged `cap sync` recreates it. New games still start on Capacitor 8.6.3. `docs/CAPACITOR_9_MIGRATION.md` describes how to move an existing game.

BREAKING: `@mpgd/adapter-capacitor` now takes `@capacitor/app` from the host as a peer (`^8.1.2 || ^9.0.0`) instead of bundling 8.1.2, so a Capacitor 9 app no longer loads two copies of the App plugin. Games made from the kit templates already declare `@capacitor/app`; any other host must add it.
