# @mpgd/i18n

## 0.6.40 — 2026-12-25

### Patch changes

- Updated dependencies: @mpgd/platform@0.42.0

## 0.6.39 — 2026-12-21

### Patch changes

- Updated dependencies: @mpgd/platform@0.41.0

## 0.6.38 — 2026-12-20

### Patch changes

- Updated dependencies: @mpgd/platform@0.40.0

## 0.6.37 — 2026-12-19

### Patch changes

- Updated dependencies: @mpgd/platform@0.39.0

## 0.6.36 — 2026-12-09

### Changed

- [cc0b0898](https://github.com/imjlk/mpgd-kit/commit/cc0b089827ed8d5e992a18f2ccd826eaed7018f2) The bundled Paraglide output is regenerated with `@inlang/paraglide-js` 2.29.3 and `@inlang/plugin-message-format` 4.6.3 (from 2.25.1 and 4.4.0). Every message renders the same text in every locale as before the upgrade. The runtime no longer throws when `localStorage` or `document.cookie` access is denied, for example in sandboxed iframes, ignores Accept-Language ranges with `q=0` or an invalid weight, and exports the new `cookieSameSite` setting (unset by default) and `cookieSecure` setting (`false` by default, so locale cookies are written as before). — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/platform@0.38.1

## 0.6.35 — 2026-11-23

### Patch changes

- Updated dependencies: @mpgd/platform@0.38.0

## 0.6.34 — 2026-11-16

### Patch changes

- Updated dependencies: @mpgd/platform@0.37.2

## 0.6.33 — 2026-11-13

### Patch changes

- Updated dependencies: @mpgd/platform@0.37.1

## 0.6.32 — 2026-11-02

### Patch changes

- Updated dependencies: @mpgd/platform@0.37.0

## 0.6.31 — 2026-11-01

### Patch changes

- Updated dependencies: @mpgd/platform@0.36.0

## 0.6.30 — 2026-11-01

### Patch changes

- Updated dependencies: @mpgd/platform@0.35.1

## 0.6.29 — 2026-10-30

### Patch changes

- Updated dependencies: @mpgd/platform@0.35.0

## 0.6.28 — 2026-10-29

### Patch changes

- Updated dependencies: @mpgd/platform@0.34.0

## 0.6.27 — 2026-10-28

### Patch changes

- Updated dependencies: @mpgd/platform@0.33.0

## 0.6.26 — 2026-10-27

### Patch changes

- Updated dependencies: @mpgd/platform@0.32.0

## 0.6.25 — 2026-10-26

### Patch changes

- Updated dependencies: @mpgd/platform@0.31.0

## 0.6.24 — 2026-10-26

### Patch changes

- Updated dependencies: @mpgd/platform@0.30.0

## 0.6.23 — 2026-10-26

### Patch changes

- Updated dependencies: @mpgd/platform@0.29.0

## 0.6.22 — 2026-10-25

### Patch changes

- Updated dependencies: @mpgd/platform@0.28.0

## 0.6.21 — 2026-10-21

### Patch changes

- Updated dependencies: @mpgd/platform@0.27.2

## 0.6.20 — 2026-10-21

### Patch changes

- Updated dependencies: @mpgd/platform@0.27.1

## 0.6.19 — 2026-10-21

### Patch changes

- Updated dependencies: @mpgd/platform@0.27.0

## 0.6.18 — 2026-10-20

### Patch changes

- Updated dependencies: @mpgd/platform@0.26.0

## 0.6.17 — 2026-10-19

### Patch changes

- Updated dependencies: platform@0.25.0

## 0.6.16 — 2026-10-19

### Patch changes

- Updated dependencies: platform@0.24.0

## 0.6.15 — 2026-10-16

### Changed

- [d11a2f9b](https://github.com/imjlk/mpgd-kit/commit/d11a2f9b083c11ef9602f5afa4bfe74859089f9d) Align the compiler, typed script runner, lint, Evidence, graph, paths, and bundler toolchain on ttsc 0.32.1. Preserve runtime assertion checks and use the graph-specific native packages. — Thanks @imjlk!

### Patch changes

- Updated dependencies: platform@0.23.1

## 0.6.14 — 2026-10-15

### Patch changes

- Updated dependencies: platform@0.23.0

## 0.6.13 — 2026-10-12

### Patch changes

- Updated dependencies: platform@0.22.0

## 0.6.12 — 2026-10-12

### Patch changes

- Updated dependencies: platform@0.21.0

## 0.6.11 — 2026-10-12

### Patch changes

- Updated dependencies: platform@0.20.0

## 0.6.10 — 2026-10-11

### Patch changes

- Updated dependencies: platform@0.19.0

## 0.6.9 — 2026-10-11

### Patch changes

- Updated dependencies: platform@0.18.0

## 0.6.8 — 2026-10-09

### Patch changes

- Updated dependencies: platform@0.17.0

## 0.6.7 — 2026-10-09

### Patch changes

- Updated dependencies: platform@0.16.0

## 0.6.6 — 2026-10-09

### Patch changes

- Updated dependencies: platform@0.15.0

## 0.6.5 — 2026-09-28

### Patch changes

- Updated dependencies: platform@0.14.0

## 0.6.4 — 2026-09-25

### Patch changes

- Updated dependencies: platform@0.13.0

## 0.6.3 — 2026-09-24

### Patch changes

- Updated dependencies: platform@0.12.2

## 0.6.2 — 2026-09-23

### Changed

- [c25bfb5](https://github.com/imjlk/mpgd-kit/commit/c25bfb52149c10ab9a5ab47fd8a58a960774d232) Build and validate published package metadata with ttsc 0.30.4, and generate Phaser games and target wrappers with the same toolchain. Preserve authored source siblings in the ttsx runner and verify graph presets against the current request and response contracts.
  
  Pin the monorepo runtime source root so cross-project imports keep emitted files inside the ttsx cache. Generated workspace games use the common game/kit root instead of inheriting the kit's narrower source root. — Thanks @imjlk!

### Patch changes

- Updated dependencies: platform@0.12.1

## 0.6.1 — 2026-09-12

### Patch changes

- [493a9f1](https://github.com/imjlk/mpgd-kit/commit/493a9f1059860563ba2b46f97d662ef739127de1) Align the i18n toolchain with the workspace TypeScript 7.0.2 standard.
  `@inlang/paraglide-js` moves from 2.20.2 to 2.25.1, which compiles the
  inlang project under TypeScript 7; the local `typescript` devDependency
  pin of 5.9.3 (kept for the pre-7 paraglide compiler) is no longer needed.
  Generated paraglide output is unchanged. — Thanks @imjlk!

## 0.6.0 — 2026-09-02

### Minor changes

- [cdc793f](https://github.com/imjlk/mpgd-kit/commit/cdc793ffa29c97337d3104dcd78a912bb63dc854) Export an injectable browser and WebView language-preference collector that preserves host order,
  removes duplicate fallback tags, and can be reused by web and Capacitor game shells. — Thanks @imjlk!

### Patch changes

- Updated dependencies: platform@0.12.0

## 0.5.7 — 2026-08-29

### Patch changes

- Updated dependencies: platform@0.11.0

## 0.5.6 — 2026-08-26

### Patch changes

- Updated dependencies: platform@0.10.0

## 0.5.5 — 2026-08-12

### Patch changes

- Updated dependencies: platform@0.9.0

## 0.5.4 — 2026-07-23

### Patch changes

- Updated dependencies: platform@0.8.0

## 0.5.3 — 2026-07-17

### Patch changes

- Updated dependencies: platform@0.7.0

## 0.5.2 — 2026-07-15

### Patch changes

- Updated dependencies: platform@0.6.0

## 0.5.1 — 2026-07-14

### Changed

- [5230c6b](https://github.com/imjlk/mpgd-kit/commit/5230c6b4f49cdd38b4cde2449a7dc7751f9dacff) Update published package metadata and generated Phaser starters to the current ttsc, TypeScript, and typia toolchain releases. — Thanks @imjlk!

### Patch changes

- Updated dependencies: platform@0.5.1

## 0.5.0 — 2026-07-13

### Added

- [fc6c6ab](https://github.com/imjlk/mpgd-kit/commit/fc6c6ab4a6d4be5c845606f73f2a3ed492b768fe) Add target-aware locale resolution with saved-value and device-language priority, plus target-configured fallback locales in runtime and effective config. — Thanks @imjlk!

### Patch changes

- Updated dependencies: platform@0.5.0

## 0.4.1 — 2026-07-11

### Patch changes

- Updated dependencies: platform@0.4.0

## 0.4.0 — 2026-07-10

### Added

- [53f4e59](https://github.com/imjlk/mpgd-kit/commit/53f4e59ab9f2f82545981f4c19df6ff582378e86) Add viewport orientation policy planning and starter guidance. — Thanks @imjlk!

## 0.3.3 — 2026-07-09

### Added

- [fcb9501](https://github.com/imjlk/mpgd-kit/commit/fcb950101e70315d7c96e60f717b197082e416c2) Add target viewport breakpoint helpers and generated Phaser starter guidance for compact, medium, expanded, portrait, landscape, and Devvit embedded-webview layouts. The Phaser starter now measures the game container first and uses target viewport recommendations for control/panel placement. — Thanks @imjlk!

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

### Added

- [b4cf146](https://github.com/imjlk/mpgd-kit/commit/b4cf1469758dcd64ee684b4787ac717bf4bed45b) Add target-managed localization support through localized content capabilities, target runtime snapshots, a shared Paraglide-backed message package, demo locale resolution, and mock platform capability responses. — Thanks imjlk!
- [fe760bf](https://github.com/imjlk/mpgd-kit/commit/fe760bf8b8e66e4c9417706607bb78f08512459c) Add effective target config bundles that combine target feature availability with product catalog, ad placement, leaderboard, storage, localization, release, and nested policy metadata. Builds now embed the active bundle in each target payload, release manifests record each bundle path, version, and digest, and the Phaser demo consumes the same effective config for runtime action availability. — Thanks imjlk!

### Changed

- [c1bf605](https://github.com/imjlk/mpgd-kit/commit/c1bf605064901abe3d3fa02c68e541d25ded14d2) Prepare the repository for public visibility with MIT licensing, package metadata, community files, issue templates, and automated public-readiness validation. — Thanks imjlk!

### Patch changes

- Updated dependencies: platform@0.1.0

