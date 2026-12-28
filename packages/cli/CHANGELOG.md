# @mpgd/cli

## 0.82.0 — 2026-12-28

### Added

- [36cf53e7](https://github.com/imjlk/mpgd-kit/commit/36cf53e7bce77f7b9a828d51125f37c3391fd26a) An Android game can show another launcher name in some languages. Declare each name in `mpgd.targets.json` as `metadata.localizedDisplayNames` of the android target, keyed by locale (`{ "ja": "...", "pt-BR": "..." }`), and put the same text in the folder Android uses for that language (`res/values-ja`; `res/values-pt-rBR` or `res/values-b+pt+BR`). Until now a production Android build refused every label that differed by language. It still refuses a language name that is not declared, one that differs from its declaration, a declared one that the project does not contain, and a Gradle language filter that could drop one; adding a native shell checks the same. A game that declares nothing builds as before. iOS has no names by language yet, and a production iOS build rejects the setting on the ios target. — Thanks @imjlk!

## 0.81.0 — 2026-12-25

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

### Changed

- [31dbd6c5](https://github.com/imjlk/mpgd-kit/commit/31dbd6c5e14978b04b3fc3beaec89183654e8315) The Phaser game template now pins `phaser` 4.3.0 (from 4.2.1). In WebGL, shapes and `Graphics` are drawn with signed distance fields, so circles, rounded rectangles and stroke joins look smoother and slightly different. A camera's follow `lerp` no longer depends on the frame rate, the Loader waits before it retries a file and tries up to five times, and Matter bodies with `restitution` bounce for longer. Phaser's type declarations now pass without `skipLibCheck`. The engine is larger: its minified build grows from 1.38 MB to 1.56 MB, about 56 KB more after gzip. Existing games keep their own pin: read the breaking changes in Phaser's 4.3.0 release notes before moving it. — Thanks @imjlk!
- [0dc0abe5](https://github.com/imjlk/mpgd-kit/commit/0dc0abe5880fd741545a721ef1075928b3b49e99) Refresh the CLI's runtime dependencies: `vite` 8.4.4 → 8.4.5, `@aws-sdk/client-s3` 3.1193.0 → 3.1196.0 and `entities` 8.1.0 → 9.0.0, which decodes HTML attributes the same way. Games created from the Phaser and lite starters now pin Vite 8.4.5 in the game root, the Apps in Toss host and the Cloudflare Pages host, and `wrangler` `^4.177.0` with `@cloudflare/workers-types` `^5.20261217.1` in the game root and the Cloudflare Pages target. Devvit hosts keep Vite 7. The native deploy workflow that `mpgd deploy workflow init` writes now installs pnpm 11.29.1, a security release, when the repository root `package.json` does not pin pnpm. — Thanks @imjlk!
- [84d36c07](https://github.com/imjlk/mpgd-kit/commit/84d36c0723c36979bec342f8c067d5c3e42890a4) Align the tested Apps in Toss WebView SDK and CLI baseline on 3.13.0 in the adapter, generated AIT hosts and lite/Phaser starters. SDK 3.13.0 adds gyroscope and gravity events, a code scanner and screen brightness, none of which the adapter uses, and groups the ad functions under `Ads`. The adapter keeps calling `loadFullScreenAd`, `showFullScreenAd` and `TossAds`, which the SDK now marks as deprecated but still ships unchanged, so its peer range still admits SDK versions without `Ads`. Existing games upgrade their game and wrapper pins together; Kit upgrades do not silently replace an uploaded game bundle. — Thanks @imjlk!
- [3b1ad1a7](https://github.com/imjlk/mpgd-kit/commit/3b1ad1a7261a601144400afd94835d30b5dcb40a) Generated games and `mpgd kit migrate-tools` now pin `ttsc` and the `@ttsc/*` packages to 0.41.2 (from 0.39.3) and TypeScript to 7.1.2 (from 7.0.2), and the CLI's runtime `typia` dependency moves to 15.7.0. ttsc 0.41 accepts only TypeScript 7.1 or later, so a game moves both together. ttsc still builds its plugins with Go 1.27 or later and bundles Go 1.27.5. An existing Capacitor shell keeps the exact TypeScript 7.x it pins; a new shell gets 7.1.2.
  
  A game that uses `@ttsc/paths`, `@ttsc/lint` and typia in one project must add `--noCheck false` to its `ttsc` and `ttsx` commands before it moves; `mpgd kit migrate-tools` says so when it finds the three. From ttsc 0.39.4, that combination turns validators for types imported through a path alias into ones that accept every value, without an error. Generated games do not use the three together. See [the toolchain notes](https://github.com/imjlk/mpgd-kit/blob/main/docs/TTSC_TOOLCHAIN.md#keep-the-type-check-in-every-emitting-command). — Thanks @imjlk!
- [f7e26067](https://github.com/imjlk/mpgd-kit/commit/f7e260670049d61857d60b4bf1dc22779c736d5b) The Phaser game template's Devvit target now pins `@devvit/web`, `@devvit/start`, and the `devvit` CLI to 0.15.9, the current stable Devvit release; Vite stays at 7.3.8. The template's `pnpm-workspace.yaml` moves its Devvit `packageExtensions` keys and versions to 0.15.9: an audit of the 0.15.9 packages found the same undeclared imports as in 0.15.7. — Thanks @imjlk!

### Security

- [dc591e39](https://github.com/imjlk/mpgd-kit/commit/dc591e391c0abc1c859ffa89e622b14b7517b34f) New games start on Capacitor 9.2.1 (from 9.1.1), which fixes a critical flaw in the native bridge ([GHSA-7h4g-wwcm-g79w](https://github.com/ionic-team/capacitor/security/advisories/GHSA-7h4g-wwcm-g79w)): on iOS, a frame embedded in the app could call its native plugins and run script at the app's origin. The game template pins `@capacitor/core` 9.2.1 and `@capacitor/app` 9.0.3, so `mpgd target init capacitor` generates the shell at 9.2.1.
  
  An existing game keeps the Capacitor version it pins, so it has to move by itself: to 9.2.0 or later on Capacitor 9, and on Capacitor 8 to 8.7.0 or later (8.3.9 or later on 8.3). The fix is native code and needs a new store build. See "Security floor for both majors" in `docs/CAPACITOR_9_MIGRATION.md`.
  
  `--providers notifications` now adds `@capacitor/local-notifications` 9.0.1 on Capacitor 9 and 8.3.2 on Capacitor 8 (from 9.0.0 and 8.3.1) when the game does not list it yet. These releases wake an Android device for a scheduled notification, where the earlier ones held it until the device woke for another reason. When a game mixes AdMob and Capacitor majors, the initializer now names `@capacitor-community/admob` 9.1.2 as the version to pin for Capacitor 9. — Thanks @imjlk!
- [0dc0abe5](https://github.com/imjlk/mpgd-kit/commit/0dc0abe5880fd741545a721ef1075928b3b49e99) The CLI no longer installs `parse5`, `postcss` and `postcss-value-parser`. No published CLI file imports them; they serve a Devvit check that runs only in the kit repository. Games that install the CLI therefore no longer receive `parse5` 7.3.0, which has a high-severity denial-of-service advisory (GHSA-wp8c-jm64-5g84). — Thanks @imjlk!
- [527b5675](https://github.com/imjlk/mpgd-kit/commit/527b56758e268e3bddfcf667e94b9342fcbd519b) `mpgd target shell doctor`, `mpgd target build android` and `mpgd target build ios` warn about a shell that ships a Capacitor release with a known security flaw, and name the release to move to. The first entry is [GHSA-7h4g-wwcm-g79w](https://github.com/ionic-team/capacitor/security/advisories/GHSA-7h4g-wwcm-g79w), fixed in 9.2.0 and 8.7.0. `pnpm audit` does not report it, because the advisory is published in Capacitor's own repository only.
  
  The check reads the installed `@capacitor/android` or `@capacitor/ios`, and the exact version the shell's `package.json` lists, which pnpm installs before the build when it differs. It is a warning: production builds go on, and the doctor's exit status does not change. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/adapter-ait@0.24.0, @mpgd/adapter-browser@0.13.0, @mpgd/adapter-capacitor@0.25.0, @mpgd/adapter-devvit@0.15.12, @mpgd/adapter-verse8@0.7.32, @mpgd/analytics@0.6.5, @mpgd/bridge@0.21.0, @mpgd/capacitor-play-billing@0.7.8, @mpgd/capacitor-storekit@0.8.8, @mpgd/catalog@0.15.11, @mpgd/game-runtime@0.10.13, @mpgd/game-services@0.39.1, @mpgd/i18n@0.6.40, @mpgd/platform@0.42.0, @mpgd/target-config@0.24.20

## 0.80.2 — 2026-12-21

### Patch changes

- Updated dependencies: @mpgd/adapter-ait@0.23.8, @mpgd/adapter-browser@0.12.15, @mpgd/adapter-capacitor@0.24.1, @mpgd/adapter-devvit@0.15.11, @mpgd/adapter-verse8@0.7.31, @mpgd/analytics@0.6.4, @mpgd/bridge@0.20.7, @mpgd/capacitor-play-billing@0.7.7, @mpgd/capacitor-storekit@0.8.7, @mpgd/catalog@0.15.10, @mpgd/game-runtime@0.10.12, @mpgd/game-services@0.39.0, @mpgd/i18n@0.6.39, @mpgd/platform@0.41.0, @mpgd/target-config@0.24.19

## 0.80.1 — 2026-12-20

### Fixed

- [40ffac21](https://github.com/imjlk/mpgd-kit/commit/40ffac21be3dbcb4b5e80615c8efce0b76c57b9a) `mpgd target init capacitor` and `mpgd target shell doctor` no longer report false warnings for game-owned Capacitor shells.
  
  - **Gateways in other files.** When the template's gateway file (`src/platform/buildGateways/capacitorAndroid.ts` or `capacitorIos.ts`) is missing, the play-billing, StoreKit, notifications and Play Integrity checks now read the game's own files under `src/` that call `createCapacitorPlatformGateway`. A file serves a platform unless its every `target:` is the other platform's string, so a gateway for both platforms with a variable target counts for each. A gateway that registers the provider, or passes `cloudProjectNumber`, gets no warning. One that does not gets a warning naming the files read, and is never rewritten. "Missing" is reported only when no gateway is found.
  - **Local notifications alone.** When notifications are not requested, a shell that keeps `@capacitor/local-notifications` without `@capacitor-firebase/messaging` is no longer told to remove it, since local reminders without push are the game's own setup. The leftover warning still lists both plugins while the messaging plugin remains.
  - **Shell lockfile drift.** The doctor's shell install check now warns when the shell's own `pnpm-lock.yaml` no longer matches its `package.json`, for example after a version edited by hand. A rerun of the initializer fixes it (`fix: init`), since that rerun installs the shell on its own and rewrites the lockfile. Some shells are not compared, rather than risk a false report: one without a lockfile, one whose lockfile is laid out in a form other than pnpm 9's `importers`, and one whose package pnpm records differently from its plain fields. That last case covers a name in two dependency fields, peer dependencies of the shell's own, and overrides or resolutions.
  - **iOS package links.** The doctor's migration copy now leaves out the links `cap sync ios` makes in `ios/App/CapApp-SPM/symlinks`. They are generated and ignored by git, and before this every iOS step reported that it "could not be checked". — Thanks @imjlk!

## 0.80.0 — 2026-12-20

### Added

- [94e5a9ed](https://github.com/imjlk/mpgd-kit/commit/94e5a9ed2b030cf9dd8097f115fde666782872ff) Two commands read a game-owned Capacitor shell against the installed CLI release, for a shell that an earlier release generated.
  
  - **`mpgd target shell doctor`** reports and never writes. It lists what a rerun of `mpgd target init capacitor` would do, which of the initializer's native project edits the shell lacks, what a production build would report, and whether the shell's own install can carry the game's `minimumReleaseAgeExclude` list. Each finding says what resolves it: a rerun of the initializer, the migration, or the game's own edit. It exits with status 1 when a finding would fail a production build; `--json` prints the report as one document.
  - **`mpgd target shell migrate`** prints the edits a newly generated project gets and this one lacks, as a unified diff, and writes nothing. `--apply` writes exactly that plan, all of it or none, after checking that no file changed since it was made. `--only <ids>` selects steps.
  - The steps are the initializer's own (backup policy, store-facing manifest and `Info.plist` settings, R8 keep rules, the Crashlytics Gradle plugin, push wiring, the archive scheme, the analytics collection default), run on a copy of the shell in the order the initializer runs them. A `manual` step changes nothing and names what to do by hand; a `pending` step can carry a note for the part of its edit it could not make. A file kept as a symbolic link is read and never written through, and a directory kept as one is not read: the steps it leaves unchecked say so.
  - `mpgd target init capacitor` still never rewrites an existing native project. When a generated Android project already has its own backup or data extraction rules, they are kept as before, and the initializer now warns when they do not exclude every data domain.
  
  See `docs/NATIVE_SHELL_DOCTOR.md`. — Thanks @imjlk!
- [475e6296](https://github.com/imjlk/mpgd-kit/commit/475e6296f4d70868d42be69dd775248b6a748d51) Android games can ask Google Play to vouch for a request, and their server can check the answer. `mpgd target init capacitor --providers play-integrity` installs the new `@mpgd/capacitor-play-integrity` plugin (Play Integrity Standard API, Android only) into the game-owned shell. With the Google Cloud project number passed as `integrity: { cloudProjectNumber }`, `gateway.integrity` of `createCapacitorPlatformGateway` requests an integrity token bound to a request hash; without the plugin, without the number, and on iOS it answers `unsupported` or `not-configured` and asks Play for nothing.
  
  `@mpgd/platform/integrity` defines the port: `PlatformGateway.integrity` is an optional `PlatformIntegrityProvider` with `getStatus`, `prepare` and `requestToken(requestHash)`, which never throw. `createPlatformIntegrityRequestHash` derives the same request hash on the game and on its server, and `readPlatformIntegrityTokenResult` reads what a client sent.
  
  `@mpgd/game-services/play-integrity` verifies on the server: it has Google decode the token with a service account, checks the verdict against the request (package, request hash, freshness, an optional replay store) and reports findings for the app, the device and the licence. It is observe-only by default: every verification is allowed and handed to an `onVerification` log hook that carries no token and no player ID. A game refuses requests only for the findings it lists in `blockOn`.
  
  Setup, request binding and the privacy answers are in `docs/PLAY_INTEGRITY.md`. The kit compiles and unit-tests the plugin and the server code; a real verdict needs a device with Google Play and a linked Cloud project, checked with a Play-distributed build as the install that should pass. — Thanks @imjlk!

### Fixed

- [3111b6d5](https://github.com/imjlk/mpgd-kit/commit/3111b6d531a071d28713545b1c1a66be81cea0d9) `mpgd target init capacitor` works again on an existing shell on the day of a kit release. The shell is installed on its own (`pnpm install --ignore-workspace`), which reads no `pnpm-workspace.yaml`, so a shell lockfile that named `@mpgd` versions published within pnpm's `minimumReleaseAge` window stopped with `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION` although the game's own install accepted the same versions. The initializer now passes the `@mpgd` entries of `minimumReleaseAgeExclude` from the `pnpm-workspace.yaml` that installs the game to the shell install. Entries for any other package are not passed on, so the shell keeps pnpm's default window for them.
  
  A shell install that still fails ends with a note that names the release-age cause, how many entries were applied and from which file, and what to add. A `pnpm-workspace.yaml` that pnpm writes into the shell during that install, to record versions it took early, is removed and its entries are printed; a later standalone shell install does not read that file. One the shell already had, or a new one that holds anything else, is left in place. — Thanks @imjlk!
- [3f9af1c8](https://github.com/imjlk/mpgd-kit/commit/3f9af1c8e48507960696c5e5959515b0ad51769d) `mpgd target init capacitor` installs a shell whose `package.json` takes versions from a pnpm catalog (`"typescript": "catalog:"` or `"catalog:<name>"`). pnpm reads catalogs only from a `pnpm-workspace.yaml`, and the shell's standalone install (`--ignore-workspace`) reads none, so it stopped with `ERR_PNPM_CATALOG_ENTRY_NOT_FOUND_FOR_SPEC`. The initializer now resolves each `catalog:` dependency of the shell from the `pnpm-workspace.yaml` that installs the game, writes those entries into a temporary `pnpm-workspace.yaml` of the shell's own (marked as the CLI's by its first line), installs the shell as the root of its own workspace, and removes the file when the install ends, also after a failure. The checks on the shell's pinned `@capacitor/cli` and `typescript` read the catalog version. Shells without catalog dependencies are installed as before.
  
  A catalog dependency that cannot be resolved stops the initializer before pnpm runs, naming the entry and the reason: a missing catalog or entry, a catalog written in a form the CLI does not read, a value that YAML does not read as a string, or a `workspace:`, `file:`, `link:` or path value. A `pnpm-workspace.yaml` the shell already has is never written over: the install stops and names it, and `mpgd target shell doctor` reports it. A marked file that an interrupted install left behind is removed and reported at the next run.
  
  `minimumReleaseAgeExclude` and the catalogs are now read from `pnpm-workspace.yaml` by a structural reader of the YAML forms pnpm workspace files use, in place of line patterns: comments, quoted entries, flow lists and lists across lines are read as YAML reads them, and any form the reader does not follow (anchors, aliases, tags, block or multi-line scalars, duplicate keys) is reported as unread rather than guessed. The `pnpm-workspace.yaml` that pnpm writes into the shell is removed only when it holds nothing but `minimumReleaseAgeExclude`, decided from its structure. — Thanks @imjlk!
- [6cefd082](https://github.com/imjlk/mpgd-kit/commit/6cefd082ab2904ad664b7a7029a6cc3544e071d7) The CLI reads the game-owned native files by structure instead of matching patterns over their text, and says "could not be read" where it used to guess.
  
  - **Android manifest.** Firebase's collection default (`firebase_analytics_collection_enabled`) is read from the `<meta-data>` that `<application>` itself holds. An entry of the same name on an activity or a service, or outside `<application>`, no longer passes the check, and no longer stops `mpgd target init capacitor --providers analytics` from adding the application's own entry. The entry is placed at the application's end tag, found by structure.
  - **Info.plist and entitlements.** A key is read from the root dictionary only. The same key inside a nested dictionary or an array, whichever comes first in the file, is not read and is not replaced when the CLI sets the root key. A new entry goes to the end of the root dictionary even when a comment follows it.
  - **`pnpm-workspace.yaml`.** A `minimumReleaseAgeExclude` flow list is read item by item: it ends at its own bracket, not at one in a trailing comment, a comma inside a quoted item stays in that item, and a list written over several lines is read. Before, `['@mpgd/platform'] # reviewed [kit only]` carried nothing to the shell install, and `['left-pad, @mpgd/*, right-pad']` carried a wildcard exclusion the workspace never declared.
  - **Unknown instead of a guess.** A manifest or property list that cannot be followed, and a release manifest that may override the main one, are reported as unreadable by `mpgd target init capacitor` and by the production build preflight, in place of "collects by default". An unreadable property list is not edited. A release-age list in a form the reader does not follow carries nothing, and the hint of a failed shell install says so. — Thanks @imjlk!

### Changed

- [7256bfda](https://github.com/imjlk/mpgd-kit/commit/7256bfda6300e2cf5c17f1067235b93100ffe94d) Refresh the CLI's runtime dependencies within their current major: `vite` 8.4.1 → 8.4.4 with `postcss` 8.5.34 → 8.5.35, `@aws-sdk/client-s3` 3.1185.0 → 3.1193.0, `@googleapis/androidpublisher` 42.4.0 → 42.5.0, `acorn` 8.19.0 → 8.19.2 and `fflate` 0.8.3 → 0.8.4. Games created from the Phaser and lite starters now pin Vite 8.4.4 in the game root, the Apps in Toss host and the Cloudflare Pages host, and `wrangler` `^4.176.0` with `@cloudflare/workers-types` `^5.20261216.1` in the game root and the Cloudflare Pages target. Devvit hosts keep Vite 7. Vite 8.4.4 bundles Rolldown 1.5, keeps worker output apart per build environment, escapes inline chunk import maps and clears a command lock left behind by a process it can no longer reach. Wrangler 4.173.0 and later need Node.js 22.19.0 or later, and its remote preview refuses cross-origin browser requests since 4.172.1. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/adapter-ait@0.23.7, @mpgd/adapter-browser@0.12.14, @mpgd/adapter-capacitor@0.24.0, @mpgd/adapter-devvit@0.15.10, @mpgd/adapter-verse8@0.7.30, @mpgd/analytics@0.6.3, @mpgd/bridge@0.20.6, @mpgd/capacitor-play-billing@0.7.6, @mpgd/capacitor-play-integrity@0.1.0, @mpgd/capacitor-storekit@0.8.6, @mpgd/catalog@0.15.9, @mpgd/game-runtime@0.10.11, @mpgd/game-services@0.38.0, @mpgd/i18n@0.6.38, @mpgd/phaser-assets@0.10.2, @mpgd/platform@0.40.0, @mpgd/target-config@0.24.18

## 0.79.0 — 2026-12-19

### Added

- [796e5815](https://github.com/imjlk/mpgd-kit/commit/796e5815d084a740909375bdfdf318378e7ed5dc) Android and iOS games can send platform analytics to Google Analytics for Firebase. `mpgd target init capacitor --providers analytics` installs `@capacitor-firebase/analytics` into the game-owned shell, and `gateway.analytics` of `createCapacitorPlatformGateway` then answers `firebase-analytics` instead of dropping every log. A shell without the plugin behaves as before.
  
  Collection waits for the game. `PlatformAnalyticsSink` gains an optional `setCollectionEnabled(enabled)` and `PlatformAnalyticsStatus` an optional `collectionEnabled`, present on a host that does not decide collection itself. With the Firebase plugin installed the gateway keeps Firebase's collection off, at every start, until the game calls `setCollectionEnabled(true)`; `false` also deletes Firebase's data on the device. Pass `analytics: false` to the gateway to leave the plugin alone.
  
  A native project the initializer generates starts with Firebase's collection default off. An existing project is not rewritten: the initializer and the build preflight print the line to add, and a production build fails without the platform's Firebase file. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/adapter-ait@0.23.6, @mpgd/adapter-browser@0.12.13, @mpgd/adapter-capacitor@0.23.0, @mpgd/adapter-devvit@0.15.9, @mpgd/adapter-verse8@0.7.29, @mpgd/analytics@0.6.2, @mpgd/bridge@0.20.5, @mpgd/capacitor-play-billing@0.7.5, @mpgd/capacitor-storekit@0.8.5, @mpgd/catalog@0.15.8, @mpgd/game-runtime@0.10.10, @mpgd/game-services@0.37.3, @mpgd/i18n@0.6.37, @mpgd/platform@0.39.0, @mpgd/target-config@0.24.17

## 0.78.0 — 2026-12-18

### Fixed

- [3cd65571](https://github.com/imjlk/mpgd-kit/commit/3cd6557148b11fcf5b54f1720e6d15479812295e) `mpgd deploy rollout --action complete` now works when the track already has a `completed` release, which is the normal state under a staged production rollout. It sent that release back together with the newly completed one, so Google Play refused the change with "Only one completed release is allowed." and the rollout stayed at its fraction. `complete` now replaces the previous `completed` release and any older rollout, as `deploy promote` and a submission do, keeps a `draft`, and is refused if the track has a newer release it would replace. The result and `--dry-run` list the replaced releases in `superseded`. `update`, `halt` and `resume` still keep the previous `completed` release. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/adapter-capacitor@0.22.0, @mpgd/capacitor-play-billing@0.7.4, @mpgd/capacitor-storekit@0.8.4

## 0.77.2 — 2026-12-15

### Patch changes

- [4ea2fbf6](https://github.com/imjlk/mpgd-kit/commit/4ea2fbf6cbd6960ac9c0bf26c16e9450cf2ae1ad) Recognize dependency links in pnpm's global virtual store for registered workspace packages. Validate asset pack inputs, ZIP entries and optional platform capabilities before use. — Thanks @imjlk!
- Updated dependencies: @mpgd/adapter-capacitor@0.21.2, @mpgd/capacitor-play-billing@0.7.3, @mpgd/capacitor-storekit@0.8.3, @mpgd/phaser-assets@0.10.1, @mpgd/target-config@0.24.16

## 0.77.1 — 2026-12-14

### Fixed

- [69303323](https://github.com/imjlk/mpgd-kit/commit/693033237e80756da7c3b90247f035b387287be9) A newly generated Capacitor shell no longer crashes at process start in a minified Android release build with AdMob 9; an existing shell needs two keep rules added by hand. AdMob 9's Google Mobile Ads Next-Gen SDK brings WorkManager 2.7.0 with Room 2.2.5, whose keep rules name reflectively created classes without members, and AGP 9 (`android.r8.strictFullModeForKeepRules`, on by default) removes their no-argument constructors. The release build then stopped before any activity with `Failed to create an instance of androidx.work.impl.WorkDatabase`, while debug builds started. `mpgd target init capacitor` now writes two keep rules into `android/app/proguard-rules.pro` of an Android project it generates, with or without AdMob:
  
  ```text
  -keep class * extends androidx.room.RoomDatabase { <init>(); }
  -keep class * extends androidx.work.InputMerger { <init>(); }
  ```
  
  An existing shell is game-owned and is not rewritten: add the two rules by hand. A native Android build now prints a warning while a shell that installs `@capacitor-community/admob` and minifies its release under AGP 9 has them in no rules file that the `release` build type names in `proguardFiles`; the warning does not stop the build. A shell that sets `android.r8.strictFullModeForKeepRules=false` or `android.enableR8.fullMode=false` in `android/gradle.properties` is not checked, and neither is one whose AGP version, `minifyEnabled` value or rules files cannot be read from its Gradle scripts. The adapter README and `docs/CAPACITOR_9_MIGRATION.md` describe the rules and both failures. — Thanks @imjlk!
- [9b6f344d](https://github.com/imjlk/mpgd-kit/commit/9b6f344d4b889308c788eb5ddfee919bf34d5565) The Android signed-bundle inspections now run `jarsigner`, `keytool` and, for `MPGD_BUNDLETOOL_JAR`, `java` from `JAVA_HOME/bin` when `JAVA_HOME` is set and the tool is there, and look the tool up on `PATH` only otherwise. Before, the post-build inspection and the signer recheck ran bare names from `PATH`. A version-manager shim there could refuse to start in the temporary release checkout of `mpgd deploy run`: mise does for the game's untrusted `.mise.toml`. A correctly signed AAB then failed with "Android app bundle is not verifiably signed for upload", even though `JAVA_HOME` named a working JDK. A `PATH=$JAVA_HOME/bin:$PATH` prefix set outside `mise exec` did not help, because mise rebuilds `PATH`. The upload-signing preflight resolves `keytool` the same way, and now also falls back to `PATH` when `JAVA_HOME` has no `bin/keytool`. The signer rechecks in `mpgd deploy run`, the build record and the Google Play submission use the deploy's own environment, the one Gradle signed with, rather than the CLI process's; `PlayInternalSubmissionInput` takes an optional `environment` for this.
  
  When an inspection tool (including `unzip` for the bundled Capacitor config) exits nonzero, is stopped by a signal or cannot start, the error now says so, naming the command it ran and its exit status, with the last lines of its output; password-, token- and secret-named environment values are redacted, and output that outgrows the capture buffer is reported as such rather than as a missing command or a failed signature (the signer recheck now keeps 4 MiB, as the build-time inspection does). A `keytool` failure in the upload-signing preflight names the command the same way instead of a bare "Release process could not start". Before, the post-build inspection reported a failed `jarsigner` as an unsigned bundle, and the signer recheck reported a generic release-process failure with up to 1 MiB of output. The unsigned, expired-certificate and signer-fingerprint checks are unchanged and still stop the release. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/adapter-ait@0.23.5, @mpgd/adapter-capacitor@0.21.1, @mpgd/adapter-devvit@0.15.8, @mpgd/adapter-verse8@0.7.28, @mpgd/capacitor-play-billing@0.7.2, @mpgd/capacitor-storekit@0.8.2, @mpgd/game-runtime@0.10.9, @mpgd/game-services@0.37.2

## 0.77.0 — 2026-12-10

### Changed

- [2c023ee1](https://github.com/imjlk/mpgd-kit/commit/2c023ee1fdd826ee1a2306f215f3a325528c680c) New games start on Capacitor 9.1.1: the game template pins `@capacitor/core` 9.1.1 and `@capacitor/app` 9.0.2, so `mpgd target init capacitor` generates a Capacitor 9 shell. Capacitor 9 needs Xcode 27 and Android SDK platform 37. The generated deploy workflow runs iOS jobs on the `xcode-27` runner image and installs Android SDK platforms 36 and 37, so it builds both Capacitor 8 and 9 games. Existing games stay on their Capacitor version until they move; see `docs/CAPACITOR_9_MIGRATION.md`. — Thanks @imjlk!
- [de2a41ac](https://github.com/imjlk/mpgd-kit/commit/de2a41ac565ff22906ad53d9f86a11ab266b9192) The AdMob rewarded provider now accepts `@capacitor-community/admob` 9.0.0, the release for Capacitor 9, next to the 8.x line. `mpgd target init capacitor` no longer refuses a Capacitor 9 game that uses AdMob. Instead it requires AdMob on the same major as Capacitor, in the game and in an existing shell, and names the version to pin when they differ. AdMob 9 moves Android to the Google Mobile Ads Next-Gen SDK; the adapter README and `docs/CAPACITOR_9_MIGRATION.md` describe the native changes. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/adapter-capacitor@0.21.0, @mpgd/capacitor-play-billing@0.7.1, @mpgd/capacitor-storekit@0.8.1

## 0.76.0 — 2026-12-10

### Added

- [71640b78](https://github.com/imjlk/mpgd-kit/commit/71640b78cd188694ab3f64ccbc61b01553ea86d2) `mpgd target init capacitor` and the native target builds now support Capacitor 9 shells next to Capacitor 8. The initializer accepts `@capacitor/core` 8.x or 9.x with `@capacitor/app` on the same major. It adds the scene delegate's cold-start notification forwarding to Capacitor 9's SwiftUI layout. On a Capacitor 9 shell it picks `@capacitor/local-notifications` 9.0.0. It installs the shell and runs its `cap` commands with pnpm's global virtual store turned off and copy-on-write or copied package files, because Capacitor 9's `cap sync` edits plugin files in `node_modules`; a plugin `Package.swift` still hard-linked from an earlier install gets a file of its own first. It refuses a Capacitor 9 game that declares the AdMob plugin, whose 8.x line needs Capacitor 8. It warns when a Capacitor 9 iOS project keeps a Capacitor 8 scene delegate that creates its own window or handles URLs. When an existing shell's pins differ from the game's, the error now names both versions. Target builds no longer refuse Capacitor 9's `ios/App/CapApp-SPM/symlinks` link, which the staged `cap sync` recreates. The stage also gets its own copy of each Capacitor plugin with a Swift package, so its sync no longer rewrites the source shell's plugins to a path that is gone after the build. The iOS `sync` export vendors Capacitor 9's `capacitor-ios` source and rebases the vendored plugins onto it. New games still start on Capacitor 8.6.3. `docs/CAPACITOR_9_MIGRATION.md` describes how to move an existing game.
  
  BREAKING: `@mpgd/adapter-capacitor` now takes `@capacitor/app` from the host as a peer (`^8.1.2 || ^9.0.0`) instead of bundling 8.1.2, so a Capacitor 9 app no longer loads two copies of the App plugin. Games made from the kit templates already declare `@capacitor/app`; any other host must add it. — Thanks @imjlk!

### Fixed

- [6c275dc3](https://github.com/imjlk/mpgd-kit/commit/6c275dc37d437984ae7d644f694bf243c99739fe) The iOS `sync` export of `mpgd target build ios --variant sync` now vendors every local Swift package that the staged `CapApp-SPM` manifest lists, rather than only `@capacitor/app` and `@mpgd/capacitor-game-services`. With the StoreKit, Firebase or other Capacitor plugins installed, the export used to point outside itself, which made `mpgd target smoke ios --variant sync` fail. The exported project now resolves its Swift packages without the stage or the game's `node_modules`, on Capacitor 8 and Capacitor 9, where every vendored plugin is rebased onto the vendored Capacitor source. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/adapter-capacitor@0.20.0, @mpgd/capacitor-play-billing@0.7.0, @mpgd/capacitor-storekit@0.8.0

## 0.75.1 — 2026-12-09

### Patch changes

- Updated dependencies: @mpgd/adapter-capacitor@0.19.10, @mpgd/capacitor-play-billing@0.6.11, @mpgd/capacitor-storekit@0.7.10

## 0.75.0 — 2026-12-09

### Changed

- [e5bd5250](https://github.com/imjlk/mpgd-kit/commit/e5bd5250ff55b9289f5a393078373897a8fe89fa) The native deploy workflow that `mpgd deploy workflow init` writes into a game repository now installs pnpm 11.29.0 (from 11.7.0) in its validation and deploy jobs. When the repository root `package.json` pins pnpm through `packageManager`, the generated `pnpm/action-setup` steps omit the `version` input instead, so the action installs the repository's own pin rather than failing on two different pnpm versions. Its `node-version: 24` setting is unchanged. pnpm 11.29.0 reads and writes the same lockfile format 9.0 as 11.7.0, so a game's existing `pnpm-lock.yaml` installs with `--frozen-lockfile` as before. — Thanks @imjlk!
- [cc0b0898](https://github.com/imjlk/mpgd-kit/commit/cc0b089827ed8d5e992a18f2ccd826eaed7018f2) Refresh the CLI's runtime dependencies within their current major or 0.x line: `gunshi` and its completion, i18n, and resources plugins 0.35.1 → 0.37.3, `@aws-sdk/client-s3` 3.1147.0 → 3.1185.0 with `@smithy/node-http-handler` 4.12.1 → 4.14.2, `@googleapis/androidpublisher` 42.0.0 → 42.4.0, `postcss` 8.5.28 → 8.5.34, `acorn` 8.17.0 → 8.19.0, `esbuild` ^0.28.2, `sharp` 0.35.6, `semver` ^7.8.6, `entities` ^8.1.0, and `undici` ^7.30.5. Command help output is unchanged. An unknown subcommand of a command group, such as `mpgd kit nope`, used to run the group's own handler, print its usage guidance, and exit 0; it now prints `Command not found: <name>` and exits 1. An unknown top-level command still exits 1 and now prints the same message first. The generated fish, zsh, and PowerShell completion scripts pick up upstream fixes for empty trailing arguments and multi-segment paths. — Thanks @imjlk!
- [115cf799](https://github.com/imjlk/mpgd-kit/commit/115cf799f8bef8f10900dafff62e739d30814c84) Generated games now pin `@capacitor/core` 8.6.3 (from 8.6.2), so `mpgd target init capacitor` gives a new shell `@capacitor/android`, `@capacitor/ios`, and `@capacitor/cli` 8.6.3. `--providers notifications` adds `@capacitor-firebase/messaging` 8.7.0 and `--providers crash-reporting` adds `@capacitor-firebase/crashlytics` 8.7.0 (from 8.6.0) when the game or shell does not list them yet. An existing game keeps the Capacitor and plugin versions it already pins. — Thanks @imjlk!
- [aa9a56a3](https://github.com/imjlk/mpgd-kit/commit/aa9a56a3c8fde56e3e7735138b30c64bdd0c1ed7) Generated Phaser games now pin `wrangler` to `^4.171.0` and `@cloudflare/workers-types` to `^5.20261203.1`, in the game root and in its Cloudflare Pages target. — Thanks @imjlk!
- [c77e008f](https://github.com/imjlk/mpgd-kit/commit/c77e008f40798498dfaffca75791c1c8fb4cad9e) The Phaser game template's Devvit target now pins `@devvit/web`, `@devvit/start`, and the `devvit` CLI to 0.15.7, the current stable Devvit release, and Vite to 7.3.8, the minimum that `@devvit/start` 0.15.7 accepts. The template's `pnpm-workspace.yaml` moves its Devvit `packageExtensions` keys and versions to 0.15.7: an audit of the 0.15.7 packages found the same undeclared imports as in 0.15.4. — Thanks @imjlk!
- [b28dc16f](https://github.com/imjlk/mpgd-kit/commit/b28dc16ff6e956787740b302b67ac26ec43d48aa) Generated games and `mpgd kit migrate-tools` now pin `ttsc` and the `@ttsc/*` packages to 0.39.3 (from 0.37.2), and the CLI's runtime `typia` dependency moves to 15.5.0. ttsc 0.39 still builds its plugins with Go 1.27 or later and bundles Go 1.27.4. — Thanks @imjlk!
- [66799482](https://github.com/imjlk/mpgd-kit/commit/66799482e5347b26a85b504d8ebd0f542e67d651) Align the tested Apps in Toss WebView SDK and CLI baseline on 3.12.1 in the adapter, generated AIT hosts and lite/Phaser starters. SDK 3.11.0 adds the foldable `Device` hinge APIs and moves the SDK's internal WebView bridge to 1.9.0, and SDK 3.12.0 adds `Transfer` and `Environment.openAppUpdateDialog`; the adapter uses none of them, and existing configs keep working. CLI 3.12.1 reads the deploy key from `AIT_API_KEY`, so the generated AIT wrapper's `ait:deploy` script now runs `ait deploy` without `--api-key`, keeping the key out of the process list; a token stored with `ait token add` still wins as before. Existing games upgrade their game and wrapper pins together; Kit upgrades do not silently replace an uploaded game bundle. — Thanks @imjlk!
- [840ee224](https://github.com/imjlk/mpgd-kit/commit/840ee2246cf1a73570105bc9e070b5114d8b30e5) `@mpgd/cli` now depends on Vite 8.4.1 (from 8.1.3) and PostCSS 8.5.34 (from 8.5.28), and games created from the Phaser and lite starters pin Vite 8.4.1 in the game root, the Apps in Toss host and the Cloudflare Pages host. Devvit hosts keep Vite 7. This clears the Vite advisories for 8.0.0–8.1.5 (`server.fs.allow` bypass, cross-origin script execution through custom middleware, and the bundled `launch-editor` issues on Windows) and the `source-map-js` source-map denial of service reported for the CLI's dependencies. Vite 8.4.1 bundles Rolldown 1.3.4, which drops unused typia validators that Rolldown 1.1 kept, so production bundles get smaller. A game's `assets/game.js` entry, `assets/[name].js` chunks and `assets/[name][extname]` assets keep the names set in the starter `vite.config.ts`. A second `vite dev`, `vite build` or `vite preview` for the same project, config and mode now stops with an error while the first one runs; pass `--bypass-lock` to run both. Existing games can move their own `vite` pins to 8.4.1 when they upgrade the CLI; nothing changes until they do. — Thanks @imjlk!

### Added

- [34a76f82](https://github.com/imjlk/mpgd-kit/commit/34a76f82f11249651a716983c427cde2f0cdcb94) `mpgd game accept` (a generated game's `pnpm accept`) now fails when game code under `src` imports a platform SDK (`@capacitor/*`, `@capacitor-community/*`, `@capacitor-firebase/*`, `@capawesome/*`, `@apps-in-toss/*`, `@ait-kit/sdk`, `@devvit/*`, `devvit`, `@verse8/*`), including type-only and dynamic imports. The new `sdk-imports` step runs after `check` and reports each `file:line`; the adapters and the target wrappers under `apps/target-*` are not scanned. A game that imports an SDK from `src` on purpose passes `--skip-sdk-imports`; otherwise move the call behind `PlatformGateway`.
  
  `mpgd game lint init <game>` turns on `@ttsc/lint` in a generated game: it declares the package at the game's `ttsc` version and writes a starter `lint.config.ts` (a platform SDK import rule for `src`, `no-var`, `eqeqeq`, `no-debugger`, `typescript/no-floating-promises`, and format settings). It keeps a declaration or a config file that already exists. Until a game runs it, `pnpm lint`, `pnpm format` and `pnpm fix` apply no rules, as before; lint stays opt-in because the first run builds the lint plugin from Go source, which takes several minutes and more than 1 GB of cache per game.
  
  `mpgd kit upgrade` now reports game advisories next to its target advisories (`gameAdvisories` in `--json`): platform SDK imports under `src` that the new acceptance step fails on, a `@ttsc/lint` version that differs from `ttsc` or has no `lint.config.ts`, the optional lint setup for a game that has not turned it on, and statements in the game's `AGENTS.md` or `use-mpgd-kit` skill that came from an earlier template and do not hold in a generated game. Advisories are read-only and never block an upgrade.
  
  The agent instructions that generated Phaser and Lite games ship with (`AGENTS.md` and the `use-mpgd-kit` skill) are shorter and no longer say things that are not true of a generated game. `AGENTS.md` drops the rule about side effects inside stripped debug calls (a generated game has no strip pass), the rule about pure game packages (a generated game has none), and the instruction to lint with `@ttsc/lint` (the template does not install it), and it names the two checks above instead. The `use-mpgd-kit` skill keeps its routing and work order and no longer repeats the boundaries, checks and secrets rules that `AGENTS.md` already states. Existing games keep their own copies of these files. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/adapter-ait@0.23.4, @mpgd/adapter-browser@0.12.12, @mpgd/adapter-capacitor@0.19.9, @mpgd/adapter-devvit@0.15.7, @mpgd/adapter-verse8@0.7.27, @mpgd/analytics@0.6.1, @mpgd/bridge@0.20.4, @mpgd/capacitor-play-billing@0.6.10, @mpgd/capacitor-storekit@0.7.9, @mpgd/catalog@0.15.7, @mpgd/game-runtime@0.10.8, @mpgd/game-services@0.37.1, @mpgd/i18n@0.6.36, @mpgd/platform@0.38.1, @mpgd/target-config@0.24.15

## 0.74.0 — 2026-11-23

### Changed

- [2fc7dd8f](https://github.com/imjlk/mpgd-kit/commit/2fc7dd8fcc8cb2c528ed81f11cd05de7c18ffeaf) The Phaser game template's Devvit target now pins `@devvit/web`, `@devvit/start`, and the `devvit` CLI to 0.15.4, the current stable Devvit release. — Thanks @imjlk!
- [f2e085b8](https://github.com/imjlk/mpgd-kit/commit/f2e085b8d1a252da51ee705e1e98d3eb78281ac8) Generated games now pin `@capacitor/core` 8.6.2 and `@capacitor/app` 8.1.2 (from 8.5.2 and 8.1.1), so `mpgd target init capacitor` gives a new shell `@capacitor/android`, `@capacitor/ios`, and `@capacitor/cli` 8.6.2. `--providers notifications` adds `@capacitor-firebase/messaging` 8.6.0 and `--providers crash-reporting` adds `@capacitor-firebase/crashlytics` 8.6.0 (from 8.5.2) when the game or shell does not list them yet. An existing game keeps the Capacitor and plugin versions it already pins. — Thanks @imjlk!
- [8ac1ef08](https://github.com/imjlk/mpgd-kit/commit/8ac1ef0897b1fddab5cde983490feb72a055862e) Generated games and `mpgd kit migrate-tools` now pin `ttsc` and the `@ttsc/*` packages to 0.37.2, the current ttsc release. — Thanks @imjlk!
- [a08995bd](https://github.com/imjlk/mpgd-kit/commit/a08995bdfeaf4a523eb26e1ab5754a12927162b4) The Phaser and lite game templates now create their analytics sink with `createBufferedAnalyticsSink({ capacity: 100 })`, so a long session keeps only the latest 100 events in memory instead of every event. The sink is a debug buffer and sends nothing; the Phaser Play scene's event count now reads `trackedCount`, which still counts every event. An existing game that kept the template's `createBufferedAnalyticsSink()` keeps at most 1,000 events once it updates `@mpgd/analytics`; if it shows a count from `events.length`, switch it to `trackedCount` as the template did, or the count stops at that limit. — Thanks @imjlk!
- [e383e87b](https://github.com/imjlk/mpgd-kit/commit/e383e87b18a9bbde2c30361b2f8f94242d6e1ee3) An Android `MPGD_NATIVE_BUILD_MODE=rehearsal-archive` build now writes its unsigned bundle as `app-rehearsal-unsigned.aab` in its run directory instead of `app-release.aab`, so a rehearsal cannot be mistaken for, or copied over, a signed submission bundle. Signed, staging, and development archives keep `app-release.aab`. The release manifest's `targets.<target>.artifact` records the new path, and its `nativeDelivery` record is unchanged (`rehearsal: true`). A script that assumes `app-release.aab` for a rehearsal should read the bundle path from the manifest instead. — Thanks @imjlk!
- [28e26d1d](https://github.com/imjlk/mpgd-kit/commit/28e26d1dde29b142f867a493ac822fcd48f4dfe5) The Phaser game template now pins `phaser` 4.2.1 (from 4.2.0), a bug-fix release: the scale manager re-measures its parent on each window resize, tweens with a `startDelay` start, `stencilInvert` and framebuffer stencil clears work, and the ESM build that Vite bundles no longer throws a `ReferenceError` from `CombineColorMatrix`, `ImageLight`, or `Texture.setSmoothPixelArt`. — Thanks @imjlk!
- [011627c9](https://github.com/imjlk/mpgd-kit/commit/011627c951be0bad8d65dadf28c2b1db74151d84) The Phaser game template's Cloudflare Pages target now pins `wrangler` to `^4.166.0` and `@cloudflare/workers-types` to `^5.20261121.1`. — Thanks @imjlk!

### Patch changes

- [959bddcc](https://github.com/imjlk/mpgd-kit/commit/959bddcc99710edd71d84b50d18446646346b74b) Align the tested Apps in Toss WebView SDK and CLI baseline on 3.10.0 in the adapter, generated AIT hosts and lite/Phaser starters. This release deprecates the optional `brand` config and adds `NavigationBar` accessory-button APIs; existing configs keep working. Existing games upgrade their game and wrapper pins together; Kit upgrades do not silently replace an uploaded game bundle. — Thanks @imjlk!
- Updated dependencies: @mpgd/adapter-ait@0.23.3, @mpgd/adapter-browser@0.12.11, @mpgd/adapter-capacitor@0.19.8, @mpgd/adapter-devvit@0.15.6, @mpgd/adapter-verse8@0.7.26, @mpgd/analytics@0.6.0, @mpgd/bridge@0.20.3, @mpgd/capacitor-play-billing@0.6.9, @mpgd/capacitor-storekit@0.7.8, @mpgd/catalog@0.15.6, @mpgd/game-runtime@0.10.7, @mpgd/game-services@0.37.0, @mpgd/i18n@0.6.35, @mpgd/platform@0.38.0, @mpgd/target-config@0.24.14

### Fixed

- [95620903](https://github.com/imjlk/mpgd-kit/commit/956209033c994107e654e739e60053ad8028c069) A generated game's `pnpm-workspace.yaml` now declares `packageExtensions` for the Devvit 0.15.4 packages that import modules they do not declare: `@devvit/media` (`@devvit/shared-types`), `@devvit/protos` (`long`), and `@devvit/build-pack`, whose devvit.json entry template for `devvit upload` and `devvit playtest` imports `@devvit/public-api` and `@devvit/scheduler`. A hoisted install resolved these by accident; under pnpm's global virtual store or another isolated layout, `pnpm build:devvit` stopped on an unresolved import and the upload bundle could not be built. An existing game can copy the block from the template into its root `pnpm-workspace.yaml` and run `pnpm install`. When a game updates its Devvit pins, it moves these keys and their Devvit versions to the same release. — Thanks @imjlk!
- [82f19424](https://github.com/imjlk/mpgd-kit/commit/82f1942425fffcc5a8969effe33ebb4ea1ac2ab5) `mpgd game icons generate`, `verify`, and `inspect` no longer fail with `Unknown target: --`, so a generated game's `icons:*` scripts and its Devvit `prepare:icon` scripts now run. The CLI ran the kit's `game:icons:<action>` script as `pnpm game:icons:<action> -- <targets> <profile>`, pnpm 11 and 12 hand that `--` to the script, and the kit's icon runner read it as the target list. The CLI now passes the target list and the profile as plain arguments, and without `--targets` it names every target in `mpgd.targets.json` instead of passing an empty list, so it also works with an older `--kit-path` checkout; a game with no targets gets an error rather than a run that checks nothing. A kit checkout with this fix also skips the `--` that older CLIs pass, and it refuses a target list that names no target (such as `,`) or an argument after the profile. Its runner now prints the `generate` and `verify` result lines and the `inspect` report, which `strip.config.js` had removed as `console.log` debug output. Updating either the CLI or the kit checkout is enough to run the commands; `inspect` output needs the updated kit checkout. Game-side workarounds that call `tools/icons/run.ts` directly can return to the `icons:*` scripts. — Thanks @imjlk!

## 0.73.2 — 2026-11-16

### Changed

- [bf175795](https://github.com/imjlk/mpgd-kit/commit/bf175795ac187e6513e99a5f0ca5051e9758adf0) The Phaser game template's Devvit target now pins `@devvit/web`, `@devvit/start`, and the `devvit` CLI to 0.15.3, the current stable Devvit release. — Thanks @imjlk!
- [4341cf0e](https://github.com/imjlk/mpgd-kit/commit/4341cf0e80ede6dd73e14724fe4ecbe2a6a6e2c0) Generated games, and `mpgd kit migrate-tools`, now pin `ttsc` and `@ttsc/unplugin` 0.37.1 (from 0.34.2), and the CLI's runtime `typia` dependency moves to 15.4.1. ttsc 0.37 still builds its plugins with Go 1.27 or later; it uses the Go 1.27.4 it bundles unless `TTSC_GO_BINARY` names another Go. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/adapter-ait@0.23.2, @mpgd/adapter-browser@0.12.10, @mpgd/adapter-capacitor@0.19.7, @mpgd/adapter-devvit@0.15.5, @mpgd/adapter-verse8@0.7.25, @mpgd/analytics@0.5.13, @mpgd/bridge@0.20.2, @mpgd/capacitor-play-billing@0.6.8, @mpgd/capacitor-storekit@0.7.7, @mpgd/catalog@0.15.5, @mpgd/game-runtime@0.10.6, @mpgd/game-services@0.36.2, @mpgd/i18n@0.6.34, @mpgd/platform@0.37.2, @mpgd/target-config@0.24.13

## 0.73.1 — 2026-11-13

### Fixed

- [8b60251d](https://github.com/imjlk/mpgd-kit/commit/8b60251d2dae125936085091170ffafe8a01664f) Use supported Windows SDK options when inspecting MSIX/AppX bundles. Remove the unsupported `/l` option from `makeappx unbundle` while preserving package identity, payload, path, symlink and hash checks. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/adapter-ait@0.23.1, @mpgd/adapter-browser@0.12.9, @mpgd/adapter-capacitor@0.19.6, @mpgd/adapter-devvit@0.15.4, @mpgd/adapter-verse8@0.7.24, @mpgd/analytics@0.5.12, @mpgd/bridge@0.20.1, @mpgd/capacitor-play-billing@0.6.7, @mpgd/capacitor-storekit@0.7.6, @mpgd/catalog@0.15.4, @mpgd/game-runtime@0.10.5, @mpgd/game-services@0.36.1, @mpgd/i18n@0.6.33, @mpgd/platform@0.37.1, @mpgd/target-config@0.24.12

## 0.73.0 — 2026-11-07

### Fixed

- [0712d36f](https://github.com/imjlk/mpgd-kit/commit/0712d36f089cc96055fbd20ff7f86596791b0646) Google Play submissions and promotions no longer fail on a track that already has a completed release. A new `completed` release now replaces the track's `completed` release, as well as any `inProgress` or `halted` rollout, instead of sending both and getting "Only one completed release is allowed." A staged rollout still keeps the `completed` release and a draft still replaces only an older draft. A `completed` release older than the one it would replace is now refused before anything is uploaded. `deploy submit` also recovers when the recorded edit is closed: on a 404 or failedPrecondition it reads the live track in a new edit and marks the release committed when the track already holds this version code and artifact, or submits it in the new edit otherwise. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/adapter-ait@0.23.0, @mpgd/adapter-browser@0.12.8, @mpgd/adapter-capacitor@0.19.5, @mpgd/capacitor-play-billing@0.6.6, @mpgd/capacitor-storekit@0.7.5, @mpgd/target-config@0.24.11

## 0.72.0 — 2026-11-05

### Added

- [43316f1f](https://github.com/imjlk/mpgd-kit/commit/43316f1fe241e9e462547153cfe5453cb4b7db2f) Native builds accept `MPGD_NATIVE_BUILD_MODE=rehearsal-archive` for an Android production rehearsal: an unsigned AAB built from the production profile and reserved version numbers without upload credentials. Its release manifest delivery is recorded as `rehearsal: true` and is never a submission candidate. Recording a native build refuses a rehearsal manifest, and `runPinnedNativeBuild` now rejects every mode except the submission modes it is used with: `signed-archive` for Android and `store-export` for iOS (an iOS `signed-archive` is no longer accepted there). iOS production builds are unchanged. — Thanks @imjlk!

### Fixed

- [c63eafac](https://github.com/imjlk/mpgd-kit/commit/c63eafac6e908bf40f9d4894ecbc15f5e82e4c9d) Production native builds no longer fail on a clean checkout because the Android release preflight required `capacitor-cordova-android-plugins/cordova.variables.gradle` before `cap sync` generated it. The source check, and `mpgd target init capacitor` on an existing shell, now tolerate only missing scripts in that git-ignored directory; the staged native build still requires and inspects every applied script after sync. The preflight also accepts the standard `clean` task when it deletes `rootProject.layout.buildDirectory`. — Thanks @imjlk!

## 0.71.2 — 2026-11-03

### Changed

- [4b4b9ae6](https://github.com/imjlk/mpgd-kit/commit/4b4b9ae675dfada2c041e20e8998b522c633f3f0) The Phaser game template's Devvit target now pins `@devvit/web`, `@devvit/start`, and the `devvit` CLI to 0.15.2, the current stable Devvit release. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/adapter-devvit@0.15.3

## 0.71.1 — 2026-11-02

### Changed

- [0d5164ab](https://github.com/imjlk/mpgd-kit/commit/0d5164ab1b4799d6ce1781b9e5ab9887cbdf56c4) The Phaser game template's Devvit target now pins `@devvit/web`, `@devvit/start`, and the `devvit` CLI to 0.15.1, the current stable Devvit release. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/adapter-devvit@0.15.2

## 0.71.0 — 2026-11-02

### Changed

- [b68836a9](https://github.com/imjlk/mpgd-kit/commit/b68836a9be41533fccd88604f707f96f99a89b4e) `mpgd store presence plan --store google-play` warns, without blocking `apply`, when Play's default language listing would not meet Play's publishing requirements after the apply (Play's images plus the file's uploads and removals): no icon or no feature graphic, which Play needs to publish; fewer than 2 phone screenshots (Play needs at least 2 screenshots across device types to publish); or no 7-inch and no 10-inch tablet screenshots, which Play recommends. The warnings are printed as `warning` lines and carried in the plan's `warnings`; translations are not checked because they show the default language's graphics, and `apply` does not compute them. `store presence plan --json` prints the plan file (the same document `--out` saves) as one JSON document. — Thanks @imjlk!

### Added

- [54629c6e](https://github.com/imjlk/mpgd-kit/commit/54629c6eb9c700f9b565018a2500ae2df262fe90) A game created with `--providers notifications` shows the consent notices the server lists once per launch. After the notifications runtime starts (10 seconds at most), `showStarterLaunchNotices` reads the listed notices and shows them, overdue ones first, in a small box at the top that never pauses the game (`src/platform/launchNoticesBanner.ts`), and records each one as given once the player can see it, on screen while the page is visible. A player who signs in after launch gets the read when the session becomes current. The Phaser template calls it from `createGame` (`showNotificationLaunchNotices`), and the lite panel calls it when it mounts. Under the Korean rules advertising to a player now pauses while a re-confirmation is past its due date and unrecorded, so this is how a player who never opens the settings screen ends the pause. `StarterNotificationBackend` carries `started`, which settles once the runtime has started, and `readStarterLaunchNotices` and `createStarterNoticeVisibility` hold the shared logic. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/adapter-ait@0.22.0, @mpgd/adapter-browser@0.12.7, @mpgd/adapter-capacitor@0.19.4, @mpgd/adapter-devvit@0.15.1, @mpgd/adapter-verse8@0.7.23, @mpgd/analytics@0.5.11, @mpgd/bridge@0.20.0, @mpgd/capacitor-play-billing@0.6.5, @mpgd/capacitor-storekit@0.7.4, @mpgd/catalog@0.15.3, @mpgd/game-runtime@0.10.4, @mpgd/game-services@0.36.0, @mpgd/i18n@0.6.32, @mpgd/platform@0.37.0, @mpgd/target-config@0.24.10

## 0.70.0 — 2026-11-01

### Patch changes

- Updated dependencies: @mpgd/adapter-ait@0.21.11, @mpgd/adapter-browser@0.12.6, @mpgd/adapter-capacitor@0.19.3, @mpgd/adapter-devvit@0.15.0, @mpgd/adapter-verse8@0.7.22, @mpgd/analytics@0.5.10, @mpgd/bridge@0.19.1, @mpgd/capacitor-play-billing@0.6.4, @mpgd/capacitor-storekit@0.7.3, @mpgd/catalog@0.15.2, @mpgd/game-runtime@0.10.3, @mpgd/game-services@0.35.0, @mpgd/i18n@0.6.31, @mpgd/platform@0.36.0, @mpgd/target-config@0.24.9

## 0.69.0 — 2026-11-01

### Fixed

- [aef7e004](https://github.com/imjlk/mpgd-kit/commit/aef7e004aeae912979ae34ba56d47efbf5a26578) The notifications starter's Worker backend (`src/platform/notificationBackend.ts`) reports a registry entry for the game's target that the game cannot read. The game-services client now leaves such an entry out of the registry and lists it in `unreadable`; the starter's `loadRegistryEntry` throws for the target's provider when it is listed there (or when an unreadable entry has no id, since it may be the target's), naming the issue. The runtime reports it through `onError` and runs without the comparison until the next start. A target the Worker does not serve, or a provider the registry does not list at all, still loads no entry. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/adapter-ait@0.21.10, @mpgd/adapter-browser@0.12.5, @mpgd/adapter-capacitor@0.19.2, @mpgd/adapter-devvit@0.14.12, @mpgd/adapter-verse8@0.7.21, @mpgd/analytics@0.5.9, @mpgd/bridge@0.19.0, @mpgd/capacitor-play-billing@0.6.3, @mpgd/capacitor-storekit@0.7.2, @mpgd/catalog@0.15.1, @mpgd/game-runtime@0.10.2, @mpgd/game-services@0.34.0, @mpgd/i18n@0.6.30, @mpgd/phaser-assets@0.10.0, @mpgd/platform@0.35.1, @mpgd/target-config@0.24.8

## 0.68.0 — 2026-10-31

### Added

- [8aace07e](https://github.com/imjlk/mpgd-kit/commit/8aace07e344ab5b5f80257f41361ded20e2f3957) `mpgd deploy testflight distribute` takes a release's recorded iOS build beyond the internal TestFlight group: it adds the build to more internal or external groups (`--groups`, IDs or exact names), sets the build's What to Test per locale (`--what-to-test`, the `--release-notes` file format without Google Play's 500-character limit), writes the app's TestFlight review contact and notes from a `--beta-review` JSON file whose demo account names environment variables only, and submits the build for TestFlight App Review when an external group needs it. It reads App Store Connect first and writes only what differs, so a re-run never adds a group again or submits an open review again. The one exception is a required demo account password from the environment: App Store Connect never returns a stored password, so it is written on each run that submits the build for TestFlight App Review, and a run that does not submit does not write it; `--dry-run` prints the plan and `--approve` is required to write. It needs the build ID the release state recorded (re-run `mpgd deploy submit --target ios` until `testflight-ready` first) and fails before any write when a group does not exist, the build is not uploaded or still processing, an external group has no What to Test, or the review contact would be missing. The report's `betaReview.status` is `not-needed`, `not-submitted`, `waiting-for-review`, `in-review`, `approved`, `rejected` or `action-required` (export compliance, as for the internal group). `distribute` exits non-zero for `action-required` and `rejected`. `mpgd deploy testflight status` reads the same state without writing, for CI polling, and adds `build-not-ready` (poll again) and `build-unusable` (stop polling). The library exports `planTestFlightDistribution`, `applyTestFlightDistribution` and `readTestFlightBuildStatus` over a `TestFlightDistributionPort`.

  The internal-group submission is unchanged except that it now reads asc 5.5.0's `testflight groups list --build-id` membership result (`{ buildId, complete, groups }`) correctly; it had expected App Store Connect group resources and reported a successful assignment as `unknown`. — Thanks @imjlk!
- [1ee9b22e](https://github.com/imjlk/mpgd-kit/commit/1ee9b22e8816b820ef481a225382011988bda921) `mpgd store release plan|apply|status|publish|phased` automates the App Store Connect steps between a build in TestFlight and a version submitted for review, in the reviewed plan / apply style of `store presence` and `store products`, through the pinned `asc` 5.5.0.

  - `plan` creates the iOS version (alone, so its store page can follow) or reuses the one in preparation (renaming another editable version string), selects the build (`--build-number`, the newest of the version, or the build `deploy run` recorded with `--game-id`/`--release`), and plans What's New from the store presence file, the copyright line, App Review information, the release type (`manual` by default, `after-approval`, or `scheduled` with `--release-date`), phased release, the in-app purchases that are `READY_TO_SUBMIT`, and the review submission. It never writes.
  - The plan fails closed with what to do when the build is missing, processing, invalid, expired or lacks export compliance; a store presence locale is not on the version or an update lacks What's New; the iPhone or (universal app, from `mpgd.targets.json` `iosDeviceFamily`) 13-inch iPad screenshots are missing; the age rating was never answered; the copyright line or App Review contact is missing; an in-app purchase is unfinished (or skip it with `--skip-iap`); or another submission blocks this one.
  - `apply --plan <file> --approve` re-plans, refuses a moved App Store Connect or a plan with blockers, and performs exactly that plan; `--dry-run` prints the writes. A re-run is a no-op, and after a partial failure a new plan picks up the created version, attached build and open submission. If App Store Connect refuses an in-app purchase item, the error names the purchases and the `--skip-iap` way out.
  - The demo account comes from the environment variables `appStore.review.demoAccount` names; an unset one is a plan blocker (so a plan can be reviewed without the secrets), and no secret is written to the plan file. asc takes the password only as a command-line flag, so it is visible in the local process list while that call runs.
  - `status` reports where the version and its review submission stand (reading the open submissions and the 5 newest completed ones), `publish` releases an approved version waiting for a manual release, and `phased --action pause|resume|complete` changes a phased release.
  - App Privacy answers stay manual: the public App Store Connect API has no resource for them. — Thanks @imjlk!

### Patch changes

- [8d64ebda6](https://github.com/imjlk/mpgd-kit/commit/8d64ebda61e86f96e4d91e4262182b9fb4582fec) Allow Apps in Toss SDK 3 production bundles to be packaged before console icon registration. Continue generating and verifying the console PNG, keep the manifest's pending console-registration state, and retain the required external icon URL for SDK 2 and targets without an explicit SDK major. — Thanks @imjlk!
- Updated dependencies: adapter-ait@0.21.9, adapter-capacitor@0.19.1, adapter-devvit@0.14.11, adapter-verse8@0.7.20, capacitor-play-billing@0.6.2, capacitor-storekit@0.7.1, catalog@0.15.0, game-runtime@0.10.1, game-services@0.33.1, target-config@0.24.7

## 0.67.0 — 2026-10-30

### Changed

- [ac6100c6](https://github.com/imjlk/mpgd-kit/commit/ac6100c6aa3a15fbc4d4c6815857acd961407d20) The Phaser template's `PlayScene` follows `runtime.actions.subscribeAvailability`: while any purchase (one from the shop included) or ad holds the screen its rewarded-ad hint reads `rewardNotReady` without a key press (`rewardReconciling` while an earlier result awaits confirmation, `rewardHistoryFull` once the action history is full, which lasts until the runtime is recreated), and it returns to the hint once they are ready. The scene's own request does not show it, and a result or error text is never replaced by the hint. The key-press check of `getAvailability()` stays as the guard. — Thanks @imjlk!
- [a302a3af](https://github.com/imjlk/mpgd-kit/commit/a302a3aff68b7224418be6c94d6094ff98da10cc) `mpgd deploy workflow init` now writes `runs-on: ubuntu-24.04` for the PR validation and Android deployment jobs instead of `ubuntu-latest`, so a GitHub `ubuntu-latest` roll-over no longer moves a game's release builds to a new Ubuntu release, with different preinstalled toolchains, without a workflow change. The iOS job keeps `macos-26`. Workflows generated earlier are not rewritten; edit their `runs-on:` lines to adopt the pin. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/adapter-ait@0.21.8, @mpgd/adapter-browser@0.12.4, @mpgd/adapter-capacitor@0.19.0, @mpgd/adapter-devvit@0.14.10, @mpgd/adapter-verse8@0.7.19, @mpgd/analytics@0.5.8, @mpgd/bridge@0.18.1, @mpgd/capacitor-play-billing@0.6.1, @mpgd/capacitor-storekit@0.7.0, @mpgd/catalog@0.14.2, @mpgd/game-runtime@0.10.0, @mpgd/game-services@0.33.0, @mpgd/i18n@0.6.29, @mpgd/platform@0.35.0, @mpgd/target-config@0.24.6

## 0.66.0 — 2026-10-29

### Fixed

- [b85c2a06](https://github.com/imjlk/mpgd-kit/commit/b85c2a068adb871da772190436eece21b3839fec) Allow hosted web and Microsoft Store PWA production targets to use a clean same-origin `/api` game-services path for an authoritative edge service binding. Keep absolute public HTTPS requirements for native and third-party runtimes, and reject protocol-relative, encoded, traversal, query and fragment paths.
  
  Add the DOM-free `resolveGameServicesBaseUrl` composition helper and wire starter commerce/notification clients to resolve a hosted path against the actual browser origin before the existing absolute-URL authority checks. Invalid or native relative inputs remain fail-closed without a backend fallback.
  
  Add `isHostedGameServicesPath` to `@mpgd/platform/routes`, re-exported from `@mpgd/game-services`: the one rule for a clean same-origin ingress path, shared by the CLI's production readiness check and `resolveGameServicesBaseUrl`. — Thanks @imjlk!
- [3ffc437c](https://github.com/imjlk/mpgd-kit/commit/3ffc437cee459cec101be7f849e6384cc41e3630) The generated game's Delete account entry no longer warns that a purchase is still being processed because of a journal record parked as another account's purchase (`isParkedForAnotherAccount` from `@mpgd/game-services`): such a record is not a purchase of this player in progress. — Thanks @imjlk!

### Changed

- [fa2c44b4](https://github.com/imjlk/mpgd-kit/commit/fa2c44b4533d74df106a70aa6a75971a376a2ae3) The generated game's purchase journal (`src/platform/monetizationJournal.ts`) bounds records parked as another account's purchase, which it kept forever as open records: they leave 30 days after their last write (the parking or the player's last Restore Purchases resend, `parkedRetentionMs`), at most the 20 most recently written are kept across every player of the install (`maxParkedRecords`), and the byte budget may drop them before granted purchases. A parked record written within the in-flight window (`parkedInFlightMs`, 10 minutes by default, the reconciler's default `inFlightTimeoutMs`; a game that changes that timeout passes the same value), in any tab, or the one the journal wrote last, is never dropped: a Restore Purchases resend rewrites its record before it is sent, and the record must be there when the answer arrives. A parked record without a readable time is never in flight; it sorts as the newest, so only the count bound and the byte budget drop it. Dropping one cannot lose a grant: the backend ledger decides every grant; a purchase the store still lists is verified once more and parked again. Every other open record is still kept, and the document format is unchanged, so older and newer games read each other's journals. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/adapter-ait@0.21.7, @mpgd/adapter-browser@0.12.3, @mpgd/adapter-capacitor@0.18.0, @mpgd/adapter-devvit@0.14.9, @mpgd/adapter-verse8@0.7.18, @mpgd/analytics@0.5.7, @mpgd/bridge@0.18.0, @mpgd/capacitor-play-billing@0.6.0, @mpgd/capacitor-storekit@0.6.0, @mpgd/catalog@0.14.1, @mpgd/game-runtime@0.9.0, @mpgd/game-services@0.32.0, @mpgd/i18n@0.6.28, @mpgd/platform@0.34.0, @mpgd/target-config@0.24.5

## 0.65.0 — 2026-10-28

### Changed

- [6458a154](https://github.com/imjlk/mpgd-kit/commit/6458a154a7b31a1a09b89ee52b378797508a9320) Generated games fail closed when another player signs in within a run, instead of keeping the first player's game services with a warning. `createStarterGameServices` passes the server session's player to the runtime (`sessionPlayerId`), so from the moment the session names another player nothing is verified, restored, or finished for the boot player with the new player's credentials and no purchase opens a store sheet (purchases answer `failed` with the retryable diagnostic `GAME_SERVICES_PLAYER_CHANGED`). The new `onPlayerChanging` hears the change at once (`main.ts` stops play with an execution block and shows "Switching player..."), the services are disposed (an open store sheet first records its answer), and the new `onPlayerChanged` then restarts the game for the new player (`main.ts` reloads, `restartForAnotherPlayer`). Each services instance pins the store account binding to its player until it is disposed (new `pinStarterCommercePlayer` in `commerceAccountBinding.ts`): while the session names anyone else a purchase binds nothing and is refused before any store sheet, and services for a second player cannot be created while the first player's are open (`StarterCommercePinConflictError`). The runtime also gets the player's own store account binding (new `resolveStarterStoreAccountBindingFor`), so a store purchase bound to another player's account (Google Play lists the previous player's unacknowledged purchases after a restart) is left for that player instead of being verified with this one's session. The session-gated services (`sessionGatedServices.ts`) close the same way on a later sign-in naming another player, gain `dispose()`, and drop recovery and Delete account once closed. Services created for another player than the server session's (for example the native shell's local placeholder) are closed at once, release their pin, and warn (no restart). The reference guest session never changes player, so a game without its own account switching sees no change except the binding comparison.
  
  A game that copied the template's `src/platform` files and adopts this keeps `createStarterGameServices` on the server session's player, wires `onPlayerChanging` and `onPlayerChanged` (or its own restart), and, with its own account binding scheme, replaces `resolveStarterStoreAccountBindingFor` together with the binding functions and the backend resolvers. — Thanks @imjlk!
- [d684308f](https://github.com/imjlk/mpgd-kit/commit/d684308f4eff54e2ea772bed8dcda4b1ea528630) Generated games, and `mpgd kit migrate-tools`, now pin `ttsc` and `@ttsc/unplugin` 0.34.2 (from 0.32.1), and the CLI's runtime `typia` dependency moves to 15.2.1. ttsc 0.34 builds its plugins with Go 1.27. It uses the Go 1.27.3 it bundles unless `TTSC_GO_BINARY` names another Go, which then must be 1.27 or later. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/adapter-ait@0.21.6, @mpgd/adapter-browser@0.12.2, @mpgd/adapter-capacitor@0.17.0, @mpgd/adapter-devvit@0.14.8, @mpgd/adapter-verse8@0.7.17, @mpgd/analytics@0.5.6, @mpgd/bridge@0.17.0, @mpgd/capacitor-play-billing@0.5.0, @mpgd/capacitor-storekit@0.5.0, @mpgd/catalog@0.14.0, @mpgd/game-runtime@0.8.10, @mpgd/game-services@0.31.0, @mpgd/i18n@0.6.27, @mpgd/platform@0.33.0, @mpgd/target-config@0.24.4

## 0.64.0 — 2026-10-27

### Added

- [631379f8](https://github.com/imjlk/mpgd-kit/commit/631379f83c273908fa9f862c936bb01c0c86a0e4) `mpgd store presence plan|apply` now also takes `--store app-store`: through the pinned `asc` 5.5.0 and the same session and credential as the in-app purchase sync, it writes per locale the app information localization (name, subtitle, privacy policy URL) to the editable app information record, the version localization (description, keywords, promotional text, what's new, support and marketing URLs) to the one editable iOS version (`PREPARE_FOR_SUBMISSION` or rejected), and the 6.9", 6.5" and 6.3" iPhone and 13" iPad screenshot sets (compared by MD5; each upload waits for the asset delivery and fails on `FAILED`). It never creates or submits a version and never touches pricing, availability or release settings; when nothing is editable the plan marks the parts `blocked` and prints the manual step. What's new is left out on an app's first version. A failed apply names the steps already written. The asc session and JSON helpers move to a shared module (`openAscIapSession` is unchanged). — Thanks @imjlk!
- [07efee2c](https://github.com/imjlk/mpgd-kit/commit/07efee2c8c8f9048de864ee7fe9e923c4c50c1db) New `mpgd store presence plan --store google-play [--presence file] [--out plan.json]` and `mpgd store presence apply --plan plan.json --approve [--confirm-image-removal] [--changes-not-sent-for-review]` sync the Google Play main store listing from the game's `mpgd.store-presence.json`: per language the title, descriptions and promo video (`edits.listings`), the icon, feature graphic and phone and tablet screenshots (`edits.images`, compared by SHA-256) and the contact details (`edits.details`). `plan` reads through a discarded edit and prints per language the text changes (lengths, and short texts in full) and the image uploads and removals. `apply` re-plans inside one edit, refuses when Play or the files changed since the plan, writes, and commits once; on a failure it discards the edit. Images Play holds that the file does not list are kept unless the set is marked complete, and removing them needs `--confirm-image-removal`. The shared store sync plumbing moves to `StorePlanStaleError` (exported), which `StoreProductPlanStaleError` now extends. See `docs/STORE_PRESENCE_SYNC.md`. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/adapter-ait@0.21.5, @mpgd/adapter-capacitor@0.16.3, @mpgd/adapter-devvit@0.14.7, @mpgd/adapter-verse8@0.7.16, @mpgd/capacitor-play-billing@0.4.5, @mpgd/capacitor-storekit@0.4.5, @mpgd/catalog@0.13.0, @mpgd/game-runtime@0.8.9, @mpgd/game-services@0.30.5, @mpgd/target-config@0.24.3

## 0.63.0 — 2026-10-27

### Added

- [dad46c97](https://github.com/imjlk/mpgd-kit/commit/dad46c97ac14592d86fb2024f06015aceb17f14d) `mpgd store products plan|apply` now also takes `--store app-store`: it creates and updates App Store Connect in-app purchases (consumable and non-consumable) from `mpgd.catalog.json` and `mpgd.store-listings.json`, through the pinned `asc` 5.5.0 binary with the TestFlight submission's checksum pin, isolated environment and API key (`MPGD_ASC_BINARY`, `MPGD_ASC_APP_ID`, `MPGD_ASC_KEY_ID`, `MPGD_ASC_ISSUER_ID`, the profile's key variable). The plan checks the app's bundle ID and covers the reference name, turning Family Sharing on, version-scoped localizations (on the editable version, or a new draft version after approval), a new price schedule from the base-territory price point and manual territory prices, availability for new in-app purchases, and the review screenshot (uploaded, or replaced when its MD5 differs). `apply` has the Google Play rules (`--approve`, refuses a stale plan, `--confirm-price-change` for an `APPROVED` in-app purchase, `--keep-live-prices`). Submission for review and review notes stay manual and are listed in the plan. — Thanks @imjlk!
- [0bb03c08](https://github.com/imjlk/mpgd-kit/commit/0bb03c08d2764c383feb91c18d9573c434617ec7) New `mpgd store products plan --store google-play [--out plan.json] [--keep-live-prices]` and `mpgd store products apply --plan plan.json --approve [--confirm-price-change]` create and update Google Play one-time products (`monetization.onetimeproducts`) from the game's `mpgd.catalog.json` and `mpgd.store-listings.json`, using the deployment profile's package name and Play service account. `plan` never writes: it prints create / update / unchanged per product, skipped products with the reason, and products only on Play (never deleted); the base price goes through `convertRegionPrices` and the file's regional prices replace single regions. `apply` re-reads Play and refuses when a product changed on Play or in the files since the plan, skips products already written, activates new and `DRAFT` purchase options (an `INACTIVE` one is reported, never reactivated), and refuses a price change on a live product without `--confirm-price-change`. See `docs/STORE_PRODUCT_SYNC.md`. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/adapter-ait@0.21.4, @mpgd/adapter-capacitor@0.16.2, @mpgd/adapter-devvit@0.14.6, @mpgd/adapter-verse8@0.7.15, @mpgd/capacitor-play-billing@0.4.4, @mpgd/capacitor-storekit@0.4.4, @mpgd/catalog@0.12.0, @mpgd/game-runtime@0.8.8, @mpgd/game-services@0.30.4, @mpgd/target-config@0.24.2

## 0.62.0 — 2026-10-27

### Added

- [8287b1ff](https://github.com/imjlk/mpgd-kit/commit/8287b1ffc7648bf217b1671ee4557cdf04a59ffa) `mpgd deploy run` records a native build's crash symbols in its immutable build record and keeps them next to the artifact in `.mpgd/releases/<release>/`. Android: the R8 `mapping.txt` of a minified release build (`r8Mapping`), which the Google Play submission (`deploy run`, and `deploy submit` for that build) now uploads as the bundle's deobfuscation file without `--mapping-file`; an explicit `--mapping-file` with other bytes is refused, and a build without a mapping is unchanged. iOS, for a shell with `@capacitor-firebase/crashlytics`: the archive's dSYMs (zipped, with their UUIDs), Firebase's `upload-symbols` from the build's Swift Package checkout, and the bundled `GoogleService-Info.plist` (`crashlyticsSymbols`); such an archive is refused without dSYMs, tool or plist. `deploy run` uploads those dSYMs once with `upload-symbols -gsp <plist> -p ios <zip>` after the store submissions and records `uploaded` or `failed` (`symbolUploads` in `deploy status`); a failure is reported with the retry command and never fails the store submission. New `mpgd deploy symbols --game-id <id> --release <release> [--dry-run]` re-runs the upload for an existing build, or prints the command without running it. A release-state file that holds these new fields needs this CLI version or newer. — Thanks @imjlk!

### Fixed

- [14a19e63](https://github.com/imjlk/mpgd-kit/commit/14a19e636a5c4cda78fa8f414cfa4a44d370c604) Notifications games install under pnpm 11, and simulator builds work for Capacitor shells with Swift package plugins. A generated game's `pnpm-workspace.yaml` now denies `@firebase/util`'s build script (`'@firebase/util': false`), so `pnpm install` no longer stops with `ERR_PNPM_IGNORED_BUILDS` once the notifications starter adds `firebase`. `mpgd target init capacitor --providers notifications` adds the missing `@firebase/util` and `protobufjs` entries to an older game's `allowBuilds`, or prints them when the game has no `pnpm-workspace.yaml` or uses a form it does not edit. The shell's standalone install runs with `--ignore-scripts`, because `--ignore-workspace` reads no `allowBuilds`. The iOS simulator build (`MPGD_RUN_IOS_SIMULATOR_BUILD=1`) applies the smoke `Info.plist`, the storyboard and asset-catalog exclusions and its Swift condition to the App target only, instead of to every target, which failed in the Firebase and `@mpgd/capacitor-game-services` resource-bundle targets. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/adapter-ait@0.21.3, @mpgd/adapter-capacitor@0.16.1, @mpgd/adapter-devvit@0.14.5, @mpgd/adapter-verse8@0.7.14, @mpgd/capacitor-play-billing@0.4.3, @mpgd/capacitor-storekit@0.4.3, @mpgd/game-runtime@0.8.7, @mpgd/game-services@0.30.3

## 0.61.1 — 2026-10-27

### Patch changes

- [0a0ebd93](https://github.com/imjlk/mpgd-kit/commit/0a0ebd93bfda1aec7737f20465fe78bd4d562767) Align the tested Apps in Toss WebView SDK and CLI baseline on 3.9.0 in the adapter, generated AIT hosts and lite/Phaser starters. This SDK fixes completed/refunded order pagination and reports product-grant callback failures once. Existing games upgrade their game and wrapper pins together and revalidate native identity, sharing, review, advertising and purchase flows; Kit upgrades do not silently replace an uploaded game bundle. — Thanks @imjlk!
- Updated dependencies: @mpgd/adapter-ait@0.21.2

## 0.61.0 — 2026-10-27

### Added

- [c46d915b](https://github.com/imjlk/mpgd-kit/commit/c46d915b9e5662840554f51138d569237496b0c8) Crash reporting for the Capacitor shells. `@mpgd/platform/crash-reporting` adds the `CrashReporter` port (`recordError`, which resolves whether the report reached the service, `log`, `setCollectionEnabled`, `getStatus`), redaction and stack-frame helpers, and `installCrashErrorCapture` for WebView `error` and `unhandledrejection` events; `PlatformGateway` gains an optional `crashReporter`. `@mpgd/adapter-capacitor` implements it on Firebase Crashlytics (`@capacitor-firebase/crashlytics` 8.x, a new optional peer reached by its registered plugin name, so games do not depend on the npm package): `createCapacitorPlatformGateway` exposes `crashReporter` and, when the shell has the plugin, reports uncaught errors and unhandled rejections as non-fatal (`crashReporting: false` opts out; `crashReporting: { requireConsent: true }` holds JavaScript reports until `setCollectionEnabled(true)`). The kit adds the target, build id, app version, and adapter as custom keys; reports may also carry the game-supplied context keys, breadcrumbs (`log`), exception messages, and stack frames (function, file path, line), all sanitized and redacted first. The kit never sets a player id or Crashlytics user id. The player's stored collection choice is applied to the native SDK again at every start and retried until the SDK takes it. `mpgd target init capacitor --providers crash-reporting` installs the plugin into the shell and the Crashlytics Gradle plugin 3.0.8 into a newly generated Android project, and refuses an existing Android project without that Gradle plugin, whose app would stop at startup. The native store-policy preflight fails a production build of a shell with the plugin when its platform's Firebase config file is missing or, on Android, the Gradle plugin is not applied. Games and shells that do not request the provider are unchanged. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/adapter-ait@0.21.1, @mpgd/adapter-browser@0.12.1, @mpgd/adapter-capacitor@0.16.0, @mpgd/adapter-devvit@0.14.4, @mpgd/adapter-verse8@0.7.13, @mpgd/analytics@0.5.5, @mpgd/bridge@0.16.4, @mpgd/capacitor-play-billing@0.4.2, @mpgd/capacitor-storekit@0.4.2, @mpgd/catalog@0.11.3, @mpgd/game-runtime@0.8.6, @mpgd/game-services@0.30.2, @mpgd/i18n@0.6.26, @mpgd/platform@0.32.0, @mpgd/target-config@0.24.1

## 0.60.0 — 2026-10-26

### Added

- [ad44c769](https://github.com/imjlk/mpgd-kit/commit/ad44c7692fb8fa281ad662c272b07602d3962cd5) Google Play releases beyond the internal track. `mpgd deploy submit` and `mpgd deploy run` take `--track` (`internal` by default, `alpha`, `beta`, `production`, a closed-testing track name, or a form-factor track), `--status draft|completed|inProgress`, `--user-fraction` for a staged rollout, `--release-notes` (Play Console `<en-US>…</en-US>` blocks or JSON, 500 characters per language) and `--confirm-production`, which production releases and staged rollouts require; `deploy submit` also takes `--mapping-file` (uploaded with `edits.deobfuscationfiles.upload`) and `--dry-run`. A profile's `preapproved-internal-test` approval covers only the internal track. The new release supersedes an in-progress or halted rollout (a draft supersedes an older draft); every other release on the track is sent back unchanged, and no other track is touched. When Play answers "Only releases with status draft may be created on draft app.", the release is re-staged and committed as a draft, with `releaseStatus: "draft"` and `draftAppFallback: true` in the result, for a first rollout from Play Console. The new `mpgd deploy rollout --action update|halt|resume|complete` changes a release already on a track without a bundle. Android submission checkpoints record a `playReleaseSha256` of the release options so a resumed edit is never committed with other options; without release flags the internal submission, its track body and its checkpoint are unchanged. New exports: `createPlayReleaseRequest`, `parsePlayReleaseNotes`, `planVerifiedAndroidBundleSubmission`, `planRecordedAndroidSubmission`, `changePlayRollout`, `PlayRolloutUncertainError` and their types; `PlayInternalSubmissionResult` gains `releaseStatus` and `draftAppFallback`, and its `track` is a string. A release-state file whose Android checkpoint was written with release flags (it carries `playReleaseSha256`) needs this CLI version or newer; older CLIs reject it as malformed. Runs without release flags never write the field. — Thanks @imjlk!
- [3f006f1e](https://github.com/imjlk/mpgd-kit/commit/3f006f1e719b6f51d33b7ad3cb4eb75de2d799e6) `mpgd target init capacitor --providers notifications` now wires iOS push into an iOS project it generates: `App/App.entitlements` with `aps-environment` (set as `CODE_SIGN_ENTITLEMENTS` on the App target), the AppDelegate forwarding of the APNs registration callbacks to `@capacitor-firebase/messaging`, and the reference shell's cold-start notification-tap forwarder in `SceneDelegate`. An existing iOS project is not rewritten; the initializer prints each missing piece with the exact edit. `mpgd target build ios` checks a shell that installs `@capacitor-firebase/messaging` for the entitlement and both forwarders and fails a `production` build while one is missing, and warns while the App target does not bundle `GoogleService-Info.plist`. The iOS store export of such a shell also reads the signed IPA's entitlements and fails unless `aps-environment` is `production` (a profile without the Push capability, or an export with a development profile). — Thanks @imjlk!
- [37dc0917](https://github.com/imjlk/mpgd-kit/commit/37dc0917b9c1fc2f2743a676760effadf071f30c) `mpgd deploy promote --from <track> --to <track>` releases a Google Play build that is already on one track on another track with `edits.tracks.update`, uploading nothing, so the build that passed closed testing is the one that reaches production. It promotes the whole source release containing `--version-code` (refused unless that version is on the source track), or the source track's only completed release, takes `--status draft|completed|inProgress`, `--user-fraction` and `--release-notes` (the source release's notes by default), refuses draft and halted sources, needs `--approve` and, for a production target or a staged rollout, `--confirm-production` before any request, and has `--dry-run`. A version already on the target with the same options reports `unchanged`; other options are refused. New exports: `promotePlayRelease`, `PlayPromoteUncertainError`, `PlayPromoteInput`, `PlayPromoteResult`. — Thanks @imjlk!

### Patch changes

- [1d2d74e0](https://github.com/imjlk/mpgd-kit/commit/1d2d74e058e6fae18e7d5b4d1850b29a94c6165e) Optional review providers distinguish opaque native requests from explicit store-page navigation. Add an opt-in target integration, persisted visit/play/cooldown policy, AIT Review.request, Capawesome AppReview for explicitly selected mobile stores, and Microsoft/registered ONE store or Verse8 listing helpers. Unsupported hosts have no prompt or storage activity; no outcome claims that a review was displayed or submitted. Import review adapters by subpath so unused SDKs stay out of browser and inline bundles. — Thanks @imjlk!
- Updated dependencies: @mpgd/adapter-ait@0.21.0, @mpgd/adapter-browser@0.12.0, @mpgd/adapter-capacitor@0.15.0, @mpgd/adapter-devvit@0.14.3, @mpgd/adapter-verse8@0.7.12, @mpgd/analytics@0.5.4, @mpgd/bridge@0.16.3, @mpgd/capacitor-play-billing@0.4.1, @mpgd/capacitor-storekit@0.4.1, @mpgd/catalog@0.11.2, @mpgd/game-runtime@0.8.5, @mpgd/game-services@0.30.1, @mpgd/i18n@0.6.25, @mpgd/platform@0.31.0, @mpgd/target-config@0.24.0

## 0.59.0 — 2026-10-26

### Patch changes

- Updated dependencies: @mpgd/adapter-ait@0.20.7, @mpgd/adapter-browser@0.11.10, @mpgd/adapter-capacitor@0.14.0, @mpgd/adapter-devvit@0.14.2, @mpgd/adapter-verse8@0.7.11, @mpgd/analytics@0.5.3, @mpgd/bridge@0.16.2, @mpgd/capacitor-play-billing@0.4.0, @mpgd/capacitor-storekit@0.4.0, @mpgd/catalog@0.11.1, @mpgd/game-runtime@0.8.4, @mpgd/game-services@0.30.0, @mpgd/i18n@0.6.24, @mpgd/platform@0.30.0, @mpgd/target-config@0.23.10

## 0.58.0 — 2026-10-26

### Added

- [6ce27613](https://github.com/imjlk/mpgd-kit/commit/6ce27613a430cde2cf13ffd7bac4e842f29cb296) Android advertising pushes in the notifications starter (AR1). `mpgd target init capacitor --providers notifications` declares the kit's advertising renderer (`dev.mpgd.capacitor.AdvertisingMessagingService`, with the `dev.mpgd.notifications.advertising_renderer` meta-data) as the shell's Firebase messaging service in a newly generated Android project and removes the one `@capacitor-firebase/messaging` declares; for an existing Android project it prints the manifest lines to add. It now also needs the game's `@mpgd/adapter-capacitor` to export `readCapacitorAdvertisingPushRenderer`. A game created with `--providers notifications` maps the sample `events` advertising topic to `android` too (channel `mpgd-advertising`), sets `shellRendersAdvertising: true` in `notifications/deployment.json`, and passes the renderer read to the Capacitor provider; the backend sends Android advertising only to installations whose shell registered the renderer. Existing games are unchanged. — Thanks @imjlk!
- [78e90728](https://github.com/imjlk/mpgd-kit/commit/78e907288f96d2a301a31fbac201c6de7a7c1990) The generated game's Restore Purchases control says "Restored to this device" (Korean: "이 기기로 구매를 복원했습니다") when the backend granted this player a purchase another guest of the same store account made or holds (a reinstall, a new device, a second device), and "This purchase is already in use on the maximum number of devices" (Korean: "이 구매는 이미 허용된 최대 기기 수에서 사용 중입니다") when the backend's holder limit refused it. `createStarterRestorePurchases` reports `restoredHere` and `atHolderLimit`; the template README explains restore sharing. — Thanks @imjlk!
- [b428376e](https://github.com/imjlk/mpgd-kit/commit/b428376e300f00fd2f68e802d7907c9384823944) Generated games show a Restore Purchases control: a lobby button in the Phaser template and a corner button in the lite template, on targets that sell through a store and have a Game Services client. It runs `monetizationRecovery.restorePurchases()` (`src/platform/restorePurchases.ts`), so grants still come only from the backend ledger, and reports how many purchases were confirmed. On the App Store and Google Play, where purchases are bound to the signed-in player, it asks the player to sign in instead of restoring without an authenticated session. — Thanks @imjlk!
- [d358f084](https://github.com/imjlk/mpgd-kit/commit/d358f08493ab2e466d6958b02ecab074786abba2) Generated games that start offline can still buy once the network returns. `createStarterGuestSignIn` (`src/platform/guestIdentity.ts`) retries a failed boot sign-in in the background (5 s, 15 s, 1 min, then every 5 min, and at once on the `online` event) and once more before each purchase or Restore Purchases tap. Until it succeeds the run uses session-gated game services (`src/platform/sessionGatedServices.ts`): purchases sign in first and are refused before any store sheet opens when that fails (`failed` with the retryable diagnostic `STARTER_SESSION_REQUIRED`, so the game action coordinator stays usable), rewarded ads stay off, and the purchase, restore, and notification services come up for the server player (never the platform's local placeholder) as soon as a sign-in succeeds. The Restore Purchases control then says it could not reach the game server and stays tappable as a retry (new `needs-connection` outcome), and the no-identity message reads "Restoring purchases needs a game server session". — Thanks @imjlk!
- [b428376e](https://github.com/imjlk/mpgd-kit/commit/b428376e300f00fd2f68e802d7907c9384823944) `mpgd deploy run` stamps the reserved Android `versionCode`/`versionName` and iOS `CURRENT_PROJECT_VERSION`/`MARKETING_VERSION` into the build's staged copy of the native shell, so a release no longer needs a commit of the next numbers. The source shell keeps every other identity check (package/bundle ID, suffixes, setters, xcconfig), and the signed AAB or archived app and IPA are still checked against the reserved numbers. Manual `mpgd target build` runs opt in with `MPGD_NATIVE_VERSION_STAMP=1`; without it the source must hold the exact numbers, as before. — Thanks @imjlk!
- [d358f084](https://github.com/imjlk/mpgd-kit/commit/d358f08493ab2e466d6958b02ecab074786abba2) Generated games sign in as a server-issued guest. With `VITE_MPGD_IDENTITY_URL` set to the kit's reference guest identity Worker, the new `src/platform/guestIdentity.ts` issues a guest on the first launch and restores it from the device's Keychain or Keystore after that (rotating refresh token, installation id in the same secure store), sets the server session with `setStarterServerSession`, and makes the server player the game services' `playerId`. StoreKit's `appAccountToken` and Google Play's `obfuscatedAccountId` are now bound to that server player (`setStarterCommerceServerPlayer` in `commerceAccountBinding.ts`) instead of requiring an authenticated platform session, so iOS purchases can start for a guest. A session the identity service ended is replaced by a new guest; offline at launch, purchases are refused until the next launch signs in. Without the variable nothing changes: the native shell's local player binds no purchase, and StoreKit's error now names the missing server session. The Restore Purchases control's no-session message now asks the player to connect to the game server instead of signing in. — Thanks @imjlk!
- [b428376e](https://github.com/imjlk/mpgd-kit/commit/b428376e300f00fd2f68e802d7907c9384823944) iOS shells declare export compliance. `mpgd target init capacitor` writes `ITSAppUsesNonExemptEncryption` = false into a newly generated iOS project's `Info.plist` (keeping a value the game already set) and replaces the template's 32-bit `armv7` device capability with `arm64`; a native build warns when an existing shell lacks either. The TestFlight submission now reads the build's TestFlight internal state (`asc builds build-beta-detail view`) after processing: a build waiting for the export-compliance answer is `action-required`, a still-processing one is `processing`, and only `READY_FOR_BETA_TESTING`/`IN_BETA_TESTING` builds are added to the internal group and can be `testflight-ready`. — Thanks @imjlk!
- [b428376e](https://github.com/imjlk/mpgd-kit/commit/b428376e300f00fd2f68e802d7907c9384823944) iOS shells bundle an app-level `PrivacyInfo.xcprivacy`. `mpgd target init capacitor` adds it to the App group and Resources phase of a newly generated iOS project (no tracking, no tracking domains, and no required-reason APIs, since the App target's own code uses none; Capacitor core and `@mpgd/capacitor-game-services` ship their own manifests). A native build warns when an existing shell's App target does not bundle one. — Thanks @imjlk!
- [b428376e](https://github.com/imjlk/mpgd-kit/commit/b428376e300f00fd2f68e802d7907c9384823944) Native shells follow the game's design orientation and iOS device family. `mpgd.game.json` takes `native.orientation` (`portrait`, `landscape` or `any`; the Phaser template sets `landscape`, the lite template `any`) and the ios target in `mpgd.targets.json` takes `metadata.iosDeviceFamily` (`universal`, the default, or `iphone`). `mpgd target init capacitor` writes them into newly generated projects: the iPhone `UISupportedInterfaceOrientations` (iPad keeps all four, as Apple's TN3192 asks), `TARGETED_DEVICE_FAMILY`, and the Android launcher's `android:screenOrientation` plus `android:appCategory="game"`, which keeps the lock on Android 16 large screens. A native build fails in `production` when an existing shell contradicts a configured setting. — Thanks @imjlk!
- [cdcfeba7](https://github.com/imjlk/mpgd-kit/commit/cdcfeba796d06cae539e3daec621718e20af58c2) Account deletion in generated games and on their legal site.
  
  - The Phaser lobby and the lite template show "Delete account" while a server-backed session is signed in (App Store guideline 5.1.1(v), Google Play's account deletion requirement). The first tap explains in English and Korean what is erased and what is kept (purchase records for five years, without the player id) and that purchases are not refunded; only "Delete permanently" deletes, and it first asks the identity service for a deletion confirmation with the guest session's refresh token (`starterAccountDeletionConfirmation(session)` as `requestConfirmation`; `StarterServerSession.requestAccountDeletionConfirmation`), so a stolen access token alone cannot delete the account. A session the identity service refused after a lost answer reads as the completed deletion. In a run whose guest sign-in failed at boot, the session-gated services expose `accountDeletion` once the player signs in and announce it with `onReady`, so the lobby entry and the lite button appear then. The device then forgets the guest session's secure credentials and the purchase journal (kept when the deletion is only inferred from a refused session after a lost answer), runs steps registered with `onStarterAccountDeleted` (the notifications overlay unregisters its runtime there), and reloads the game (`src/platform/deleteAccount.ts`).
  - `mpgd legal build` and `check` build an optional `legal/delete-account.html` into `/delete-account/`, print where to enter its URL in Play Console (Data safety), warn while it is missing or has `[REPLACE: …]` markers, refuse to build while another page links to `/delete-account/` without it (no dead deletion links), and treat an output left without its source as stale. The starter ships the page, and its privacy policy, support, and terms pages link it. — Thanks @imjlk!

### Changed

- [b428376e](https://github.com/imjlk/mpgd-kit/commit/b428376e300f00fd2f68e802d7907c9384823944) The generated privacy policy (`legal/privacy.html`) is a fuller starting point for store review: the data the kit's features process, the third-party services (Google Play Billing, StoreKit, Firebase Cloud Messaging, AdMob/UMP, Cloudflare), retention, an account and data deletion section with a placeholder for the deletion URL, player choices, children, and contact, with `[REPLACE: …]` markers for what only the game owner can fill in. — Thanks @imjlk!
- [b428376e](https://github.com/imjlk/mpgd-kit/commit/b428376e300f00fd2f68e802d7907c9384823944) Ads declarations for store releases. `mpgd legal build` serves `app-ads.txt` at the legal site's root: a game-owned `legal/app-ads.txt` verbatim, or Google's AdMob line for `ads.admob.publisherId` in `mpgd.game.json` (`mpgd legal check` covers it too). `mpgd target init capacitor` declares `com.google.android.gms.permission.AD_ID` in a newly generated Android project when the shell installs `@capacitor-community/admob` and removes it from the merged manifest otherwise; `ads.admob.advertisingId: "removed"` in `mpgd.game.json` records a deliberate no-advertising-ID policy (for example a child-directed game) and keeps the removal with AdMob. **Existing games with AdMob:** a native build now fails in `production` when a shell with AdMob lacks the Android `com.google.android.gms.ads.APPLICATION_ID` meta-data or the iOS `GADApplicationIdentifier` (the SDK stops the app at launch) or still removes the advertising ID permission, and warns about a missing `SKAdNetworkItems` entry for Google or a shell without AdMob that does not remove the permission. — Thanks @imjlk!
- [b428376e](https://github.com/imjlk/mpgd-kit/commit/b428376e300f00fd2f68e802d7907c9384823944) Generated games ignore signing and store credentials: `*.p12`, `*.p8`, `*.mobileprovision`, `*.provisionprofile`, `*.keystore`, `*.jks` and `*.pepk`. `google-services.json` and `GoogleService-Info.plist` stay committed on purpose: Firebase documents them as non-secret, and `mpgd deploy run` builds from a pinned Git checkout that needs them. Existing games add the same lines to their own `.gitignore`; `mpgd kit upgrade` does not edit it. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/adapter-ait@0.20.6, @mpgd/adapter-browser@0.11.9, @mpgd/adapter-capacitor@0.13.0, @mpgd/adapter-devvit@0.14.1, @mpgd/adapter-verse8@0.7.10, @mpgd/analytics@0.5.2, @mpgd/bridge@0.16.1, @mpgd/capacitor-play-billing@0.3.10, @mpgd/capacitor-storekit@0.3.10, @mpgd/catalog@0.11.0, @mpgd/game-runtime@0.8.3, @mpgd/game-services@0.29.0, @mpgd/i18n@0.6.23, @mpgd/platform@0.29.0, @mpgd/target-config@0.23.9

## 0.57.0 — 2026-10-25

### Added

- [dd51d8e9](https://github.com/imjlk/mpgd-kit/commit/dd51d8e9a6d994b1c2cefcd5adaf90e304953a6d) A game created with `--providers notifications` runs the notifications runtime on Reddit. The generated Devvit server serves the runtime's backend (`createDevvitNotificationsBackendBridgeHandler`) over the notifications service its scheduler tasks already run, and the Reddit gateway builder sets `createDevvitNotificationsBackend` as the starter's hosted backend (`setStarterHostedNotificationBackend` in `src/platform/notificationBackend.ts`, used only for that config target and created on first use). The settings screen then shows the reminder switches on Reddit once the player is logged in; advertising and night consent stay off there, since Devvit delivers `service` and `requested` topics only. The kit's and the template's Devvit server bridges take the backend handler as `notificationsBackend` and answer `NOTIFICATIONS_CONFIGURATION_REQUIRED` without it. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/adapter-ait@0.20.5, @mpgd/adapter-browser@0.11.8, @mpgd/adapter-capacitor@0.12.5, @mpgd/adapter-devvit@0.14.0, @mpgd/adapter-verse8@0.7.9, @mpgd/analytics@0.5.1, @mpgd/bridge@0.16.0, @mpgd/capacitor-play-billing@0.3.9, @mpgd/capacitor-storekit@0.3.9, @mpgd/catalog@0.10.8, @mpgd/game-runtime@0.8.2, @mpgd/game-services@0.28.1, @mpgd/i18n@0.6.22, @mpgd/platform@0.28.0, @mpgd/target-config@0.23.8

## 0.56.0 — 2026-10-24

### Patch changes

- [79f28520](https://github.com/imjlk/mpgd-kit/commit/79f2852070b591ebaa5fb7a35fda1ddf3a4032d2) Allow an explicitly enabled Devvit Realtime permission during target artifact smoke checks. Preserve boolean validation, disabled defaults, and separate payment-readiness checks for custom multiplayer wrappers.

  Allow an empty Devvit product catalog for historical order/refund callbacks when the effective target also exposes no enabled products. Continue requiring the products file, internal fulfillment/refund endpoints, IAP readiness, unique SKUs, and exact catalog agreement. — Thanks @imjlk!
- Updated dependencies: adapter-ait@0.20.4, adapter-capacitor@0.12.4, adapter-devvit@0.13.6, adapter-verse8@0.7.8, analytics@0.5.0, capacitor-play-billing@0.3.8, capacitor-storekit@0.3.8, game-runtime@0.8.1, game-services@0.28.0

### Added

- [fc9158f3](https://github.com/imjlk/mpgd-kit/commit/fc9158f34c54c1d88cafc040e7584e0fa9ebb69b) The starter's `serverSession.ts` recommends `createGuestServerSession(coordinator)` from `@mpgd/game-services`: it answers the coordinator's stable `sessionFamilyId`, which the notifications runtime and the game-services Worker need, instead of a view's rotating `sessionId`.

  Generated games gain `src/platform/developmentServerSession.ts`. On the Vite dev server in the development mode, `VITE_MPGD_DEV_NOTIFICATION_SESSION=<playerId>` (or `<playerId>.<installationId>`) signs the game in with an unauthenticated development session, so the notification settings record consent against a local Worker run with `MPGD_ALLOW_INSECURE_DEVELOPMENT_NOTIFICATION_SESSIONS` before the game has an identity service. It applies to the notifications backend only: the commerce client keeps the session the game set, or none. A normal `vite build` drops it. Any `setStarterServerSession` call turns it off, and the first call after it was in use warns. The game's notifications guide gains a "Try it locally" section. `mpgd target init capacitor --providers notifications` writes the new module next to `serverSession.ts`, and leaves it out, with a warning, for a game whose own `serverSession.ts` does not import it. — Thanks @imjlk!

### Changed

- [6f735409](https://github.com/imjlk/mpgd-kit/commit/6f73540926badd80b98e4ae547c5a1a279154033) The generated game's notifications guide ("Try it locally") binds the local game-services Worker to `127.0.0.1` and points at mpgd-kit's live test runbook (`docs/NOTIFICATIONS_LIVE_TEST.md`) for real pushes, instead of suggesting the service-account key go into `.dev.vars` in the checkout. — Thanks @imjlk!

## 0.55.0 — 2026-10-21

### Minor changes

- [a2f31f14](https://github.com/imjlk/mpgd-kit/commit/a2f31f141434f432121c90a7c7511d6ef9cd1196) Check current stable Devvit SDK and CLI versions before target upload, publish, and playtest, including every directly declared `devvit` / `@devvit/*` package and the adapter-resolved SDK. Fail before upload on stale installs or unavailable registry checks; preserve exact pins and require rebuilding after upgrades. Update the adapter and starter to Devvit 0.15.0. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/adapter-ait@0.20.3, @mpgd/adapter-browser@0.11.7, @mpgd/adapter-capacitor@0.12.3, @mpgd/adapter-devvit@0.13.5, @mpgd/adapter-verse8@0.7.7, @mpgd/analytics@0.4.16, @mpgd/bridge@0.15.0, @mpgd/capacitor-play-billing@0.3.7, @mpgd/capacitor-storekit@0.3.7, @mpgd/catalog@0.10.7, @mpgd/game-runtime@0.8.0, @mpgd/game-services@0.27.2, @mpgd/i18n@0.6.21, @mpgd/platform@0.27.2, @mpgd/target-config@0.23.7

## 0.54.1 — 2026-10-21

### Patch changes

- [fef49ab1](https://github.com/imjlk/mpgd-kit/commit/fef49ab1919026405c27c3d8466825c346a4dcaa) `mpgd target build` and `mpgd target build-all` no longer record `uncommitted` or the kit commit as the game revision when the game checkout cannot be resolved. A missing or invalid `MPGD_SOURCE_GIT_SHA` fails those builds. Verification and preparation commands (`target smoke`, `smoke-all`, `doctor`, icon operations, and submission preflight) do not require a resolvable game revision. Release manifests now require `gitSha` to be a lowercase 40-character SHA, matching `kitGitSha`, and require effective-config and icon digests to be lowercase 64-character SHA-256 hex. — Thanks @imjlk!
- [dbc4e240](https://github.com/imjlk/mpgd-kit/commit/dbc4e2401f39563fc65ab0fb0663ff772297b8e9) `mpgd legal build` keeps legal sources and the generated site inside the project. A symlinked `artifacts` directory, a symlinked legal page such as `legal/privacy.html`, or any other symlink component on `legal-dir` or `out-dir`, is refused, including when the link target is also inside the project. The site is published by renaming a temporary directory created on the destination filesystem, so a crash cannot leave a truncated page and a mounted `artifacts` directory does not fail the rename with `EXDEV`.
  
  `mpgd kit upgrade` re-checks the planned game root, manifests, and lockfiles for symlink components immediately before each write, including rollback, and publishes those writes by renaming a temporary file. A game directory or parent swapped for a symlink after planning is no longer followed, and a `package.json` or lockfile swapped for a same-bytes symlink is no longer followed. — Thanks @imjlk!
- Updated dependencies: @mpgd/adapter-ait@0.20.2, @mpgd/adapter-browser@0.11.6, @mpgd/adapter-capacitor@0.12.2, @mpgd/adapter-devvit@0.13.4, @mpgd/adapter-verse8@0.7.6, @mpgd/analytics@0.4.15, @mpgd/bridge@0.14.3, @mpgd/capacitor-play-billing@0.3.6, @mpgd/capacitor-storekit@0.3.6, @mpgd/catalog@0.10.6, @mpgd/game-runtime@0.7.6, @mpgd/game-services@0.27.1, @mpgd/i18n@0.6.20, @mpgd/platform@0.27.1, @mpgd/target-config@0.23.6

## 0.54.0 — 2026-10-21

### Patch changes

- [38a4983d](https://github.com/imjlk/mpgd-kit/commit/38a4983d1abc03b5e7f151b12a2e57b9c1d834ad) `mpgd game create` and `pnpm create @mpgd/game` keep `$&`, `$'`, `` $` ``, and `$$` in a display title literal. Those sequences are no longer read as replacement patterns, so a title such as `Hit $&` no longer leaves `__GAME_TITLE__` in `notifications/topics.json` or injects the rest of a JSON file. Titles may also contain quotes and backslashes. Generated JSON, including `public/manifest.webmanifest`, escapes them, and single-quoted TypeScript titles escape quotes and backslashes, so the generated source still parses. Control characters and angle brackets are still refused.
  
  The generated notification settings scene wraps the outcome strip to the same 840px column as the list and moves the list down when that strip wraps, so the English stale-night consent message stays on the 960x540 canvas. — Thanks @imjlk!
- Updated dependencies: @mpgd/adapter-ait@0.20.1, @mpgd/adapter-browser@0.11.5, @mpgd/adapter-capacitor@0.12.1, @mpgd/adapter-devvit@0.13.3, @mpgd/adapter-verse8@0.7.5, @mpgd/analytics@0.4.14, @mpgd/bridge@0.14.2, @mpgd/capacitor-play-billing@0.3.5, @mpgd/capacitor-storekit@0.3.5, @mpgd/catalog@0.10.5, @mpgd/game-runtime@0.7.5, @mpgd/game-services@0.27.0, @mpgd/i18n@0.6.19, @mpgd/platform@0.27.0, @mpgd/target-config@0.23.5

### Added

- [f772a896](https://github.com/imjlk/mpgd-kit/commit/f772a8964437d512349736e609668792b480fbc1) A game created with `--providers notifications` gets a notifications backend once it has one to talk to: `createStarterNotificationBackend` now builds the notifications runtime (`@mpgd/platform/notifications-runtime`) over the game-services Worker's notification routes (`@mpgd/game-services/notifications/client`) when the game has `VITE_MPGD_GAME_SERVICES_URL` (a public https URL in production, the commerce client's rule) and has set its server-backed session with the new `setStarterServerSession`, and the target exposes a notifications provider. The runtime keeps its registration state in the platform storage, and the settings screen then shows the reminder, advertising, and night switches from the player's consent records. The runtime also loads the Worker's registry entry for its target (`GET /providers`) in the background and compares the provider with it; a Worker it cannot reach is logged and the runtime runs without the check. A Reddit game gets no Worker backend, since its notifications backend is the Devvit server. Without a URL or a session it returns `undefined`, as before, and warns once when the URL is set without a session. The Worker wiring lives in the new `src/platform/notificationBackend.ts`.
  
  Every generated game gains `src/platform/serverSession.ts` (`StarterServerSession`, `setStarterServerSession`, `resolveStarterServerSession`); when a session is set, the commerce client in `gameServices.ts` sends its header too. Nothing changes for a game that sets none. `mpgd target init capacitor --providers notifications` writes `serverSession.ts` into a game created by an earlier release that lacks it, next to the other notifications modules. `sessionId` must be the stable session-family id the identity service answers to `authenticateNotificationSession`, not a rotating one such as a `GuestSessionCoordinator` view's. — Thanks @imjlk!

## 0.53.0 — 2026-10-20

### Added

- [ce953b5b](https://github.com/imjlk/mpgd-kit/commit/ce953b5b319cf6358d3a1b7845022bcba811bf2d) `mpgd game create --providers notifications` (and `@mpgd/create-game --providers notifications`) adds the notifications v2 starter to a new Phaser or lite game:
  
  - `notifications/topics.json`, a topic catalog with the starter topics `daily-ready` and `streak-at-risk` (`requested`: off until the player turns them on), `friend-challenge` (`service`), a sample `advertising` topic for iOS (an Android FCM push cannot carry the opt-out action until the shell renders advertising natively, a follow-up), and the `consent-notice` topic with every `notices.copy` variant in Korean and English (decree art. 62-2 and 62-3 wording, `{{consentDate}}` in each);
  - `notifications/deployment.json` with `advertisingRules: "kr"` and an advertising sender whose contact placeholder `pnpm validate:notifications` refuses until it is replaced;
  - the Android and iOS gateways register the Capacitor notifications provider (FCM and local reminders, named Android channels, the opt-out action, and `openCapacitorNotificationSettings`); the Reddit gateway exposes the game-rendered opt-in and the Reddit login prompt; the generated Devvit server serves the opt-in and runs the notifications service in its scheduler tasks; the Apps in Toss wrapper reads the catalog's `targets.ait` mappings;
  - `integrations.notifications: "available"` for `android`, `ios`, and `ait` (Reddit stays `approval-required` until Reddit approves the app) and `integrations.identityUpgrade: "available"` for `reddit`;
  - a game-rendered notification settings screen (a Phaser scene, or a DOM panel in the lite template) for the OS or host permission, reminder topics, 광고성 정보 수신동의, and night consent, recorded through the notifications runtime and shown from the player's latest backend consent records (never a device-side copy); night consent is offered only while advertising consent is granted and is withdrawn with it; and `docs/NOTIFICATIONS.md`.
  
  The game declares `@capacitor-firebase/messaging` 8.5.2, `@capacitor/local-notifications` 8.3.1, and `firebase` 12.19.0. Without `--providers notifications` a generated game is unchanged. — Thanks @imjlk!
- [ce953b5b](https://github.com/imjlk/mpgd-kit/commit/ce953b5b319cf6358d3a1b7845022bcba811bf2d) `mpgd target init capacitor --providers notifications` adds notifications to an existing game's game-owned Capacitor shell: it installs `@capacitor-firebase/messaging` and `@capacitor/local-notifications` into the shell (at the game's installed versions, else 8.5.2 and 8.3.1) and declares them and `firebase` in the game (a game's own `firebase` must be in the messaging plugin's peer range, `^12.6.0` for the starter's plugin, or the initializer stops before writing), syncs a preserved native project, and, when a Capacitor gateway is still the template's (store-wired or not), wires the notifications provider into it and writes the starter modules and catalog the gateway reads, keeping any the game already has. A game-owned gateway is only checked. It refuses a game or shell that lists `@capacitor/push-notifications`, drops `SCHEDULE_EXACT_ALARM` from a newly generated Android project's manifest, and warns about an existing manifest that keeps it, about missing `google-services.json` and `GoogleService-Info.plist`, and that the settings screen is not added to an existing game. `mpgd.native-shell.json` records the plugins under `providers.notifications`. — Thanks @imjlk!

### Changed

- [ce953b5b](https://github.com/imjlk/mpgd-kit/commit/ce953b5b319cf6358d3a1b7845022bcba811bf2d) `@mpgd/adapter-ait/notification-config` exports `extractAitNotificationTopicConfig(catalog, { target, sourceLabel })`, which reads the `notificationTopics` of `installAitHostBridge` from a notification topic catalog's `targets.ait` mappings (`templateSetCode`, `agreement`). The catalog is checked with `validateNotificationTopicCatalog` from `@mpgd/catalog` (now a dependency) and the Apps in Toss registry entry, so for the Apps in Toss target the wrapper refuses what `pnpm validate:notifications` refuses, including an advertising topic mapped for Apps in Toss; other targets' mappings and the deployment are left to `pnpm validate:notifications`.
  
  The generated Apps in Toss wrapper reads the game's notification topic catalog at build time (`MPGD_NOTIFICATION_TOPICS_FILE`, else `notifications/topics.json` when it exists) and passes its Apps in Toss topics to the host bridge, so notifications v2 agreements and landings work once the game maps its console templates. Without a catalog or a mapping the wrapper behaves as before. — Thanks @imjlk!

### Patch changes

- [51c191fb](https://github.com/imjlk/mpgd-kit/commit/51c191fba835645cc6d4b09aa8ff11b16d06ff4f) Document the official ONEstore Web SDK skill installation and explicit refresh workflow for ONEplay consumers, with a local SDK version drift check and game-owned lifecycle/authentication acceptance requirements.
  
  Check the actual exported SDK URL rather than comments, and correct the installed sample with a shared browser bootstrap and mandatory server purchase verification hook. Preserve these local corrections when refreshing the official skill. — Thanks @imjlk!
- Updated dependencies: @mpgd/adapter-ait@0.20.0, @mpgd/adapter-browser@0.11.4, @mpgd/adapter-capacitor@0.12.0, @mpgd/adapter-devvit@0.13.2, @mpgd/adapter-verse8@0.7.4, @mpgd/analytics@0.4.13, @mpgd/bridge@0.14.1, @mpgd/capacitor-play-billing@0.3.4, @mpgd/capacitor-storekit@0.3.4, @mpgd/catalog@0.10.4, @mpgd/game-runtime@0.7.4, @mpgd/game-services@0.26.0, @mpgd/i18n@0.6.18, @mpgd/platform@0.26.0, @mpgd/target-config@0.23.4

## 0.52.0 — 2026-10-19

### Patch changes

- Updated dependencies: adapter-ait@0.19.0, adapter-browser@0.11.3, adapter-capacitor@0.11.1, adapter-devvit@0.13.1, adapter-verse8@0.7.3, analytics@0.4.12, bridge@0.14.0, capacitor-play-billing@0.3.3, capacitor-storekit@0.3.3, catalog@0.10.3, game-runtime@0.7.3, game-services@0.25.1, i18n@0.6.17, platform@0.25.0, target-config@0.23.3

## 0.51.0 — 2026-10-19

### Changed

- The generated Devvit server bridge (`apps/target-devvit/src/server/bridge.ts`) takes an optional `notifications` handler, `createDevvitNotificationsV2BridgeHandler` from `@mpgd/adapter-devvit/server`, which serves the `notifications.v2.*` methods. The generated entrypoint does not pass one yet, so every v2 method keeps answering `NOTIFICATIONS_V2_UNAVAILABLE` there; a handler that throws answers a retryable `NOTIFICATIONS_TEMPORARILY_UNAVAILABLE`.
- The Devvit notifications service's own work runs on the Devvit scheduler. `@mpgd/adapter-devvit/server` adds `devvitNotificationSchedulerTasks` (`mpgd-notifications-dispatch` every minute and `mpgd-notifications-purge` every five minutes, with their `/internal/scheduler/...` endpoints), `devvitNotificationTaskForEndpoint`, and `runDevvitNotificationTask(service, task)`. A dispatch run is one `runScheduler` run of the service, so server reminders fire on Devvit along with the due sends: rounds of at most 10 due schedule entries and 10 due sends, starting no round after 20 seconds; the result counts the sends the run `touched`. A purge run deletes at most the store's `purgeLimit` rows of each kind; `createDevvitNotificationService` now builds its Redis store with `purgeLimit` 200 unless `storeOptions` names one. The generated Devvit app declares both tasks in `devvit.json` and routes them through `src/server/notificationTasks.ts`; without a notifications service the tasks do no work.

### Patch changes

- Updated dependencies: adapter-ait@0.18.0, adapter-browser@0.11.2, adapter-capacitor@0.11.0, adapter-devvit@0.13.0, adapter-verse8@0.7.2, analytics@0.4.11, bridge@0.13.2, capacitor-play-billing@0.3.2, capacitor-storekit@0.3.2, catalog@0.10.2, game-runtime@0.7.2, game-services@0.25.0, i18n@0.6.16, platform@0.24.0, target-config@0.23.2

## 0.50.1 — 2026-10-17

### Fixed

- [a4279dcd](https://github.com/imjlk/mpgd-kit/commit/a4279dcdc1f30e5f45efa93124288dc44685b88e) Read independently versioned runtime dependencies from the published CLI manifest when generating standalone Phaser and Lite games, instead of substituting the CLI version for packages such as `@mpgd/platform` and `@mpgd/target-config`. — Thanks @imjlk!

## 0.50.0 — 2026-10-16

### Added

- [94fcb2b4](https://github.com/imjlk/mpgd-kit/commit/94fcb2b458d4d8860741ffaf87ff47aaa98b47d7) Enable standalone Lite game generation with the independently versioned
  `@mpgd/lite-shell` package. Record its version in the packed CLI manifest so
  generation outside a Kit checkout never substitutes the CLI version. Validate
  the shell's installed ESM and NodeNext declarations and exercise packed Lite
  consumers in Windows acceptance. — Thanks @imjlk!

### Fixed

- [a95a29f5](https://github.com/imjlk/mpgd-kit/commit/a95a29f567267680cd3fe41fbbe4b9b75d29ccda) Fix Windows asset-pack path containment so sibling output directories are accepted while overlapping source/output roots and symlinked output paths remain rejected. — Thanks @imjlk!

## 0.49.0 — 2026-10-16

### Changed

- [d11a2f9b](https://github.com/imjlk/mpgd-kit/commit/d11a2f9b083c11ef9602f5afa4bfe74859089f9d) Generate TypeScript acceptance tools and a dedicated strict tools project for Phaser and Lite games. Include tools in check, lint, format, and fix commands, and document runtime-based JavaScript exceptions instead of using `.mjs` as the scripting default. — Thanks @imjlk!
- [d11a2f9b](https://github.com/imjlk/mpgd-kit/commit/d11a2f9b083c11ef9602f5afa4bfe74859089f9d) Align the compiler, typed script runner, lint, Evidence, graph, paths, and bundler toolchain on ttsc 0.32.1. Preserve runtime assertion checks and use the graph-specific native packages. — Thanks @imjlk!

### Added

- [143326c5](https://github.com/imjlk/mpgd-kit/commit/143326c5c36ddcfee0fe20522119fc6f5a3605af) Validate Devvit bundle names before writing files, including case collisions on
  Windows and conflicts with the configured public directory. Improve workspace
  build diagnostics for dependencies linked to another game's installation or the
  Kit store when a different workspace owns the active build.
  
  Expose the shared collision guard through `@mpgd/cli/devvit` and register it in
  shipped wrapper Vite configurations so staging watch/playtest builds enforce the
  same output rules as production builds.
  
  Workspace-generated wrappers load the guard from Kit TypeScript source without
  requiring prebuilt CLI output; standalone wrappers use the published subpath. — Thanks @imjlk!
- [7e495bc1](https://github.com/imjlk/mpgd-kit/commit/7e495bc140c0802374eb245beb425aa19b5cf1e7) Add a preview-first TypeScript tooling migration for existing generated games, with JavaScript and TypeScript runner customization detection, stale-plan protection, rollback limited to migration-owned lockfile updates, and parent-workspace boundaries.
  
  Block mixed child-package compiler versions and conflicting non-dev or peer
  toolchain declarations; recheck nested manifests and workspace configuration
  before applying a preview.
  
  Preserve untouched and concurrently edited files during rollback. Record lock
  ownership and explain safe manual recovery after an interrupted migration.
  
  Preserve modified lockfiles for inspection after refresh failure, reject nested
  parent-workspace migrations whose shared toolchain is not verified, and isolate
  lockfile refresh from inherited pnpm workspace selection. — Thanks @imjlk!

### Patch changes

- Updated dependencies: adapter-ait@0.17.1, adapter-browser@0.11.1, adapter-capacitor@0.10.1, adapter-devvit@0.12.1, adapter-verse8@0.7.1, analytics@0.4.10, bridge@0.13.1, capacitor-play-billing@0.3.1, capacitor-storekit@0.3.1, catalog@0.10.1, game-runtime@0.7.1, game-services@0.24.1, i18n@0.6.15, phaser-assets@0.9.1, platform@0.23.1, target-config@0.23.1

## 0.48.0 — 2026-10-15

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
- [785fd583](https://github.com/imjlk/mpgd-kit/commit/785fd58375ae9e60498a480317dbc26cd5fb6fbd) Fix Windows target builds by launching the active pnpm executable or JavaScript
  entrypoint directly instead of a global pnpm.cmd shim. Generated Phaser games
  enable pnpm's shell emulator so Microsoft Store scripts resolve their KIT path
  and POSIX environment defaults correctly on Windows. — Thanks @imjlk!
- [57862a64](https://github.com/imjlk/mpgd-kit/commit/57862a649f03c359a149ed9540a5fce58a320864) Make Devvit inline budget checks follow HTML attributes, JavaScript imports and
  CSS values instead of matching source text. Count inline style assets and distinct
  query URLs, and reject unverifiable external first-load resources when an inline
  budget is configured. Inspection reports external references without enforcing a
  budget. Entries with base href must emit artifact-relative URLs instead. — Thanks @imjlk!
- Updated dependencies: adapter-ait@0.17.0, adapter-browser@0.11.0, adapter-capacitor@0.10.0, adapter-devvit@0.12.0, adapter-verse8@0.7.0, analytics@0.4.9, bridge@0.13.0, capacitor-play-billing@0.3.0, capacitor-storekit@0.3.0, catalog@0.10.0, game-runtime@0.7.0, game-services@0.24.0, i18n@0.6.14, platform@0.23.0, target-config@0.23.0

### Minor changes

- [0234f853](https://github.com/imjlk/mpgd-kit/commit/0234f853cffff19e181587cef79fd0465144ed61) - The Microsoft Store submission preflight now checks the manifest's
    `start_url`, `scope`, and icon `src` with `normalizeRootRelativeRoute` from
    `@mpgd/platform/routes`: `.` followed by a route already in its normalized
    form. It now also refuses a URL whose path a client that percent-decodes it
    could read as another host, such as `./%2F%2Fevil.example/`. `@mpgd/platform`
    is now a dependency of the CLI.
  - Generated games pass the game's Apps in Toss app name to
    `createAitSandboxBridge({ appName })` in `pnpm dev:ait`. It is
    `MPGD_AIT_APP_NAME`, else the `ait` target's `metadata.appName`, else the game
    name, the same name the wrapper's host bridge uses. Before, the sandbox
    defaulted to `mpgd-kit` and refused the game's own `intoss://<app>` share
    links. — Thanks @imjlk!
- [8de63811](https://github.com/imjlk/mpgd-kit/commit/8de6381120ab6c7393cec3d6ec65190d3b63873d) Ship reusable C# Microsoft Store native bridge sources and a public locator.
  Game-owned callbacks provide login and commerce policy; common helpers validate
  the protocol and typed results, dispatch on the window UI thread, and cancel
  queued operations and suppress stale responses after navigation or closure.
  Align native catalog display-text validation with localized joiners, emoji and
  RTL price marks while preserving strict identifiers and rejecting unsafe controls. — Thanks @imjlk!
- [0b8cef09](https://github.com/imjlk/mpgd-kit/commit/0b8cef09fbcbc35bfc9982626f2ce5b873364425) Ship reusable PowerShell MSIX native acceptance helpers and expose their installed
  module path through @mpgd/cli/windows-native-tools. Consumers supply package
  identity, verified source metadata and optional payload/readiness/evidence callbacks.
  KIT and game CI share installation, process/runtime checks, receipts and cleanup. — Thanks @imjlk!
- [10199c08](https://github.com/imjlk/mpgd-kit/commit/10199c08b193a0cb01917f24d0b9760845062063) `mpgd game create` adds `--template lite` (default `phaser`) and
  `--renderer canvas` for a Phaser-free starter. The lite template reuses every
  platform gateway, target wrapper, and release workflow of the Phaser template,
  drops the Phaser scenes and asset manifest, depends on `@mpgd/lite-shell`, and
  makes the Devvit inline surface playable with the same lite shell. Devvit
  targets accept optional `inlineEntry` and `inlineBudget`
  (`maxGzipKb`, `forbidModules`, `deferredChunks`); `mpgd target smoke` checks
  the inline first-load graph only when `inlineEntry` is set, so existing
  targets are unchanged.
  
  Until the private lite-shell package is initially published, lite generation
  requires `--workspace`. Generated lite guidance identifies Canvas2D ownership.
  
  Lite generation configures its Reddit inline budget, preserves feed and history
  lifecycle, removes visibility listeners on disposal, and verifies HTML content
  and artifact boundaries along with linked first-load resources.
  Windows template paths are normalized before overlay selection, and persisted
  browser history navigation keeps the game alive. Inline budgets include static
  and stylesheet imports even when a filename appears in `deferredChunks`; only
  dynamic-import edges can be deferred.
  
  Explicit game disposal releases its owned audio binding, runtime and shell once. HTML first-load asset tags and attributes are matched case-insensitively.
  
  HTML media and preload bytes count toward the inline budget. LiteShell size and resize notifications report the Canvas renderer's effective DPR, and repeated fits skip redundant backing-store resizes.
  
  Responsive image candidates count conservatively toward the first-load budget, while data URLs remain embedded in the HTML byte count. Canvas DPR caps must be positive and finite. Inline layouts reserve all four native safe-area insets, including short screens, in both the example and generated lite template.
  
  Only primary pointer activations trigger gameplay taps. Generated Devvit guides substitute the game's title and slug. — Thanks @imjlk!
- [3dc12fde](https://github.com/imjlk/mpgd-kit/commit/3dc12fde93056d225400d5d0a770a98c2fe2209b) BREAKING: Commerce v2, PR C4: the generated game template (and the private
  starter it mirrors) follows the removal of the commerce v1 surface. A game
  created or upgraded with this release builds against `gateway.commerce` (the
  renamed `commerceV2`) and the required `commerce` capability block.
  
  - The Microsoft Store build gateway's purchase authority no longer declares
    `getEntitlements()`; entitlements come from the backend ledger through
    game-services.
  - The Verse8 build gateway no longer passes `loadEntitlements`, and the
    game-owned `StarterVerse8Agent8Client` port lost `getCommerceSnapshot()`;
    only `listPurchases()` is read.
  - The Apps in Toss wrapper (`apps/target-ait`) no longer passes the removed
    `readIapEntitlements` host option, and the Devvit server bridge
    (`apps/target-devvit/src/server/bridge.ts`) drops the `commerce.getEntitlements`
    case and the `nativeIap` capability key; its `runtime.getCapabilities` answer
    carries the `commerce` block.
  - `pnpm validate:starter-workflow` fails a starter or template that names a
    removed v1 commerce API (`nativeIap`, `getEntitlements`,
    `createMicrosoftStoreCommerceAdapter`, ...). — Thanks @imjlk!

### Changed

- [295435cd](https://github.com/imjlk/mpgd-kit/commit/295435cd3f960901596f21c6e60df4edfc749825) Reuse ait-kit for SDK 3.6 single-use anonymous authentication: expose a host code issuer and a server mTLS exchange method while retaining response bounds, cancellation, and authoritative session boundaries.
  
  Align generated AIT hosts and starter validation on official WebView SDK and CLI 3.6.0 so new projects can issue anonymous authentication codes. — Thanks @imjlk!

## 0.47.0 — 2026-10-12

### Minor changes

- [5871a314](https://github.com/imjlk/mpgd-kit/commit/5871a31405de4caddd7fbb5d252b452310dd44df) Commerce v2, PR C3: generated games wire every store provider from the
  catalog, and `mpgd target init capacitor --providers` installs the native
  store plugins.
  
  - Template wiring. `src/platform/buildGateways/capacitorAndroid.ts` registers
    `createCapacitorPlayBillingServiceProvider` and `capacitorIos.ts` registers
    `createCapacitorStoreKitServiceProvider` for the one-time catalog products
    with an `android` or `ios` SKU (`src/platform/commerceProducts.ts`), bound
    through the reference `src/platform/commerceAccountBinding.ts` (Play: the
    hex SHA-256 of `mpgd-commerce-account:<playerId>`; StoreKit: the same
    digest as a version 5 UUID; a guest binds nothing). A shell built without
    the native plugin still runs and the store answers
    `configuration-required`. `reddit.ts` passes `commerce` to the Devvit
    gateway from the catalog's `reddit` SKUs, `verse8.ts` passes
    `vxShop.purchases` from the game's Agent8 client (`verse8Agent8Client.ts`,
    absent by default, so VXShop stays off), and `microsoftStore.ts` uses
    `withMicrosoftStoreCommerceProvider` with the catalog's consumables. The
    Apps in Toss wrapper installs `iapProducts` from the catalog, and the
    Devvit server serves `createDevvitCommerceV2BridgeHandler` only when
    `devvit.json` sets `permissions.payments` and `payments.endpoints.fulfillOrder`
    and the catalog names a Reddit SKU (the shipped `devvit.json` keeps it off). New games depend on
    `@mpgd/capacitor-play-billing` and `@mpgd/capacitor-storekit`.
  - Game services. `createStarterGameServices` runs the commerce v2 reconciler
    over `createStorageMonetizationOperationStore`
    (`src/platform/monetizationJournal.ts`), the reference durable journal over
    `gateway.storage` (serialized compare-and-swap, `listRecoverable`,
    `listGranted`, `findByTransaction`, terminal records kept for 30 days and
    at most 100, an unreadable document never replaced), unless the game
    passes its own `operationStore`, and hands the catalog kinds and SKUs to
    the reconciler as `commerceProducts`. With a journal always present,
    versioned rewarded display is no longer policy-disabled by default;
    grants still come only from the backend ledger.
  - `mpgd target init capacitor --providers play-billing,storekit` pins one
    exact plugin version in the game-owned shell and the game (the game's
    installed copy, else the version this CLI ships with), lets `cap add` or
    `cap sync` register it, records it under `providers` in
    `mpgd.native-shell.json`, and replaces an unwired template gateway with the
    wired one (writing `commerceProducts.ts` and `commerceAccountBinding.ts`
    when missing); a game-owned gateway is never rewritten and gets a warning.
    It refuses a store id without its native target, a declared but
    uninstalled plugin, a shell pinned to another version than the game, and
    an installed plugin whose kit peers the game does not satisfy. The dry run
    lists every file it would write and the plugins it would install. Other
    provider ids stay selection metadata, and `--providers` is now refused
    with a clear message for every target other than `capacitor`. — Thanks @imjlk!

### Patch changes

- Updated dependencies: adapter-ait@0.16.0, adapter-capacitor@0.9.3, adapter-devvit@0.11.0, adapter-verse8@0.6.1, capacitor-play-billing@0.2.3, capacitor-storekit@0.2.3, game-runtime@0.6.6, game-services@0.23.0

## 0.46.1 — 2026-10-12

### Patch changes

- [2149670d](https://github.com/imjlk/mpgd-kit/commit/2149670dec731cf244ae05121dc87c5ee361adee) The generated Devvit target README now registers the optional Devvit MCP
  server with `mise --no-config exec node@22 -- npx -y @devvit/mcp@0.0.27`.
  `@devvit/mcp` 0.0.27 depends on `better-sqlite3` 11.9.1, which ships prebuilt
  binaries for Node 22 but not 24 and does not build on 26, and `--no-config`
  keeps mise-managed environment out of the server. The README also gives the
  plain `npx` form for hosts without mise. — Thanks @imjlk!

## 0.46.0 — 2026-10-12

### Patch changes

- Updated dependencies: adapter-ait@0.15.2, adapter-browser@0.10.2, adapter-capacitor@0.9.2, adapter-devvit@0.10.1, adapter-verse8@0.6.0, analytics@0.4.8, bridge@0.12.3, catalog@0.9.3, game-runtime@0.6.5, game-services@0.22.0, i18n@0.6.13, platform@0.22.0, target-config@0.22.1

## 0.45.0 — 2026-10-12

### Patch changes

- Updated dependencies: adapter-ait@0.15.1, adapter-browser@0.10.1, adapter-capacitor@0.9.1, adapter-devvit@0.10.0, adapter-verse8@0.5.0, analytics@0.4.7, bridge@0.12.2, catalog@0.9.2, game-runtime@0.6.4, game-services@0.21.1, i18n@0.6.12, platform@0.21.0, target-config@0.22.0

## 0.44.0 — 2026-10-12

### Patch changes

- Updated dependencies: adapter-ait@0.15.0, adapter-browser@0.10.0, adapter-capacitor@0.9.0, adapter-devvit@0.9.20, adapter-verse8@0.4.6, analytics@0.4.6, bridge@0.12.1, catalog@0.9.1, game-runtime@0.6.3, game-services@0.21.0, i18n@0.6.11, platform@0.20.0, target-config@0.21.3

## 0.43.0 — 2026-10-11

### Patch changes

- [6c0cdf1e](https://github.com/imjlk/mpgd-kit/commit/6c0cdf1e8bbd3a786db61fc12a8a02f29f69f3b5) Generated games now document how to ship stretchable UI art for Phaser 4
  `NineSlice`: untrimmed atlas frames carry `scale9Borders`, so scenes create
  them with `this.add.nineslice(x, y, key, frame)` instead of hard-coding slice
  insets. The workflow guide and `use-mpgd-kit` skill point to the optional
  external slicewright tool for generating and checking that art. — Thanks @imjlk!
- Updated dependencies: adapter-ait@0.14.1, adapter-browser@0.9.2, adapter-capacitor@0.8.0, adapter-devvit@0.9.19, adapter-verse8@0.4.5, analytics@0.4.5, bridge@0.12.0, catalog@0.9.0, game-runtime@0.6.2, game-services@0.20.0, i18n@0.6.10, platform@0.19.0, target-config@0.21.2

## 0.42.0 — 2026-10-11

### Patch changes

- Updated dependencies: adapter-ait@0.14.0, adapter-browser@0.9.1, adapter-capacitor@0.7.5, adapter-devvit@0.9.18, adapter-verse8@0.4.4, analytics@0.4.4, catalog@0.8.1, game-runtime@0.6.1, game-services@0.19.1, i18n@0.6.9, platform@0.18.0, target-config@0.21.1

## 0.41.0 — 2026-10-10

### Minor changes

- [03cb45e2](https://github.com/imjlk/mpgd-kit/commit/03cb45e2b6583934e04d758dab53fb451ec82b42) Add optional foreground performance collection to game acceptance, with bounded
  consumer-authored budgets, sample/cadence checks and fresh artifact provenance. — Thanks @imjlk!

### Patch changes

- Updated dependencies: adapter-ait@0.13.3, adapter-capacitor@0.7.4, adapter-verse8@0.4.3, game-runtime@0.6.0, phaser-assets@0.9.0, target-config@0.21.0

## 0.40.0 — 2026-10-10

### Minor changes

- [6f9c7c8e](https://github.com/imjlk/mpgd-kit/commit/6f9c7c8ee1d1170ce228230179c3a5573dfd2d24) Publish verified remote asset-pack objects through a bounded deployment-only S3
  surface using conditional PUT, checksum/metadata HEAD verification and an immutable
  manifest snapshot written last. Keep storage credentials in named environment
  variables and preserve pinned live revisions with explicit collision failures. — Thanks @imjlk!
- [0e7ecd56](https://github.com/imjlk/mpgd-kit/commit/0e7ecd56988cdcf08a63d55e051bfe39712c9d33) Add provider-neutral per-target asset-pack placement, offline dependency closure
  and revision-pinned URL routing. Build and stage verified local and remote objects
  with actual byte reports, configurable packaged-asset limits and bundle checks;
  wire the same policy into web, embedded-web and installed target builds. — Thanks @imjlk!
- [3ccec624](https://github.com/imjlk/mpgd-kit/commit/3ccec62425163c6e7fcd560670e3a3f01ace37e7) Prepare single-format audio assets through the verified file/ZIP delivery path
  with shared audio-cache leases, decoded PCM/duration bounds and explicit playback
  unlock ownership. Add an opt-in idle-gated prefetch scheduler with cancellable
  foreground admission and bounded, deduplicated warm resource ownership. The asset
  pack builder and delivery manifest now support audio file roles and MIME types. — Thanks @imjlk!

### Patch changes

- Updated dependencies: adapter-capacitor@0.7.3, phaser-assets@0.8.0, target-config@0.20.0

## 0.39.0 — 2026-10-09

### Added

- [537c6168](https://github.com/imjlk/mpgd-kit/commit/537c6168a902332e6c62ab0585d2cdfac946e51a) Add the ONE play H5 Web SDK target and browser adapter subpath, asynchronous host loading acknowledgements, synchronous exit checkpoints, platform asserted identity, audio/safe-area integration, and interstitial presentation handling that keeps uncertain native outcomes quarantined. Include target build, hosting headers, generated starter wiring and explicit server authority gates for subsequent monetization integrations. — Thanks @imjlk!
- [a483af3f](https://github.com/imjlk/mpgd-kit/commit/a483af3fb7f789a9edc71cc513e7c122d0b1e4b6) Add ONE play managed purchases with authenticated checkout intents, independent API V7 verification, ledger-before-consume or acknowledge finalization, signed PNS recovery and authoritative cancellation hooks. Map partial product detail batches and expose trusted native checkout presentation facts through the shared commerce contract and runtime. Keep subscriptions unsupported and server integrations required. — Thanks @imjlk!

### Patch changes

- Updated dependencies: adapter-ait@0.13.2, adapter-browser@0.9.0, adapter-capacitor@0.7.2, adapter-devvit@0.9.17, adapter-verse8@0.4.2, analytics@0.4.3, catalog@0.8.0, game-runtime@0.5.0, game-services@0.19.0, i18n@0.6.8, platform@0.17.0, target-config@0.19.0

## 0.38.0 — 2026-10-09

### Minor changes

- [2d35eb0e](https://github.com/imjlk/mpgd-kit/commit/2d35eb0ecd89eef1058e4b9983eb284f7ba38adc) Add a CrazyGames web target and the browser adapter's `/crazygames` entry point with official v3 SDK initialization, loading/gameplay reporting, and interstitial ads using the shared presentation contract. Basic Launch keeps monetization disabled; Full Launch enables configured interstitial placements. Rewarded ads and purchases remain unavailable pending independent backend verification. Generated starters enter free play directly and retain scene, lifecycle, and native presentation ownership through game-owned gameplay scopes. — Thanks @imjlk!

### Patch changes

- Updated dependencies: adapter-ait@0.13.1, adapter-browser@0.8.0, adapter-capacitor@0.7.1, adapter-devvit@0.9.16, adapter-verse8@0.4.1, analytics@0.4.2, catalog@0.7.8, game-runtime@0.4.0, game-services@0.18.1, i18n@0.6.7, platform@0.16.0, target-config@0.18.0

## 0.37.0 — 2026-10-09

### Added

- [b453182e](https://github.com/imjlk/mpgd-kit/commit/b453182e07aafc5e6db636422faa1bc29e3a97b7) Add a game-owned platform runtime and audio projection shared above scene lifetimes. Wire generated Phaser games to coordinated native presentation, registered late evidence recovery, application-owned journals and reconciliation, and scene-scoped action views. Preserve physical ownership after deadlines and prevent scene teardown from unmuting live ads. — Thanks @imjlk!

### Patch changes

- Updated dependencies: adapter-ait@0.13.0, adapter-browser@0.7.9, adapter-capacitor@0.7.0, adapter-devvit@0.9.15, adapter-verse8@0.4.0, analytics@0.4.1, bridge@0.11.0, catalog@0.7.7, game-runtime@0.3.0, game-services@0.18.0, i18n@0.6.6, platform@0.15.0, target-config@0.17.1

## 0.36.2 — 2026-10-04

### Patch changes

- Updated dependencies: adapter-capacitor@0.6.2, adapter-devvit@0.9.14, adapter-verse8@0.3.12, game-services@0.17.2

## 0.36.1 — 2026-10-04

### Patch changes

- [f6d8f7e4](https://github.com/imjlk/mpgd-kit/commit/f6d8f7e41f46a34f7b20c99810f717d244631bbf) Harden the Apps in Toss host bridge: reject game `storage.save`/`storage.load` keys under the adapter-reserved `mpgd:ait:` prefix so game code cannot forge completed purchase or promotion markers, bound the client-supplied rewarded-ad `idempotencyKey` to 1-256 visible characters and document it as evidence the backend reward authority must verify, restrict `fetchAitAuthority` to `https:` resources (plain `http:` only for `localhost`/`127.0.0.1`) while accepting only a string, a URL-like object (string `href`, recognized by shape so a cross-realm `URL` is covered), or a same-realm `Request`, and forwarding only the validated representation to the transport (the resolved `href` string, or the `Request` instance after its `url` validated), and cap launch-intent `puzzleId`/`challengeToken` values and nested `queryParams` size and entry count.
  
  The `@mpgd/cli` `phaser-game` template now selects the self-completing `aitSandbox` gateway only for a non-production build whose `BUILD_ID` is exactly `ait-sandbox` (the value `pnpm dev:ait` sets); every other AIT build, including other debug builds, uses the production `ait` gateway so purchases and rewards cannot be granted without the backend. — Thanks @imjlk!
- [c756ad82](https://github.com/imjlk/mpgd-kit/commit/c756ad8207ee79c31d183f0383603691539646e9) Patch security advisories in CLI runtime dependencies. `@mpgd/cli` now requires `undici` `^7.29.1` (TLS certificate validation bypass, cross-user information disclosure, and denial-of-service fixes) and `sharp` `0.35.5` (libheif fixes plus the librsvg use-after-free in GHSA-wq5f-xc86-pv6w, which affects SVG icon inputs on glibc-based Linux). These two bumps ship in the published package.
  
  The patched transitive versions of `postcss`, `nanoid`, `qs`, `brace-expansion`, `browserslist`, `baseline-browser-mapping`, and `protobufjs` are pinned through `pnpm-workspace.yaml` overrides, which apply only to this repository's workspace and CI; pnpm does not carry overrides into published packages. Consumers keep their own resolved transitive versions and should run `pnpm audit` and apply their own overrides as needed. — Thanks @imjlk!
- [a5f74351](https://github.com/imjlk/mpgd-kit/commit/a5f74351f967fe68d887785403d6a86949dc08dc) Harden the Capacitor shell and StoreKit finish path. `mpgd target init capacitor` now opts a freshly generated Android project out of cloud backups and Android 12+ device-to-device transfers: it sets `android:allowBackup="false"`, `android:fullBackupContent="@xml/backup_rules"` and `android:dataExtractionRules="@xml/data_extraction_rules"` on the manifest and writes both rule resources, which exclude the `root`, `file`, `database`, `sharedpref` and `external` domains. Native target builds inject a restrictive Content-Security-Policy meta tag into the staged shell `index.html` unless the game page already declares an enforcing `Content-Security-Policy` meta tag (a report-only policy does not count). `finishGrantedTransaction` on the StoreKit provider only finishes a transaction with the ledger entry ID that `recoverStoreKitPurchases` recorded from a backend answer in the current session, consumes that pair before the native call so overlapping finishes share one native call, and restores it when the native finish fails. This binds finishing to the recovery flow and blocks arbitrary or accidental finish calls; it is not a trust boundary against code that controls the recovery backend object, where the server-side `recoverPurchase` verification remains the real control. — Thanks @imjlk!
- [686ea3ab](https://github.com/imjlk/mpgd-kit/commit/686ea3ab494b30d1ffd81fe0d2132e43239d940c) Bound per-player cloud-save keys in generated Devvit targets. The `phaser-game` template now ships `apps/target-devvit/src/server/bridge.ts`, mirroring the kit wrapper: `storage.save` tracks each player's distinct keys in a `<game-name>:save-keys:<user>` hash, enforces `maxStorageKeysPerPlayer` inside a WATCH/MULTI/EXEC transaction, and rejects saves past the cap with `DEVVIT_STORAGE_KEY_LIMIT`, so one authenticated Reddit account can no longer exhaust the installation's shared Redis quota.
  
  Detect aborted Devvit Redis transactions correctly. `@devvit/redis` `TxClient.exec()` never resolves `null` for a WATCH conflict; it returns an empty array. The template bridge and the kit wrapper now treat an EXEC result with fewer entries than the queued commands as contention and retry instead of reporting an unwritten save as persisted. `createDevvitRedisPostOperationStore` applies the same rule: in addition to `null`, any EXEC result shorter than the number of queued mutations is retried as contention. — Thanks @imjlk!
- Updated dependencies: adapter-ait@0.12.7, adapter-browser@0.7.8, adapter-capacitor@0.6.1, adapter-devvit@0.9.13, adapter-verse8@0.3.11, game-services@0.17.1

## 0.36.0 — 2026-09-28

### Minor changes

- [631776aa](https://github.com/imjlk/mpgd-kit/commit/631776aace5a04e698605598f7f8a03f0683d84c) Add verified Android App Bundle submission to the Google Play internal test track, bind immutable build records to the artifact's actual signing certificate, and fail closed on uncertain uploads and commits. — Thanks @imjlk!
- [2822dedb](https://github.com/imjlk/mpgd-kit/commit/2822dedbe0e789517b69c2fb18c94340275b78dd) Prepare isolated iOS signing sessions for existing Capacitor archive and App Store export builds, including temporary P12 keychain import, provisioning profile preflight and cleanup, and generated export options. — Thanks @imjlk!
- [581a62f5](https://github.com/imjlk/mpgd-kit/commit/581a62f57d3f4cdfe4ca5b1c798322d582a0edd2) Add game-owned native deployment profiles, local environment diagnostics, and read-only deployment planning commands. — Thanks @imjlk!
- [48ac0949](https://github.com/imjlk/mpgd-kit/commit/48ac0949fcb7779e39b882cc706ed1b7dcf7b9ae) Add explicit native test deployment run, status and submit commands that reserve platform versions, build signed game-owned shells in pinned workspaces, persist immutable build records and resume Google Play or TestFlight submissions from leased remote checkpoints. — Thanks @imjlk!
- [1aff27ad](https://github.com/imjlk/mpgd-kit/commit/1aff27ad3dea6feccf5916cfcfd0e19323438585) Prepare Git-revision-pinned native release workspaces, verify installed Kit provenance and build outputs, and execute bounded build steps with redacted logs and cancellation cleanup. — Thanks @imjlk!
- [0f8c4f2c](https://github.com/imjlk/mpgd-kit/commit/0f8c4f2c7b3c545825c8e368d18737ee0e31af5d) Submit previously verified iOS IPA builds to App Store Connect and link processed builds to an internal TestFlight group using the pinned asc binary. Reinspect the staged IPA signature and release identity before any store mutation. — Thanks @imjlk!
- [e62c4ac8](https://github.com/imjlk/mpgd-kit/commit/e62c4ac836009814053da8d5d3bcedf15b4329c1) Build game-owned Android and iOS Capacitor targets from an installed CLI without requiring an mpgd-kit checkout. Preserve Kit package provenance in native release manifests. — Thanks @imjlk!
- [22f539e2](https://github.com/imjlk/mpgd-kit/commit/22f539e22dddf46b2adf4b984b905e75e1e4191c) Prepare isolated Android upload-signing sessions with temporary keystore restoration, certificate and private-key preflight, and an opt-in Gradle signing init script for existing native builds. — Thanks @imjlk!
- [35ca0077](https://github.com/imjlk/mpgd-kit/commit/35ca007769bcf76731a93d7938366de4f4a71557) Scaffold game-owned GitHub Actions workflows for protected-branch native test deployments using the packaged CLI, scoped credentials, artifact restore, and lightweight PR validation. — Thanks @imjlk!
- [12acab76](https://github.com/imjlk/mpgd-kit/commit/12acab763fdd1fbd8320a109bf2988a34fb25059) Reserve native platform versions in a game-owned Git release-state branch and persist immutable, content-hashed native build records for deployment orchestration. — Thanks @imjlk!

### Patch changes

- [721f6f9c](https://github.com/imjlk/mpgd-kit/commit/721f6f9cde3901e727ba2f7f7d11e344739a02e8) Add `measureTargetViewport` and `waitForTargetViewportMeasurement` so a game that boots inside a zero-sized surface (a hidden iframe, a collapsed embed or a background tab) starts once the host lays it out instead of failing viewport validation, and use them in the generated game template. — Thanks @imjlk!
- [2eab696f](https://github.com/imjlk/mpgd-kit/commit/2eab696f01af86e5ded41439ffd988e7c82a812d) Show non-blocking target configuration advisories alongside Kit dependency upgrade plans, including missing platform product and ad placement identifiers. — Thanks @imjlk!
- Updated dependencies: adapter-ait@0.12.6, adapter-browser@0.7.7, adapter-capacitor@0.6.0, adapter-devvit@0.9.12, adapter-verse8@0.3.10, analytics@0.4.0, catalog@0.7.6, game-services@0.17.0, i18n@0.6.5, platform@0.14.0, target-config@0.17.0

## 0.35.0 — 2026-09-25

### Minor changes

- [f01f6061](https://github.com/imjlk/mpgd-kit/commit/f01f6061abaf38ec914b6694cb35ee9db4e7324d) Add a game-owned Kit dependency upgrade planner that resolves each public Kit
  package's npm latest tag, checks declared peer compatibility, and can update
  configured target manifests and pnpm lockfiles with rollback on failure. — Thanks @imjlk!

## 0.34.0 — 2026-09-25

### Minor changes

- [13cd18f4](https://github.com/imjlk/mpgd-kit/commit/13cd18f432ca28cc89fc9e4da9828a24f0922042) Add isolated native target staging, explicit signed archive and iOS store export
  modes, and fail-closed inspection of the emitted binary identity and signature.
  Native release manifests now distinguish smoke artifacts from submission
  candidates; signed builds still require game-owned host signing credentials. — Thanks @imjlk!
- [3e01a3e8](https://github.com/imjlk/mpgd-kit/commit/3e01a3e8688a017e84a09854d35ee1f081db6e1d) Add a non-destructive game-owned Capacitor shell initializer that plans Android
  and iOS shell configuration, release identity, icon and backend inputs before
  writing. It does not bundle provider SDKs or overwrite existing native projects. — Thanks @imjlk!

### Patch changes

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
- Updated dependencies: adapter-ait@0.12.5, adapter-browser@0.7.6, adapter-capacitor@0.5.0, adapter-devvit@0.9.11, adapter-verse8@0.3.9, analytics@0.3.15, bridge@0.10.0, catalog@0.7.5, game-services@0.16.0, i18n@0.6.4, platform@0.13.0, target-config@0.16.0

## 0.33.2 — 2026-09-24

### Patch changes

- [52026ee](https://github.com/imjlk/mpgd-kit/commit/52026eed535a6414a53f88fa8f5db496beac3e68) Use the host's Capacitor core as a peer dependency throughout the native plugin and adapter, and include it in generated game dependencies. Allow compatible Capacitor 8 Swift Package Manager versions instead of pinning the native plugin to 8.5.1. The reference mobile shell now resolves Capacitor 8.5.2 consistently across npm, Android, and iOS. — Thanks @imjlk!
- [87d32f6](https://github.com/imjlk/mpgd-kit/commit/87d32f6098ad4b416c355dd5d802a9f556d8529e) Use nonblocking POSIX reads for FIFO delivery manifests so a stalled writer cannot hold verification past its deadline. Bound the initial wait for a FIFO writer to one second, so an empty writer that disconnects between read polls is rejected as an invalid manifest instead of consuming the full verification budget. Keep FIFO smoke writers owned by their tests and verify both stalled and streamed cases. — Thanks @imjlk!
- Updated dependencies: adapter-ait@0.12.4, adapter-browser@0.7.5, adapter-capacitor@0.4.12, adapter-devvit@0.9.10, adapter-verse8@0.3.8, analytics@0.3.14, catalog@0.7.4, game-services@0.15.3, i18n@0.6.3, platform@0.12.2, target-config@0.15.2

## 0.33.1 — 2026-09-24

### Patch changes

- Updated dependencies: adapter-ait@0.12.3

## 0.33.0 — 2026-09-23

### Changed

- [c25bfb5](https://github.com/imjlk/mpgd-kit/commit/c25bfb52149c10ab9a5ab47fd8a58a960774d232) Build and validate published package metadata with ttsc 0.30.4, and generate Phaser games and target wrappers with the same toolchain. Preserve authored source siblings in the ttsx runner and verify graph presets against the current request and response contracts.
  
  Pin the monorepo runtime source root so cross-project imports keep emitted files inside the ttsx cache. Generated workspace games use the common game/kit root instead of inheriting the kit's narrower source root. — Thanks @imjlk!

### Patch changes

- [b4b77b3](https://github.com/imjlk/mpgd-kit/commit/b4b77b3e4ab08b330d8ca67de8b0023fe143910d) Update generated Apps in Toss projects to use the 3.5.0 WebView SDK and CLI, and remove the archived SDK 2-only `@ait-co/devtools` package from the starter target. — Thanks @imjlk!
- Updated dependencies: adapter-ait@0.12.2, adapter-browser@0.7.4, adapter-capacitor@0.4.11, adapter-devvit@0.9.9, adapter-verse8@0.3.7, analytics@0.3.13, bridge@0.9.1, catalog@0.7.3, game-services@0.15.2, i18n@0.6.2, phaser-assets@0.7.0, platform@0.12.1, target-config@0.15.1

## 0.32.0 — 2026-09-21

### Minor changes

- [66e572d](https://github.com/imjlk/mpgd-kit/commit/66e572dce7eb4a0bbbd097bf40a9ee47db44ec6b) Add `mpgd assets build-packs` for deterministic asset pack delivery builds.
  A JSON build config (image, spritesheet and JSON atlas assets with pack ids,
  logical revisions, dependencies and per-asset compression overrides) produces
  individual files or per-pack ZIP artifacts plus an external versioned delivery
  manifest: per-file media types, original bytes and SHA-256 digests, archive
  digests, entry methods and counts. ZIP v1 uses STORE/DEFLATE only with fixed
  metadata for reproducible bytes; pack artifacts are immutable per revision
  while the manifest tracks the latest successful build. The new
  `@mpgd/phaser-assets/pack-format` subpath publishes the shared pure contract
  (types, untrusted-input validation, entry path rules) free of Node, DOM, Phaser
  and compression concerns, and the CLI now depends on the package at runtime. — Thanks @imjlk!
- [20e3583](https://github.com/imjlk/mpgd-kit/commit/20e3583394671dcb46157364f8bbac6799ba0dd3) Add `mpgd assets verify-delivery`, a local read-only pre-deployment check
  for built asset pack artifacts: `--manifest <asset-pack-delivery.json>
  --root <artifact-directory>`. The command validates the manifest against
  the shared pack-format contract, resolves every referenced path under the
  root (rejecting absolute paths, traversal, symlinks and non-regular
  files), streams and SHA-256-verifies every referenced file, decodes each
  ZIP archive through the same pure core that powers runtime delivery
  (exposing a narrow `@mpgd/phaser-assets/archive-validation` entry), and
  optionally checks static-host object limits (`--max-object-bytes`,
  `--max-files`, `--max-total-bytes`) against the full root inventory —
  distinguishing referenced integrity from deployment budget — and caps the
  largest archive it will read with `--max-archive-bytes` (512 MiB by
  default) plus decompression bounds `--max-entry-bytes` (256 MiB) and
  `--max-expanded-bytes` (1 GiB) that are independent of the manifest's own
  declared sizes, failing in the limits stage before reading or decoding
  oversized declarations. Reports carry
  per-stage failure codes; `--json` emits stdout as exactly one
  machine-readable JSON document (parseable with JSON.parse(stdout), no
  banner) on success and failure alike, framework argument errors move to
  stderr, and failures exit non-zero. The check never
  modifies inputs, extracts archives, or contacts a network. — Thanks @imjlk!

### Patch changes

- Updated dependencies: phaser-assets@0.6.0

## 0.31.0 — 2026-09-14

### Patch changes

- Updated dependencies: phaser-assets@0.5.0

## 0.30.1 — 2026-09-13

### Patch changes

- Updated dependencies: adapter-devvit@0.9.8, adapter-verse8@0.3.6, game-services@0.15.1

## 0.30.0 — 2026-09-13

### Fixed

- [d809efa](https://github.com/imjlk/mpgd-kit/commit/d809efad33722a2cba5d5f8d74b62313ad046be7) Preserve user-facing command summaries, instructions and diagnostic output in compiled CLI builds. Route those messages through the informational console level so debug stripping does not silently remove them, and verify compiled/source kit-doctor output.
  
  Make repeated offline-playtest packages byte-stable by minifying identifiers after random deferred asset markers are resolved. Keep collision-resistant markers, asset validation, tree shaking and network restrictions intact.
  
  Restore offline inlining for assets assigned to native elements created with document.createElement, accounting for the code mask retaining a string literal opening quote while preserving native-receiver and static-argument checks.
  
  Remove only evidence files or symbolic links when cleaning failed Microsoft Store acceptance output. This avoids leaving stale reports when a directory link causes non-recursive rmSync to fail, while preserving the linked target.
  
  Resolve the existing game root canonically before deriving managed Microsoft Store script paths, so initialization through a linked parent remains idempotent with game creation. — Thanks @imjlk!

### Minor changes

- [4f8c816](https://github.com/imjlk/mpgd-kit/commit/4f8c8161d05a6e01cf6d7e5483c6f6783b87222d) Add opt-in platform version allocation policies and a read-only preview
  command.
  
  `@mpgd/target-config` gains `allocatePlatformVersions`,
  `assertPlatformVersionLedger`, and `formatHostedPwaShellVersions`: pure
  computations that separate the game SemVer, the shared release revision
  label, Android/iOS upload counters, and the Microsoft Store numbers — either
  the legacy independent four-part policy or the opt-in
  `hosted-pwa-shell-revision-v1` schema where one shell revision derives both
  package numbers (`2.0.<r>.0` / `1.0.<r>.0`, third component bounded to
  65535). Existing immutable plans are revalidated and reused without
  consuming numbers; provenance changes allocate the next revision instead of
  mutating a plan; hosted-content-only Store work consumes no Store number.
  Inputs are validated up front (final SemVer, full Git SHAs, SHA-256 config
  digests, counter ceilings including the documented Android maximum of
  2100000000), and failures never partially update inputs. Results are
  candidates, not reservations.
  
  `mpgd target preview-versions` previews a ledger allocation as JSON or a
  human summary, exits non-zero on validation failure, and never modifies its
  input files. Ledger schema 1 is rejected rather than auto-migrated, and
  unknown version policies fail instead of falling back to a default. — Thanks @imjlk!

### Patch changes

- [c3a1bc3](https://github.com/imjlk/mpgd-kit/commit/c3a1bc37f44e6dbf2fc21ffd9306e154f8fe7c3b) Fix two correctness bugs in the hosted PWA deployment verifier's
  `mpgd target verify-deployment` reference scan:
  
  - External stylesheet checking never ran: the url()/@import pass iterated
    the normalized reference set before it was populated. Reference
    collection, normalization, stylesheet scanning, and the final existence
    check now run in that order, and chained `@import` files are followed
    with a visited set so circular imports terminate.
  - `srcset` extraction re-scanned the raw attribute string and could read
    `srcset`-looking text out of unrelated attribute values such as
    `title='See srcset="./missing.png"'`, rejecting valid deployments.
    Attributes are now tokenized once per start tag and every attribute-
    driven check (resource names, srcset, style, srcdoc, meta refresh)
    shares that single parse, including the iframe srcdoc override guard.
  
  Both regressions are covered by deployment smoke tests, including a
  passing control case proving the failure comes from the stylesheet
  reference check rather than stale release evidence. — Thanks @imjlk!
- Updated dependencies: adapter-devvit@0.9.7, adapter-verse8@0.3.5, game-services@0.15.0, target-config@0.15.0

## 0.29.0 — 2026-09-12

### Minor changes

- [6b3d3c6](https://github.com/imjlk/mpgd-kit/commit/6b3d3c62cb4e1c1a585291d8b2d10f71e2a8500a) Add `mpgd target verify-deployment` for hosted Cloudflare Pages PWA
  deployments. The command verifies that a deployment directory serves an
  already-verified PWA artifact unchanged: every source file must exist with an
  identical sha256 digest, the release evidence revision must recompute from
  the real bytes, unrecognized files are rejected as cross-build contamination,
  `_routes.json` must match one of the reviewed routing profiles
  (`api-only` or `api-canonical-index`), and `_headers`/`_redirects` are parsed
  and evaluated under the documented Cloudflare semantics (matching blocks apply
  in order, duplicate headers comma-join, `!` removals clear the header) to
  enforce the reviewed cache policy. Verification is read-only, writes JSON and
  Markdown evidence, and exits non-zero on failure. PWA release primitives moved
  from repo tooling into the package so the command works without a kit checkout. — Thanks @imjlk!
- [56dea12](https://github.com/imjlk/mpgd-kit/commit/56dea1260706a00ee2e641eba6663597c958e74a) Generated Phaser games now disable text selection game-wide by default.
  `mpgd.game.json` accepts a `ui.textSelection` setting (`'disabled'` default or
  `'enabled'` to restore the browser default), validated with the rest of the
  game config at build time. Input fields, textareas, and contenteditable
  elements remain selectable, and `markSelectable`/`unmarkSelectable` utilities
  re-enable selection for individual UI elements. — Thanks @imjlk!

### Patch changes

- Updated dependencies: i18n@0.6.1, target-config@0.14.1

## 0.28.1 — 2026-09-03

### Patch changes

- Updated dependencies: adapter-capacitor@0.4.10

## 0.28.0 — 2026-09-02

### Minor changes

- [95dde6f](https://github.com/imjlk/mpgd-kit/commit/95dde6f4f56a82c7d62d4e618e62f0bc1a309883) Add experimental WeChat Mini Game Canvas staging artifacts, static evidence and package-budget checks, and explicit production validation gates. — Thanks @imjlk!
- [916f648](https://github.com/imjlk/mpgd-kit/commit/916f648d113c975f8a2bf7074deb38d9506ce014) Add experimental WeChat and TikTok native mini-game target contracts, shared runtime classification, and notification target validation. — Thanks @imjlk!

### Patch changes

- Updated dependencies: adapter-ait@0.12.1, adapter-browser@0.7.3, adapter-capacitor@0.4.9, adapter-devvit@0.9.6, adapter-verse8@0.3.4, analytics@0.3.12, catalog@0.7.2, game-services@0.14.0, i18n@0.6.0, platform@0.12.0, target-config@0.14.0

## 0.27.0 — 2026-08-29

### Minor changes

- [c1c39a2](https://github.com/imjlk/mpgd-kit/commit/c1c39a2aaaefcde6a2a04e5ae06c784df07d0fce) Preserve provider-neutral platform operation codes and retry hints across adapter boundaries. Apps in Toss now uses the current anonymous identity API, coalesces concurrent identity reads for one wrapper session, retries a rejected identity read after the host recovers, and gives generated games an explicit native Sandbox wrapper command without local SDK or identity mocks. — Thanks @imjlk!

### Patch changes

- Updated dependencies: adapter-ait@0.12.0, adapter-browser@0.7.2, adapter-capacitor@0.4.8, adapter-devvit@0.9.5, adapter-verse8@0.3.3, analytics@0.3.11, catalog@0.7.1, game-services@0.13.1, i18n@0.5.7, platform@0.11.0, target-config@0.13.1

## 0.26.0 — 2026-08-27

### Patch changes

- Updated dependencies: adapter-devvit@0.9.4, adapter-verse8@0.3.2, game-services@0.13.0

## 0.25.0 — 2026-08-27

### Patch changes

- [8948cae](https://github.com/imjlk/mpgd-kit/commit/8948caee3600be457c4662ffab9947abfdb60685) Bridge the official Apps in Toss `SafeArea.get()` and `SafeArea.subscribe()` values into shared CSS custom properties, including a transparent-navigation content boundary, and install the bridge in generated AIT wrappers. — Thanks @imjlk!
- [4e92350](https://github.com/imjlk/mpgd-kit/commit/4e92350c4cf29d71c2a73aa164f814ef8ecd1c50) Add a preview-only Devvit view-mode contract and make generated games load Phaser only from the Expanded Mode entry by default. The existing inline-gameplay contract remains available as an explicit opt-in. — Thanks @imjlk!
- Updated dependencies: adapter-ait@0.11.0, adapter-devvit@0.9.3

## 0.24.1 — 2026-08-26

### Changed

- [d49be5b](https://github.com/imjlk/mpgd-kit/commit/d49be5b890f0a7058487f5763d2acc0433ac2b39) Align the Devvit adapter, generated target, and starter template on Devvit 0.14.1. Generated targets pin Vite 7.3.6 for compatibility with the current Devvit Vite plugin. — Thanks @imjlk!

### Patch changes

- Updated dependencies: adapter-devvit@0.9.2

## 0.24.0 — 2026-08-26

### Added

- [938e934](https://github.com/imjlk/mpgd-kit/commit/938e934bb53c3d18fda7c50da7e736fe6ccda351) Update generated Apps in Toss games to SDK/CLI 3.1.1 and support the SDK 3
  `navigationBar.withTitle` option in target validation. New starters hide the title and app icon when
  using transparent navigation, mirror the kit XML parser resolution policy, and document both legacy
  and replacement SDK 3 WebView origins. — Thanks @imjlk!

### Changed

- [17cbec9](https://github.com/imjlk/mpgd-kit/commit/17cbec9de406aae06949b1c9df832f3ae0446b95) Add provider-neutral inline banner placements and surface lifecycle methods. Apps in Toss hosts now
  initialize and attach Toss banner ads by game-owned surface ID, report rendered/no-fill/failure
  states, and destroy active attachments on unmount. Target configuration, effective artifacts,
  starter validation, and bridge contracts understand optional `bannerAds` capability flags while
  remaining compatible with previously published adapters and target matrices. — Thanks @imjlk!

### Patch changes

- Updated dependencies: adapter-ait@0.10.0, adapter-browser@0.7.1, adapter-capacitor@0.4.7, adapter-devvit@0.9.1, adapter-verse8@0.3.1, analytics@0.3.10, bridge@0.9.0, catalog@0.7.0, game-services@0.12.1, i18n@0.5.6, platform@0.10.0, target-config@0.13.0

## 0.23.0 — 2026-08-21

### Patch changes

- Updated dependencies: adapter-browser@0.7.0

## 0.22.1 — 2026-08-13

### Changed

- [a70be9d](https://github.com/imjlk/mpgd-kit/commit/a70be9d5c8542eb87191ef3e82a4fc09a9d02eff) Keep generated game documentation focused on downstream target builds while the kit documentation separates single-game repositories, multi-game workspaces, and contributor-only reference fixtures. — Thanks @imjlk!

## 0.22.0 — 2026-08-12

### Added

- [fda83d0](https://github.com/imjlk/mpgd-kit/commit/fda83d01cc4b9ac2f62c646425c976de9720eddd) Add a test-only, direct-file offline playtest packager for existing web-preview artifacts.
  Generated Apps in Toss wrappers now use the available stable 3.0.2 framework and CLI packages,
  with a narrow pnpm peer allowance for the tested devtools integration. — Thanks @imjlk!
- [949dc45](https://github.com/imjlk/mpgd-kit/commit/949dc45be7ec60d4961bf26cc8cc0d0bf400c9ee) Add opt-in Apps in Toss IAP authority hooks, partner API contracts, and stable SDK 3 target support. — Thanks @imjlk!
- [8d8e36a](https://github.com/imjlk/mpgd-kit/commit/8d8e36ae790d2dfa1971a10ce5c3aab64f1a31fe) Add fail-closed Microsoft Store PWA Digital Goods checkout with player-scoped retry storage, provider-purchase- and generation-bound server recovery ownership, explicit historical product mappings, first-class target configuration, opt-in remote leaderboard capability discovery, submission product mappings with effective-target revalidation, and authoritative Collections query and consume fulfillment. — Thanks @imjlk!
- [8ca5064](https://github.com/imjlk/mpgd-kit/commit/8ca50644c67f54d6d8663d6aeb8add1e1d7d10bd) Allow Apps in Toss targets to configure validated navigation bar appearance, including transparent game chrome, from `mpgd.targets.json`. — Thanks @imjlk!

### Fixed

- [43a1936](https://github.com/imjlk/mpgd-kit/commit/43a19368ada63fbab2ce3c4079c28e697af2448b) Bound the generated Phaser starter's ttsc unplugin to Vite's public plugin type so monorepo typechecks do not exceed TypeScript's recursive comparison depth. — Thanks @imjlk!
- [9cc3538](https://github.com/imjlk/mpgd-kit/commit/9cc3538f61ecc8ed976118bc5c6544ebf1a24492) Pin generated Phaser starters to the verified Vite version so fresh installs do not resolve a patch release that exceeds TypeScript 7's recursive plugin-type comparison depth. — Thanks @imjlk!
- [70f7a95](https://github.com/imjlk/mpgd-kit/commit/70f7a955df00f913aff52088426921b48005336c) Render an accessible fallback instead of leaving generated Phaser game documents blank when a dynamic platform or gameplay entry module fails to load. — Thanks @imjlk!

### Patch changes

- Updated dependencies: adapter-ait@0.9.0, adapter-browser@0.6.0, adapter-capacitor@0.4.6, adapter-devvit@0.9.0, adapter-verse8@0.3.0, analytics@0.3.9, bridge@0.8.0, catalog@0.6.0, game-services@0.12.0, i18n@0.5.5, platform@0.9.0, target-config@0.12.0

## 0.21.0 — 2026-08-08

### Added

- [c6f1ad2](https://github.com/imjlk/mpgd-kit/commit/c6f1ad2d293c4d75091c4a414a3df0433837d16d) Support deployed generic web runtimes with game-owned platform integrations — Thanks @imjlk!

### Patch changes

- Updated dependencies: target-config@0.11.0

## 0.20.1 — 2026-08-04

### Changed

- [6ae2720](https://github.com/imjlk/mpgd-kit/commit/6ae27206b4aaae601c7feaa4ca7946b7cad5c654) Allow safe game-owned `kind: "web"` target names in build, smoke, and matrix CLI workflows while preserving the existing browser and web aliases. Support additive game-owned target-config policies at build time and runtime, monetization identifiers, authoritative purchase and reward verification for custom deployments, verified non-installable browser artifacts, and bounded static web artifact overlays for custom browser deployments while reserving platform-specific PWA policy for its canonical target. — Thanks @imjlk!

### Patch changes

- Updated dependencies: adapter-devvit@0.8.6, adapter-verse8@0.2.3, catalog@0.5.2, game-services@0.11.1, target-config@0.10.1

## 0.20.0 — 2026-08-01

### Fixed

- [93221ea](https://github.com/imjlk/mpgd-kit/commit/93221eacd9990903d09ed11e4b63db7766a4b879) Route generated starter rewarded-ad flows through the authoritative game-services claim before presenting a granted reward. — Thanks @imjlk!

### Changed

- [e15d272](https://github.com/imjlk/mpgd-kit/commit/e15d272332d2c9db0a25ca32777f4f2a4f161157) Add a safe-area viewport snapshot for Phaser HUD layout and make generated game
  documents opt into `viewport-fit=cover` with reusable safe-area CSS variables.
  Register the single-reservation contract in generated agent manifests, briefs,
  and acceptance guidance so downstream games do not apply safe-area insets twice. — Thanks @imjlk!

### Patch changes

- Updated dependencies: target-config@0.10.0

## 0.19.0 — 2026-07-27

### Fixed

- [fb87690](https://github.com/imjlk/mpgd-kit/commit/fb876906f06d46b7692f9c236b02fb2ff0b2ce8e) Require `APP_VERSION` to match native Android and iOS release identities and
  validate the effective release configuration before packaging. — Thanks @imjlk!

## 0.18.0 — 2026-07-23

### Patch changes

- Updated dependencies: adapter-ait@0.8.0, adapter-browser@0.5.1, adapter-capacitor@0.4.5, adapter-devvit@0.8.5, adapter-verse8@0.2.2, analytics@0.3.8, bridge@0.7.0, catalog@0.5.1, game-services@0.11.0, i18n@0.5.4, platform@0.8.0, target-config@0.9.1

## 0.17.0 — 2026-07-22

### Changed

- [31655f0](https://github.com/imjlk/mpgd-kit/commit/31655f03b92ec6d59f43cde08f1d5dca5b9b9436) Migrate Apps in Toss adapters and generated game wrappers to the SDK 3 beta
  contract, including the new configuration file, package-script build flow,
  SDK 3 target metadata, and release CORS/rollback guidance. — Thanks @imjlk!

### Patch changes

- Updated dependencies: adapter-ait@0.7.0

## 0.16.1 — 2026-07-20

### Changed

- [f890f96](https://github.com/imjlk/mpgd-kit/commit/f890f963d199a8db1d894dfbc23b123efa099709) Update generated Apps in Toss wrappers to @ait-co/devtools 0.1.140 and preserve its
  official SDK mock when Vite prebundles the Kit adapter. — Thanks @imjlk!

## 0.16.0 — 2026-07-20

### Patch changes

- Updated dependencies: adapter-ait@0.6.0

## 0.15.2 — 2026-07-20

### Patch changes

- Updated dependencies: adapter-ait@0.5.2

## 0.15.1 — 2026-07-20

### Patch changes

- Updated dependencies: adapter-ait@0.5.1

## 0.15.0 — 2026-07-20

### Added

- [dede158](https://github.com/imjlk/mpgd-kit/commit/dede158e343b1fa8494e3d28ae52a2f0a0b89a16) Add explicit Microsoft Store starter selection, conflict-safe idempotent target
  initialization, and generated agent workflow documentation and skills for
  discovering and validating mpgd-kit capabilities. — Thanks @imjlk!
- [5c39d37](https://github.com/imjlk/mpgd-kit/commit/5c39d376db59231d35740525f5cf85e4c7dd2df0) Add a reusable Apps in Toss production host bridge backed by the official game identity,
  Storage, Ads 2.0, sharing, lifecycle, and Game Center APIs. Rewarded ads load before display and
  forward callback evidence without issuing demo grants, while commerce stays fail-closed until a
  game installs its own verified purchase flow.
  
  Allow game targets to opt out of authoritative game services. Opted-out targets disable IAP and
  ad features in their effective configuration and no longer require a production backend URL,
  while targets that enable authoritative grants keep the public HTTPS backend release gate.
  
  Scaffold each generated game with its own Apps in Toss wrapper, Granite configuration, and
  `@ait-co/devtools` workflow. The wrapper reuses the adapter's exported bundle loader while
  keeping app identity, console state, icons, and review metadata owned by the game repository.
  Expose a shared AIT ad-placement extractor for wrapper builds, preserve configuration parse
  causes, and publish package metadata that the official `.ait` dependency collector can resolve
  from both installed packages and Kit workspaces. — Thanks @imjlk!

### Patch changes

- Updated dependencies: adapter-ait@0.5.0, target-config@0.9.0

## 0.14.0 — 2026-07-19

### Added

- [dd2ad0c](https://github.com/imjlk/mpgd-kit/commit/dd2ad0cd4c2cffad32e3b38b50d3ab3b15daaefc) Add Windows package acceptance that verifies MSIX and AppX identity against submission evidence, records package hashes, and can optionally run the recommended Windows App Certification Kit check with report hashing. — Thanks @imjlk!
- [3b6e93a](https://github.com/imjlk/mpgd-kit/commit/3b6e93a025162253026f5a68cbb61e731177f60b) Add guarded Microsoft Store PWA package generation with scope-bound pinned manifests, public-only DNS-pinned downloads, local and deployed icon integrity checks, ZIP safety, transactional evidence, and provenance records. — Thanks @imjlk!
- [2c5046a](https://github.com/imjlk/mpgd-kit/commit/2c5046af170f7a31ab93c3f7d3ddb7dee94634ce) Add a game-owned Microsoft Store submission preflight that validates Partner Center identity, listing, privacy, age-rating, commerce, PWA manifest, and screenshot evidence. — Thanks @imjlk!

## 0.13.0 — 2026-07-17

### Patch changes

- Updated dependencies: adapter-devvit@0.8.4, adapter-verse8@0.2.1, game-services@0.10.0

## 0.12.0 — 2026-07-17

### Changed

- [f3ea335](https://github.com/imjlk/mpgd-kit/commit/f3ea335773e7e0812a65866800789cac0d85a34b) Add opt-in Verse8 Agent8 authenticated-encrypted cloud storage and a server-verified leaderboard provider with authenticated participant scoping, game-specific verification, server-secret-keyed persistence markers, and bounded opaque cursor pagination while keeping the generic native leaderboard disabled. — Thanks @imjlk!
- [0e7b585](https://github.com/imjlk/mpgd-kit/commit/0e7b585060a4f9cb39d4cd031d8b233090873644) Add generated Agent8 structured-server acceptance guidance and a CI smoke harness that exercises authenticated verified leaderboard submissions, scoped snapshots, effective Verse8 target configuration, and secret-free starter output. — Thanks @imjlk!

### Fixed

- [204fe80](https://github.com/imjlk/mpgd-kit/commit/204fe807cdc476bb8555693433c636c8fa6b06ea) Add reusable local and remote storage conformance checks, injectable browser
  storage, and fail-closed persistence behavior across browser, native bridge,
  Apps in Toss, Devvit, and Verse8 targets. Generated Devvit servers now reject
  identity, provider, serialization, and quota failures without switching to a
  browser fallback store. Bridge-backed targets preserve top-level JSON `null`
  without confusing it with a missing key. Capacitor's shipped Android and iOS bridges now persist
  bounded JSON values through native local storage and run native conformance
  tests in CI. — Thanks @imjlk!

### Added

- [760cdec](https://github.com/imjlk/mpgd-kit/commit/760cdecb3f419a65d1a392b8758d7b73cac7ab5f) Add a fail-closed Verse8 VXShop client boundary and an Agent8 server helper that applies catalog grants once under a per-account lock without trusting client purchase callbacks or metadata. — Thanks @imjlk!
- [5845206](https://github.com/imjlk/mpgd-kit/commit/5845206ec7675e43873b8232ecd9a1628b167040) Add a first-class Verse8 iframe target with verified host identity mapping, target-isolated starter builds, notification target normalization, and explicit unavailable monetization and Agent8 service capabilities. — Thanks @imjlk!
- [eab89e5](https://github.com/imjlk/mpgd-kit/commit/eab89e540d20deb423089aec639881376b419d65) Add Verse8 rewarded and interstitial ad support with versioned client evidence, consume-once server verification, target-specific Worker routing, and ledger-authoritative rewards. — Thanks @imjlk!

### Patch changes

- Updated dependencies: adapter-ait@0.4.4, adapter-browser@0.5.0, adapter-capacitor@0.4.4, adapter-devvit@0.8.3, adapter-verse8@0.2.0, analytics@0.3.7, bridge@0.6.1, catalog@0.5.0, game-services@0.9.0, i18n@0.5.3, platform@0.7.0, target-config@0.8.0

## 0.11.0 — 2026-07-15

### Added

- [61f208f](https://github.com/imjlk/mpgd-kit/commit/61f208fa4c38df57ffd75e052913ac4d1b4cfe66) Add a reusable Playwright-compatible browser Gameplay E2E driver that shares normalized input and screenshot handling while keeping lifecycle and game-state inspection hooks consumer-owned. — Thanks @imjlk!
- [59640c1](https://github.com/imjlk/mpgd-kit/commit/59640c17c4189ae7f5550e3e7d23975dd9b99217) Add Playwright-compatible Microsoft Store PWA helpers for reading release evidence, requesting service worker updates, resolving deployment-scoped caches, and verifying atomic A-to-B cache transitions. — Thanks @imjlk!

### Fixed

- [8934ce1](https://github.com/imjlk/mpgd-kit/commit/8934ce1cb5c00a085ce59ea5c12f0813aad32c26) Share bounded evidence reads, path display normalization, Markdown formatting, error formatting, and deterministic JSON and Markdown report writes across CLI verification workflows. — Thanks @imjlk!

### Patch changes

- Updated dependencies: adapter-devvit@0.8.2, game-services@0.8.2

## 0.10.1 — 2026-07-15

### Patch changes

- Updated dependencies: adapter-devvit@0.8.1, game-services@0.8.1

## 0.10.0 — 2026-07-15

### Added

- [7d1108e](https://github.com/imjlk/mpgd-kit/commit/7d1108ef1d81262b5a707af6f7e57289b6c5f2b3) Add conservatively indexed durable Devvit post operations and scope-bound cursor
  pagination for bounded recovery workers. Stable registry membership is created
  before durable state and retained across every transition, preventing live work
  from disappearing through partial cross-key updates. Discovery remains read-only
  and keeps attempted and terminal outcomes fail-closed instead of restoring submit
  permission. Exact operation reads and transitions lazily backfill stable registry
  membership for durable records created before indexed discovery was enabled.
  Best-effort read backfills use the stored descriptor even on conflicts and never
  mask an already-readable durable result, while state mutations still require
  registry membership first. — Thanks @imjlk!
- [956b93c](https://github.com/imjlk/mpgd-kit/commit/956b93c28ca46899fb3acfda79d1abda072fdb4c) Add a manifest-driven target gameplay E2E contract with strict plan parsing,
  normalized input actions, fail-safe pause and resume handling, session
  continuity checks, per-state screenshots, and hashed plan, artifact, and release
  evidence. Game-owned automation drivers remain optional and outside Phaser
  scenes; when a `gameplay:e2e` script is configured, `mpgd game accept` now runs
  it after target smoke and requires a passing standard report for handoff. — Thanks @imjlk!

### Fixed

- [e4a89d7](https://github.com/imjlk/mpgd-kit/commit/e4a89d7d7788e7b103a17bbefc5389534c1e7b32) Stop advertising a native Devvit leaderboard and disable the generic client
  score submission path in both the shared target and generated starters. Devvit
  games continue to use the server-only verified leaderboard provider from
  authoritative completion handlers. — Thanks @imjlk!

### Changed

- [cddcba8](https://github.com/imjlk/mpgd-kit/commit/cddcba899e912b28e18fdca3b1520cbda992ccd7) Add an official-terminology Devvit view mode API with a concurrency-safe,
  retryable inline mode gameplay loader. Generated Phaser starters now keep their
  initial launch screen lightweight, start gameplay inside the post after an
  explicit click, and retain the separate expanded mode game entry. — Thanks @imjlk!

### Patch changes

- Updated dependencies: adapter-ait@0.4.3, adapter-browser@0.4.3, adapter-capacitor@0.4.3, adapter-devvit@0.8.0, analytics@0.3.6, catalog@0.4.0, game-services@0.8.0, i18n@0.5.2, platform@0.6.0, target-config@0.7.0

## 0.9.0 — 2026-07-14

### Removed

- [82b9458](https://github.com/imjlk/mpgd-kit/commit/82b94580f3c6021e05a10a06b655ffd968ce43b7) Upgrade generated Devvit targets to the stable 0.13.8 toolchain and remove the
  deprecated JSON fetch bridge API, JSON route, pre-namespace storage fallback,
  and split build strategy so Devvit targets use oRPC and the official Vite plugin
  exclusively. — Thanks @imjlk!

### Patch changes

- Updated dependencies: adapter-devvit@0.7.0, game-services@0.7.0

## 0.8.0 — 2026-07-14

### Added

- [2f06373](https://github.com/imjlk/mpgd-kit/commit/2f063737d518a19d93de0781bf44582c0a0bc78b) Add an opt-in official Devvit Vite build strategy for generated Phaser games,
  upgrade Devvit packages to 0.13.7, expose a direct oRPC Node HTTP bridge
  adapter, and remove the generated target's Express-based request conversion. — Thanks @imjlk!

### Changed

- [5230c6b](https://github.com/imjlk/mpgd-kit/commit/5230c6b4f49cdd38b4cde2449a7dc7751f9dacff) Update published package metadata and generated Phaser starters to the current ttsc, TypeScript, and typia toolchain releases. — Thanks @imjlk!

### Patch changes

- Updated dependencies: adapter-ait@0.4.2, adapter-browser@0.4.2, adapter-capacitor@0.4.2, adapter-devvit@0.6.0, analytics@0.3.5, bridge@0.6.0, catalog@0.3.5, game-services@0.6.0, i18n@0.5.1, phaser-assets@0.4.1, platform@0.5.1, target-config@0.6.1

## 0.7.0 — 2026-07-13

### Added

- [fd32478](https://github.com/imjlk/mpgd-kit/commit/fd3247854df451008b7c42d619977d8a09999ad2) Fail closed before production AIT, Android, and iOS builds unless the target uses a game-owned wrapper or shell and a public HTTPS game-services endpoint. — Thanks @imjlk!
- [fdacd52](https://github.com/imjlk/mpgd-kit/commit/fdacd52c510f09ea8723c1665e729515b64817a7) Add a single-source PNG/SVG app icon pipeline with versioned target profiles, per-target overrides, generated-game CLI commands, automatic target staging, and digest-linked release evidence. — Thanks @imjlk!
- [2a60e46](https://github.com/imjlk/mpgd-kit/commit/2a60e4688f5d15e2740c9219476a006eaf6f3ae7) Generate target-isolated platform gateway entrypoints so production bundles include only the selected platform adapter. — Thanks @imjlk!
- [420ad8f](https://github.com/imjlk/mpgd-kit/commit/420ad8fb5b54e4aa6b049aa5a220a2294ef4f2f6) Generate deterministic Microsoft Store PWA release evidence, atomic offline updates, and target-aware service worker registration in Phaser game starters. — Thanks @imjlk!
- [74bd3cc](https://github.com/imjlk/mpgd-kit/commit/74bd3cc38b769d3ee8622938815c0e8624d29b38) Add `mpgd game accept` for reusable check, test, build, graph, playtest, target-matrix, and JSON/Markdown handoff reporting. — Thanks @imjlk!

### Changed

- [5a4f259](https://github.com/imjlk/mpgd-kit/commit/5a4f259ff196db50f5bd53cbd4e9f91bae9b2bd5) Add a duplicate-safe, ambiguity-safe Devvit custom-post operation coordinator and include its Redis-backed server wrapper in generated starters. — Thanks @imjlk!
- [2f51b58](https://github.com/imjlk/mpgd-kit/commit/2f51b580aa5057d0d18e1820b1ed5b9d50d86d7e) Add reusable Devvit web-surface routing and generate physically separate lightweight inline and expanded Phaser entries. — Thanks @imjlk!
- [5fb3dca](https://github.com/imjlk/mpgd-kit/commit/5fb3dcaf9a6bc491a650221058595e505a725466) Merge target-specific integration overrides into effective target configuration and wire generated game runtimes to enforce the merged availability and presentation-mode contract. — Thanks @imjlk!
- [fd25ffe](https://github.com/imjlk/mpgd-kit/commit/fd25ffec5041036288c5aa4b10bd8ab5114b0499) Add a shared Game Services runtime factory that disables production clients without an authoritative backend URL and permits process-local backends only through explicit non-production opt-in. — Thanks @imjlk!

### Fixed

- [bfbcfaa](https://github.com/imjlk/mpgd-kit/commit/bfbcfaafd1f929962ca951e1e87cd5107212613a) Reject malformed app-icon options, clear stale Android monochrome resources during staging, and complete synthesized Microsoft Store PWA manifests. — Thanks @imjlk!

### Patch changes

- Updated dependencies: adapter-ait@0.4.1, adapter-browser@0.4.1, adapter-capacitor@0.4.1, adapter-devvit@0.5.0, analytics@0.3.4, catalog@0.3.4, game-services@0.5.0, i18n@0.5.0, platform@0.5.0, target-config@0.6.0

## 0.6.0 — 2026-07-11

### Fixed

- [68c3d28](https://github.com/imjlk/mpgd-kit/commit/68c3d28b14508e32ddfd0fd3c5f3ed8147d4b40f) Resolve game-owned product catalogs, ad placements, package versions, and source revisions from the target config location so direct CLI builds match workspace wrapper builds. — Thanks @imjlk!

### Added

- [e15576b](https://github.com/imjlk/mpgd-kit/commit/e15576b36b2f2e01ae5a02b5bbbd2f9a5e180d71) Teach generated Phaser starters to resolve identity sessions and launch intents with legacy-host fallbacks and include readiness-accurate Devvit bridge responses. — Thanks @imjlk!

### Patch changes

- Updated dependencies: adapter-ait@0.4.0, adapter-browser@0.4.0, adapter-capacitor@0.4.0, adapter-devvit@0.4.0, analytics@0.3.3, bridge@0.5.0, catalog@0.3.3, game-services@0.4.0, i18n@0.4.1, platform@0.4.0, target-config@0.5.0

## 0.5.0 — 2026-07-10

### Changed

- [dd4378f](https://github.com/imjlk/mpgd-kit/commit/dd4378f3fec3b66114a0ce661741f16736614206) Validate generated Phaser game orientation guidance and include the orientation-policy block in generated agent metadata. — Thanks @imjlk!

### Added

- [53f4e59](https://github.com/imjlk/mpgd-kit/commit/53f4e59ab9f2f82545981f4c19df6ff582378e86) Add viewport orientation policy planning and starter guidance. — Thanks @imjlk!

### Patch changes

- Updated dependencies: i18n@0.4.0, target-config@0.4.0

## 0.4.1 — 2026-07-09

### Added

- [fcb9501](https://github.com/imjlk/mpgd-kit/commit/fcb950101e70315d7c96e60f717b197082e416c2) Add target viewport breakpoint helpers and generated Phaser starter guidance for compact, medium, expanded, portrait, landscape, and Devvit embedded-webview layouts. The Phaser starter now measures the game container first and uses target viewport recommendations for control/panel placement. — Thanks @imjlk!

### Patch changes

- Updated dependencies: i18n@0.3.3, target-config@0.3.4

## 0.4.0 — 2026-07-08

### Fixed

- [33f2598](https://github.com/imjlk/mpgd-kit/commit/33f259881be5932e3f155dfc17c3b75f6f78da09) Copy iOS sync target artifacts into the game release-output directory before writing the release manifest, including local Swift package dependencies inside the advertised artifact root. — Thanks @imjlk!
- [d7d241b](https://github.com/imjlk/mpgd-kit/commit/d7d241bab37570c244cd2adfd08fe1735f7347c4) Render generated Phaser starter package manifests with per-package `@mpgd/*`
  versions so release automation can publish packages independently. — Thanks @imjlk!
- [33f2598](https://github.com/imjlk/mpgd-kit/commit/33f259881be5932e3f155dfc17c3b75f6f78da09) Keep AIT wrapper smoke artifacts game-owned, copy wrapper build output for skip-package smoke, and add target doctor ownership validation. — Thanks @imjlk!
- [acfa5f0](https://github.com/imjlk/mpgd-kit/commit/acfa5f0ea81fd179b9206c7baf500d0897cb025a) Preserve generated Devvit target bridge raw request body headers and align leaderboard lock expiration with the millisecond TTL. — Thanks @imjlk!

### Added

- [3069720](https://github.com/imjlk/mpgd-kit/commit/30697204ac97a7afe7bfce52982b31dd72c9f0a9) Add Apps in Toss starter scripts and docs for target-aware local development,
  AIT target build/smoke shortcuts, and the kit reference wrapper's community
  devtools flow. — Thanks @imjlk!
- [e8bdb67](https://github.com/imjlk/mpgd-kit/commit/e8bdb67ee6d086d890f00c453117595a0f6f6327) Add the Apps in Toss community Web API polyfill to generated Phaser starters
  and document the permission-aware AIT standard Web API flow. — Thanks @imjlk!
- [bb96043](https://github.com/imjlk/mpgd-kit/commit/bb96043a56aa7777a3d15028f7e3c68976504637) Add a Microsoft Store PWA target that reuses the browser adapter, ships effective target config and web app manifest metadata, and is available from generated Phaser game target builds while keeping matrix defaults compatible with older target files. — Thanks @imjlk!
- [11e5573](https://github.com/imjlk/mpgd-kit/commit/11e5573be744d61348cb0e502fc60e26bf34eec8) Add a Cloudflare Pages advanced-mode host helper for bridge JSON, bridge oRPC,
  optional game-services service binding proxy, and static asset fallback, plus
  generated Phaser game legal/support/terms HTML sources with `mpgd legal
  build/check` and a TypeScript Pages host that bundles to `_worker.js`. — Thanks @imjlk!
- [b5f9345](https://github.com/imjlk/mpgd-kit/commit/b5f93450062a4e347eb62e59700e5a2d2013ee03) Add Apps in Toss community console CLI scripts and docs to generated Phaser
  starters for project-local console login, app initialization, registration,
  status, package builds, and deploy automation. — Thanks @imjlk!

### Changed

- [33f2598](https://github.com/imjlk/mpgd-kit/commit/33f259881be5932e3f155dfc17c3b75f6f78da09) Generate Phaser starters with the public phaser-assets manifest loader, Vite-emitted starter assets, workspace-root install guidance, and a pnpm workspace root directory entry. — Thanks @imjlk!
- [f3bf2dd](https://github.com/imjlk/mpgd-kit/commit/f3bf2ddd7dc9e1a874e55a80fe3182308fd018c0) Add optional target release metadata plumbing so Apps in Toss builds can pass
  game-specific app names into Granite config, AIT artifact names, and release
  manifest entries. — Thanks @imjlk!

### Patch changes

- Updated dependencies: adapter-ait@0.3.3, adapter-capacitor@0.3.3, adapter-devvit@0.3.3, bridge@0.4.0, game-services@0.3.3, phaser-assets@0.4.0, target-config@0.3.3

## 0.3.2 — 2026-07-06

### Changed

- [80d35a2](https://github.com/imjlk/mpgd-kit/commit/80d35a2749094424c2d131c0ff1ba9fdae535714) Split generated Devvit init commands into browser-auth default and copy-paste fallback. — Thanks @imjlk!

## 0.3.1 — 2026-07-06

### Fixed

- [fd54514](https://github.com/imjlk/mpgd-kit/commit/fd545149b93c0aabfaed609b00ee433c7b951602) Sort generated Phaser starter catalog imports so `ttsc` checks pass immediately after game creation. — Thanks @imjlk!

## 0.3.0 — 2026-07-06

### Changed

- [12fb9df](https://github.com/imjlk/mpgd-kit/commit/12fb9dfe5b50a29f216538133f82e132651fcf07) Generate game-owned Devvit app roots in Phaser starters and derive starter
  `@mpgd/*` dependency pins from the released CLI package version. — Thanks @imjlk!

## 0.2.0 — 2026-07-06

### Added

- [0766fba](https://github.com/imjlk/mpgd-kit/commit/0766fbaa92381bc127ea7a8605ee1440884a79d9) Add a public Gunshi CLI for Phaser starter generation and target build/smoke orchestration, plus a create-package wrapper for `npm create @mpgd/game` style project bootstrapping. — Thanks @imjlk!

