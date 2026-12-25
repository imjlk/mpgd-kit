---
npm/@mpgd/cli: patch (Changed)
---

Refresh the CLI's runtime dependencies: `vite` 8.4.4 → 8.4.5, `@aws-sdk/client-s3` 3.1193.0 → 3.1196.0 and `entities` 8.1.0 → 9.0.0, which decodes HTML attributes the same way. Games created from the Phaser and lite starters now pin Vite 8.4.5 in the game root, the Apps in Toss host and the Cloudflare Pages host, and `wrangler` `^4.177.0` with `@cloudflare/workers-types` `^5.20261217.1` in the game root and the Cloudflare Pages target. Devvit hosts keep Vite 7. The native deploy workflow that `mpgd deploy workflow init` writes now installs pnpm 11.29.1, a security release, when the repository root `package.json` does not pin pnpm.
