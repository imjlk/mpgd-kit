# @mpgd/adapter-capacitor

## 0.25.0 — 2026-12-25

### Added

- [f6902ee3](https://github.com/imjlk/mpgd-kit/commit/f6902ee341c96fccbbec51f2e558c697f9aa2324) Haptic feedback on Apps in Toss, Android, iOS and phone browsers. A game names what happened and each target plays its own closest vibration:
  
  ```ts
  import { createHaptics } from '@mpgd/platform/haptics';
  
  const haptics = createHaptics({ provider: gateway.haptics, enabled: settings.vibration });
  haptics.play('success');
  ```
  
  - `@mpgd/platform/haptics` has the seven effects (`selection`, `impact-light`, `impact-medium`, `impact-heavy`, `success`, `warning`, `error`), the `PlatformHapticsProvider` port behind the new optional `gateway.haptics`, and `createHaptics`, which adds the player's setting and a limit on rapid calls. It does nothing where a target has no vibration, and never throws.
  - Apps in Toss plays them through the SDK over the host bridge (`haptics.getStatus`, `haptics.play`); rebuild the game and its wrapper together. Browsers use the Vibration API on phones that have it.
  - `mpgd target init capacitor --providers haptics` installs the official `@capacitor/haptics` into the shell for Android and iOS. The game's `package.json` does not change.
  
  `getCapabilities().haptics` now follows the provider: on Android and iOS it is `true` only when the shell has the plugin and the device is not an iPad, on Apps in Toss it is `true`, and in a browser it is `true` on phones that can vibrate.
  
  Setup, the effect table and what to check on a device are in [haptic feedback](https://github.com/imjlk/mpgd-kit/blob/main/docs/HAPTICS.md). — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/bridge@0.21.0, @mpgd/capacitor-game-services@0.10.4, @mpgd/game-runtime@0.10.13, @mpgd/game-services@0.39.1, @mpgd/platform@0.42.0, @mpgd/target-config@0.24.20

## 0.24.1 — 2026-12-21

### Patch changes

- Updated dependencies: @mpgd/bridge@0.20.7, @mpgd/capacitor-game-services@0.10.3, @mpgd/game-runtime@0.10.12, @mpgd/game-services@0.39.0, @mpgd/platform@0.41.0, @mpgd/target-config@0.24.19

## 0.24.0 — 2026-12-20

### Fixed

- [6cefd082](https://github.com/imjlk/mpgd-kit/commit/6cefd082ab2904ad664b7a7029a6cc3544e071d7) `PlatformAnalyticsStatus` has `collectionConfirmed`: whether the host SDK has taken the game's `collectionEnabled` choice. The Capacitor gateway reports it for Firebase.
  
  Before, `getStatus()` returned `collectionEnabled: true` while the native call that turns Firebase on was still on its way or had failed (Firebase not configured, a bridge failure), although every log was being dropped; and `collectionEnabled: false` while a refusal had not reached the SDK, although Firebase could still be collecting by its own default. The status now keeps the two apart: `collectionEnabled` is the game's choice and `collectionConfirmed` is `false` until the SDK took it. `readPlatformAnalyticsStatus` keeps the new field only as a boolean next to `collectionEnabled`. Nothing changes for a host that decides collection itself. — Thanks @imjlk!
- [a7dea9c3](https://github.com/imjlk/mpgd-kit/commit/a7dea9c3a550d11908189792ca62f924fdba00fd) Analytics sinks and crash reporters over the same native plugin now share one collection choice. Each `createCapacitorPlatformGateway` call creates its own sink and reporter, and before each kept its own copy of the choice, although Firebase keeps one setting for the app. With two gateways in one WebView, a player who turned collection off through one was still reported through the other: its sink kept sending logs and answering `true`, its status said collection was on, and its reporter kept recording JavaScript errors. A sink created later over a store without a choice turned Firebase off and deleted its data although the player had turned collection on, and the native calls of two sinks or two reporters could cross: data or unsent reports were deleted after collection was turned on again, and a reporter that had waited for its start could send the SDK an older choice after a newer one.
  
  The choice, the choice the SDK has not taken yet, and the queue of native calls now belong to the plugin: the first sink or reporter reads the stored choice, later ones take the live one, and a choice made through any of them holds for all. `requireConsent` and the crash context keys stay with each reporter. The adapter also registers the analytics, crash-reporting and integrity plugins once, so a second gateway no longer makes Capacitor warn about a second registration.
  
  The package README states the rule for contributors under "Shared native plugin state": state that describes a native plugin or its SDK is kept per plugin object, or checked by the native side on each request, and is cleared when the native call behind it fails. — Thanks @imjlk!
- [3111b6d5](https://github.com/imjlk/mpgd-kit/commit/3111b6d531a071d28713545b1c1a66be81cea0d9) A game that never uses push no longer has `@capacitor-firebase/messaging` in its bundle. `loadCapacitorNotificationSdks` now takes the push plugin by the name it registers with Capacitor (`FirebaseMessaging`), as the analytics and crash-reporting providers already do, instead of importing the plugin's package. That import pulled the plugin's web half, and with it the `firebase` SDK, into every bundle that could resolve the package. In a pnpm workspace where one project ends up with `@capacitor-firebase/*` plugins of two major lines, pnpm 12 links no `firebase` for them, and a Vite build could stop with `MISSING_EXPORT ... "__vite-optional-peer-dep:firebase/messaging:@capacitor-firebase/messaging"`. On a device the registered name answers with the same native plugin as before; `importPush` still imports the package for a game that wants its exported object. The local-notifications plugin is imported as before.
  
  The optional peers `@capacitor-firebase/messaging` and `@capacitor-firebase/crashlytics` now accept `^8.5.2 || ^9.0.0`, like `@capacitor-firebase/analytics`, so a Capacitor 9 shell can keep all three plugins on one major. The 9.0.0 plugins were compared with 8.7.0 at the source level for what the adapter and the kit's native code call; the kit's tests still run against 8.x, and no device run was made with 9.x. With messaging 9.x, leave Firebase Installation IDs off: the notifications provider registers FCM tokens. — Thanks @imjlk!

### Added

- [475e6296](https://github.com/imjlk/mpgd-kit/commit/475e6296f4d70868d42be69dd775248b6a748d51) Android games can ask Google Play to vouch for a request, and their server can check the answer. `mpgd target init capacitor --providers play-integrity` installs the new `@mpgd/capacitor-play-integrity` plugin (Play Integrity Standard API, Android only) into the game-owned shell. With the Google Cloud project number passed as `integrity: { cloudProjectNumber }`, `gateway.integrity` of `createCapacitorPlatformGateway` requests an integrity token bound to a request hash; without the plugin, without the number, and on iOS it answers `unsupported` or `not-configured` and asks Play for nothing.
  
  `@mpgd/platform/integrity` defines the port: `PlatformGateway.integrity` is an optional `PlatformIntegrityProvider` with `getStatus`, `prepare` and `requestToken(requestHash)`, which never throw. `createPlatformIntegrityRequestHash` derives the same request hash on the game and on its server, and `readPlatformIntegrityTokenResult` reads what a client sent.
  
  `@mpgd/game-services/play-integrity` verifies on the server: it has Google decode the token with a service account, checks the verdict against the request (package, request hash, freshness, an optional replay store) and reports findings for the app, the device and the licence. It is observe-only by default: every verification is allowed and handed to an `onVerification` log hook that carries no token and no player ID. A game refuses requests only for the findings it lists in `blockOn`.
  
  Setup, request binding and the privacy answers are in `docs/PLAY_INTEGRITY.md`. The kit compiles and unit-tests the plugin and the server code; a real verdict needs a device with Google Play and a linked Cloud project, checked with a Play-distributed build as the install that should pass. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/bridge@0.20.6, @mpgd/capacitor-game-services@0.10.2, @mpgd/capacitor-play-integrity@0.1.0, @mpgd/game-runtime@0.10.11, @mpgd/game-services@0.38.0, @mpgd/platform@0.40.0, @mpgd/target-config@0.24.18

## 0.23.0 — 2026-12-19

### Added

- [796e5815](https://github.com/imjlk/mpgd-kit/commit/796e5815d084a740909375bdfdf318378e7ed5dc) Android and iOS games can send platform analytics to Google Analytics for Firebase. `mpgd target init capacitor --providers analytics` installs `@capacitor-firebase/analytics` into the game-owned shell, and `gateway.analytics` of `createCapacitorPlatformGateway` then answers `firebase-analytics` instead of dropping every log. A shell without the plugin behaves as before.
  
  Collection waits for the game. `PlatformAnalyticsSink` gains an optional `setCollectionEnabled(enabled)` and `PlatformAnalyticsStatus` an optional `collectionEnabled`, present on a host that does not decide collection itself. With the Firebase plugin installed the gateway keeps Firebase's collection off, at every start, until the game calls `setCollectionEnabled(true)`; `false` also deletes Firebase's data on the device. Pass `analytics: false` to the gateway to leave the plugin alone.
  
  A native project the initializer generates starts with Firebase's collection default off. An existing project is not rewritten: the initializer and the build preflight print the line to add, and a production build fails without the platform's Firebase file. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/bridge@0.20.5, @mpgd/capacitor-game-services@0.10.1, @mpgd/game-runtime@0.10.10, @mpgd/game-services@0.37.3, @mpgd/platform@0.39.0, @mpgd/target-config@0.24.17

## 0.22.0 — 2026-12-18

### Added

- [a9a0ea28](https://github.com/imjlk/mpgd-kit/commit/a9a0ea28d64445a561d0ab3b48741e7917ae0185) `createCapacitorAdMobRewardedProvider` accepts `sdkStart: 'before-load'`. With it `requestConsent()` only asks Google's privacy message, and Google Mobile Ads is started, or configured again for a different audience, right before an ad is requested, so a player who never watches an ad never starts the ad SDK. A start that fails, or does not finish in the time a load is given, ends that show as `failed` with no ad presented, and the next show calls the SDK's start again; `showPrivacyOptions()` opens the message without starting the SDK. The default, `'with-consent'`, is unchanged: the SDK starts inside `requestConsent()`, before the privacy message is asked.
  
  On iOS `'before-load'` needs `@capacitor-community/admob` 8.2.0 or newer: an earlier plugin can present the privacy message only after the SDK was started. Android has no such limit. — Thanks @imjlk!

## 0.21.2 — 2026-12-15

### Patch changes

- Updated dependencies: @mpgd/target-config@0.24.16

## 0.21.1 — 2026-12-14

### Fixed

- [69303323](https://github.com/imjlk/mpgd-kit/commit/693033237e80756da7c3b90247f035b387287be9) A newly generated Capacitor shell no longer crashes at process start in a minified Android release build with AdMob 9; an existing shell needs two keep rules added by hand. AdMob 9's Google Mobile Ads Next-Gen SDK brings WorkManager 2.7.0 with Room 2.2.5, whose keep rules name reflectively created classes without members, and AGP 9 (`android.r8.strictFullModeForKeepRules`, on by default) removes their no-argument constructors. The release build then stopped before any activity with `Failed to create an instance of androidx.work.impl.WorkDatabase`, while debug builds started. `mpgd target init capacitor` now writes two keep rules into `android/app/proguard-rules.pro` of an Android project it generates, with or without AdMob:
  
  ```text
  -keep class * extends androidx.room.RoomDatabase { <init>(); }
  -keep class * extends androidx.work.InputMerger { <init>(); }
  ```
  
  An existing shell is game-owned and is not rewritten: add the two rules by hand. A native Android build now prints a warning while a shell that installs `@capacitor-community/admob` and minifies its release under AGP 9 has them in no rules file that the `release` build type names in `proguardFiles`; the warning does not stop the build. A shell that sets `android.r8.strictFullModeForKeepRules=false` or `android.enableR8.fullMode=false` in `android/gradle.properties` is not checked, and neither is one whose AGP version, `minifyEnabled` value or rules files cannot be read from its Gradle scripts. The adapter README and `docs/CAPACITOR_9_MIGRATION.md` describe the rules and both failures. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/game-runtime@0.10.9, @mpgd/game-services@0.37.2

## 0.21.0 — 2026-12-10

### Changed

- [de2a41ac](https://github.com/imjlk/mpgd-kit/commit/de2a41ac565ff22906ad53d9f86a11ab266b9192) The AdMob rewarded provider now accepts `@capacitor-community/admob` 9.0.0, the release for Capacitor 9, next to the 8.x line. `mpgd target init capacitor` no longer refuses a Capacitor 9 game that uses AdMob. Instead it requires AdMob on the same major as Capacitor, in the game and in an existing shell, and names the version to pin when they differ. AdMob 9 moves Android to the Google Mobile Ads Next-Gen SDK; the adapter README and `docs/CAPACITOR_9_MIGRATION.md` describe the native changes. — Thanks @imjlk!

## 0.20.0 — 2026-12-10

### Added

- [e19dbe3f](https://github.com/imjlk/mpgd-kit/commit/e19dbe3f6568428bd74c789ca35fcda154410576) The AdMob rewarded provider can be told who the next ad is for. `audience` returns `'child'`, `'under-age-of-consent'` or `'general'` from the game's own stored answer, and the provider tags the SDK's request configuration, the privacy message request and the ad request to match: a restricted audience gets non-personalized ads and no advertising ID, and `'general'` leaves personalization to the player's consent. The answer is read again before every ad, and after a change rewarded ads are `action-required` until `requestConsent()` runs for the new audience. `maxAdContentRating` excludes ads above a rating, and a child audience is always held to General. `privacyOptionsRequired()` tells game settings when to show the entry that calls `showPrivacyOptions()`. A provider created without `audience` sends no tag, as before. — Thanks @imjlk!
- [661adfa9](https://github.com/imjlk/mpgd-kit/commit/661adfa97ba6ee87460b640d6845ececc6519953) The Capacitor adapter and the native plugins now accept Capacitor 9 as well as Capacitor 8. The `@capacitor/core` peer range is `^8.5.1 || ^9.0.0`, and the adapter's optional `@capacitor/local-notifications` peer accepts 9.x. The Firebase messaging and Crashlytics 8.x plugins and the app-review 8.x plugin also install and build in a Capacitor 9 app, so their optional peers are unchanged; the AdMob rewarded provider still needs Capacitor 8, because the AdMob 8.x plugin peers only on Capacitor 8. The plugins' Swift packages accept `capacitor-swift-pm` `8.5.1..<10.0.0`, which a Capacitor 9 `cap sync` replaces with the app's own Capacitor source package. The StoreKit plugin declares its iOS platform once, because Capacitor 9 raises only the first declaration to iOS 16 and the build failed on the one it left behind. The Android build files read SDK levels and the Kotlin version from the root project explicitly and use assignment syntax, removing the deprecation warnings that Gradle 9 turns into errors in Gradle 10. Library modules no longer set `targetSdk`. The plugins build in Capacitor 8.6.3 and 9.1.1 apps on Android, including R8 release builds, and on iOS. — Thanks @imjlk!

### Changed

- [71640b78](https://github.com/imjlk/mpgd-kit/commit/71640b78cd188694ab3f64ccbc61b01553ea86d2) `mpgd target init capacitor` and the native target builds now support Capacitor 9 shells next to Capacitor 8. The initializer accepts `@capacitor/core` 8.x or 9.x with `@capacitor/app` on the same major. It adds the scene delegate's cold-start notification forwarding to Capacitor 9's SwiftUI layout. On a Capacitor 9 shell it picks `@capacitor/local-notifications` 9.0.0. It installs the shell and runs its `cap` commands with pnpm's global virtual store turned off and copy-on-write or copied package files, because Capacitor 9's `cap sync` edits plugin files in `node_modules`; a plugin `Package.swift` still hard-linked from an earlier install gets a file of its own first. It refuses a Capacitor 9 game that declares the AdMob plugin, whose 8.x line needs Capacitor 8. It warns when a Capacitor 9 iOS project keeps a Capacitor 8 scene delegate that creates its own window or handles URLs. When an existing shell's pins differ from the game's, the error now names both versions. Target builds no longer refuse Capacitor 9's `ios/App/CapApp-SPM/symlinks` link, which the staged `cap sync` recreates. The stage also gets its own copy of each Capacitor plugin with a Swift package, so its sync no longer rewrites the source shell's plugins to a path that is gone after the build. The iOS `sync` export vendors Capacitor 9's `capacitor-ios` source and rebases the vendored plugins onto it. New games still start on Capacitor 8.6.3. `docs/CAPACITOR_9_MIGRATION.md` describes how to move an existing game.
  
  BREAKING: `@mpgd/adapter-capacitor` now takes `@capacitor/app` from the host as a peer (`^8.1.2 || ^9.0.0`) instead of bundling 8.1.2, so a Capacitor 9 app no longer loads two copies of the App plugin. Games made from the kit templates already declare `@capacitor/app`; any other host must add it. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/capacitor-game-services@0.10.0

## 0.19.10 — 2026-12-09

### Fixed

- [fc177744](https://github.com/imjlk/mpgd-kit/commit/fc1777447a3b77d05faac3c5c8162287a5c5a94d) The AdMob rewarded provider now reports an early close as a closed show with `@capacitor-community/admob` 8.3.2 and later. From 8.3.2 the plugin rejects a rewarded show that ends without a reward (`REWARDED_AD_CANCELLED`), or fails to present, just before it emits `Dismissed` or `FailedToShow`. The provider used to treat that rejection as an unknown outcome at once, so a player who closed the ad early got `pending`/`outcome-unknown` and the provider stayed `action-required` until the next close. It now waits up to two seconds for the native close event after a rejection: an early close reads `shown`/`closed`, a failure to present reads as a no-start, and a rejection with no close event still ends `pending`/`outcome-unknown` as before. Releases 8.1.0 through 8.3.1 behave as before. The tested AdMob version moves from 8.1.0 to 8.5.1; the peer range stays `^8.1.0`. The README notes 8.5.x's Google Mobile Ads iOS 13.11.0 and its new WebView Native UI Engine native dependency, and how to pin it. — Thanks @imjlk!

## 0.19.9 — 2026-12-09

### Patch changes

- Updated dependencies: @mpgd/bridge@0.20.4, @mpgd/capacitor-game-services@0.9.13, @mpgd/game-runtime@0.10.8, @mpgd/game-services@0.37.1, @mpgd/platform@0.38.1, @mpgd/target-config@0.24.15

## 0.19.8 — 2026-11-23

### Changed

- [f2e085b8](https://github.com/imjlk/mpgd-kit/commit/f2e085b8d1a252da51ee705e1e98d3eb78281ac8) The `@capacitor/app` dependency moves from 8.1.1 to 8.1.2, which silences an iOS compiler warning in `getAppLanguage`. The peer ranges are unchanged (`@capacitor/core` ^8.5.1, the optional Firebase Messaging and Crashlytics plugins ^8.5.2); the adapter is now tested with Capacitor 8.6.2 and the Firebase plugins 8.6.0. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/bridge@0.20.3, @mpgd/capacitor-game-services@0.9.12, @mpgd/game-runtime@0.10.7, @mpgd/game-services@0.37.0, @mpgd/platform@0.38.0, @mpgd/target-config@0.24.14

## 0.19.7 — 2026-11-16

### Patch changes

- Updated dependencies: @mpgd/bridge@0.20.2, @mpgd/capacitor-game-services@0.9.11, @mpgd/game-runtime@0.10.6, @mpgd/game-services@0.36.2, @mpgd/platform@0.37.2, @mpgd/target-config@0.24.13

## 0.19.6 — 2026-11-13

### Patch changes

- Updated dependencies: @mpgd/bridge@0.20.1, @mpgd/capacitor-game-services@0.9.10, @mpgd/game-runtime@0.10.5, @mpgd/game-services@0.36.1, @mpgd/platform@0.37.1, @mpgd/target-config@0.24.12

## 0.19.5 — 2026-11-07

### Patch changes

- Updated dependencies: @mpgd/target-config@0.24.11

## 0.19.4 — 2026-11-02

### Added

- [20e57058](https://github.com/imjlk/mpgd-kit/commit/20e57058b2a309a4b97faecf985ef1fc6929d8a5) Platform analytics: `PlatformGateway.analytics`, an optional `PlatformAnalyticsSink` from the new `@mpgd/platform/analytics`, forwards a game's bounded logs to the host's own analytics, so a game no longer wires a platform SDK itself. A log is `{ logName, logType, params }` with `logType` `screen`, `event`, `click` or `impression`, a lowercase snake_case name of 2 to 64 characters, and at most 8 flat parameters (finite numbers, booleans, strings of up to 64 characters). `readPlatformAnalyticsLog` drops the whole log when any part is outside those bounds, or when a parameter name or value looks like an identifier or a score (an `id`, `key`, `token`, `email` or `score` part such as `room_id` or `user_id_hash`, `highscore`, `userid`; long hex or opaque tokens, e-mail addresses, URLs). Numbers must stay below 1e15 in magnitude and are not otherwise inspected, so a game must not send scores under another name. `log` resolves `true` once the host handed the log to its SDK and `false` when it was dropped; `getStatus()` reports `{ provider, state, logTypes }`. The sink never throws, and the first-party analytics pipeline stays the source of truth.
  
  `@mpgd/adapter-ait` sends the logs over two new host bridge methods (`analytics.getStatus` and `analytics.log` in `@mpgd/bridge`); the wrapper's host bridge re-validates each log and calls `Analytics` from `@apps-in-toss/web-framework`: `Analytics.screen` for screens and `Analytics.log` for the other types on Toss 5.208.0 or later. Older Toss apps fall back to `Analytics.click` and `Analytics.impression` and drop `event` logs, and `getStatus()` lists only the types the app sends. A host bridge from an earlier release reads as `unsupported`. The local SDK mock acts as a Toss app older than 5.208.0 and prints screen, click and impression logs to the developer console. The browser, Capacitor, Devvit and Verse8 adapters expose a sink that reports `unsupported` and drops every log (`createUnsupportedPlatformAnalyticsSink`). — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/bridge@0.20.0, @mpgd/capacitor-game-services@0.9.9, @mpgd/game-runtime@0.10.4, @mpgd/game-services@0.36.0, @mpgd/platform@0.37.0, @mpgd/target-config@0.24.10

## 0.19.3 — 2026-11-01

### Patch changes

- Updated dependencies: @mpgd/bridge@0.19.1, @mpgd/capacitor-game-services@0.9.8, @mpgd/game-runtime@0.10.3, @mpgd/game-services@0.35.0, @mpgd/platform@0.36.0, @mpgd/target-config@0.24.9

## 0.19.2 — 2026-11-01

### Fixed

- [aef7e004](https://github.com/imjlk/mpgd-kit/commit/aef7e004aeae912979ae34ba56d47efbf5a26578) The notifications code that maps a failure reads a thrown value defensively, with the `@mpgd/bridge` thrown-value helpers: the Apps in Toss, Capacitor, and Devvit game-side bridge providers, the Devvit backend client, the Apps in Toss lazy bridge client, the Capacitor provider's token read, and the Devvit server's enqueue delivery and Redis store. A thrown value whose getter, `toString`, or `Proxy` trap throws no longer escapes the catch block: a field whose read throws counts as missing, so a readable notifications code and retryable flag are kept, and unreadable text reads `a failure that cannot be read`. On Devvit, an enqueue that throws such a value answers `ambiguous` as any other thrown enqueue does. A thrown object that is not an `Error` but has a string `message` now reports that message, where it used to read `[object Object]` (the Devvit enqueue report and the Apps in Toss lazy-load failure). — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/bridge@0.19.0, @mpgd/capacitor-game-services@0.9.7, @mpgd/game-runtime@0.10.2, @mpgd/game-services@0.34.0, @mpgd/platform@0.35.1, @mpgd/target-config@0.24.8

## 0.19.1 — 2026-10-31

### Patch changes

- Updated dependencies: game-runtime@0.10.1, game-services@0.33.1, target-config@0.24.7

## 0.19.0 — 2026-10-30

### Added

- [cd6b9ceb](https://github.com/imjlk/mpgd-kit/commit/cd6b9ceb313bdd9b9db4a459587f8d073ba35596) `FinishTransactionInput` (and the `commerce.v2.finishTransaction` bridge payload) is now a union: `GrantedFinishTransactionInput`, the finish after a ledger grant (unchanged; `revoked` absent or false), or `RevokedFinishTransactionInput` (`revoked: true`, `isConsumable: true`, `ledgerEntryId` optional): finish a consumable the store revoked (refunded) while it was still unfinished, without any grant. The ledger entry names the reversed grant when there was one and is absent when nothing was granted. `CommerceProvider.acceptsRevokedFinish` gates it the way `acceptsFinishRetry` gates `retry`. A provider that reads `ledgerEntryId` narrows on `revoked` first. `createStoreCommerceProvider` declares the flag, forwards the revoked finish, and keeps the SDK's revoked consumables of the catalog in `getAvailablePurchases` (state `revoked`) only for a `StoreSdk` that declares `acceptsRevokedFinish`; `StoreSdkFinishTransactionInput` is the same union. A revoked finish sent to any other SDK answers `{ finished: false }` without calling it. The conformance vector format gains `profile.revokedFinish` and `finishCalls[].revoked` (with `ledgerEntryId` optional and an `unfinished` result), and the reference reconciler and fixture store implement the revoked finish. A bridge host on an earlier `@mpgd/platform` rejects the new shape, so update the host and the webview together. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/bridge@0.18.1, @mpgd/capacitor-game-services@0.9.6, @mpgd/game-runtime@0.10.0, @mpgd/game-services@0.33.0, @mpgd/platform@0.35.0, @mpgd/target-config@0.24.6

## 0.18.0 — 2026-10-29

### Added

- [b73b129d](https://github.com/imjlk/mpgd-kit/commit/b73b129d35097331dc6d8de0363191c9cf110dd2) The standard Capacitor commerce path carries store sheet facts. A `StoreSdk` that declares `purchasePresentation` reports `open`, `closed`, or `not-started` for a `requestPurchase` with a `presentationId`; only then does `createStoreCommerceProvider` offer `presentation`, answering every call with facts by idempotency key: `not-started` before the answer for a call that opened no sheet (a purchase gate or account binding refusal, an unavailable store, a throw), so the reconciler keeps a retryable refusal's key reusable, otherwise `open` and exactly one `closed` (from the SDK, after `purchasePresentationTimeoutMs`, or on dispose). A result, a pending purchase, or a purchase event never closes a sheet.
  
  `createCommerceProviderBridge` serves the facts through a new `subscribePresentation` (`mpgd.commerce.presentation.v1` envelopes), apart from the commerce channel. `createBridgeCommerceProvider` offers `presentation` only with `subscribePresentation`, renumbers the facts, and reports `not-started` for a request the bridge refused before its host ran. With facts, `gateway.commerce.presentation` turns on the game runtime's purchase coordination, and the gateway keeps a purchase's pause until the sheet's `closed` (`presentedPurchaseActivityTimeoutMs` as a safety net) instead of until a result event or two minutes. An SDK, provider, or bridge without the facts keeps the earlier behavior.
  
  `withTargetAvailability` relays a commerce source's presentation facts and reports `not-started` for a purchase it refuses before the source runs; before, a game runtime gate over such a source waited for a fact that never came.
  
  An SDK fact `unknown` (its native flow still runs and has observed nothing, for example after a call timeout) keeps the call waiting for the native verdict, bounded by the safety timeout, instead of ending it `not-started` or assuming a sheet. `createNativePurchasePresentation` is exported for the store plugins: the shared bookkeeping of their native `purchasePresentation` events and `presentation` answers. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/bridge@0.18.0, @mpgd/capacitor-game-services@0.9.5, @mpgd/game-runtime@0.9.0, @mpgd/game-services@0.32.0, @mpgd/platform@0.34.0, @mpgd/target-config@0.24.5

## 0.17.0 — 2026-10-28

### Added

- [ae7b0f77](https://github.com/imjlk/mpgd-kit/commit/ae7b0f77120c1eb73c92c0249c9048cafa8a9d4f) `FinishTransactionInput` (and the `commerce.v2.finishTransaction` bridge payload) takes an optional `retry`: the caller already asked to finish this purchase, in an earlier attempt or session. A store may then read a consumable missing from its unfinished list as the lost acknowledgement of that earlier finish; a first finish never carries it. `createStoreCommerceProvider` forwards it to `StoreSdk.finishTransaction`. A bridge host on an earlier `@mpgd/platform` rejects the unknown field, so update the host and the webview together. — Thanks @imjlk!
- [c0066ece](https://github.com/imjlk/mpgd-kit/commit/c0066eceb9b8a2d10d4cd311c7eb758883fdb3e0) `createStoreCommerceProvider` takes an optional `purchaseGate`, a sales switch for new purchases separate from the account binding. It is asked once per `requestPurchase` with `{ store, logicalId, storeSku, kind, source }`, after the product, availability, and kind checks and before `accountBinding`, and never by recovery, restore, finishing, events, `fetchProducts`, or `getAvailablePurchases`, so paid purchases keep reconciling while new sales are refused. A refusal never opens the store UI and answers `{ outcome: 'failed' }` with `ITEM_UNAVAILABLE` and `storeCode` `PURCHASES_PAUSED` (or the gate's own code); a gate that throws, answers something malformed, or does not answer within `purchaseGateTimeoutMs` (3 s; a late answer is ignored and never opens the store) refuses with `PURCHASE_GATE_FAILED`, retryable (a thrown `CommerceError` keeps its code unless it claims a launched or cancelled sheet: `OUTCOME_UNKNOWN`, `ALREADY_OWNED`, and `USER_CANCELLED` become `PURCHASE_GATE_FAILED`). A failed or missing account binding is now also answered as a `failed` result instead of a thrown error, so its `storeCode` survives the bridge (a thrown error crosses it without one); a lookup that throws anything but a `CommerceError` is `ACCOUNT_BINDING_REQUIRED` with `ACCOUNT_BINDING_LOOKUP_FAILED`, retryable, and launched or cancelled codes become that too. New exports: `StorePurchaseGate`, `StorePurchaseGateRequest`, `StorePurchaseGateDecision`, `purchasesPausedStoreCode`, `purchaseGateFailedStoreCode`, `accountBindingLookupFailedStoreCode`, `purchaseGateTimeoutMs`. A refused attempt is journaled as terminal `failed` by the reconciler, so a retry uses a new idempotency key (trusted `not-started` facts across the bridge are left to a later change). Capabilities are unchanged: a shop hides buy buttons from the same server flag it hands the gate. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/bridge@0.17.0, @mpgd/capacitor-game-services@0.9.4, @mpgd/game-runtime@0.8.10, @mpgd/game-services@0.31.0, @mpgd/platform@0.33.0, @mpgd/target-config@0.24.4

## 0.16.3 — 2026-10-27

### Patch changes

- Updated dependencies: @mpgd/game-runtime@0.8.9, @mpgd/game-services@0.30.5, @mpgd/target-config@0.24.3

## 0.16.2 — 2026-10-27

### Patch changes

- Updated dependencies: @mpgd/game-runtime@0.8.8, @mpgd/game-services@0.30.4, @mpgd/target-config@0.24.2

## 0.16.1 — 2026-10-27

### Patch changes

- Updated dependencies: @mpgd/game-runtime@0.8.7, @mpgd/game-services@0.30.3

## 0.16.0 — 2026-10-27

### Added

- [c46d915b](https://github.com/imjlk/mpgd-kit/commit/c46d915b9e5662840554f51138d569237496b0c8) Crash reporting for the Capacitor shells. `@mpgd/platform/crash-reporting` adds the `CrashReporter` port (`recordError`, which resolves whether the report reached the service, `log`, `setCollectionEnabled`, `getStatus`), redaction and stack-frame helpers, and `installCrashErrorCapture` for WebView `error` and `unhandledrejection` events; `PlatformGateway` gains an optional `crashReporter`. `@mpgd/adapter-capacitor` implements it on Firebase Crashlytics (`@capacitor-firebase/crashlytics` 8.x, a new optional peer reached by its registered plugin name, so games do not depend on the npm package): `createCapacitorPlatformGateway` exposes `crashReporter` and, when the shell has the plugin, reports uncaught errors and unhandled rejections as non-fatal (`crashReporting: false` opts out; `crashReporting: { requireConsent: true }` holds JavaScript reports until `setCollectionEnabled(true)`). The kit adds the target, build id, app version, and adapter as custom keys; reports may also carry the game-supplied context keys, breadcrumbs (`log`), exception messages, and stack frames (function, file path, line), all sanitized and redacted first. The kit never sets a player id or Crashlytics user id. The player's stored collection choice is applied to the native SDK again at every start and retried until the SDK takes it. `mpgd target init capacitor --providers crash-reporting` installs the plugin into the shell and the Crashlytics Gradle plugin 3.0.8 into a newly generated Android project, and refuses an existing Android project without that Gradle plugin, whose app would stop at startup. The native store-policy preflight fails a production build of a shell with the plugin when its platform's Firebase config file is missing or, on Android, the Gradle plugin is not applied. Games and shells that do not request the provider are unchanged. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/bridge@0.16.4, @mpgd/capacitor-game-services@0.9.3, @mpgd/game-runtime@0.8.6, @mpgd/game-services@0.30.2, @mpgd/platform@0.32.0, @mpgd/target-config@0.24.1

## 0.15.0 — 2026-10-26

### Minor changes

- [1d2d74e0](https://github.com/imjlk/mpgd-kit/commit/1d2d74e058e6fae18e7d5b4d1850b29a94c6165e) Optional review providers distinguish opaque native requests from explicit store-page navigation. Add an opt-in target integration, persisted visit/play/cooldown policy, AIT Review.request, Capawesome AppReview for explicitly selected mobile stores, and Microsoft/registered ONE store or Verse8 listing helpers. Unsupported hosts have no prompt or storage activity; no outcome claims that a review was displayed or submitted. Import review adapters by subpath so unused SDKs stay out of browser and inline bundles. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/bridge@0.16.3, @mpgd/capacitor-game-services@0.9.2, @mpgd/game-runtime@0.8.5, @mpgd/game-services@0.30.1, @mpgd/platform@0.31.0, @mpgd/target-config@0.24.0

## 0.14.0 — 2026-10-26

### Added

- [718801f9](https://github.com/imjlk/mpgd-kit/commit/718801f9b9544fc9be505dc5994cb81974bdea48) Restore Purchases now reaches restore sharing after a reinstall or on a new device. `GetAvailablePurchasesInput.restore?: boolean` (and `StoreSdkGetAvailablePurchasesInput.restore`, which `createStoreCommerceProvider` passes through) marks the player's explicit Restore Purchases read: a store whose recovery list hides owned non-consumables (Google Play's acknowledged items, StoreKit entitlements bound to another app account token) lists them too. The commerce reconciler's `restorePurchases()` makes that read (an event provider directly, a polled one through the pass it runs), so those purchases reach the backend as discovered purchases with `intent: 'restore'`; `start()`, `reconcile()`, and event passes keep the recovery read, so an acknowledged durable is not resent on every launch. Providers without such a filter ignore the field. The commerce bridge payload schema for `commerce.v2.getAvailablePurchases` accepts `restore`. A bridge host built before it rejects the field; the reconciler then reports the failed restore read (`failure` stage `available`) and still makes the recovery read, so Restore Purchases never finds less than before. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/bridge@0.16.2, @mpgd/capacitor-game-services@0.9.1, @mpgd/game-runtime@0.8.4, @mpgd/game-services@0.30.0, @mpgd/platform@0.30.0, @mpgd/target-config@0.23.10

## 0.13.0 — 2026-10-26

### Changed

- [6ce27613](https://github.com/imjlk/mpgd-kit/commit/6ce27613a430cde2cf13ffd7bac4e842f29cb296) AR1 behaviour changes for outside callers. The FCM provider now refuses routing data keys that start with `mpgd.` (`rejected`, reason `configuration`), which the Android advertising renderer uses. The Capacitor notifications provider leaves `mpgd.` keys out of an open's `data`. `CapacitorGameServicesPlugin` gains `getAdvertisingPushRenderer()`, so a hand-written mock of the interface needs it. — Thanks @imjlk!

### Added

- [6ce27613](https://github.com/imjlk/mpgd-kit/commit/6ce27613a430cde2cf13ffd7bac4e842f29cb296) Android advertising pushes rendered by the shell (AR1). `createCapacitorNotificationProvider` takes `advertisingRenderer`, and `readCapacitorAdvertisingPushRenderer` from `@mpgd/adapter-capacitor/notifications` reads it from `@mpgd/capacitor-game-services`. On Android, with a catalog that maps an advertising topic, the provider reads it once and registers `rendersAdvertising: true` when the shell's messaging service is the kit's renderer (announcing its registration once the read answers, so an app update reaches the backend at its first start; a read that fails or takes more than five seconds counts as no renderer), so the backend sends that installation advertising as a data message the shell shows with the opt-out action. An open from the renderer's opt-out action, which the messaging plugin reports as a `tap` with `mpgd.action` in its data, opens the topic's declared `optOutRoute`, and `mpgd.` keys never reach an open's `data`. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/bridge@0.16.1, @mpgd/capacitor-game-services@0.9.0, @mpgd/game-runtime@0.8.3, @mpgd/game-services@0.29.0, @mpgd/platform@0.29.0, @mpgd/target-config@0.23.9

## 0.12.5 — 2026-10-25

### Patch changes

- Updated dependencies: @mpgd/bridge@0.16.0, @mpgd/capacitor-game-services@0.8.4, @mpgd/game-runtime@0.8.2, @mpgd/game-services@0.28.1, @mpgd/platform@0.28.0, @mpgd/target-config@0.23.8

## 0.12.4 — 2026-10-24

### Patch changes

- Updated dependencies: game-runtime@0.8.1, game-services@0.28.0

## 0.12.3 — 2026-10-21

### Changed

- [b918119c](https://github.com/imjlk/mpgd-kit/commit/b918119c26437b13d6ca4a7e57a3104b81fe0687) `createNotificationProviderBridge` serves `notifications.v2.*` with `createNotificationsV2BridgeHandler` from `@mpgd/bridge/notifications`, the handler the Apps in Toss and Devvit bridges share. For errors thrown by `@mpgd/platform` and this package, codes, retryable flags, and events reaching the game are unchanged; some error messages are reworded. On the bridge itself, a `PlatformOperationError` whose code is not a notifications code now crosses as `NOTIFICATIONS_TEMPORARILY_UNAVAILABLE` with its retryable flag (the game-side provider already mapped it so), and a host code is named in the message only when it reads as one (`[A-Za-z0-9_.:-]{1,128}`). Failures are now also read by shape, so an error from another copy of `@mpgd/platform`, or a thrown object with a platform `code` and a boolean `retryable`, keeps its retryable flag, and its code too when that is a notifications code (any other code crosses as `NOTIFICATIONS_TEMPORARILY_UNAVAILABLE`). — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/bridge@0.15.0, @mpgd/capacitor-game-services@0.8.3, @mpgd/game-runtime@0.8.0, @mpgd/game-services@0.27.2, @mpgd/platform@0.27.2, @mpgd/target-config@0.23.7

## 0.12.2 — 2026-10-21

### Patch changes

- Updated dependencies: @mpgd/bridge@0.14.3, @mpgd/capacitor-game-services@0.8.2, @mpgd/game-runtime@0.7.6, @mpgd/game-services@0.27.1, @mpgd/platform@0.27.1, @mpgd/target-config@0.23.6

## 0.12.1 — 2026-10-21

### Fixed

- [c6438977](https://github.com/imjlk/mpgd-kit/commit/c6438977f3be174f4e351597366d935c37950b90) The Capacitor notifications provider no longer treats a swipe-dismiss as an open, waits for Android notification channels before `register()` returns a token, and refuses that token when a push-only Android shell cannot create the catalog channels. Android declares the same remote purposes as the standard FCM registry, including `advertising`, so a standard pairing is not `configuration-required`. A token that arrives while Android channel creation is failing is published once that setup recovers. An iOS local reminder is confirmed by its key, topic, time, route, and topic id, not only its id, and an add still missing after that wait does not fail the schedule or restore an evicted reminder. Android `listLocal` omits a stored row only when it is in the shade, so a Doze-deferred alarm stays cancellable, including when the shade read fails. A newer token wins when overlapping permission corrections would otherwise publish an older one. A settings change that the last permission read missed is corrected on the next token. iOS provisional or ephemeral authorization, when a shell reports it, stays promptable, and Android notifications turned off in settings read as blocked. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/bridge@0.14.2, @mpgd/capacitor-game-services@0.8.1, @mpgd/game-runtime@0.7.5, @mpgd/game-services@0.27.0, @mpgd/platform@0.27.0, @mpgd/target-config@0.23.5

## 0.12.0 — 2026-10-20

### Added

- [ce953b5b](https://github.com/imjlk/mpgd-kit/commit/ce953b5b319cf6358d3a1b7845022bcba811bf2d) `@mpgd/capacitor-game-services` adds `openNotificationSettings()`, which opens this app's notification settings: `Settings.ACTION_APP_NOTIFICATION_SETTINGS` on Android 8 and later (the app details screen on Android 7) and `UIApplication.openNotificationSettingsURLString` on iOS 16 and later (the app's settings page on iOS 15). It answers `{ opened }` as soon as the screen is launched.
  
  `@mpgd/adapter-capacitor/notifications` adds `openCapacitorNotificationSettings`, the opener to pass as the notifications provider's `openSettings`: with it the provider declares `permission.settings: true`. It throws when the screen did not open; a shell built with an older plugin rejects the call, and the provider then answers `unavailable`. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/bridge@0.14.1, @mpgd/capacitor-game-services@0.8.0, @mpgd/game-runtime@0.7.4, @mpgd/game-services@0.26.0, @mpgd/platform@0.26.0, @mpgd/target-config@0.23.4

## 0.11.1 — 2026-10-19

### Patch changes

- Updated dependencies: bridge@0.14.0, capacitor-game-services@0.7.3, game-runtime@0.7.3, game-services@0.25.1, platform@0.25.0, target-config@0.23.3

## 0.11.0 — 2026-10-19

### Added

- [b0fb0a5e](https://github.com/imjlk/mpgd-kit/commit/b0fb0a5efc861f0c8e17bf650acd1d00d50c23c7) Add the notifications v2 provider for Android and iOS as `@mpgd/adapter-capacitor/notifications`. `@capacitor-firebase/messaging` and `@capacitor/local-notifications` 8.x are optional peers that only this subpath loads, dynamically, and the provider fails closed for whichever the native shell lacks; a push-only shell whose catalog maps an advertising topic is `configuration-required`, because the opt-out action needs the local plugin. It reads the app-scope OS permission (OS `denied` reads `blocked`; `promptLimit` 2 on Android, 1 on iOS), registers FCM tokens (installation-id addresses are reserved), schedules inexact local reminders on per-purpose Android channels (at most 64 pending on iOS, keeping the nearest) without ever letting the plugin prompt, registers the advertising opt-out action, buffers opens until the first subscriber, and resolves `openSettings` once the player is back from the settings screen, or after a timeout.

  Register it with `createCapacitorNotificationServiceProvider` (or `createNotificationServiceProvider`): the gateway then exposes `notificationsV2` over its validated in-process bridge, pauses the game under the permission dialog and the settings screen, serves the v1 `notifications` adapter from the same provider, and reports the `notifications` capability block with `providerAvailability.pushNotifications` equal to its availability. A v1 `pushNotifications` provider cannot be registered next to a notifications v2 service. — Thanks @imjlk!

### Changed

- [b0fb0a5e](https://github.com/imjlk/mpgd-kit/commit/b0fb0a5efc861f0c8e17bf650acd1d00d50c23c7) `createCapacitorPlatformGateway` drops any `notifications` block the native base answer sends. The block now comes only from a registered notifications v2 service. — Thanks @imjlk!

### Patch changes

- Updated dependencies: bridge@0.13.2, capacitor-game-services@0.7.2, game-runtime@0.7.2, game-services@0.25.0, platform@0.24.0, target-config@0.23.2

## 0.10.1 — 2026-10-16

### Changed

- [d11a2f9b](https://github.com/imjlk/mpgd-kit/commit/d11a2f9b083c11ef9602f5afa4bfe74859089f9d) Align the compiler, typed script runner, lint, Evidence, graph, paths, and bundler toolchain on ttsc 0.32.1. Preserve runtime assertion checks and use the graph-specific native packages. — Thanks @imjlk!

### Patch changes

- Updated dependencies: bridge@0.13.1, capacitor-game-services@0.7.1, game-runtime@0.7.1, game-services@0.24.1, platform@0.23.1, target-config@0.23.1

## 0.10.0 — 2026-10-15

### Minor changes

- [0234f853](https://github.com/imjlk/mpgd-kit/commit/0234f853cffff19e181587cef79fd0465144ed61) Every target whose host builds or receives a share URL now checks
  `ShareIntent.deepLink` with one rule before the host sees the intent.
  
  - `@mpgd/platform/routes` adds `normalizeShareLink(deepLink)`, the share-link
    rule web sharing already followed. A root-relative link becomes the route
    `normalizeRootRelativeRoute` returns. An absolute link must spell out
    `https://` or `http://`, carry no credentials, and keep a path no client
    reads as another host. Anything else answers `undefined`.
  - `@mpgd/platform/routes` also adds `readShareIntent(intent)` and
    `withShareIntentCheck(sharing)`. The wrapper answers
    `{ status: 'unavailable' }` for an intent that is not an object, has no
    string `text`, or has a link the rule refuses, without calling the adapter.
    An accepted intent reaches the adapter with its link normalized. They stay
    out of the main entry, which headless consumers type-check without the
    `URL` global.
  - `@mpgd/platform/share-link-conformance` adds `runShareLinkConformance`. It
    shares every vector in `rootRelativeRouteVectors` and the new
    `shareLinkVectors` (`@mpgd/platform/route-vectors`), plus malformed intents,
    through an adapter's `share`. It checks the answers and the link the host
    was handed, and it throws one error that lists every failure. Each adapter
    that maps share links runs it, and the root
    `pnpm validate:share-link-conformance` fails for an adapter that defines a
    share without running it. WeChat is listed as exempt: its share card carries
    no link, and mini-game runtimes have no `URL` global.
  - The Capacitor and Devvit gateways wrap `sharing` with
    `withShareIntentCheck`. A link outside the contract, such as
    `mygame://invite`, `./daily`, or `/%2F%2Fevil.example/x`, now answers
    `unavailable` without reaching the native or server bridge, and the bridge
    receives the normalized link. Before, they passed every intent on as is.
    The common reader also requires a supported `kind` and string `title` and
    `text` before dispatching to these adapters.
  - Apps in Toss reads links that are not `intoss://<app>` links with
    `normalizeShareLink` before reducing them to their path. It now also refuses
    `https:/daily`, `https:evil.example/x`, and links with credentials, which it
    used to reduce to a path. — Thanks @imjlk!
- [0234f853](https://github.com/imjlk/mpgd-kit/commit/0234f853cffff19e181587cef79fd0465144ed61) Game links a native app opens are checked with the shared route rule before
  any router sees them.
  
  - `NativeOpenUrlEvent` gains an optional `route`: for a game link, the path,
    query, and fragment of its URL, normalized with `normalizeRootRelativeRoute`
    from `@mpgd/platform/routes`. The URL's host is not part of it
    (`mygame://level/3` gives `/3`). The `LifecycleAdapter.onGameUrlOpen` and
    `NativeOpenUrlEvent` docs say a router that builds its route from anything
    else in the URL, such as a custom-scheme host, must check it with
    `normalizeRootRelativeRoute`.
  - Query-only or fragment-only hierarchical links preserve a root route:
    `mygame://game?entry=daily` gives `/?entry=daily` and `mygame://game#top`
    gives `/#top`.
  - The Capacitor adapter discards a game link, cold or warm, whose path that
    rule refuses, such as `mygame://game//evil.example/x` or
    `https://game.example/%2F%2Fevil.example/x`. It also discards one with a
    control character or one that does not parse as a URL. A delivered game link
    carries its `route` (`/daily` for `mygame://game/daily`). A link with no path
    to check, such as `mygame://daily`, is delivered without one, and OAuth
    redirects are unchanged. — Thanks @imjlk!
- [3dc12fde](https://github.com/imjlk/mpgd-kit/commit/3dc12fde93056d225400d5d0a770a98c2fe2209b) BREAKING: Commerce v2, PR C4: the v1 commerce surface is removed from the
  Capacitor adapter.
  
  - Removed the v1 gateway `commerce` object (`getProducts`, `purchase`,
    `restore`, `getEntitlements`) and the four `commerce.getProducts`,
    `commerce.purchase`, `commerce.restore`, `commerce.getEntitlements` bridge
    methods, including their provider-registry routing, response validation, and
    external-activity hold. `createCommerceProviderBridge` no longer serves them
    through `toCommerceAdapter`: a v1 method answers `UNSUPPORTED_METHOD` (or goes
    to the `fallback` bridge). The `productType` parameter of
    `assertMethodReady` and the `NATIVE_PROVIDER_PRODUCT_UNKNOWN` and
    `NATIVE_PROVIDER_PRODUCT_TYPE_REQUIRED` errors are gone with the
    product-type routing.
  - `gateway.commerceV2` is renamed `gateway.commerce` and is the bridge commerce
    provider (`CommerceProvider`); the property is omitted when no commerce
    provider is registered.
  - `getCapabilities()` no longer reports `nativeIap` or `subscriptionIap`, and
    strips either key when a native shell still sends it. `commerce` is always
    present and fresh on every read: the registered provider's validated block,
    the degraded block (`temporarily-unavailable`) when its bounded read stalls or
    is invalid, or `createUnsupportedCommerceCapabilities()` without a provider
    (a missing or invalid native `commerce` answer is replaced).
  - `CapacitorServiceProvider.features` lists non-commerce features only
    (`PlatformProviderFeature` no longer contains `nativeIap` or
    `subscriptionIap`). A provider with `commerce` serves the six
    `commerce.v2.*` methods, may declare empty `features` and `methods`, and must
    still have a `subscribe` bridge. `createCommerceServiceProvider({ id,
    commerce })` drops its `features` input. `CapacitorProviderCapabilitySnapshot.commerce`
    is no longer optional.
  - Removed `CapacitorCommerceFeature` and `deriveCommerceFeatureStates`.
    `createDegradedCommerceCapabilities` stays.
  - Removed the deprecated `@mpgd/adapter-capacitor/app-store-server` subpath; use
    `createAppleSignedTransactionVerifier` from
    `@mpgd/game-services/app-store-server`. — Thanks @imjlk!

### Patch changes

- [d8486b02](https://github.com/imjlk/mpgd-kit/commit/d8486b0279dd6b1e6d83e4bef192e62413aa1636) Notifications v2, PR N3: transports without v2 answer every
  `notifications.v2.*` method with `NOTIFICATIONS_V2_UNAVAILABLE`, which is not
  retryable, instead of `UNSUPPORTED_METHOD`. No adapter serves notifications v2
  yet; P1–P3 add the providers.
  
  - `@mpgd/adapter-ait`: the host bridge and the sandbox bridge, in every build,
    answer the code without reaching the host's agreement API. The commerce v2
    provider over the bridge validates events with the commerce envelope and
    ignores notifications envelopes. The commerce event channel
    (`GamePlatformBridge.commerceV2`), `AitCommerceV2BridgeHandler`, and
    `CreateAitBridgeCommerceProviderInput.subscribe` keep the commerce envelope
    type (`BridgeCommerceEvent`) they had before `BridgeEvent` became a union.
  - `@mpgd/adapter-capacitor`: the gateway's request path answers the code for
    a method no registered provider serves, before it pauses the game or
    reaches the base plugin, and a provider cannot declare those methods. For
    the provider P2 adds, `notifications.v2.requestPermission` and
    `notifications.v2.openSettings` pause the game, and the registry passes
    `notifications.v2.*` through `assertMethodReady` as it does `commerce.v2.*`.
    A launched commerce v2 purchase ends its pause on commerce events only, and
    the gateway hands its commerce provider only the commerce envelopes of the
    provider's channel. The commerce v2 provider over the bridge reports an
    envelope that names no protocol as a purchase error, as the Apps in Toss
    provider does, instead of dropping it. `CommerceProviderBridge.subscribe` and
    `CreateBridgeCommerceProviderInput.subscribe` keep the commerce envelope
    type (`BridgeCommerceEvent`) they had before `BridgeEvent` became a union.
  - `@mpgd/adapter-devvit`: the sandbox bridge answers the code.
  - `@mpgd/cli` and `@mpgd/create-game`: the generated Devvit server bridge
    answers the code, and the Apps in Toss sandbox gateway says so. — Thanks @imjlk!
- Updated dependencies: bridge@0.13.0, capacitor-game-services@0.7.0, game-runtime@0.7.0, game-services@0.24.0, platform@0.23.0, target-config@0.23.0

## 0.9.3 — 2026-10-12

### Patch changes

- Updated dependencies: game-runtime@0.6.6, game-services@0.23.0

## 0.9.2 — 2026-10-12

### Patch changes

- Updated dependencies: bridge@0.12.3, capacitor-game-services@0.6.5, game-runtime@0.6.5, game-services@0.22.0, platform@0.22.0, target-config@0.22.1

## 0.9.1 — 2026-10-12

### Patch changes

- Updated dependencies: bridge@0.12.2, capacitor-game-services@0.6.4, game-runtime@0.6.4, game-services@0.21.1, platform@0.21.0, target-config@0.22.0

## 0.9.0 — 2026-10-12

### Minor changes

- [b9520179](https://github.com/imjlk/mpgd-kit/commit/b952017944bc6f1978fb922be405d148bf3175c0) Commerce v2, PR B1: the `StoreSdk` provider and registry wiring in
  `@mpgd/adapter-capacitor`, and the transitional `commerceV2` gateway field in
  `@mpgd/platform`.
  
  `@mpgd/adapter-capacitor` adds `StoreSdk`, the in-process surface a store
  plugin exposes (`fetchProducts`, `requestPurchase`, `getAvailablePurchases`,
  optional `finishTransaction`, `restorePurchases`, and `getAvailability`,
  `addListener`, and a static `capabilities` declaration), with its event,
  product, purchase, and error types, `defaultStoreSdkErrorCodeMap`, and
  `normalizeStoreSdkError`. `createStoreCommerceProvider({ sdk, products,
  evidenceSchema, evidencePayload?, accountBinding?, capabilities?, authority,
  mapError? })` returns a `CommerceProvider` from `@mpgd/platform/commerce` that
  maps logical ids to store SKUs, fails closed before the store UI opens, builds
  purchases with the store token and evidence envelope, buffers events until the
  first subscriber, composes fresh capabilities on every read, validates every
  SDK answer, and normalizes every SDK failure into a `CommerceError` with the
  store code kept; it never grants and never sets `settlement`. The provider
  registry accepts a `CapacitorServiceProvider` with a `commerce` field
  (`createCommerceServiceProvider` builds one): the six `commerce.v2.*` bridge
  methods are served through `createCommerceProviderBridge` with the A2 payload
  and result asserts and the `{ protocol: 'mpgd.commerce.v2', sequence, event }`
  event envelope, the four v1 `commerce.*` methods through `toCommerceAdapter`,
  and a provider may not declare both. `createCapacitorPlatformGateway` exposes
  the registered provider as `gateway.commerceV2` (through the validated bridge
  path, with `createBridgeCommerceProvider`) and adds the `commerce` capability
  block from which `nativeIap` and `subscriptionIap` are derived. The
  conformance test runs every store vector against a fake `StoreSdk` directly
  and through the gateway bridge path. Without a v2 provider nothing changes.
  
  Two provider rules follow the RFC "Errors" section: a store failure that
  normalizes to `OUTCOME_UNKNOWN` or `ALREADY_OWNED` answers `launched` (the
  attempt stays recoverable; `recoverableErrorCodes`) and such `purchaseError`
  events are not forwarded, and a `lifecycle.restore` override without
  `sdk.restorePurchases` is rejected at construction. The gateway reads the
  commerce block through the registry's bounded `getCapabilitySnapshot()` (a
  stalled or invalid provider yields `createDegradedCommerceCapabilities()`
  instead of a rejected read) and keeps a `launched` purchase's external
  activity open until the product's event, `launchedPurchaseActivityTimeoutMs`,
  or dispose.
  
  `@mpgd/platform` adds the optional `PlatformGateway.commerceV2?:
  CommerceProvider` field, transitional until C4 removes the v1 adapter. The
  client contract types (`StoreProduct`, `StorePurchase`, `CommerceProvider`,
  and the rest of the RFC "Client contract") now live in the typia-free
  `commerce-contract` module and are re-exported unchanged by
  `@mpgd/platform/commerce`; validators and the committed JSON Schemas are
  identical. — Thanks @imjlk!

### Patch changes

- Updated dependencies: bridge@0.12.1, capacitor-game-services@0.6.3, game-runtime@0.6.3, game-services@0.21.0, platform@0.20.0, target-config@0.21.3

## 0.8.0 — 2026-10-11

### Minor changes

- [b0b6e5a8](https://github.com/imjlk/mpgd-kit/commit/b0b6e5a8573cd251646600a646fa8ca2ec81292e) Commerce v2, PR A4: bridge methods and event envelope, `app-store-server`
  moved to `@mpgd/game-services`, one Google Play token key helper.
  
  `@mpgd/bridge` adds the six commerce v2 methods to `BridgeMethod`
  (`commerce.v2.getCapabilities`, `commerce.v2.fetchProducts`,
  `commerce.v2.requestPurchase`, `commerce.v2.getAvailablePurchases`,
  `commerce.v2.finishTransaction`, `commerce.v2.restorePurchases`), exported as
  `bridgeCommerceV2Methods` and kept equal to `commerceBridgeMethods` from
  `@mpgd/platform/commerce`, which is now a dependency. The event side exports
  `BridgeEvent` (the `{ protocol: 'mpgd.commerce.v2', sequence, event }`
  envelope), `assertBridgeEvent`, `BridgeEventListener`, `BridgeEventSource`
  (`subscribe(listener): () => void`), and `bridgeEventProtocol`. The
  `COMMERCE_V2_UNAVAILABLE` bridge error (`commerceV2UnavailableBridgeErrorCode`,
  `createCommerceV2UnavailableBridgeError`, `isBridgeCommerceV2Method`) is the
  non-retryable answer of a transport without a v2 provider; the Cloudflare
  Pages host stub returns it for every v2 method. The v1 `commerce.*` methods
  are unchanged.
  
  `@mpgd/game-services` adds the `./app-store-server` subpath with
  `createAppleSignedTransactionVerifier` and
  `CreateAppleSignedTransactionVerifierOptions`, moved from
  `@mpgd/adapter-capacitor`, together with the optional
  `@apple/app-store-server-library` (`^3.1.0`) peer dependency.
  `createGooglePlayTokenTransactionId` in `./google-play-purchase` is now a
  deprecated alias of `createGooglePlayTokenPurchaseKey` from
  `@mpgd/platform/commerce` (same key, same `TypeError` for an invalid token);
  import the platform helper instead. The alias is removed in the next major
  version.
  
  `@mpgd/adapter-capacitor` deprecates the `./app-store-server` subpath: it
  re-exports `createAppleSignedTransactionVerifier` and its options type from
  `@mpgd/game-services/app-store-server` for one release and no longer peers on
  `@apple/app-store-server-library`; install the Apple library next to
  `@mpgd/game-services`. `NativeBridge` gains an optional
  `subscribe(listener: (event: BridgeEvent) => void): () => void` so a B-phase
  store provider can deliver commerce v2 events; the gateway works without it.
  `createCapacitorProviderRegistry` rejects a provider that declares a commerce
  v2 method, since v2 providers are registered through their own surface.
  
  `@mpgd/capacitor-play-billing` computes the token transaction ID with
  `createGooglePlayTokenPurchaseKey` from `@mpgd/platform/commerce` and keeps
  `createGooglePlayTokenTransactionId` as a deprecated alias of that helper.
  
  `@mpgd/adapter-devvit` and `@mpgd/adapter-ait` sandbox bridges answer
  `COMMERCE_V2_UNAVAILABLE` for commerce v2 methods instead of
  `UNSUPPORTED_METHOD`. `@mpgd/adapter-browser` only gains a test that the
  Microsoft Store native bridge ignores commerce v2 envelopes. — Thanks @imjlk!

### Patch changes

- Updated dependencies: bridge@0.12.0, capacitor-game-services@0.6.2, game-runtime@0.6.2, game-services@0.20.0, platform@0.19.0, target-config@0.21.2

## 0.7.5 — 2026-10-11

### Patch changes

- [e14ba051](https://github.com/imjlk/mpgd-kit/commit/e14ba0514288111447a5272e052682e1aae8f06a) Harden the built-in Apps in Toss purchase flow with recovery rules proven by a
  production game. Purchase verifiers now receive the game's own purchase key as
  `clientIdempotencyKey` on every path that can link an order to it, including
  restore after a reload. A new checkout is no longer opened while a paid order
  for the same product is still ungranted, only one checkout runs at a time
  (restore waits its turn with a retryable code), and a `PRODUCT_NOT_GRANTED_BY_PARTNER`
  error triggers one direct re-check of that order. Restore returns
  `settledPurchases` and reports failures as coded errors instead of an empty
  success; `getEntitlements` likewise rejects when the configured authority read
  fails. Catalog and purchase outcomes carry stable diagnostic codes
  (`aitIapDiagnosticCodes`). Add `aitBrowserOrigins()` and `isAitBrowserOrigin()`
  (`@mpgd/adapter-ait/origins`) for exact CORS allowlists. `@mpgd/platform` adds
  the optional `CommerceDiagnostic` type, `diagnostic` fields on purchase and
  restore results, and `idempotencyKey` on `PurchaseSettlement`.
  `@mpgd/adapter-capacitor` validates the new `diagnostic` and settlement
  `idempotencyKey` fields in native provider responses. — Thanks @imjlk!
- Updated dependencies: game-runtime@0.6.1, game-services@0.19.1, platform@0.18.0, target-config@0.21.1

## 0.7.4 — 2026-10-10

### Patch changes

- Updated dependencies: game-runtime@0.6.0, target-config@0.21.0

## 0.7.3 — 2026-10-10

### Patch changes

- Updated dependencies: target-config@0.20.0

## 0.7.2 — 2026-10-09

### Patch changes

- Updated dependencies: game-runtime@0.5.0, game-services@0.19.0, platform@0.17.0, target-config@0.19.0

## 0.7.1 — 2026-10-09

### Patch changes

- Updated dependencies: game-runtime@0.4.0, game-services@0.18.1, platform@0.16.0, target-config@0.18.0

## 0.7.0 — 2026-10-09

### Added

- [f3133fdf](https://github.com/imjlk/mpgd-kit/commit/f3133fdf5a628cae49296ed66072cd8c4e18c9e2) Expose the AdMob rewarded provider's versioned advertising surface through the Capacitor gateway. Keep native reward eligibility separate from physical closure, retain terminal observers after caller timeout, preserve original SSV operation bindings, and distinguish pre-display load failure from uncertain open UI. — Thanks @imjlk!

### Patch changes

- Updated dependencies: bridge@0.11.0, capacitor-game-services@0.6.1, game-runtime@0.3.0, game-services@0.18.0, platform@0.15.0, target-config@0.17.1

## 0.6.2 — 2026-10-04

### Patch changes

- Updated dependencies: game-services@0.17.2

## 0.6.1 — 2026-10-04

### Patch changes

- Updated dependencies: game-services@0.17.1

## 0.6.0 — 2026-09-28

### Minor changes

- [3f36bc6b](https://github.com/imjlk/mpgd-kit/commit/3f36bc6b5269908681405de6567d63fadadd9653) Add an opt-in AdMob rewarded-ad provider with explicit UMP consent and per-operation server-side verification binding. Route provisional SDK reward evidence to the authoritative game-services claim without setting the platform grant flag. — Thanks @imjlk!
- [bdc67369](https://github.com/imjlk/mpgd-kit/commit/bdc6736975133c809585c31f2578f24bb0a6cba3) Add an opt-in server-only App Store signed transaction verifier backed by Apple's official library. Keep one-time purchase signatures and certificate checks outside the client gateway. — Thanks @imjlk!
- [9c3b6cc0](https://github.com/imjlk/mpgd-kit/commit/9c3b6cc0656ac7b2722cc658b585e6775e9b20b6) Add an opt-in durable monetization operation journal and explicit pending purchase and rewarded-ad outcomes, so games can reconcile server grants and provider finalization without replaying purchase or ad UI. — Thanks @imjlk!

### Patch changes

- Updated dependencies: game-services@0.17.0, platform@0.14.0, target-config@0.17.0

## 0.5.0 — 2026-09-25

### Minor changes

- [bd7d0125](https://github.com/imjlk/mpgd-kit/commit/bd7d0125fc8201e17f92988c4ad177563e004175) Connect Capacitor app state, Android back navigation, and classified cold/warm
  URL entry to the platform lifecycle contract. Keep OAuth redirects separate
  from game links, own and dispose only registered listeners, and hold game
  execution while optional external provider UI is still active. Include the
  App plugin in generated native projects. — Thanks @imjlk!
- [f6e47baa](https://github.com/imjlk/mpgd-kit/commit/f6e47baa9c84aee3b3ea67bdba192bbeae2ba4af) Add optional Capacitor provider composition with per-method bridge validation and
  fail-closed readiness reporting. Distinguish uninstalled, unconfigured,
  action-required, transient, and available features without changing existing
  purchase result states. Expose subscription and native/remote leaderboard
  availability separately while preserving legacy target configuration defaults.
  Fix the base plugin's ESM-relative export so the published tarball can be
  imported by Node-based consumers and native build tooling.
  Keep generated starter target-availability checks aligned with the new readiness states. — Thanks @imjlk!
- [7a27b7f8](https://github.com/imjlk/mpgd-kit/commit/7a27b7f8b033ca987eefe859a702d0c08eba0800) Expose an optional Capacitor viewport state and change subscription with
  separate safe-area, system-bar, keyboard, and named occupied-surface geometry.
  Resolve one usable CSS-pixel rectangle without double-counting overlapping
  native or CSS insets, and convert provider-owned physical-pixel surfaces at
  the adapter boundary.
  Align newly scaffolded games with the SystemBars CSS safe-area fallback. — Thanks @imjlk!
- [f23df41f](https://github.com/imjlk/mpgd-kit/commit/f23df41fd114b81096450a579f9a2aaead12bd09) Add a scoped Capacitor native JSON HTTP transport for HTTPS GET and POST
  requests, including explicit origin selection, redirect blocking, bounded
  timeouts and JS-side size checks, and public Game Services runtime composition. — Thanks @imjlk!
- [b7ffbf9d](https://github.com/imjlk/mpgd-kit/commit/b7ffbf9d8baedbae894063e89a07509fc96dfd46) Add a separate fail-closed credential storage contract to the Capacitor base
  bridge. Android uses a Keystore-held AES-GCM key with no-backup ciphertext
  files, and iOS uses device-only
  Keychain items; neither falls back to ordinary game JSON storage. — Thanks @imjlk!

### Patch changes

- Updated dependencies: bridge@0.10.0, capacitor-game-services@0.6.0, game-services@0.16.0, platform@0.13.0, target-config@0.16.0

## 0.4.12 — 2026-09-24

### Patch changes

- [52026ee](https://github.com/imjlk/mpgd-kit/commit/52026eed535a6414a53f88fa8f5db496beac3e68) Use the host's Capacitor core as a peer dependency throughout the native plugin and adapter, and include it in generated game dependencies. Allow compatible Capacitor 8 Swift Package Manager versions instead of pinning the native plugin to 8.5.1. The reference mobile shell now resolves Capacitor 8.5.2 consistently across npm, Android, and iOS. — Thanks @imjlk!
- [a3c5b76](https://github.com/imjlk/mpgd-kit/commit/a3c5b763ddcc5aef76bd98d9080c33f26390a2ff) Stop returning demo purchase, ad reward, interstitial, and leaderboard successes from the reference native plugin when no real provider is installed. Report those capabilities as unavailable on Android and iOS, reject their operations with stable non-retryable codes, and preserve bridge error codes and retry hints in the Capacitor adapter. — Thanks @imjlk!
- Updated dependencies: capacitor-game-services@0.5.4, platform@0.12.2

## 0.4.11 — 2026-09-23

### Changed

- [c25bfb5](https://github.com/imjlk/mpgd-kit/commit/c25bfb52149c10ab9a5ab47fd8a58a960774d232) Build and validate published package metadata with ttsc 0.30.4, and generate Phaser games and target wrappers with the same toolchain. Preserve authored source siblings in the ttsx runner and verify graph presets against the current request and response contracts.
  
  Pin the monorepo runtime source root so cross-project imports keep emitted files inside the ttsx cache. Generated workspace games use the common game/kit root instead of inheriting the kit's narrower source root. — Thanks @imjlk!

### Patch changes

- Updated dependencies: bridge@0.9.1, capacitor-game-services@0.5.3, platform@0.12.1

## 0.4.10 — 2026-09-03

### Patch changes

- Updated dependencies: capacitor-game-services@0.5.2

## 0.4.9 — 2026-09-02

### Patch changes

- Updated dependencies: platform@0.12.0

## 0.4.8 — 2026-08-29

### Patch changes

- Updated dependencies: platform@0.11.0

## 0.4.7 — 2026-08-26

### Patch changes

- Updated dependencies: bridge@0.9.0, capacitor-game-services@0.5.1, platform@0.10.0

## 0.4.6 — 2026-08-12

### Patch changes

- Updated dependencies: bridge@0.8.0, capacitor-game-services@0.5.0, platform@0.9.0

## 0.4.5 — 2026-07-23

### Patch changes

- Updated dependencies: bridge@0.7.0, capacitor-game-services@0.4.3, platform@0.8.0

## 0.4.4 — 2026-07-17

### Fixed

- [204fe80](https://github.com/imjlk/mpgd-kit/commit/204fe807cdc476bb8555693433c636c8fa6b06ea) Add reusable local and remote storage conformance checks, injectable browser
  storage, and fail-closed persistence behavior across browser, native bridge,
  Apps in Toss, Devvit, and Verse8 targets. Generated Devvit servers now reject
  identity, provider, serialization, and quota failures without switching to a
  browser fallback store. Bridge-backed targets preserve top-level JSON `null`
  without confusing it with a missing key. Capacitor's shipped Android and iOS bridges now persist
  bounded JSON values through native local storage and run native conformance
  tests in CI. — Thanks @imjlk!
- [e3fb909](https://github.com/imjlk/mpgd-kit/commit/e3fb90993fa5b33fdbd293413903d77f52686c08) Add a provider-neutral PlatformGateway capability conformance runner, keep target-configured capability reads live, and isolate bridge-owned capability snapshots before exposing them to callers. — Thanks @imjlk!

### Patch changes

- Updated dependencies: bridge@0.6.1, capacitor-game-services@0.4.2, platform@0.7.0

## 0.4.3 — 2026-07-15

### Patch changes

- Updated dependencies: platform@0.6.0

## 0.4.2 — 2026-07-14

### Changed

- [5230c6b](https://github.com/imjlk/mpgd-kit/commit/5230c6b4f49cdd38b4cde2449a7dc7751f9dacff) Update published package metadata and generated Phaser starters to the current ttsc, TypeScript, and typia toolchain releases. — Thanks @imjlk!

### Patch changes

- Updated dependencies: bridge@0.6.0, capacitor-game-services@0.4.1, platform@0.5.1

## 0.4.1 — 2026-07-13

### Patch changes

- Updated dependencies: platform@0.5.0

## 0.4.0 — 2026-07-11

### Added

- [ecd7a9c](https://github.com/imjlk/mpgd-kit/commit/ecd7a9c6dc79f585d767518b060baffb792ec112) Add shared identity-session, launch/presentation, share, inbound-link, and notification-subscription contracts with safe browser, Apps in Toss, Capacitor, and Devvit adapter behavior. — Thanks @imjlk!

### Patch changes

- Updated dependencies: bridge@0.5.0, capacitor-game-services@0.4.0, platform@0.4.0

## 0.3.3 — 2026-07-08

### Patch changes

- Updated dependencies: bridge@0.4.0, capacitor-game-services@0.3.3

## 0.3.2 — 2026-07-06

### Patch changes

- Bumped due to fixed dependency group policy
- Updated dependencies: bridge@0.3.2, capacitor-game-services@0.3.2, platform@0.3.2

## 0.3.1 — 2026-07-06

### Patch changes

- Bumped due to fixed dependency group policy
- Updated dependencies: bridge@0.3.1, capacitor-game-services@0.3.1, platform@0.3.1

## 0.3.0 — 2026-07-06

### Minor changes

- Bumped due to fixed dependency group policy

### Patch changes

- Updated dependencies: bridge@0.3.0, capacitor-game-services@0.3.0, platform@0.3.0

## 0.2.0 — 2026-07-06

### Patch changes

- Updated dependencies: bridge@0.2.0, capacitor-game-services@0.2.0, platform@0.2.0

## 0.1.0 — 2026-07-04

### Changed

- [0863a9a](https://github.com/imjlk/mpgd-kit/commit/0863a9a6b6cd7e457d8d39c1cde6ae38077edc65) Prepare npm package publishing by building runtime JavaScript and declaration files into `dist/`, exposing package entrypoints from `dist`, and adding pack smoke validation before release automation. — Thanks imjlk!
- [e882f8e](https://github.com/imjlk/mpgd-kit/commit/e882f8e8a9594274bef4062e71c3d303fa496653) Reduce the public package surface around platform, bridge, catalog, analytics, and game-services packages. Move backend ledger modules, demo game primitives, save/economy/anti-cheat helpers, and release-manifest tooling behind private workspace boundaries while keeping game-services analytics events wired through purchase, rewarded ad, and leaderboard flows. — Thanks imjlk!
- [c1bf605](https://github.com/imjlk/mpgd-kit/commit/c1bf605064901abe3d3fa02c68e541d25ded14d2) Prepare the repository for public visibility with MIT licensing, package metadata, community files, issue templates, and automated public-readiness validation. — Thanks imjlk!

### Added

- [851a3f1](https://github.com/imjlk/mpgd-kit/commit/851a3f194898bb66863cd06dd2732d6d39e4c88a) Bootstrap the initial `mpgd-kit` monorepo with Phaser, platform contracts, adapters, validation tools, target build orchestration, Capacitor native plugin mocks, Apps in Toss artifacts, and idempotent backend ledger flows. — Thanks imjlk!

### Patch changes

- Updated dependencies: bridge@0.1.0, capacitor-game-services@0.1.0, platform@0.1.0

