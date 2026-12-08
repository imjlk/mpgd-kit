---
npm/@mpgd/cli: patch (Changed)
---

The Phaser game template's Devvit target now pins `@devvit/web`, `@devvit/start`, and the `devvit` CLI to 0.15.7, the current stable Devvit release, and Vite to 7.3.8, the minimum that `@devvit/start` 0.15.7 accepts. The template's `pnpm-workspace.yaml` moves its Devvit `packageExtensions` keys and versions to 0.15.7: an audit of the 0.15.7 packages found the same undeclared imports as in 0.15.4.
