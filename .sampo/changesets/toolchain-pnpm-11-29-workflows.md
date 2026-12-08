---
npm/@mpgd/cli: patch (Changed)
---

The native deploy workflow that `mpgd deploy workflow init` writes into a game repository now installs pnpm 11.29.0 (from 11.7.0) in its validation and deploy jobs. When the repository root `package.json` pins pnpm through `packageManager`, the generated `pnpm/action-setup` steps omit the `version` input instead, so the action installs the repository's own pin rather than failing on two different pnpm versions. Its `node-version: 24` setting is unchanged. pnpm 11.29.0 reads and writes the same lockfile format 9.0 as 11.7.0, so a game's existing `pnpm-lock.yaml` installs with `--frozen-lockfile` as before.
