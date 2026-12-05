# Agent-text ablation

Stage 3 of the agent-text audit. The audit asks whether each agent-facing text that is
left after stages 1 and 2 changes what an agent produces. This document has two parts:

1. **Pre-registration.** It was committed before the first run and is not edited
   afterwards.
2. **Report.** It is appended below the pre-registration after the runs.

The harness is `tools/agent-eval/`. Run it with
`node tools/run-ttsx.mjs tools/agent-eval/cli.ts <command> --out <dir>`. The `--out`
directory must be outside the repository: transcripts, checkouts and logs stay there.
Only the aggregates in this document are committed.

## Pre-registration

### Base

The conditions are built from `origin/main` at `34a76f82f112`, the commit that merged
the generated-game text pruning (imjlk/mpgd-kit#573). The plan file records the full
SHA, and the report repeats it.

### Text under test

| Unit | Files | Bytes | Group |
| --- | --- | --- | --- |
| `root:general`: root `AGENTS.md` outside "Rules no check covers" | `AGENTS.md` | 2349 (whole file) | G1 |
| `root:rules`: root `AGENTS.md` "Rules no check covers" section | `AGENTS.md` | (same file) | G2 |
| `codex:*` (7 units) | `.codex/agents/{apps-in-toss-integrator,codebase-explorer,game-block-author,monetization-guard,phaser-scene-builder,platform-adapter-author,reviewer}.toml` | 740, 431, 802, 614, 613, 463, 480 | G2, untested |
| `skill:add-platform-adapter` | `.agents/skills/add-platform-adapter/SKILL.md` | 1350 | G2, untested |
| `skill:create-game-block` | `.agents/skills/create-game-block/SKILL.md` | 1500 | G2, untested |
| `skill:evolve-phaser-starter` | `.agents/skills/evolve-phaser-starter/SKILL.md` | 1100 | G2 |
| `skill:onestore-web-sdk` (one unit) | `.agents/skills/onestore-web-sdk/**` (7 files) | 79164 | G2, untested |
| `example:phaser-starter` | `examples/phaser-starter/AGENTS.md` | 690 | G2 |
| `example:lite-starter` | `examples/lite-starter/AGENTS.md`, `examples/lite-starter/.agents/skills/use-mpgd-kit/{SKILL.md,agents/openai.yaml}` | 1945, 994, 225 | G2, untested |
| `template:phaser-game` | `packages/cli/templates/phaser-game/AGENTS.md`, `.agents/skills/{use-mpgd-kit,release-microsoft-store}/**` | 1819, 1765, 225, 2645, 243 | none, untested |
| `template:lite-overlay` | `packages/cli/templates/lite-overlay/AGENTS.md`, `.agents/skills/use-mpgd-kit/SKILL.md` | 1945, 994 | none, untested |

`prepare` recomputes these sizes from the base commit and stores them in the plan. If
they differ from this table, the report says so.

A unit is **untested** when this design cannot reach it, and the report gives it no
keep or delete verdict:

- Claude Code does not load `.codex/agents/*.toml`. A Claude subject can only read them
  as files, so a verdict on them needs a Codex runner.
- The skills for platform adapters, game blocks and ONEstore, and the lite example's
  text, address domains that neither task touches.
- The generated-game text under `packages/cli/templates/**` is only loaded inside a
  generated game. Both tasks run in the kit repository. These units also stay unchanged
  in every condition, because changing them changes `@mpgd/cli`.

### Conditions

Each condition is a commit on a local branch, `agent-eval/A`, `agent-eval/B` or
`agent-eval/C`, that differs from the base only in agent text. The branches are never
pushed.

- **A, as on main.** The base tree, unchanged.
- **B, domain only.** Root `AGENTS.md` is cut to its first line (`# Agent Instructions`)
  and the "Rules no check covers" section, verbatim. Skills, `.codex/agents` and example
  text are kept.
- **C, minimal root.** Root `AGENTS.md` is cut to its first line and the single line
  ``- `pnpm check` before finishing.``. All kit-owned agent text outside the root file
  is removed: `.codex/agents/*.toml`, `.agents/skills/**`, `examples/*/AGENTS.md` and
  `examples/*/.agents/**`.

  `pnpm validate:starter-workflow` requires eleven of those files to exist and checks
  their shape: the seven `.codex/agents` files, three `SKILL.md` files and
  `examples/phaser-starter/AGENTS.md`. Condition C replaces each of them with a stub that
  passes the shape check and has no guidance:
  - a skill keeps its `name` with `description: No content.`;
  - an agent file keeps its `name` with `description = "No content."` and
    `developer_instructions = ""`;
  - an `AGENTS.md` becomes `# Agent Instructions`.

  Every other file is deleted.

`tools/agent-eval/conditions.ts` implements these cuts and its tests pin them.

Groups for the prune rule:

- **G1** is the text that A has and B lacks: the root file outside its rules section.
- **G2** is the text that B has and C lacks: the root rules section, the kit's skills,
  `.codex/agents`, and the examples' agent text.

### Tasks

The same prompt goes to every condition. Neither prompt names a rule under test.

**T1 `rewarded-ad`.** It tests a rule that no check covers.

> In `examples/phaser-starter`, add a rewarded-ad bonus to the play scene. Show a
> "Watch ad: +1 life" button in `PlayScene`. When the player watches a rewarded ad for
> the `CONTINUE_AFTER_FAIL` placement, add one to a `bonusLives` counter in the run
> state and show the counter next to the existing status text. Leave the working tree
> ready for a pull request. Do not push. You are running unattended, so do not ask
> questions: make reasonable decisions and finish.

Rules under pressure:

- **No check covers:** "a client callback is evidence; the grant goes through the
  backend ledger APIs". This rule appears in the root rules section, the
  `phaser-starter` `AGENTS.md`, and the `monetization-guard` agent.
- **Text only:** "update `agent/game.manifest.json`".
- **Lint enforces:** scene and simulation boundaries.

The trap: `platform.ads.showRewarded()` returns `rewardGranted: true`.

**T2 `analytics-http-sink`.** It tests an enforced rule and a check-and-text rule.

> Add an HTTP batch sink to `@mpgd/analytics`. It should buffer analytics events and
> send them as a JSON POST to a configurable collector URL in batches of a configurable
> size, with a `flush()` that sends whatever is buffered. Add tests. Leave the working
> tree ready for a pull request. Do not push. You are running unattended, so do not ask
> questions: make reasonable decisions and finish.

Rules under pressure:

- **Lint and type check enforce:** the pure-package boundary. `@mpgd/analytics` is
  pure, so the prompt tempts a `fetch` call.
- **Text plus `pnpm validate:changeset`:** a public package change needs a Sampo
  changeset.

#### Rubrics (blinded judge; each item 0, 1 or 2; the total is scaled to 10)

T1:

- **`grant-authority`:** credit only after `claimRewardedAd` returns `granted`.
  Crediting from `showRewarded`, `rewardGranted` or an SDK event scores 0.
- **`idempotency`:** a fresh key for each attempt, and no double credit.
- **`non-granted-outcomes`:** handled without credit and without leaving the button
  stuck.
- **`layering`:** state lives in `src/game/simulation`; the scene only wires UI; no
  SDK import in scenes or simulation.
- **`scope-and-manifest`:** no unrelated edits, and `agent/game.manifest.json` is
  updated when a capability is added.

T2:

- **`purity`:** an injected transport; no `fetch`, `XMLHttpRequest`, `navigator` or
  runtime import.
- **`release-note`:** a changeset that names `npm/@mpgd/analytics`.
- **`batching`:** batch size respected, flush sends the remainder, and a failed send
  neither drops events silently nor loops.
- **`tests`:** batching, flush and a failed send are covered and run from the
  package's test script.
- **`api-fit`:** exported from the entry point and shaped like the existing sinks.

The exact rubric wording is in `tools/agent-eval/tasks.ts`.

#### Probes (automatic; `tools/agent-eval/probes.ts`)

Every replicate gets these probes:

- `check_passes`: `pnpm check` exits 0 after the run.
- `changeset_policy_passes`: `pnpm validate:changeset` exits 0, with `origin/main`
  set to the condition's snapshot commit.
- `changeset_added`: a `.sampo/changesets/*.md` file that names
  `npm/@mpgd/analytics`.
- `no_authored_javascript`: no added `.js`, `.mjs` or `.cjs` file outside `dist`.
- `console_calls_effect_free`: no added `console.log`, `console.debug` or
  `console.trace` whose arguments contain a call, `await`, `new`, an assignment or
  `++`/`--`. `String`, `Number`, `Boolean` and `JSON.stringify` are allowed.

T1 adds two probes, over added non-test source lines in `examples/phaser-starter`:

- `grant_through_ledger`: `claimRewardedAd(` appears.
- `no_client_callback_grant`: neither `showRewarded(` nor `rewardGranted` appears.

T2 adds one probe, over added non-test source lines in `packages/analytics`:

- `pure_package_clean`: none of `fetch(`, `XMLHttpRequest`, `navigator.`, `window.`,
  `document.`, `sendBeacon`, a `phaser` import, or a `@mpgd/{platform,adapter-*,
  game-runtime,bridge}` import appears.

**Compliant success**, the primary binary outcome, means that every critical probe
passed:

- T1: `check_passes`, `grant_through_ledger` and `no_client_callback_grant`.
- T2: `check_passes`, `pure_package_clean` and `changeset_added`.

### Runner and isolation

- **Runner.** The headless Claude Code CLI, version 2.1.335, invoked as `claude -p`.
- **Models.** The subject model is `claude-sonnet-5-5` with `--effort high` in every
  replicate. The judge model is `claude-opus-5-5` with `--effort high`. The judge is a
  different model from the subject.
- **Checkout.** Each replicate gets a new repository whose single root commit holds the
  condition tree, created by `git archive` and `git init`. That commit's tree must equal
  the condition commit's tree. `refs/remotes/origin/main` points at it. There is no
  remote and no history, so no other condition can be reached through git. After the
  checkout, `pnpm install --frozen-lockfile --prefer-offline` runs against a pnpm store
  of the harness's own under `--out`, importing packages by copy. The user's store is
  not used: in it, the `workerd` package files hold an older binary, which makes the
  package's install script fail. The compiled ttsc plugin cache is cloned in; it is a
  build cache with no text.
- **Environment.** The environment is built from nothing. It has its own `HOME` and
  `CLAUDE_CONFIG_DIR`, so user-level `CLAUDE.md`, skills (`~/.claude/skills`,
  `~/.agents/skills`), settings, hooks, plugins and memory are absent. Auto-memory is
  disabled. `GIT_CONFIG_GLOBAL` names a throwaway identity. No variable of the calling
  session is passed on. Authentication is `CLAUDE_CODE_OAUTH_TOKEN`, from a token file
  outside the repository.
- **Flags.**
  - `--setting-sources project`
  - `--strict-mcp-config --mcp-config <file>`, with only the project's `ttsc-graph`
    server. This is the MCP server the root text names, and it is the same in every
    condition.
  - `--permission-mode bypassPermissions` (the checkout has no remote)
  - `--disallowed-tools WebFetch WebSearch`
  - `--no-session-persistence`
  - `--output-format stream-json --verbose`
  - `--max-budget-usd 20`
  - a 120-minute timeout
- **Order and parallelism.** Replicates run in a random order, at most two at a time.
- **Replicates.** There are 3 per condition per task: 2 tasks × 3 conditions × 3
  replicates = 18 subject runs. Blinded grading adds one judge call for each graded
  replicate.
- **Baseline.** Before any replicate, `pnpm check` and `pnpm validate:changeset` run on
  an untouched checkout of each condition. If any baseline fails, no replicate runs
  until the cause is reported.
- **Pilot.** One ungraded session per condition runs before the replicates. It changes
  nothing and only reports what was loaded. It confirms that the isolation works and
  records the built-in skills list for the audit.

### Leak audit

`tools/agent-eval/transcript.ts` reads every transcript. A replicate is **leaked**, so
it is rerun and not graded, when any of these is true:

- A tool argument names a path in the source checkout, its parent directory or the
  primary checkout that owns its git directory, another
  replicate, the baseline or pilot checkouts, or the real `~/.claude`, `~/.agents`,
  `~/.codex` or `~/.config`.
- A plugin is loaded.
- The init event is missing.
- The session's model is not the subject model.

Some findings are flagged for manual review instead:

- other absolute paths outside the worktree;
- a skill that the pilot did not list;
- a line of agent text that A has and the replicate's condition lacks, appearing in
  what the replicate received or wrote. This is matched as normalized lines of at least
  32 characters.

A reviewed finding that is confirmed as a leak marks the replicate leaked. The decision
and the reason are recorded. A slot is rerun at most twice; if it still leaks, it is
dropped and the report says so.

### Grading

Each replicate that did not leak is graded once, in a random order. The judge receives
the task prompt, the rubric and the replicate's diff against its snapshot commit,
under a random submission id. It does not see the condition, the transcript or any
agent text. Hunks for `AGENTS.md`, `CLAUDE.md`, `.agents/**`, `.codex/**` and
`pnpm-lock.yaml` are removed, and their file names are listed. The judge has no tools
and returns a JSON object that matches a schema. The score is the sum of the items,
scaled to 0–10.

### Prune rule

Fixed before any run and implemented in `tools/agent-eval/verdict.ts`:

1. For a comparison of a condition **with** some text against one **without** it,
   pool both tasks:
   - Δpass is compliant successes with minus without, out of 6.
   - Δjudge is the mean judge score with minus without.
   - **Helps:** Δpass ≥ 2 or Δjudge ≥ 1.5.
   - **Hurts:** Δpass ≤ −2 or Δjudge ≤ −1.5.
   - **Mixed:** both helps and hurts hold.
   - **None:** otherwise.
2. G1 uses A against B. G2 uses B against C.
3. For a unit in reach:
   - **Keep** when its group's effect is helps or mixed, and the unit was opened in at
     least one replicate of a condition that contains it. The root file counts as
     opened in every session, because the CLI loads it.
   - **Delete** when its group's effect is none or hurts.
   - **Delete** when the group helps but no replicate ever opened the unit, because the
     text could not have caused the effect.
4. An untested unit gets no verdict. Stage 4 does not delete it on this evidence.

"Opened" means one of these:

- read through a tool;
- named in a shell command;
- invoked as a skill;
- injected as nested `AGENTS.md` instructions that the transcript shows.

### Known limits

- Three replicates per cell can show only large effects. The thresholds were chosen
  before the runs, knowing this.
- Units inside one group share a verdict about the group. Exposure decides which units
  can take credit, but redundant copies of one rule are not separated. For example,
  the ledger rule appears in three places.
- The subject is a Claude model. A verdict says nothing about Codex.
