---
npm/@mpgd/cli: patch (Changed)
---

Refresh the CLI's runtime dependencies within their current major: `vite` 8.4.1 → 8.4.4 with `postcss` 8.5.34 → 8.5.35, `@aws-sdk/client-s3` 3.1185.0 → 3.1193.0, `@googleapis/androidpublisher` 42.4.0 → 42.5.0, `acorn` 8.19.0 → 8.19.2 and `fflate` 0.8.3 → 0.8.4. Games created from the Phaser and lite starters now pin Vite 8.4.4 in the game root, the Apps in Toss host and the Cloudflare Pages host, and `wrangler` `^4.176.0` with `@cloudflare/workers-types` `^5.20261216.1` in the game root and the Cloudflare Pages target. Devvit hosts keep Vite 7. Vite 8.4.4 bundles Rolldown 1.5, keeps worker output apart per build environment, escapes inline chunk import maps and clears a command lock left behind by a process it can no longer reach. Wrangler 4.173.0 and later need Node.js 22.19.0 or later, and its remote preview refuses cross-origin browser requests since 4.172.1.
