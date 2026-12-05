# Phaser Starter Agent Instructions

This starter is the minimal private template for new mpgd Phaser games.

## Rules

- Keep simulation state in `src/game/simulation`, out of the Phaser scenes in `src/scenes`.
- Do not copy the full demo game's score, coin, purchase, or result loop into this starter.
- Use `@mpgd/game-services` for authoritative purchase, ad reward, and leaderboard flows.
- Choose the viewport orientation policy before adding resize or rotate-prompt behavior.
- Update `agent/game.manifest.json` when adding starter capabilities.

## Checks

- `pnpm validate:starter-workflow`
- `pnpm --dir examples/phaser-starter check`
- `pnpm --dir examples/phaser-starter build`
