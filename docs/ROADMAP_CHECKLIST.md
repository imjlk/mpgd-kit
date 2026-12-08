# MPGD Kit Roadmap Checklist

This checklist tracks the Codex roadmap from the initial project brief.

## Phase 0 - Toolchain Bootstrap

- [x] pnpm workspace created
- [x] Node >= 24 declared
- [x] typescript@rc installed at the root toolchain
- [x] ttsc installed
- [x] @ttsc/lint installed
- [x] @ttsc/unplugin installed
- [x] @ttsc/graph installed
- [x] @ttsc/paths installed
- [x] @ttsc/strip installed
- [x] typia@rc installed
- [x] tsconfig.base.json written
- [x] lint config written
- [x] strip config written
- [x] .mcp.json written
- [x] AGENTS.md written
- [x] README.md draft written

Note: `lint.config.ts` uses published config types under ttsc 0.39.3.
`strip.config.ts` replaced the checked-JSDoc `strip.config.js` once ttsc 0.39.3
loaded a TS config under the default macOS temporary directory; see
`TTSC_TOOLCHAIN.md`.

## Phase 1 - Phaser 4 App

- [x] examples/phaser-starter created
- [x] Phaser 4.2.1 exact pinned
- [x] Vite configured
- [x] @ttsc/unplugin/vite connected
- [x] BootScene created
- [x] PreloadScene created
- [x] LobbyScene created
- [x] GameScene created
- [x] ResultScene created
- [x] createGame.ts created
- [x] installPlatform.ts created
- [x] browser mock adapter connected
- [x] pnpm --dir examples/phaser-starter dev succeeds
- [x] pnpm --dir examples/phaser-starter build succeeds
- [x] pnpm --dir examples/phaser-starter check succeeds

## Phase 2 - Contracts And Typia Boundary

- [x] packages/platform written
- [x] packages/bridge written
- [x] packages/catalog written
- [x] packages/analytics written
- [x] typia validators created
- [x] tools/validate-product-catalog.ts written
- [x] tools/validate-ad-placements.ts written
- [x] tools/validate-target-config.ts validates the shared target-config matrix
- [x] tools/target/validate-platform-targets.ts validates per-game build topology
- [x] all validation scripts execute through ttsx

## Phase 3 - Capacitor v8 Mobile Shell

- [x] apps/mobile-capacitor created
- [x] @capacitor/core installed
- [x] @capacitor/cli installed
- [x] @capacitor/android installed
- [x] @capacitor/ios installed
- [x] capacitor.config.ts written
- [x] webDir = "www" configured
- [x] cap add android executed
- [x] cap add ios executed
- [x] native-plugins/capacitor-game-services created
- [x] request(input: BridgeRequest): Promise<BridgeResponse> defined
- [x] Android mock native response implemented
- [x] iOS mock native response implemented
- [x] configured game build output copied to www
- [x] cap sync android succeeds
- [x] cap sync ios succeeds

Note: apps/mobile-capacitor uses TypeScript 5.9.3 only for Capacitor CLI config
loading compatibility. The root project toolchain remains TypeScript 7 RC.

## Phase 4 - Apps In Toss Target

- [x] apps/target-ait created
- [x] @apps-in-toss/web-framework 3.5.0 installed
- [x] @apps-in-toss/cli 3.5.0 installed
- [x] apps-in-toss.config.ts written
- [x] aitBridge.ts written
- [x] globalThis.__GAME_PLATFORM_BRIDGE__ injected
- [x] configured game build output copied to public/game
- [x] AIT wrapper build succeeds
- [x] ait build succeeds
- [x] sandbox README written

## Phase 5 - Build Orchestration

- [x] starter `mpgd.targets.json` target build config written
- [x] release.manifest.schema.json written
- [x] tools/target/build-target.ts written
- [x] tools/target/generate-release-manifest.ts written
- [x] pnpm build:web succeeds
- [x] pnpm build:android succeeds
- [x] pnpm build:ios succeeds
- [x] pnpm build:ait succeeds
- [x] artifacts/release-manifest.json generated

Note: staging builds an unsigned Android AAB or an iOS Capacitor sync by default.
Select the native build with `MPGD_NATIVE_BUILD_MODE` (`signed-archive` or
`store-export` for production); the older `MPGD_RUN_IOS_ARCHIVE=1` flag remains
for staging only. See [native deployment](./NATIVE_DEPLOYMENT.md) and the
[mobile launch checklist](./MOBILE_LAUNCH_CHECKLIST.md).

## Phase 6 - Backend Skeleton

- [x] backend/purchase-verifier created
- [x] backend/entitlement-ledger created
- [x] backend/ad-reward-ledger created
- [x] purchase idempotencyKey type defined
- [x] ad reward idempotencyKey type defined
- [x] product grant transaction schema written
- [x] typia request/response validators written
- [x] in-memory idempotent ledger mock implemented

## Phase 7 - CI

