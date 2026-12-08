---
npm/@mpgd/cli: patch (Changed)
---

`@mpgd/cli` now depends on Vite 8.4.1 (from 8.1.3), and games created from the Phaser and lite starters pin Vite 8.4.1 in the game root, the Apps in Toss host and the Cloudflare Pages host. Devvit hosts keep Vite 7. Vite 8.4.1 bundles Rolldown 1.3.4. A game's production `assets/game.js` entry, `assets/[name].js` chunks and `assets/[name][extname]` assets keep the names set in the starter `vite.config.ts`. Existing games can move their own `vite` pins to 8.4.1 when they upgrade the CLI; nothing changes until they do.
