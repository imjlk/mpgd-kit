---
npm/@mpgd/cli: patch (Changed)
---

The Phaser game template's Devvit target now pins `@devvit/web`, `@devvit/start`, and the `devvit` CLI to 0.15.6 and Vite to 7.3.8. The template's `pnpm-workspace.yaml` moves its Devvit `packageExtensions` keys and versions to 0.15.6: an audit of the 0.15.6 packages found the same undeclared imports as in 0.15.4.
