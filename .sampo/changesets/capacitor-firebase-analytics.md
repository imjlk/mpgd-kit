---
npm/@mpgd/platform: minor (Added)
npm/@mpgd/adapter-capacitor: minor (Added)
npm/@mpgd/cli: minor (Added)
---

Android and iOS games can send platform analytics to Google Analytics for Firebase. `mpgd target init capacitor --providers analytics` installs `@capacitor-firebase/analytics` into the game-owned shell, and `gateway.analytics` of `createCapacitorPlatformGateway` then answers `firebase-analytics` instead of dropping every log. A shell without the plugin behaves as before.

Collection waits for the game. `PlatformAnalyticsSink` gains an optional `setCollectionEnabled(enabled)` and `PlatformAnalyticsStatus` an optional `collectionEnabled`, present on a host that does not decide collection itself. With the Firebase plugin installed the gateway keeps Firebase's collection off, at every start, until the game calls `setCollectionEnabled(true)`; `false` also deletes Firebase's data on the device. Pass `analytics: false` to the gateway to leave the plugin alone.

A native project the initializer generates starts with Firebase's collection default off. An existing project is not rewritten: the initializer and the build preflight print the line to add, and a production build fails without the platform's Firebase file.
