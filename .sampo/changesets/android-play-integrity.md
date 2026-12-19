---
npm/@mpgd/capacitor-play-integrity: minor (Added)
npm/@mpgd/platform: minor (Added)
npm/@mpgd/adapter-capacitor: minor (Added)
npm/@mpgd/game-services: minor (Added)
npm/@mpgd/cli: minor (Added)
---

Android games can ask Google Play to vouch for a request, and their server can check the answer. `mpgd target init capacitor --providers play-integrity` installs the new `@mpgd/capacitor-play-integrity` plugin (Play Integrity Standard API, Android only) into the game-owned shell. With the Google Cloud project number passed as `integrity: { cloudProjectNumber }`, `gateway.integrity` of `createCapacitorPlatformGateway` requests an integrity token bound to a request hash; without the plugin, without the number, and on iOS it answers `unsupported` or `not-configured` and asks Play for nothing.

`@mpgd/platform/integrity` defines the port: `PlatformGateway.integrity` is an optional `PlatformIntegrityProvider` with `getStatus`, `prepare` and `requestToken(requestHash)`, which never throw. `createPlatformIntegrityRequestHash` derives the same request hash on the game and on its server, and `readPlatformIntegrityTokenResult` reads what a client sent.

`@mpgd/game-services/play-integrity` verifies on the server: it has Google decode the token with a service account, checks the verdict against the request (package, request hash, freshness, an optional replay store) and reports findings for the app, the device and the licence. It is observe-only by default: every verification is allowed and handed to an `onVerification` log hook that carries no token and no player ID. A game refuses requests only for the findings it lists in `blockOn`.

Setup, request binding and the privacy answers are in `docs/PLAY_INTEGRITY.md`. The kit compiles and unit-tests the plugin and the server code; a real verdict needs a device with Google Play and a linked Cloud project, checked with a Play-distributed build as the install that should pass.