- [x] GitHub Actions ci.yml written
- [x] pnpm install covered
- [x] pnpm check covered
- [x] pnpm validate:catalog covered
- [x] pnpm validate:ads covered
- [x] pnpm validate:targets covered
- [x] pnpm build:web covered
- [x] android build job added
- [x] ios build job added
- [x] ait build job added
- [x] release manifest artifact upload added
- [x] Sampo config and bootstrap changeset added
- [x] Sampo release dry-run succeeds

## Phase 9 - Package Publish Readiness

- [x] publishable package exports point at dist artifacts
- [x] publishable packages declare main and types entries
- [x] scoped npm packages set public publish access
- [x] package build tool emits JavaScript and declarations into dist
- [x] package pack smoke verifies npm tarball payloads
- [x] CI validate job runs package pack smoke
- [x] release workflow runs package pack smoke before Sampo automation

## Phase 10 - Graph-Guided Preflight

- [x] graph-specific tsconfig covers tools, packages, adapters, backends, and app sources
- [x] target release graph preset added
- [x] package publish graph preset added
- [x] bridge contract graph preset added
- [x] SDK demo loop graph preset added
- [x] graph preflight runner validates answer-ready graph anchors
- [x] CI and release workflows run graph preflight before package publish smoke
- [x] root test command builds package dist before recursive workspace tests

## Phase 11 - Target Availability Runtime

- [x] target config maps runtime browser target to web-preview config
- [x] platform capabilities are clamped by target config
- [x] disabled commerce, ad, and leaderboard actions return unavailable/no-op results
- [x] Phaser demo installs target-configured gateways for every target
- [x] Result scene disables target-disabled feature actions
- [x] target config validator checks platform target coverage
- [x] graph preflight covers target config runtime flow

## Phase 12 - Target Feature Availability Diagnostics

- [x] target-configured gateways expose runtime feature snapshots
- [x] feature snapshots distinguish target-disabled and capability-unsupported states
- [x] ad placement runtime state follows rewarded/interstitial target config
- [x] Phaser lobby renders the active config target and feature states
- [x] Result scene test hook exposes target-config-driven action states
- [x] target config smoke verifies browser/web-preview feature behavior
- [x] target config smoke verifies every configured release target

## Phase 13 - Target Availability Guardrails

- [x] root test command runs target config runtime smoke
- [x] CI validate job runs target config runtime smoke
- [x] release validate job runs target config runtime smoke
- [x] manual target build workflow validates target config before build
- [x] manual target build workflow runs target config runtime smoke before build
- [x] per-target release workflows run target config runtime smoke before target release build
- [x] target artifact smoke supports focused single-target validation
- [x] CI target jobs smoke the artifacts they build
- [x] release target jobs smoke the artifacts they build

## Phase 14 - Target Managed Localization

- [x] platform capabilities expose localized content support
- [x] target config controls localization availability
- [x] target config runtime snapshots include localization feature state
- [x] target availability clamps localized content capability
- [x] browser, AIT, Android, and iOS mocks report localized content capability
- [x] `@mpgd/i18n` package owns en/ko translation-key message catalogs
- [x] Paraglide generates typed message functions from the shared catalog
- [x] Phaser demo resolves localized UI text through target-configured capabilities
- [x] Phaser demo renders translated lobby/result messages from `@mpgd/i18n`
- [x] package build and pack smoke include generated i18n runtime subpaths
- [x] i18n smoke verifies locale fallback and translated message output
- [x] target config smoke verifies localization locale fallback and availability

## Phase 15 - Effective Target Config Bundles

- [x] target config package computes effective per-target config from target config, product catalog, and ad placements
- [x] effective config includes product ids, ad placement ids, leaderboard id, storage support, localization, release profile, and nested policy restrictions
- [x] effective config validator catches enabled products or ads with missing platform ids
- [x] build tooling writes `artifacts/target-config/*.json`
- [x] build tooling embeds active `mpgd-effective-target.json` into each target payload
- [x] release manifest records target config version plus effective config path, version, and sha256 digest
- [x] target artifact smoke verifies effective config path, digest, target match, and embedded payload match

## Phase 16 - Demo Effective Config Runtime

- [x] Phaser platform installation creates effective config for the active target
- [x] target-configured gateway exposes effective config on runtime snapshots
- [x] lobby diagnostics render effective product/ad/storage summary
- [x] result actions use effective product, rewarded ad placement, and leaderboard availability
- [x] demo test hooks expose effective config and configured items

## Phase 17 - Adapter Effective Config Parity

- [x] browser adapter smoke verifies web-preview disables mapped products and ads
- [x] Capacitor Android/iOS adapter smoke verifies enabled effective config delegates purchase, rewarded ad, and leaderboard calls through injected bridge fixtures; the reference native shell reports uninstalled providers as unavailable
- [x] Apps in Toss smoke verifies enabled effective config delegates purchase, rewarded ad, and leaderboard calls
- [x] root test command runs effective config and adapter parity smoke
- [x] CI and release workflows run effective config validation and parity smoke
- [x] graph target-config preset covers effective config generation and demo action flow
- [x] Android emulator smoke verifies the debug APK embeds Android effective config before launch
- [x] iOS simulator smoke verifies the simulator app embeds iOS effective config before launch

