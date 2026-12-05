# mpgd-kit workflows

This guide is the capability map for this generated game. Start with
`agent/game-manifest.json`: configured targets are available now; `futureTargets`
are design directions, not implemented release paths.

## Core boundaries

| Concern | Owner |
| --- | --- |
| Deterministic rules and state | `src/game` and simulation modules |
| Rendering and input | `src/scenes` |
| Platform selection and services | `src/platform` through `PlatformGateway` |
| Target build ownership | `mpgd.targets.json` |
| Runtime/effective configuration | `@mpgd/target-config` and target config files |
| Agent capability and acceptance contract | `agent/` |

Do not import platform SDKs into scenes or pure game logic. Add a capability to
`PlatformGateway`, implement it behind an adapter or wrapper, and provide a
capability-disabled fallback where the target cannot support it.

## Shared game capabilities

### Assets and icons

- Keep Phaser-loadable assets in the game-owned asset manifest.
- Replace starter icons, then run `pnpm icons:generate`, `pnpm icons:verify`,
  and optionally `pnpm icons:inspect`.
- Use target icon profiles from `mpgd.targets.json`; do not maintain unrelated
  hand-copied icon sets.
- Ship stretchable UI art (panels, buttons, bars) as untrimmed atlas frames
  with `scale9Borders` in the atlas JSON, so `this.add.nineslice(x, y, key,
  frame)` reads the slice insets instead of scenes hard-coding them. mpgd-kit
  does not generate or inspect that art; the optional external
  [slicewright](https://github.com/imjlk/slicewright) tool owns prompts,
  inset detection, stretch checks, and `scale9Borders` output.

### Localization and orientation

- Add game text through the generated i18n messages and resolve locale from the
  effective target configuration.
- Choose a responsive, preferred, or soft-lock orientation policy before
  building resize and rotate-prompt behavior. Keep the installed web manifest
  orientation aligned with the runtime policy.

### Analytics, saves, commerce, ads, and leaderboards

- Emit best-effort analytics through `@mpgd/analytics`; never depend on a debug
  or analytics side effect for game correctness.
- Route identity, saves, lifecycle, host presentation, commerce, ads, and
  leaderboards through `PlatformGateway`.
- Use `@mpgd/game-services` and a game-owned backend for purchase ledgers,
  rewarded-ad grants, entitlements, and verified leaderboard records. Client
  success callbacks are requests or pending evidence, never grant authority.

## Build and acceptance loop

Use `MPGD_KIT_PATH` or pass `--kit-path` to a nearby kit checkout.

```sh
pnpm check
pnpm build
pnpm icons:verify
pnpm exec mpgd target doctor --targets-file ./mpgd.targets.json --kit-path ../mpgd-kit --targets default
pnpm exec mpgd target build-all --targets-file ./mpgd.targets.json --kit-path ../mpgd-kit --targets default --profile staging --ait-variant wrapper
pnpm exec mpgd target smoke-all --targets-file ./mpgd.targets.json --kit-path ../mpgd-kit --targets default
pnpm accept
```

`pnpm accept` records checks, the platform SDK import scan, build, graph
preflight, optional browser playtest, target build/smoke, and optional gameplay
E2E results under
`artifacts/acceptance`. Add a game-owned `playtest` or `gameplay:e2e` driver
when the release needs stronger browser or state-path evidence.

## Target routing

### Browser preview

Use the browser adapter for local and hosted web behavior. Verify installed-PWA
updates without forcing service-worker activation while old windows remain
open.

For direct-file test play, build `web-preview` and run
`pnpm exec mpgd game offline-playtest .`. Open
`artifacts/offline-playtest/index.html`. This output is deliberately a
network-blocked test copy, not another release target, deployable PWA,
release-manifest entry, or store package. Its README and JSON evidence describe
server-feature, Worker, dynamic-import, import-map, HTML-base, CSS `@import`,
dynamic-asset, inline-module-import, script-navigation, and `file://` storage
limitations. Meta-refresh navigation is removed. Keep server calls behind
platform or game-service helpers and expose a disabled or local fallback when
those capabilities are unavailable.

### Microsoft Store

This target is optional. Enable it in an existing generated game with:

```sh
pnpm exec mpgd target init microsoft-store --game . --kit-path ../mpgd-kit
```

The initializer adds the target, scripts, PWA runtime hook, Store config, and
`.agents/skills/release-microsoft-store/SKILL.md` without overwriting conflicts.
Use that skill for the complete release and evidence sequence.

### Verse8

Build through the Verse8 adapter. Keep host credentials and authenticated cloud
state behind target services. Treat client commerce as pending; authoritative
grants belong in a game-owned Agent8 server purchase event with consume-once
catalog handling and verified completion logic for leaderboards.

### CrazyGames

Use the browser adapter's `/crazygames` entry point and the non-installable
`crazygames` web target. `crazyGamesLaunch: "basic"` disables monetization;
change it to `"full"` only after Full Launch approval. Configured midgame
interstitials use the shared advertising presentation contract. SDK callbacks
must never grant rewards or purchases: those capabilities remain disabled.

Playable scenes own gameplay scopes through the game runtime. Keep loading,
gameplay, and host `muteAudio` policy behind `PlatformGateway`; the host handles
focus reporting. Build and smoke with `pnpm exec mpgd target build crazygames`
and `pnpm exec mpgd target smoke crazygames`, providing `--kit-path` and the
project's `--targets-file`. See the kit's
[CrazyGames guide](https://github.com/imjlk/mpgd-kit/blob/main/docs/CRAZYGAMES.md)
and [official SDK documentation](https://docs.crazygames.com/sdk/intro/).

### Apps in Toss

Use official Apps in Toss documentation/MCP before SDK or review-flow changes.
Keep SDK imports in the wrapper/adapter, declare permission-gated Web APIs in
the game-owned config, and create a game-owned production wrapper instead of
shipping the kit reference wrapper.

### Reddit Devvit

Keep the app in `apps/target-devvit`, use official Devvit documentation/MCP,
and keep SDK calls behind the adapter or wrapper. Preserve separate lightweight
inline and expanded game modes, avoid trapping feed scroll, and validate login,
init, upload, and playtest with the generated scripts.

### Android and iOS

Use a game-owned Capacitor shell for production. Keep native plugin imports in
the shell, adapters, or native plugins; configure signing outside source
control. Validate the web game and effective target config before native store
packaging.

### Future targets

For Telegram, Tauri, or another platform, first add a target-config entry and
adapter behind `PlatformGateway`, then add build, smoke, agent manifest, and
acceptance coverage. Do not let a new SDK leak into existing game logic.

## Handoff evidence

Keep source revision, config, build/smoke results, gameplay evidence, target
preflight, artifact hashes, and target acceptance reports together. A generic
kit smoke test proves the reusable contract only; it does not replace
game-owned production credentials, deployment, signing, or store evidence.

### ONE play

Use `@mpgd/adapter-browser/oneplay` through `PlatformGateway`. Build and smoke the `oneplay` target with the configured kit path. The adapter initializes the H5 SDK before gameplay; `completeLoading()` awaits host acknowledgement. Exit checkpoints must be synchronous through `storage.saveSync`. Use game-owned issued placement IDs and server verification before enabling ads or purchases. Check final HTTPS hosting headers for both ONE store domain families. See the [ONE play guide](https://github.com/imjlk/mpgd-kit/blob/main/docs/ONEPLAY.md) and [official SDK guide](https://onestore-dev.gitbook.io/dev/tools/web-sdk).

Wire `rewardRequests` and `commerceServer` in `src/platform/buildGateways/oneplay.ts`. Server-only `@mpgd/game-services/oneplay-reward`, `oneplay-purchase-client`, `oneplay-purchase` and `oneplay-pns` provide signed SSV, authenticated checkout intents, API V7 verification, post-ledger consume/acknowledge and signed notification recovery. The game owns durable stores, routes, an encrypted client journal and atomic cancellation fencing. A completed PNS requires completed finalization. Missing ports keep capabilities unavailable; subscriptions are unsupported. See `commerce.checkout.verified-intent` in the game manifest and the ONE play acceptance notes before enabling policies.

## ONEplay official SDK skill

From this game's repository root, install or explicitly refresh the official instructions:

```sh
npx skills add ONE-store/onestore_web_sdk_skills --agent codex --yes
```

Review the resulting `.agents/skills/onestore-web-sdk` and `skills-lock.json` diff before committing.
Use the skill's doctor and pre-release checklist alongside Kit's `docs/ONEPLAY.md`.
Keep SDK imports in composition, game-services credentials on the server, and rewards behind
purchase verification / signed SSV. The official standalone HTML template is reference material,
not a replacement for the generated gateway. Do not refresh skills inside production builds.
