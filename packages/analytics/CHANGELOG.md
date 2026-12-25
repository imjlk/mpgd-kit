# @mpgd/analytics

## 0.6.5 — 2026-12-25

### Changed

- [3b1ad1a7](https://github.com/imjlk/mpgd-kit/commit/3b1ad1a7261a601144400afd94835d30b5dcb40a) The runtime `typia` dependency moves from 15.5.0 to 15.7.0, and the shipped validators are rebuilt with typia 15.7.0 through ttsc 0.41.2. They make the same checks: apart from line breaks the built JavaScript is the same program, except that the notification test vectors in `@mpgd/platform` no longer repeat one record check. The notification JSON schemas drop the same duplicates. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/platform@0.42.0

## 0.6.4 — 2026-12-21

### Patch changes

- Updated dependencies: @mpgd/platform@0.41.0

## 0.6.3 — 2026-12-20

### Patch changes

- Updated dependencies: @mpgd/platform@0.40.0

## 0.6.2 — 2026-12-19

### Patch changes

- Updated dependencies: @mpgd/platform@0.39.0

## 0.6.1 — 2026-12-09

### Changed

- [b28dc16f](https://github.com/imjlk/mpgd-kit/commit/b28dc16ff6e956787740b302b67ac26ec43d48aa) The runtime `typia` dependency moves from 15.4.1 to 15.5.0, and the shipped validators are rebuilt with typia 15.5.0 through ttsc 0.39.3. The built `dist` files, generated JSON schemas included, are byte-identical to the current releases. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/platform@0.38.1

## 0.6.0 — 2026-11-23

### Changed

- [a08995bd](https://github.com/imjlk/mpgd-kit/commit/a08995bdfeaf4a523eb26e1ab5754a12927162b4) `createBufferedAnalyticsSink()` now keeps only the most recent events: 1,000 by default (`defaultBufferedAnalyticsSinkCapacity`), or as many as the new `capacity` option sets (`0` keeps none). Before, it kept every event it was given for as long as the sink lived, so a game that created one at boot held every event of a long session in memory. Each event past the capacity drops the oldest; the kept events stay in order, and `events` is still one array that changes in place. The sink also gains `trackedCount`, which counts every event it accepted, including those it dropped: a running count that reads `events.length` stops at the capacity, so read `trackedCount` instead. A test that tracks more than 1,000 events into one sink passes a larger `capacity`, and an object written by hand as a `BufferedAnalyticsSink` needs a `trackedCount`. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/platform@0.38.0

## 0.5.13 — 2026-11-16

### Changed

- [4341cf0e](https://github.com/imjlk/mpgd-kit/commit/4341cf0e80ede6dd73e14724fe4ecbe2a6a6e2c0) The runtime `typia` dependency moves from 15.2.1 to 15.4.1, and the shipped validators are rebuilt with typia 15.4.1 through ttsc 0.37.1. The generated JSON schemas and the validation messages are unchanged. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/platform@0.37.2

## 0.5.12 — 2026-11-13

### Patch changes

- Updated dependencies: @mpgd/platform@0.37.1

## 0.5.11 — 2026-11-02

### Patch changes

- Updated dependencies: @mpgd/platform@0.37.0

## 0.5.10 — 2026-11-01

### Patch changes

- Updated dependencies: @mpgd/platform@0.36.0

## 0.5.9 — 2026-11-01

### Patch changes

- Updated dependencies: @mpgd/platform@0.35.1

## 0.5.8 — 2026-10-30

### Patch changes

- Updated dependencies: @mpgd/platform@0.35.0

## 0.5.7 — 2026-10-29

### Patch changes

- Updated dependencies: @mpgd/platform@0.34.0

## 0.5.6 — 2026-10-28

### Changed

- [d684308f](https://github.com/imjlk/mpgd-kit/commit/d684308f4eff54e2ea772bed8dcda4b1ea528630) The runtime `typia` dependency moves from 13.0.2 to 15.2.1, and the shipped validators are rebuilt with typia 15 through ttsc 0.34.2. A game that runs its own typia transform over these packages' types needs typia 15.2 or later. typia 15's `date-time` and `date` formats refuse a day the month does not have and a space for `T`, and its length tags count code points. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/platform@0.33.0

## 0.5.5 — 2026-10-27

### Patch changes

- Updated dependencies: @mpgd/platform@0.32.0

## 0.5.4 — 2026-10-26

### Patch changes

- Updated dependencies: @mpgd/platform@0.31.0

## 0.5.3 — 2026-10-26

### Patch changes

- Updated dependencies: @mpgd/platform@0.30.0

## 0.5.2 — 2026-10-26

### Patch changes

- Updated dependencies: @mpgd/platform@0.29.0

## 0.5.1 — 2026-10-25

### Patch changes

- Updated dependencies: @mpgd/platform@0.28.0

## 0.5.0 — 2026-10-24

### Added

- [11aed7bd](https://github.com/imjlk/mpgd-kit/commit/11aed7bd725bef59243dbd91b33f799c67f5fb58) Add a pure, optional monetization-attempt observer for catalog, purchase, restore, attendance and promotion stages. Observer failures are isolated and returned promises are not awaited; diagnostics never grant value. — Thanks @imjlk!

## 0.4.16 — 2026-10-21

### Patch changes

- Updated dependencies: @mpgd/platform@0.27.2

## 0.4.15 — 2026-10-21

### Patch changes

- Updated dependencies: @mpgd/platform@0.27.1

## 0.4.14 — 2026-10-21

### Patch changes

- Updated dependencies: @mpgd/platform@0.27.0

## 0.4.13 — 2026-10-20

### Patch changes

- Updated dependencies: @mpgd/platform@0.26.0

## 0.4.12 — 2026-10-19

### Patch changes

- Updated dependencies: platform@0.25.0

## 0.4.11 — 2026-10-19

### Patch changes

- Updated dependencies: platform@0.24.0

## 0.4.10 — 2026-10-16

### Changed

- [d11a2f9b](https://github.com/imjlk/mpgd-kit/commit/d11a2f9b083c11ef9602f5afa4bfe74859089f9d) Align the compiler, typed script runner, lint, Evidence, graph, paths, and bundler toolchain on ttsc 0.32.1. Preserve runtime assertion checks and use the graph-specific native packages. — Thanks @imjlk!

### Patch changes

- Updated dependencies: platform@0.23.1

## 0.4.9 — 2026-10-15

### Patch changes

- Updated dependencies: platform@0.23.0

## 0.4.8 — 2026-10-12

### Patch changes

- Updated dependencies: platform@0.22.0

## 0.4.7 — 2026-10-12

### Patch changes

- Updated dependencies: platform@0.21.0

## 0.4.6 — 2026-10-12

### Patch changes

- Updated dependencies: platform@0.20.0

## 0.4.5 — 2026-10-11

### Patch changes

- Updated dependencies: platform@0.19.0

## 0.4.4 — 2026-10-11

### Patch changes

- Updated dependencies: platform@0.18.0

## 0.4.3 — 2026-10-09

### Patch changes

- Updated dependencies: platform@0.17.0

## 0.4.2 — 2026-10-09

### Patch changes

- Updated dependencies: platform@0.16.0

## 0.4.1 — 2026-10-09

### Patch changes

- Updated dependencies: platform@0.15.0

## 0.4.0 — 2026-09-28

### Minor changes

- [9c3b6cc0](https://github.com/imjlk/mpgd-kit/commit/9c3b6cc0656ac7b2722cc658b585e6775e9b20b6) Add an opt-in durable monetization operation journal and explicit pending purchase and rewarded-ad outcomes, so games can reconcile server grants and provider finalization without replaying purchase or ad UI. — Thanks @imjlk!

### Patch changes

- Updated dependencies: platform@0.14.0

## 0.3.15 — 2026-09-25

### Patch changes

- Updated dependencies: platform@0.13.0

## 0.3.14 — 2026-09-24

### Patch changes

- Updated dependencies: platform@0.12.2

## 0.3.13 — 2026-09-23

### Changed

- [c25bfb5](https://github.com/imjlk/mpgd-kit/commit/c25bfb52149c10ab9a5ab47fd8a58a960774d232) Build and validate published package metadata with ttsc 0.30.4, and generate Phaser games and target wrappers with the same toolchain. Preserve authored source siblings in the ttsx runner and verify graph presets against the current request and response contracts.
  
  Pin the monorepo runtime source root so cross-project imports keep emitted files inside the ttsx cache. Generated workspace games use the common game/kit root instead of inheriting the kit's narrower source root. — Thanks @imjlk!

### Patch changes

- Updated dependencies: platform@0.12.1

## 0.3.12 — 2026-09-02

### Patch changes

- Updated dependencies: platform@0.12.0

## 0.3.11 — 2026-08-29

### Patch changes

- Updated dependencies: platform@0.11.0

## 0.3.10 — 2026-08-26

### Patch changes

- Updated dependencies: platform@0.10.0

## 0.3.9 — 2026-08-12

### Patch changes

- Updated dependencies: platform@0.9.0

## 0.3.8 — 2026-07-23

### Patch changes

- Updated dependencies: platform@0.8.0

## 0.3.7 — 2026-07-17

### Patch changes

- Updated dependencies: platform@0.7.0

## 0.3.6 — 2026-07-15

### Patch changes

- Updated dependencies: platform@0.6.0

## 0.3.5 — 2026-07-14

### Changed

- [5230c6b](https://github.com/imjlk/mpgd-kit/commit/5230c6b4f49cdd38b4cde2449a7dc7751f9dacff) Update published package metadata and generated Phaser starters to the current ttsc, TypeScript, and typia toolchain releases. — Thanks @imjlk!

### Patch changes

- Updated dependencies: platform@0.5.1

## 0.3.4 — 2026-07-13

### Patch changes

- Updated dependencies: platform@0.5.0

## 0.3.3 — 2026-07-11

### Patch changes

- Updated dependencies: platform@0.4.0

## 0.3.2 — 2026-07-06

### Patch changes

- Bumped due to fixed dependency group policy
- Updated dependencies: platform@0.3.2

## 0.3.1 — 2026-07-06

### Patch changes

- Bumped due to fixed dependency group policy
- Updated dependencies: platform@0.3.1

## 0.3.0 — 2026-07-06

### Minor changes

- Bumped due to fixed dependency group policy

### Patch changes

- Updated dependencies: platform@0.3.0

## 0.2.0 — 2026-07-06

### Minor changes

- Bumped due to fixed dependency group policy

### Patch changes

- Updated dependencies: platform@0.2.0

## 0.1.0 — 2026-07-04

### Changed

- [0863a9a](https://github.com/imjlk/mpgd-kit/commit/0863a9a6b6cd7e457d8d39c1cde6ae38077edc65) Prepare npm package publishing by building runtime JavaScript and declaration files into `dist/`, exposing package entrypoints from `dist`, and adding pack smoke validation before release automation. — Thanks imjlk!
- [c1bf605](https://github.com/imjlk/mpgd-kit/commit/c1bf605064901abe3d3fa02c68e541d25ded14d2) Prepare the repository for public visibility with MIT licensing, package metadata, community files, issue templates, and automated public-readiness validation. — Thanks imjlk!

### Added

- [e882f8e](https://github.com/imjlk/mpgd-kit/commit/e882f8e8a9594274bef4062e71c3d303fa496653) Reduce the public package surface around platform, bridge, catalog, analytics, and game-services packages. Move backend ledger modules, demo game primitives, save/economy/anti-cheat helpers, and release-manifest tooling behind private workspace boundaries while keeping game-services analytics events wired through purchase, rewarded ad, and leaderboard flows. — Thanks imjlk!
- [851a3f1](https://github.com/imjlk/mpgd-kit/commit/851a3f194898bb66863cd06dd2732d6d39e4c88a) Bootstrap the initial `mpgd-kit` monorepo with Phaser, platform contracts, adapters, validation tools, target build orchestration, Capacitor native plugin mocks, Apps in Toss artifacts, and idempotent backend ledger flows. — Thanks imjlk!

### Patch changes

- Updated dependencies: platform@0.1.0

