# @mpgd/tutorial

## 0.1.43 — 2026-12-25

### Patch changes

- Updated dependencies: @mpgd/platform@0.42.0

## 0.1.42 — 2026-12-21

### Patch changes

- Updated dependencies: @mpgd/platform@0.41.0

## 0.1.41 — 2026-12-20

### Patch changes

- Updated dependencies: @mpgd/platform@0.40.0

## 0.1.40 — 2026-12-19

### Patch changes

- Updated dependencies: @mpgd/platform@0.39.0

## 0.1.39 — 2026-12-09

### Changed

- [cc0b0898](https://github.com/imjlk/mpgd-kit/commit/cc0b089827ed8d5e992a18f2ccd826eaed7018f2) The `driver.js` dependency moves from 1.8.0 to 1.14.0. The presenter API and its configuration are unchanged. Driver.js now shows a popover button by clearing its inline `display` instead of setting `block`, focuses Next instead of Close when a popover opens, scrolls a target clipped by a scrollable ancestor into view, and keeps only one instance on screen at a time. — Thanks @imjlk!

### Patch changes

- Updated dependencies: @mpgd/platform@0.38.1

## 0.1.38 — 2026-11-23

### Patch changes

- Updated dependencies: @mpgd/platform@0.38.0

## 0.1.37 — 2026-11-16

### Patch changes

- Updated dependencies: @mpgd/platform@0.37.2

## 0.1.36 — 2026-11-13

### Patch changes

- Updated dependencies: @mpgd/platform@0.37.1

## 0.1.35 — 2026-11-02

### Patch changes

- Updated dependencies: @mpgd/platform@0.37.0

## 0.1.34 — 2026-11-01

### Patch changes

- Updated dependencies: @mpgd/platform@0.36.0

## 0.1.33 — 2026-11-01

### Patch changes

- Updated dependencies: @mpgd/platform@0.35.1

## 0.1.32 — 2026-10-30

### Patch changes

- Updated dependencies: @mpgd/platform@0.35.0

## 0.1.31 — 2026-10-29

### Patch changes

- Updated dependencies: @mpgd/platform@0.34.0

## 0.1.30 — 2026-10-28

### Patch changes

- Updated dependencies: @mpgd/platform@0.33.0

## 0.1.29 — 2026-10-27

### Patch changes

- Updated dependencies: @mpgd/platform@0.32.0

## 0.1.28 — 2026-10-26

### Patch changes

- Updated dependencies: @mpgd/platform@0.31.0

## 0.1.27 — 2026-10-26

### Patch changes

- Updated dependencies: @mpgd/platform@0.30.0

## 0.1.26 — 2026-10-26

### Patch changes

- Updated dependencies: @mpgd/platform@0.29.0

## 0.1.25 — 2026-10-25

### Patch changes

- Updated dependencies: @mpgd/platform@0.28.0

## 0.1.24 — 2026-10-21

### Patch changes

- Updated dependencies: @mpgd/platform@0.27.2

## 0.1.23 — 2026-10-21

### Patch changes

- Updated dependencies: @mpgd/platform@0.27.1

## 0.1.22 — 2026-10-21

### Patch changes

- Updated dependencies: @mpgd/platform@0.27.0

## 0.1.21 — 2026-10-20

### Patch changes

- Updated dependencies: @mpgd/platform@0.26.0

## 0.1.20 — 2026-10-19

### Patch changes

- Updated dependencies: platform@0.25.0

## 0.1.19 — 2026-10-19

### Patch changes

- Updated dependencies: platform@0.24.0

## 0.1.18 — 2026-10-16

### Changed

- [d11a2f9b](https://github.com/imjlk/mpgd-kit/commit/d11a2f9b083c11ef9602f5afa4bfe74859089f9d) Align the compiler, typed script runner, lint, Evidence, graph, paths, and bundler toolchain on ttsc 0.32.1. Preserve runtime assertion checks and use the graph-specific native packages. — Thanks @imjlk!

### Patch changes

- Updated dependencies: platform@0.23.1

## 0.1.17 — 2026-10-15

### Patch changes

- Updated dependencies: platform@0.23.0

## 0.1.16 — 2026-10-12

### Patch changes

- Updated dependencies: platform@0.22.0

## 0.1.15 — 2026-10-12

### Patch changes

- Updated dependencies: platform@0.21.0

## 0.1.14 — 2026-10-12

### Patch changes

- Updated dependencies: platform@0.20.0

## 0.1.13 — 2026-10-11

### Patch changes

- Updated dependencies: platform@0.19.0

## 0.1.12 — 2026-10-11

### Patch changes

- Updated dependencies: platform@0.18.0

## 0.1.11 — 2026-10-09

### Patch changes

- Updated dependencies: platform@0.17.0

## 0.1.10 — 2026-10-09

### Patch changes

- Updated dependencies: platform@0.16.0

## 0.1.9 — 2026-10-09

### Patch changes

- Updated dependencies: platform@0.15.0

## 0.1.8 — 2026-09-28

### Patch changes

- Updated dependencies: platform@0.14.0

## 0.1.7 — 2026-09-25

### Patch changes

- Updated dependencies: platform@0.13.0

## 0.1.6 — 2026-09-24

### Patch changes

- Updated dependencies: platform@0.12.2

## 0.1.5 — 2026-09-23

### Changed

- [c25bfb5](https://github.com/imjlk/mpgd-kit/commit/c25bfb52149c10ab9a5ab47fd8a58a960774d232) Build and validate published package metadata with ttsc 0.30.4, and generate Phaser games and target wrappers with the same toolchain. Preserve authored source siblings in the ttsx runner and verify graph presets against the current request and response contracts.
  
  Pin the monorepo runtime source root so cross-project imports keep emitted files inside the ttsx cache. Generated workspace games use the common game/kit root instead of inheriting the kit's narrower source root. — Thanks @imjlk!

### Patch changes

- Updated dependencies: platform@0.12.1

## 0.1.4 — 2026-09-02

### Patch changes

- Updated dependencies: platform@0.12.0

## 0.1.3 — 2026-08-29

### Patch changes

- Updated dependencies: platform@0.11.0

## 0.1.2 — 2026-08-26

### Patch changes

- Updated dependencies: platform@0.10.0

## 0.1.1 — 2026-08-13

### Fixed

- [19657e4](https://github.com/imjlk/mpgd-kit/commit/19657e4c6d177e0a4640d4b8d063e58b1938baba) Fix scoped tutorial target rebinding across outer layout and visual viewport changes, keep focus inside blocked action and signal guidance, and contain host callback and storage failures across replay, persistence, and teardown. — Thanks @imjlk!

## 0.1.0 — 2026-08-12

### Added

- Add a reusable, DOM-free tutorial director with typed acknowledge, action,
  signal, scene-gating, replay, skip, suspension, and durable progress flows.
- Add queued platform storage, an optional Driver.js presenter with responsive
  target rebinding and accessible modal ownership, and opt-in local debug and
  reproduction helpers.
