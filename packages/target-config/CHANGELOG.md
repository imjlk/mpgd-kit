# @mpgd/target-config

## 0.24.20 — 2026-12-25

### Changed

- [3b1ad1a7](https://github.com/imjlk/mpgd-kit/commit/3b1ad1a7261a601144400afd94835d30b5dcb40a) The runtime `typia` dependency moves from 15.5.0 to 15.7.0, and the shipped validators are rebuilt with typia 15.7.0 through ttsc 0.41.2. They make the same checks: apart from line breaks the built JavaScript is the same program, except that the notification test vectors in `@mpgd/platform` no longer repeat one record check. The notification JSON schemas drop the same duplicates. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/catalog@0.15.11, @mpgd/i18n@0.6.40, @mpgd/platform@0.42.0

## 0.24.19 — 2026-12-21

### Patch changes

- Updated dependencies: @mpgd/catalog@0.15.10, @mpgd/i18n@0.6.39, @mpgd/platform@0.41.0

## 0.24.18 — 2026-12-20

### Patch changes

- Updated dependencies: @mpgd/catalog@0.15.9, @mpgd/i18n@0.6.38, @mpgd/platform@0.40.0

## 0.24.17 — 2026-12-19

### Patch changes

- Updated dependencies: @mpgd/catalog@0.15.8, @mpgd/i18n@0.6.37, @mpgd/platform@0.39.0

## 0.24.16 — 2026-12-15

### Patch changes

- [4ea2fbf6](https://github.com/imjlk/mpgd-kit/commit/4ea2fbf6cbd6960ac9c0bf26c16e9450cf2ae1ad) Recognize dependency links in pnpm's global virtual store for registered workspace packages. Validate asset pack inputs, ZIP entries and optional platform capabilities before use. — Thanks @imjlk!

## 0.24.15 — 2026-12-09

### Changed

- [b28dc16f](https://github.com/imjlk/mpgd-kit/commit/b28dc16ff6e956787740b302b67ac26ec43d48aa) The runtime `typia` dependency moves from 15.4.1 to 15.5.0, and the shipped validators are rebuilt with typia 15.5.0 through ttsc 0.39.3. The built `dist` files, generated JSON schemas included, are byte-identical to the current releases. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/catalog@0.15.7, @mpgd/i18n@0.6.36, @mpgd/platform@0.38.1

## 0.24.14 — 2026-11-23

### Patch changes

- Updated dependencies: @mpgd/catalog@0.15.6, @mpgd/i18n@0.6.35, @mpgd/platform@0.38.0

## 0.24.13 — 2026-11-16

### Changed

- [4341cf0e](https://github.com/imjlk/mpgd-kit/commit/4341cf0e80ede6dd73e14724fe4ecbe2a6a6e2c0) The runtime `typia` dependency moves from 15.2.1 to 15.4.1, and the shipped validators are rebuilt with typia 15.4.1 through ttsc 0.37.1. The generated JSON schemas and the validation messages are unchanged. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/catalog@0.15.5, @mpgd/i18n@0.6.34, @mpgd/platform@0.37.2

## 0.24.12 — 2026-11-13

### Patch changes

- Updated dependencies: @mpgd/catalog@0.15.4, @mpgd/i18n@0.6.33, @mpgd/platform@0.37.1

## 0.24.11 — 2026-11-07

### Fixed

- [75a706b7](https://github.com/imjlk/mpgd-kit/commit/75a706b72e974cfdd06d8be22da0a78c8d805714) `mountAdaptiveGameShell(...).destroy()` now restores the inline layout the shell wrote. It removes the pixel `left`/`top`/`width`/`height`, `right`/`bottom: auto` and rail `display` from the shell, stage and rails, or puts back the inline value each property had before mount. `base.css` now insets the stage to fill the shell, so after teardown the stage follows the viewport instead of collapsing; the shell writes `right`/`bottom: auto` on the stage and rails while mounted. Before this fix those values stayed after teardown, so a fallback UI rendered into the stage after `destroy()` kept the last pixel box and did not follow rotation. A property the game changed after the shell's last write is left alone, and an element another live controller still writes, such as a shell shared by two stages, keeps its layout. — Thanks @imjlk!

## 0.24.10 — 2026-11-02

### Patch changes

- Updated dependencies: @mpgd/catalog@0.15.3, @mpgd/i18n@0.6.32, @mpgd/platform@0.37.0

## 0.24.9 — 2026-11-01

### Patch changes

- Updated dependencies: @mpgd/catalog@0.15.2, @mpgd/i18n@0.6.31, @mpgd/platform@0.36.0

## 0.24.8 — 2026-11-01

### Patch changes

- Updated dependencies: @mpgd/catalog@0.15.1, @mpgd/i18n@0.6.30, @mpgd/platform@0.35.1

## 0.24.7 — 2026-10-31

### Patch changes

- Updated dependencies: catalog@0.15.0

## 0.24.6 — 2026-10-30

### Fixed

- [cd6b9ceb](https://github.com/imjlk/mpgd-kit/commit/cd6b9ceb313bdd9b9db4a459587f8d073ba35596) The commerce provider `withTargetAvailability` builds now keeps the source provider's `acceptsFinishRetry` and `acceptsRevokedFinish`. It forwarded `finishTransaction` unchanged but dropped both declarations, so a reconciler behind it never sent the retried-finish hint or the revoked finish of a refunded, still-unfinished StoreKit consumable. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/catalog@0.14.2, @mpgd/i18n@0.6.29, @mpgd/platform@0.35.0

## 0.24.5 — 2026-10-29

### Fixed

- [b73b129d](https://github.com/imjlk/mpgd-kit/commit/b73b129d35097331dc6d8de0363191c9cf110dd2) The standard Capacitor commerce path carries store sheet facts. A `StoreSdk` that declares `purchasePresentation` reports `open`, `closed`, or `not-started` for a `requestPurchase` with a `presentationId`; only then does `createStoreCommerceProvider` offer `presentation`, answering every call with facts by idempotency key: `not-started` before the answer for a call that opened no sheet (a purchase gate or account binding refusal, an unavailable store, a throw), so the reconciler keeps a retryable refusal's key reusable, otherwise `open` and exactly one `closed` (from the SDK, after `purchasePresentationTimeoutMs`, or on dispose). A result, a pending purchase, or a purchase event never closes a sheet.
  
  `createCommerceProviderBridge` serves the facts through a new `subscribePresentation` (`mpgd.commerce.presentation.v1` envelopes), apart from the commerce channel. `createBridgeCommerceProvider` offers `presentation` only with `subscribePresentation`, renumbers the facts, and reports `not-started` for a request the bridge refused before its host ran. With facts, `gateway.commerce.presentation` turns on the game runtime's purchase coordination, and the gateway keeps a purchase's pause until the sheet's `closed` (`presentedPurchaseActivityTimeoutMs` as a safety net) instead of until a result event or two minutes. An SDK, provider, or bridge without the facts keeps the earlier behavior.
  
  `withTargetAvailability` relays a commerce source's presentation facts and reports `not-started` for a purchase it refuses before the source runs; before, a game runtime gate over such a source waited for a fact that never came.
  
  An SDK fact `unknown` (its native flow still runs and has observed nothing, for example after a call timeout) keeps the call waiting for the native verdict, bounded by the safety timeout, instead of ending it `not-started` or assuming a sheet. `createNativePurchasePresentation` is exported for the store plugins: the shared bookkeeping of their native `purchasePresentation` events and `presentation` answers. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/catalog@0.14.1, @mpgd/i18n@0.6.28, @mpgd/platform@0.34.0

## 0.24.4 — 2026-10-28

### Changed

- [d684308f](https://github.com/imjlk/mpgd-kit/commit/d684308f4eff54e2ea772bed8dcda4b1ea528630) The runtime `typia` dependency moves from 13.0.2 to 15.2.1, and the shipped validators are rebuilt with typia 15 through ttsc 0.34.2. A game that runs its own typia transform over these packages' types needs typia 15.2 or later. typia 15's `date-time` and `date` formats refuse a day the month does not have and a space for `T`, and its length tags count code points. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/catalog@0.14.0, @mpgd/i18n@0.6.27, @mpgd/platform@0.33.0

## 0.24.3 — 2026-10-27

### Patch changes

- Updated dependencies: @mpgd/catalog@0.13.0

## 0.24.2 — 2026-10-27

### Patch changes

- Updated dependencies: @mpgd/catalog@0.12.0

## 0.24.1 — 2026-10-27

### Patch changes

- Updated dependencies: @mpgd/catalog@0.11.3, @mpgd/i18n@0.6.26, @mpgd/platform@0.32.0

## 0.24.0 — 2026-10-26

### Minor changes

- [1d2d74e0](https://github.com/imjlk/mpgd-kit/commit/1d2d74e058e6fae18e7d5b4d1850b29a94c6165e) Optional review providers distinguish opaque native requests from explicit store-page navigation. Add an opt-in target integration, persisted visit/play/cooldown policy, AIT Review.request, Capawesome AppReview for explicitly selected mobile stores, and Microsoft/registered ONE store or Verse8 listing helpers. Unsupported hosts have no prompt or storage activity; no outcome claims that a review was displayed or submitted. Import review adapters by subpath so unused SDKs stay out of browser and inline bundles. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/catalog@0.11.2, @mpgd/i18n@0.6.25, @mpgd/platform@0.31.0

## 0.23.10 — 2026-10-26

### Patch changes

- Updated dependencies: @mpgd/catalog@0.11.1, @mpgd/i18n@0.6.24, @mpgd/platform@0.30.0

## 0.23.9 — 2026-10-26

### Patch changes

- Updated dependencies: @mpgd/catalog@0.11.0, @mpgd/i18n@0.6.23, @mpgd/platform@0.29.0

## 0.23.8 — 2026-10-25

### Patch changes

- Updated dependencies: @mpgd/catalog@0.10.8, @mpgd/i18n@0.6.22, @mpgd/platform@0.28.0

## 0.23.7 — 2026-10-21

### Patch changes

- Updated dependencies: @mpgd/catalog@0.10.7, @mpgd/i18n@0.6.21, @mpgd/platform@0.27.2

## 0.23.6 — 2026-10-21

### Patch changes

- Updated dependencies: @mpgd/catalog@0.10.6, @mpgd/i18n@0.6.20, @mpgd/platform@0.27.1

## 0.23.5 — 2026-10-21

### Patch changes

- Updated dependencies: @mpgd/catalog@0.10.5, @mpgd/i18n@0.6.19, @mpgd/platform@0.27.0

## 0.23.4 — 2026-10-20

### Patch changes

- Updated dependencies: @mpgd/catalog@0.10.4, @mpgd/i18n@0.6.18, @mpgd/platform@0.26.0

## 0.23.3 — 2026-10-19

### Patch changes

- Updated dependencies: catalog@0.10.3, i18n@0.6.17, platform@0.25.0

## 0.23.2 — 2026-10-19

### Patch changes

- Updated dependencies: catalog@0.10.2, i18n@0.6.16, platform@0.24.0

## 0.23.1 — 2026-10-16

### Changed

- [d11a2f9b](https://github.com/imjlk/mpgd-kit/commit/d11a2f9b083c11ef9602f5afa4bfe74859089f9d) Align the compiler, typed script runner, lint, Evidence, graph, paths, and bundler toolchain on ttsc 0.32.1. Preserve runtime assertion checks and use the graph-specific native packages. — Thanks @imjlk!

### Patch changes

- Updated dependencies: catalog@0.10.1, i18n@0.6.15, platform@0.23.1

## 0.23.0 — 2026-10-15

### Minor changes

- [d8486b02](https://github.com/imjlk/mpgd-kit/commit/d8486b0279dd6b1e6d83e4bef192e62413aa1636) Notifications v2, PR N3: `withTargetAvailability` gates `notificationsV2` on
  `integrations.notifications`, as it gates the v1 `notifications` adapter.
  Before, the provider passed through ungated.
  
  - The provider is exposed only while the target's notifications state is
    `available` or `action-required`, and only when its `getCapabilities`,
    `getPermission`, `requestPermission`, and `subscribe` are functions. Every
    shipped target is gated today: Android, iOS, and Apps in Toss need
    configuration, Reddit needs approval, and the web targets have no
    notification path.
  - While the provider is exposed, `getCapabilities()` and `getTargetRuntime()`
    carry `PlatformCapabilities.notifications` from it, with
    `providerAvailability.pushNotifications` set to its availability, so the
    notifications integration state follows the v2 provider. Each read is
    bounded at three seconds, and reads that overlap share one provider read
    while it is in flight, so a read that starts during another gets its
    answer; nothing is kept after it settles. The answer is
    copied into a fresh block with exact keys, and the copy is validated, so a
    sparse `purposes` list does not pass.
  - A read that throws, stalls, or answers a block the contract rejects yields
    a block that offers nothing. A failure that is not retryable and recurs on
    the same host is `unsupported`: `NOTIFICATIONS_V2_UNAVAILABLE`,
    `NOTIFICATIONS_UNSUPPORTED`, `NOTIFICATIONS_HOST_VERSION_UNSUPPORTED`, and
    the `UNSUPPORTED_METHOD` or `INVALID_BRIDGE_REQUEST` of a bridge that
    predates the methods. `NOTIFICATIONS_CONFIGURATION_REQUIRED` is
    `configuration-required`, and anything else, including a retryable
    transport failure and a timeout, is `temporarily-unavailable`. While the
    provider is hidden the block is left out.
  - A gateway with only `notificationsV2` supports the notifications integration;
    the v1 adapter is still exposed only when it has both of its methods. — Thanks @imjlk!
- [3dc12fde](https://github.com/imjlk/mpgd-kit/commit/3dc12fde93056d225400d5d0a770a98c2fe2209b) BREAKING: commerce v2, PR C4 masks the commerce provider, not the removed v1
  adapter, and reads commerce capabilities from the `commerce` block only.
  
  - `withTargetAvailability` masks `gateway.commerce` as a `CommerceProvider`: the
    catalog (`fetchProducts`, filtered by kind), new purchases
    (`requestPurchase`), the store resync (`restorePurchases`), and
    `getActiveSubscriptions` obey the target configuration, and
    `getCapabilities` answers the masked block. A purchase the target or the
    effective catalog does not allow answers `{ outcome: 'failed', error: { code:
    'ITEM_UNAVAILABLE', retryable: false } }` (the v1 mask answered a `cancelled`
    result) and never reaches the provider. A purchase the target allows but the
    provider cannot take yet answers the provider's own class of error instead
    (`CONFIGURATION_REQUIRED`, `ACTION_REQUIRED`, or the retryable
    `STORE_UNAVAILABLE` for a `temporarily-unavailable` block), so a temporary
    outage is not journaled as a terminal failure. `getAvailablePurchases`, `finishTransaction`, and
    `subscribe` always pass through, so a purchase already paid for stays
    recoverable and finishable even when the target stops selling. A gateway
    without a provider stays without one.
  - `applyTargetConfigToCapabilities` no longer reads or writes `nativeIap` or
    `subscriptionIap`. The new `applyTargetConfigToCommerceCapabilities(commerce,
    config)` returns a fresh masked block: one-time kinds follow `features.iap`,
    `subscription` follows `features.iap` and `features.subscriptions`, and a
    target that allows neither reports `availability: 'unsupported'`; lifecycle
    and authority facts are not masked.
  - `getFeatureAvailability` and `createTargetRuntimeSnapshot` derive the `iap`
    and `subscriptions` reasons from `capabilities.commerce` alone
    (`configuration-required`, `action-required`, and `temporarily-unavailable`
    come from `commerce.availability`; a block that sells no matching kind is
    `capability-unsupported`). `providerAvailability.nativeIap` and
    `.subscriptionIap` are no longer read; they no longer exist. A snapshot
    without the required `commerce` block fails with a `TypeError` that says so.
  
  Single-route purchase refusals retain provider readiness independently of whether the store is currently available. — Thanks @imjlk!

### Patch changes

- Updated dependencies: catalog@0.10.0, i18n@0.6.14, platform@0.23.0

## 0.22.1 — 2026-10-12

### Patch changes

- Updated dependencies: catalog@0.9.3, i18n@0.6.13, platform@0.22.0

## 0.22.0 — 2026-10-12

### Minor changes

- [1c340264](https://github.com/imjlk/mpgd-kit/commit/1c34026433f01f432b57d7c9530a3f30dcb3570e) Commerce v2, PR B7: `TargetReleaseConfig.billingAuthority` is the optional
  per-target commerce billing authority override (`store` or `host`, RFC
  "Billing authority and memberships"). Absent, the RFC default applies
  (`resolveCommerceBillingAuthority` from `@mpgd/platform/commerce-wallet`:
  `web` and `web-preview` are `host`, every other profile `store`).
  `validate:target-config` rejects `host` for the `google-play` and `app-store`
  profiles. — Thanks @imjlk!

### Patch changes

- Updated dependencies: catalog@0.9.2, i18n@0.6.12, platform@0.21.0

## 0.21.3 — 2026-10-12

### Patch changes

- Updated dependencies: catalog@0.9.1, i18n@0.6.11, platform@0.20.0

## 0.21.2 — 2026-10-11

### Patch changes

- Updated dependencies: catalog@0.9.0, i18n@0.6.10, platform@0.19.0

## 0.21.1 — 2026-10-11

### Patch changes

- Updated dependencies: catalog@0.8.1, i18n@0.6.9, platform@0.18.0

## 0.21.0 — 2026-10-10

### Minor changes

- [07e760e4](https://github.com/imjlk/mpgd-kit/commit/07e760e4257e492a05e2fbca0f31e778888930db) Add opt-in responsive DOM shell bindings with shared viewport composition,
  consumer-owned rail policies, zero-specificity geometry CSS and owned cleanup. — Thanks @imjlk!

## 0.20.0 — 2026-10-10

### Minor changes

- [0e7ecd56](https://github.com/imjlk/mpgd-kit/commit/0e7ecd56988cdcf08a63d55e051bfe39712c9d33) Add provider-neutral per-target asset-pack placement, offline dependency closure
  and revision-pinned URL routing. Build and stage verified local and remote objects
  with actual byte reports, configurable packaged-asset limits and bundle checks;
  wire the same policy into web, embedded-web and installed target builds. — Thanks @imjlk!

## 0.19.0 — 2026-10-09

### Added

- [537c6168](https://github.com/imjlk/mpgd-kit/commit/537c6168a902332e6c62ab0585d2cdfac946e51a) Add the ONE play H5 Web SDK target and browser adapter subpath, asynchronous host loading acknowledgements, synchronous exit checkpoints, platform asserted identity, audio/safe-area integration, and interstitial presentation handling that keeps uncertain native outcomes quarantined. Include target build, hosting headers, generated starter wiring and explicit server authority gates for subsequent monetization integrations. — Thanks @imjlk!

### Patch changes

- Updated dependencies: catalog@0.8.0, i18n@0.6.8, platform@0.17.0

## 0.18.0 — 2026-10-09

### Minor changes

- [2d35eb0e](https://github.com/imjlk/mpgd-kit/commit/2d35eb0ecd89eef1058e4b9983eb284f7ba38adc) Add a CrazyGames web target and the browser adapter's `/crazygames` entry point with official v3 SDK initialization, loading/gameplay reporting, and interstitial ads using the shared presentation contract. Basic Launch keeps monetization disabled; Full Launch enables configured interstitial placements. Rewarded ads and purchases remain unavailable pending independent backend verification. Generated starters enter free play directly and retain scene, lifecycle, and native presentation ownership through game-owned gameplay scopes. — Thanks @imjlk!

### Patch changes

- Updated dependencies: catalog@0.7.8, i18n@0.6.7, platform@0.16.0

## 0.17.1 — 2026-10-09

### Patch changes

- Updated dependencies: catalog@0.7.7, i18n@0.6.6, platform@0.15.0

## 0.17.0 — 2026-09-28

### Minor changes

- [721f6f9c](https://github.com/imjlk/mpgd-kit/commit/721f6f9cde3901e727ba2f7f7d11e344739a02e8) Add `measureTargetViewport` and `waitForTargetViewportMeasurement` so a game that boots inside a zero-sized surface (a hidden iframe, a collapsed embed or a background tab) starts once the host lays it out instead of failing viewport validation, and use them in the generated game template. — Thanks @imjlk!

### Patch changes

- Updated dependencies: catalog@0.7.6, i18n@0.6.5, platform@0.14.0

## 0.16.0 — 2026-09-25

### Minor changes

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

### Patch changes

- Updated dependencies: catalog@0.7.5, i18n@0.6.4, platform@0.13.0

## 0.15.2 — 2026-09-24

### Patch changes

- Updated dependencies: catalog@0.7.4, i18n@0.6.3, platform@0.12.2

## 0.15.1 — 2026-09-23

### Changed

- [c25bfb5](https://github.com/imjlk/mpgd-kit/commit/c25bfb52149c10ab9a5ab47fd8a58a960774d232) Build and validate published package metadata with ttsc 0.30.4, and generate Phaser games and target wrappers with the same toolchain. Preserve authored source siblings in the ttsx runner and verify graph presets against the current request and response contracts.
  
  Pin the monorepo runtime source root so cross-project imports keep emitted files inside the ttsx cache. Generated workspace games use the common game/kit root instead of inheriting the kit's narrower source root. — Thanks @imjlk!

### Patch changes

- Updated dependencies: catalog@0.7.3, i18n@0.6.2, platform@0.12.1

## 0.15.0 — 2026-09-13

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

## 0.14.1 — 2026-09-12

### Patch changes

- Updated dependencies: i18n@0.6.1

## 0.14.0 — 2026-09-02

### Minor changes

- [916f648](https://github.com/imjlk/mpgd-kit/commit/916f648d113c975f8a2bf7074deb38d9506ce014) Add experimental WeChat and TikTok native mini-game target contracts, shared runtime classification, and notification target validation. — Thanks @imjlk!

### Patch changes

- Updated dependencies: catalog@0.7.2, i18n@0.6.0, platform@0.12.0

## 0.13.1 — 2026-08-29

### Patch changes

- Updated dependencies: catalog@0.7.1, i18n@0.5.7, platform@0.11.0

## 0.13.0 — 2026-08-26

### Added

- [17cbec9](https://github.com/imjlk/mpgd-kit/commit/17cbec9de406aae06949b1c9df832f3ae0446b95) Add provider-neutral inline banner placements and surface lifecycle methods. Apps in Toss hosts now
  initialize and attach Toss banner ads by game-owned surface ID, report rendered/no-fill/failure
  states, and destroy active attachments on unmount. Target configuration, effective artifacts,
  starter validation, and bridge contracts understand optional `bannerAds` capability flags while
  remaining compatible with previously published adapters and target matrices. — Thanks @imjlk!

### Patch changes

- Updated dependencies: catalog@0.7.0, i18n@0.5.6, platform@0.10.0

## 0.12.0 — 2026-08-12

### Added

- [95f5071](https://github.com/imjlk/mpgd-kit/commit/95f507114a47c9473850fd1d7bf7bf2be5403fd1) Add safe-area-aware adaptive game-shell composition geometry with 3:4 side rails, bottom-control fallback, and full-bleed compact portrait modes. — Thanks @imjlk!
- [8d8e36a](https://github.com/imjlk/mpgd-kit/commit/8d8e36ae790d2dfa1971a10ce5c3aab64f1a31fe) Add fail-closed Microsoft Store PWA Digital Goods checkout with player-scoped retry storage, provider-purchase- and generation-bound server recovery ownership, explicit historical product mappings, first-class target configuration, opt-in remote leaderboard capability discovery, submission product mappings with effective-target revalidation, and authoritative Collections query and consume fulfillment. — Thanks @imjlk!

### Patch changes

- Updated dependencies: catalog@0.6.0, i18n@0.5.5, platform@0.9.0

## 0.11.0 — 2026-08-08

### Added

- [c6f1ad2](https://github.com/imjlk/mpgd-kit/commit/c6f1ad2d293c4d75091c4a414a3df0433837d16d) Support deployed generic web runtimes with game-owned platform integrations — Thanks @imjlk!

## 0.10.1 — 2026-08-04

### Changed

- [6ae2720](https://github.com/imjlk/mpgd-kit/commit/6ae27206b4aaae601c7feaa4ca7946b7cad5c654) Allow safe game-owned `kind: "web"` target names in build, smoke, and matrix CLI workflows while preserving the existing browser and web aliases. Support additive game-owned target-config policies at build time and runtime, monetization identifiers, authoritative purchase and reward verification for custom deployments, verified non-installable browser artifacts, and bounded static web artifact overlays for custom browser deployments while reserving platform-specific PWA policy for its canonical target. — Thanks @imjlk!

### Added

- [74839cd](https://github.com/imjlk/mpgd-kit/commit/74839cd0c59f7724792dee4ee5be35413038c982) Add a shared game release identity and non-resetting release label contract for target artifacts. — Thanks @imjlk!

### Patch changes

- Updated dependencies: catalog@0.5.2

## 0.10.0 — 2026-08-01

### Added

- [e15d272](https://github.com/imjlk/mpgd-kit/commit/e15d272332d2c9db0a25ca32777f4f2a4f161157) Add a safe-area viewport snapshot for Phaser HUD layout and make generated game
  documents opt into `viewport-fit=cover` with reusable safe-area CSS variables.
  Register the single-reservation contract in generated agent manifests, briefs,
  and acceptance guidance so downstream games do not apply safe-area insets twice. — Thanks @imjlk!

## 0.9.1 — 2026-07-23

### Patch changes

- Updated dependencies: catalog@0.5.1, i18n@0.5.4, platform@0.8.0

## 0.9.0 — 2026-07-20

### Changed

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

## 0.8.0 — 2026-07-17

### Fixed

- [4307985](https://github.com/imjlk/mpgd-kit/commit/4307985f02743278703cb87abb835ed14a92d5d9) Add validated generic consumable resource product grants, preserve them through current and legacy authoritative ledger transactions, and keep unsupported resource products out of Verse8 shops and effective target configurations. — Thanks @imjlk!
- [e3fb909](https://github.com/imjlk/mpgd-kit/commit/e3fb90993fa5b33fdbd293413903d77f52686c08) Add a provider-neutral PlatformGateway capability conformance runner, keep target-configured capability reads live, and isolate bridge-owned capability snapshots before exposing them to callers. — Thanks @imjlk!

### Added

- [760cdec](https://github.com/imjlk/mpgd-kit/commit/760cdecb3f419a65d1a392b8758d7b73cac7ab5f) Add a fail-closed Verse8 VXShop client boundary and an Agent8 server helper that applies catalog grants once under a per-account lock without trusting client purchase callbacks or metadata. — Thanks @imjlk!
- [5845206](https://github.com/imjlk/mpgd-kit/commit/5845206ec7675e43873b8232ecd9a1628b167040) Add a first-class Verse8 iframe target with verified host identity mapping, target-isolated starter builds, notification target normalization, and explicit unavailable monetization and Agent8 service capabilities. — Thanks @imjlk!
- [eab89e5](https://github.com/imjlk/mpgd-kit/commit/eab89e540d20deb423089aec639881376b419d65) Add Verse8 rewarded and interstitial ad support with versioned client evidence, consume-once server verification, target-specific Worker routing, and ledger-authoritative rewards. — Thanks @imjlk!

### Patch changes

- Updated dependencies: catalog@0.5.0, i18n@0.5.3, platform@0.7.0

## 0.7.0 — 2026-07-15

### Changed

- [6888e52](https://github.com/imjlk/mpgd-kit/commit/6888e52724788139fadb425459d92b5ed409cc4c) Allow game-owned Reddit product SKUs in product catalogs, mark Devvit IAP as
  target-supported, and gate commerce calls on the runtime IAP capability until
  a payments adapter is installed. Devvit artifact smoke checks validate payment
  endpoints and require products.json SKUs to match the effective game catalog. — Thanks @imjlk!

### Fixed

- [e4a89d7](https://github.com/imjlk/mpgd-kit/commit/e4a89d7d7788e7b103a17bbefc5389534c1e7b32) Stop advertising a native Devvit leaderboard and disable the generic client
  score submission path in both the shared target and generated starters. Devvit
  games continue to use the server-only verified leaderboard provider from
  authoritative completion handlers. — Thanks @imjlk!

### Patch changes

- Updated dependencies: catalog@0.4.0, i18n@0.5.2, platform@0.6.0

## 0.6.1 — 2026-07-14

### Changed

- [5230c6b](https://github.com/imjlk/mpgd-kit/commit/5230c6b4f49cdd38b4cde2449a7dc7751f9dacff) Update published package metadata and generated Phaser starters to the current ttsc, TypeScript, and typia toolchain releases. — Thanks @imjlk!

### Patch changes

- Updated dependencies: catalog@0.3.5, i18n@0.5.1, platform@0.5.1

## 0.6.0 — 2026-07-13

### Changed

- [5fb3dca](https://github.com/imjlk/mpgd-kit/commit/5fb3dcaf9a6bc491a650221058595e505a725466) Merge target-specific integration overrides into effective target configuration and wire generated game runtimes to enforce the merged availability and presentation-mode contract. — Thanks @imjlk!
- [fc6c6ab](https://github.com/imjlk/mpgd-kit/commit/fc6c6ab4a6d4be5c845606f73f2a3ed492b768fe) Add target-aware locale resolution with saved-value and device-language priority, plus target-configured fallback locales in runtime and effective config. — Thanks @imjlk!

### Patch changes

- Updated dependencies: catalog@0.3.4, i18n@0.5.0, platform@0.5.0

## 0.5.0 — 2026-07-11

### Fixed

- [001c3b5](https://github.com/imjlk/mpgd-kit/commit/001c3b59abb0a435ad318aaddf24753fd09f7eee) Emit Node ESM-compatible relative specifiers from the target-config package and verify the built package can be imported directly. — Thanks @imjlk!

### Added

- [3b7a57f](https://github.com/imjlk/mpgd-kit/commit/3b7a57fb4472e00626650b265387611326219e3f) Add backward-compatible, stateful integration readiness and presentation-mode data to target config, effective config, and runtime snapshots. — Thanks @imjlk!

### Patch changes

- Updated dependencies: catalog@0.3.3, platform@0.4.0

## 0.4.0 — 2026-07-10

### Added

- [53f4e59](https://github.com/imjlk/mpgd-kit/commit/53f4e59ab9f2f82545981f4c19df6ff582378e86) Add viewport orientation policy planning and starter guidance. — Thanks @imjlk!

## 0.3.4 — 2026-07-09

### Added

- [fcb9501](https://github.com/imjlk/mpgd-kit/commit/fcb950101e70315d7c96e60f717b197082e416c2) Add target viewport breakpoint helpers and generated Phaser starter guidance for compact, medium, expanded, portrait, landscape, and Devvit embedded-webview layouts. The Phaser starter now measures the game container first and uses target viewport recommendations for control/panel placement. — Thanks @imjlk!

## 0.3.3 — 2026-07-08

### Added

- [bb96043](https://github.com/imjlk/mpgd-kit/commit/bb96043a56aa7777a3d15028f7e3c68976504637) Add a Microsoft Store PWA target that reuses the browser adapter, ships effective target config and web app manifest metadata, and is available from generated Phaser game target builds while keeping matrix defaults compatible with older target files. — Thanks @imjlk!

### Fixed

- [f6410ad](https://github.com/imjlk/mpgd-kit/commit/f6410ad7765c0ff9f9d68b6578335d5d73f056fe) Treat blank platform product and ad placement IDs as missing in effective target configs. — Thanks @imjlk!

## 0.3.2 — 2026-07-06

### Patch changes

- Bumped due to fixed dependency group policy
- Updated dependencies: catalog@0.3.2, platform@0.3.2

## 0.3.1 — 2026-07-06

### Patch changes

- Bumped due to fixed dependency group policy
- Updated dependencies: catalog@0.3.1, platform@0.3.1

## 0.3.0 — 2026-07-06

### Minor changes

- Bumped due to fixed dependency group policy

### Patch changes

- Updated dependencies: catalog@0.3.0, platform@0.3.0

## 0.2.0 — 2026-07-06

### Minor changes

- Bumped due to fixed dependency group policy

### Patch changes

- Updated dependencies: catalog@0.2.0, platform@0.2.0

## 0.1.0 — 2026-07-04

### Changed

- [b4cf146](https://github.com/imjlk/mpgd-kit/commit/b4cf1469758dcd64ee684b4787ac717bf4bed45b) Hard-rename `@mpgd/policy-matrix` to `@mpgd/target-config` and model platform feature availability with `targets.json`, target runtime snapshots, and `localization` as the public feature key. — Thanks @imjlk!
- [0863a9a](https://github.com/imjlk/mpgd-kit/commit/0863a9a6b6cd7e457d8d39c1cde6ae38077edc65) Prepare npm package publishing by building runtime JavaScript and declaration files into `dist/`, exposing package entrypoints from `dist`, and adding pack smoke validation before release automation. — Thanks imjlk!
- [b4cf146](https://github.com/imjlk/mpgd-kit/commit/b4cf1469758dcd64ee684b4787ac717bf4bed45b) Apply target feature availability to runtime platform capabilities and feature actions so disabled IAP, ads, and leaderboard features are unavailable in target-configured gateways. — Thanks imjlk!
- [e882f8e](https://github.com/imjlk/mpgd-kit/commit/e882f8e8a9594274bef4062e71c3d303fa496653) Reduce the public package surface around platform, bridge, catalog, analytics, and game-services packages. Move backend ledger modules, demo game primitives, save/economy/anti-cheat helpers, and release-manifest tooling behind private workspace boundaries while keeping game-services analytics events wired through purchase, rewarded ad, and leaderboard flows. — Thanks imjlk!
- [c1bf605](https://github.com/imjlk/mpgd-kit/commit/c1bf605064901abe3d3fa02c68e541d25ded14d2) Prepare the repository for public visibility with MIT licensing, package metadata, community files, issue templates, and automated public-readiness validation. — Thanks imjlk!
- [b4cf146](https://github.com/imjlk/mpgd-kit/commit/b4cf1469758dcd64ee684b4787ac717bf4bed45b) Expose target config runtime feature snapshots so apps and smoke tests can verify which IAP, ad, and leaderboard features are available, target-disabled, or unsupported. — Thanks imjlk!

### Added

- [b4cf146](https://github.com/imjlk/mpgd-kit/commit/b4cf1469758dcd64ee684b4787ac717bf4bed45b) Add target-managed localization support through localized content capabilities, target runtime snapshots, a shared Paraglide-backed message package, demo locale resolution, and mock platform capability responses. — Thanks imjlk!
- [fe760bf](https://github.com/imjlk/mpgd-kit/commit/fe760bf8b8e66e4c9417706607bb78f08512459c) Add effective target config bundles that combine target feature availability with product catalog, ad placement, leaderboard, storage, localization, release, and nested policy metadata. Builds now embed the active bundle in each target payload, release manifests record each bundle path, version, and digest, and the Phaser demo consumes the same effective config for runtime action availability. — Thanks imjlk!
- [851a3f1](https://github.com/imjlk/mpgd-kit/commit/851a3f194898bb66863cd06dd2732d6d39e4c88a) Bootstrap the initial `mpgd-kit` monorepo with Phaser, platform contracts, adapters, validation tools, target build orchestration, Capacitor native plugin mocks, Apps in Toss artifacts, and idempotent backend ledger flows. — Thanks imjlk!

### Patch changes

- Updated dependencies: catalog@0.1.0, platform@0.1.0

