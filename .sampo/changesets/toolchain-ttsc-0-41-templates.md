---
npm/@mpgd/cli: patch (Changed)
---

Generated games and `mpgd kit migrate-tools` now pin `ttsc` and the `@ttsc/*` packages to 0.41.2 (from 0.39.3) and TypeScript to 7.1.2 (from 7.0.2), and the CLI's runtime `typia` dependency moves to 15.7.0. ttsc 0.41 accepts only TypeScript 7.1 or later, so a game moves both together. ttsc still builds its plugins with Go 1.27 or later and bundles Go 1.27.5. An existing Capacitor shell keeps the exact TypeScript 7.x it pins; a new shell gets 7.1.2.

A game that uses `@ttsc/paths`, `@ttsc/lint` and typia in one project must add `--noCheck false` to its `ttsc` and `ttsx` commands before it moves; `mpgd kit migrate-tools` says so when it finds the three. From ttsc 0.39.4, that combination turns validators for types imported through a path alias into ones that accept every value, without an error. Generated games do not use the three together. See [the toolchain notes](https://github.com/imjlk/mpgd-kit/blob/main/docs/TTSC_TOOLCHAIN.md#keep-the-type-check-in-every-emitting-command).