## Phase 18 - Real Game Development Readiness

- [x] Phaser game app separates manifest assets, authored stage config, and input actions
- [x] `packages/game-core` supports stage-specific completion thresholds
- [x] starter asset loading keeps Phaser asset registration manifest-driven
- [x] game-development guide documents the daily loop and platform readiness checks
- [x] root `tsconfig.json` exposes the graph project for ttsc graph MCP workflows

## Phase 19 - Ledger-First GameServices Vertical Slice

- [x] reusable `@mpgd/game-services` orchestrates purchase, rewarded ad, and leaderboard flows
- [x] purchase grants go through backend purchase verifier plus entitlement ledger
- [x] rewarded ad grants go through backend ad reward ledger after platform reward evidence
- [x] leaderboard submissions are recorded by backend leaderboard ledger
- [x] Phaser demo result actions use the game-services client before mutating save state
- [x] `pnpm smoke:game-services` validates Android, iOS, and Apps in Toss target simulations

## Phase 20 - GameServices Backend API Boundary

- [x] `@mpgd/game-services` exposes typed backend endpoints and transport helpers
- [x] `@mpgd/game-services` adapts the transport contract to verifier and ledger packages
- [x] Phaser demo uses an in-process backend handler instead of wiring ledger calls directly
- [x] `pnpm smoke:game-services` covers duplicate idempotency, cancelled purchase, skipped ad, and failed leaderboard paths

## Phase 21 - oRPC Game Services Worker Starter

- [x] `@mpgd/game-services` defines the reusable oRPC v2 beta contract
- [x] `@mpgd/game-services` exposes async store-backed backend APIs, oRPC router, and fetch handlers

- [x] `apps/game-services-worker` provides a Cloudflare WorkerEntrypoint starter for HTTP, oRPC, and service binding RPC
- [x] `apps/game-services-worker` uses the Cloudflare Vite plugin for local dev, production build, preview, and deploy
- [x] `pnpm smoke:game-services:worker` validates local Worker HTTP, oRPC, service binding, and Vite build surfaces
- [x] D1 verified leaderboards preserve provider conformance behind private Worker service binding RPC
- [x] authenticated verified leaderboard snapshots use server-scoped participants and keyset cursors

## Phase 22 - Reddit Devvit Web Target

- [x] `@mpgd/adapter-devvit` added without Devvit SDK imports
- [x] `reddit` target config added with Devvit Web runtime metadata
- [x] `apps/target-devvit` wrapper added with the oRPC-only `/api/mpgd/rpc` bridge
- [x] `pnpm build:devvit` builds Phaser client artifacts and Devvit server CJS bundle
- [x] target config, effective config, adapter parity, and target artifact smoke cover `reddit`
- [x] Devvit Redis verified leaderboards preserve provider conformance and cursor pagination

## Phase 23 - Cloudflare Pages Host And Legal Site

- [x] `@mpgd/bridge/cloudflare-pages` provides a Pages advanced-mode host helper
- [x] Phaser starters include HTML legal/support/terms sources and `mpgd legal build/check`
- [x] Phaser starters include a TypeScript Cloudflare Pages host that bundles to `_worker.js`
- [x] Pages host routes bridge JSON, bridge oRPC, optional game-services service binding proxy, and static assets

## Phase 24 - Mobile Store Launch (Google Play and App Store)

See the [mobile launch checklist](./MOBILE_LAUNCH_CHECKLIST.md).

- [x] `mpgd deploy run` stamps reserved native version numbers into the staged shell
- [x] iOS export compliance key, `arm64` capability, and TestFlight internal build state check
- [x] Design orientation (`mpgd.game.json` `native.orientation`) and iOS device family in generated shells
- [x] App-level iOS privacy manifest in kit shells
- [x] Android advertising ID declaration, AdMob ID checks, `app-ads.txt` on the legal site
- [x] Restore Purchases in the Phaser and lite templates
- [x] Credential patterns in the generated `.gitignore`
- [x] Store privacy disclosures guide and privacy policy template with SDK, retention, and deletion sections
- [x] Sandbox purchases against production backends, refunds and voided purchases, server-side acknowledgement retry (L2; [store refunds and server-side finalization](./GAME_SERVICES_BACKEND.md#store-refunds-and-server-side-finalization); not yet run against live store accounts)
- [x] Server-issued identity and account deletion in app and on the web (L3; [guest identity Worker](./CLOUDFLARE_WORKER_DEPLOY.md#guest-identity-worker), [account deletion](./GAME_SERVICES_BACKEND.md#account-deletion))
- [x] Play closed/open/production tracks, staged rollout and `deploy rollout`, release notes, R8 mapping upload, first-upload draft fallback (L4; not yet run against a live Play account)
- [x] Crash reporting and dSYM / mapping upload (L5a, L6b: `deploy run` records R8 mappings and dSYMs and uploads the dSYMs; not yet run against a live Firebase project)
- [x] Catalog sync to Play and App Store Connect products (L4b; [store product sync](./STORE_PRODUCT_SYNC.md); not yet run against live store accounts)
