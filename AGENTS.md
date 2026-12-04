# Agent Instructions

`mpgd-kit` is a multi-platform distribution and development kit for Phaser games.

## Checks

- `pnpm check` before finishing. It enforces the repository's rules (package and platform SDK boundaries, pure packages, banned tools, authored JavaScript, toolchain pins, the Devvit upload gate), and its messages say what to change.
- `pnpm format` fixes format diagnostics.
- `pnpm test:tooling` after changing `tools/`, lint configuration or CI.
- Target, catalog or ad changes: `pnpm validate:targets`, `pnpm validate:target-config`, `pnpm validate:effective-config`, `pnpm validate:catalog`, `pnpm validate:ads`. Builds: `pnpm build:web`, `pnpm build:ait`.
- `pnpm validate:changeset` before opening a pull request. It says whether the branch needs a Sampo changeset or a `Changeset: none — <reason>` line. Docs-only, private-app and CI-only changes need neither; Markdown inside a shipped template is a package change.

## Rules no check covers

- Never grant a purchase or an ad reward from a client callback alone. A callback is evidence; the grant goes through the backend ledger APIs.
- `@ttsc/strip` removes `console.log`, `console.debug` and `console.trace` calls together with their arguments. Lint rejects `await`, assignment and similar syntax inside them; keeping an effectful function call out of them is up to you.
- Authored `.mjs`, `.cjs` or `.js` needs a runtime or tool constraint as its reason in the JavaScript inventory. Convenience and avoiding type errors are not reasons. See `docs/TTSC_TOOLCHAIN.md`.
- A new publishable package stays `"private": true` until a maintainer has published its first version locally (`npm view <package> version` confirms it) and configured npm Trusted Publishing for `.github/workflows/release.yml`. Add its `.sampo/config.toml` entry in the pull request that makes it public.
- Do not commit personal MCP configuration or authentication state, here or in generated games.

## MCP

- `ttsc-graph`: use it before broad TypeScript source exploration, once dependencies are installed.
- `devvit`: use `devvit_search` before broad web searches or loading large Devvit documentation pages, and `devvit_logs` to investigate an app deployed to a subreddit. Verify a proposed fix with repository tests and a Devvit CLI playtest. Setup and repairs: `apps/target-devvit/README.md`.
