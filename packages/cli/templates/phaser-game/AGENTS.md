# Generated Game Agent Instructions

This repository is a standalone Phaser game generated with `@mpgd/create-game`.

## Start here

- Read `agent/game-manifest.json` for enabled targets, capability ownership, and
  target-specific skills.
- Use `.agents/skills/use-mpgd-kit/SKILL.md` for game, platform, target, build,
  acceptance, or release work.
- Read `docs/MPGD_KIT_WORKFLOWS.md` only for the relevant capability or target.
- Keep `agent/brief.md` and `agent/acceptance.md` aligned with material changes.

## Boundaries

- Keep deterministic game state outside Phaser scenes.
- Reach a platform through `PlatformGateway`. `pnpm accept` fails on a platform
  SDK import under `src`; those imports stay in adapters or target wrappers.
- Send purchases, rewarded-ad grants, and verified scores through backend
  ledger or verifier APIs before changing durable state.
- Do not commit secrets, signing keys, personal MCP configuration, or platform
  authentication state.

## Tooling and checks

- Write game code, tests, and tools in TypeScript (`.ts`). Tools live under
  `tools/` and run with `ttsx --project tsconfig.tools.json`.
- Use `.mjs`, `.cjs`, or authored `.js` only when a concrete consumer cannot run TypeScript
  (for example a browser fixture or a JavaScript-only config loader). Document that constraint
  beside the file. Convenience or avoiding type errors is not an exception.
- TypeScript compiles with `ttsc` and runs with `ttsx`; do not add `tsx`,
  ESLint, or Prettier. `pnpm lint`, `pnpm format`, and `pnpm fix` apply rules
  only after `pnpm exec mpgd game lint init .` has turned on `@ttsc/lint`.
- Run focused checks, then `pnpm check` and `pnpm build`.
- Run `pnpm accept` before a target handoff or release. Keep its evidence and
  any target-specific release evidence with the handoff.
