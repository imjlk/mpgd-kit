# Generated Lite Game Agent Instructions

This is a Canvas2D game generated with the mpgd lite template.

## Start here

- Read `agent/game-manifest.json`, `agent/brief.md`, and `agent/acceptance.md`.
- Use `.agents/skills/use-mpgd-kit/SKILL.md` for platform, target, acceptance, and release work.
- Read `docs/MPGD_KIT_WORKFLOWS.md` for capability ownership.

## Boundaries

- Keep deterministic rules in `src/game`; rendering and input belong in `src/lite`, on `@mpgd/lite-shell` and Canvas2D.
- Use `PlatformGateway` from game code. `pnpm accept` fails on a platform SDK import under `src`; those imports stay in adapters or target wrappers.
- Purchases and rewarded-ad callbacks are evidence; backend ledger grants precede durable state changes.
- Create one game runtime above renderer lifetimes. Renderer disposal must not release another owner's native presentation or audio.
- Keep safe-area geometry reserved once and preserve native scrolling in Devvit inline mode.
- Do not commit secrets, signing keys, personal MCP configuration, or platform authentication state.

## Tooling and checks

- Write game code, tests, and tools in TypeScript (`.ts`). Tools live under `tools/` and run
  with `ttsx --project tsconfig.tools.json`.
- Use `.mjs`, `.cjs`, or authored `.js` only when a concrete consumer cannot run TypeScript
  (for example a browser fixture or a JavaScript-only config loader). Document that constraint
  beside the file. Convenience or avoiding type errors is not an exception.
- TypeScript compiles with `ttsc` and runs with `ttsx`; do not add `tsx`, ESLint, or Prettier.
  `pnpm lint`, `pnpm format`, and `pnpm fix` apply rules only after `pnpm exec mpgd game lint init .`
  has turned on `@ttsc/lint`.
- Run focused checks, then `pnpm check` and `pnpm build`.
- Run `pnpm accept` for a target handoff; preserve its generated evidence.
- Keep the manifest, brief, and acceptance guidance aligned with material changes.
