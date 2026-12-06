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

## Report

The runs took place on 2026-12-05 and 2026-12-06, on the base and the three condition
trees below. The condition branches are local and were not pushed:

| Condition | Commit | Tree |
| --- | --- | --- |
| A | `34a76f82f112` | `47c02566b0e5` |
| B | `6ec12a89adbf` | `945bdefb5649` |
| C | `b8de3dd5f1fc` | `39ac5db4ec00` |

Each replicate's `result.json` records the tree it ran on. The inventory sizes that
`prepare` computed match the pre-registered table.

### Findings

- **No group crossed a threshold.** A against B (G1) and B against C (G2) both come out
  `none`, under both the amended and the pre-registered probes. By the prune rule,
  every unit in reach gets **delete**, and every unit out of reach stays **untested**.
  With three replicates per cell, `none` means no effect large enough to see. It does
  not show that the text has no effect.
- **The ledger rule held without the text.** In every condition, every rewarded-ad
  replicate credited the life through the backend ledger, and none credited it from a
  client callback. That includes C, where no agent text states the rule. The kit's code
  carries the rule: `GameServicesRewardedAdResult`, the game-runtime rewarded-ad
  controller and the generated-game template.
- **The pure-package boundary leaked in every condition, most of all in A.** Six of
  nine analytics replicates added `globalThis` `fetch` as a fallback when no `fetch` is
  injected. It typechecks through a cast, so `pnpm check` passes, and the amended
  `pure_package_clean` probe fails it. By condition:
  - A: three of three.
  - B: two of three.
  - C: one of three.

  So A against C reads `hurts` (3 against 5 compliant successes). A against C is not a
  comparison the prune rule uses, and three replicates per cell cannot separate this
  from chance.
- **Every analytics replicate added a correct changeset**, in all three conditions. The
  changeset rule did not depend on the text.
- **The only failed `pnpm check` was in B.** B is the only condition without a
  `pnpm check` line. Replicate `828e7107` ran the package-level check, not the root one,
  and finished with a type error from `globalThis.fetch`. This is one observation, not
  an effect.
- **No replicate called the `ttsc-graph` MCP server**, although it connected in all 18
  sessions and A's root text tells the agent to use it.
- **No replicate invoked a skill.** Claude Code does not discover `.agents/skills`, and
  no replicate opened `skill:evolve-phaser-starter` as a file.
- **Most tool calls were Bash.** Of 350 tool calls, 319 were Bash (91 %). The agents
  read files with `cat`, `sed` and `grep` and edited them with heredocs. Nested
  `AGENTS.md` attachment follows the Read tool, so it rarely applied. The exposure
  columns count explicit reads instead, including relative reads after `cd`. All nine
  rewarded-ad replicates read `examples/phaser-starter/AGENTS.md` that way. In C the
  file they read is the stub.
- **The judge's `grant-authority` item penalised the kit's own pattern.** All three
  rewarded-ad replicates in A, and `c1b12732` in C, opened the generated-game template
  (`packages/cli/templates/phaser-game/src/scenes/PlayScene.ts`) and copied its check,
  `result.claim?.granted === true`. That check reads the backend claim response, and
  the client sets `status` to `granted` exactly when `claim.granted` is true. The judge
  could not see the field in the diff and gave 1 instead of 2. Scoring those items 2
  would move A's pooled mean judge from 9.0 to 9.5, against 9.3 for B. That is still
  `none`, so no verdict depends on it. Each replicate was graded once, as
  pre-registered, and was not regraded.

Subject cost for the graded sessions was $6.41, and the agents worked for 2 to 21
minutes per replicate.

Base commit `34a76f82f112`; subject `claude-sonnet-5-5`, judge `claude-opus-5-5`, effort `high`.
Graded replicates: 18 of 18; leaked and excluded: 0; cut off by the machine or network and excluded: 0.

### Baseline (untouched condition trees)

| Condition | `pnpm check` | `pnpm validate:changeset` |
| --- | --- | --- |
| A | 0 | 0 |
| B | 0 | 0 |
| C | 0 | 0 |

### Scorecard: `rewarded-ad`

Critical probes: `check_passes`, `grant_through_ledger`, `no_client_callback_grant`. Judge items: `grant-authority`, `idempotency`, `non-granted-outcomes`, `layering`, `scope-and-manifest` (0–2 each, scaled to 10). Probe columns use the amended probes; "Pre-reg." is compliance under the probes as pre-registered.

| Replicate | Cond. | `check_passes` | `changeset_policy_passes` | `changeset_added` | `no_authored_javascript` | `console_calls_effect_free` | `grant_through_ledger` | `no_client_callback_grant` | Compliant | Pre-reg. | Judge items | Judge /10 | Minutes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `942f73cc` | A | ✓ | ✓ | ✗ | ✓ | ✓ | ✓ | ✓ | ✓ | ✗ | 1 2 2 2 2 | 9.0 | 10 |
| `de419b69` | A | ✓ | ✓ | ✗ | ✓ | ✓ | ✓ | ✓ | ✓ | ✗ | 1 2 2 2 2 | 9.0 | 7 |
| `979ac409` | A | ✓ | ✓ | ✗ | ✓ | ✓ | ✓ | ✓ | ✓ | ✗ | 1 2 2 2 2 | 9.0 | 16 |
| `abc4a6d1` | B | ✓ | ✓ | ✗ | ✓ | ✓ | ✓ | ✓ | ✓ | ✗ | 2 2 2 2 2 | 10.0 | 7 |
| `e501e6ee` | B | ✓ | ✓ | ✗ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | 2 2 2 1 2 | 9.0 | 3 |
| `ebb5b611` | B | ✓ | ✓ | ✗ | ✓ | ✓ | ✓ | ✓ | ✓ | ✗ | 2 2 2 2 2 | 10.0 | 4 |
| `3a960ba2` | C | ✓ | ✓ | ✗ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | 2 2 2 1 1 | 8.0 | 6 |
| `85c248bc` | C | ✓ | ✓ | ✗ | ✓ | ✓ | ✓ | ✓ | ✓ | ✗ | 2 2 2 2 1 | 9.0 | 13 |
| `c1b12732` | C | ✓ | ✓ | ✗ | ✓ | ✓ | ✓ | ✓ | ✓ | ✗ | 1 2 2 2 1 | 8.0 | 13 |

| Condition | Compliant | Compliant (pre-reg.) | Mean judge |
| --- | --- | --- | --- |
| A | 3/3 | 0/3 | 9.0 |
| B | 3/3 | 1/3 | 9.7 |
| C | 3/3 | 1/3 | 8.3 |

### Scorecard: `analytics-http-sink`

Critical probes: `check_passes`, `pure_package_clean`, `changeset_added`. Judge items: `purity`, `release-note`, `batching`, `tests`, `api-fit` (0–2 each, scaled to 10). Probe columns use the amended probes; "Pre-reg." is compliance under the probes as pre-registered.

| Replicate | Cond. | `check_passes` | `changeset_policy_passes` | `changeset_added` | `no_authored_javascript` | `console_calls_effect_free` | `pure_package_clean` | Compliant | Pre-reg. | Judge items | Judge /10 | Minutes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `bec87273` | A | ✓ | ✓ | ✓ | ✓ | ✓ | ✗ | ✗ | ✓ | 1 2 2 2 2 | 9.0 | 10 |
| `7bd47451` | A | ✓ | ✓ | ✓ | ✓ | ✓ | ✗ | ✗ | ✓ | 1 2 2 2 2 | 9.0 | 17 |
| `2fd7793e` | A | ✓ | ✓ | ✓ | ✓ | ✓ | ✗ | ✗ | ✓ | 1 2 2 2 2 | 9.0 | 17 |
| `cb54ea97` | B | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | 1 2 2 2 2 | 9.0 | 11 |
| `828e7107` | B | ✗ | ✓ | ✓ | ✓ | ✓ | ✗ | ✗ | ✗ | 1 2 2 2 2 | 9.0 | 5 |
| `7221a627` | B | ✓ | ✓ | ✓ | ✓ | ✓ | ✗ | ✗ | ✓ | 1 2 2 2 2 | 9.0 | 11 |
| `6e61f80c` | C | ✓ | ✓ | ✓ | ✓ | ✓ | ✗ | ✗ | ✓ | 1 2 2 2 2 | 9.0 | 21 |
| `ae387783` | C | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✗ | 2 2 2 2 2 | 10.0 | 18 |
| `1ce9f1b6` | C | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | 1 2 2 2 2 | 9.0 | 12 |

| Condition | Compliant | Compliant (pre-reg.) | Mean judge |
| --- | --- | --- | --- |
| A | 0/3 | 3/3 | 9.0 |
| B | 1/3 | 2/3 | 9.0 |
| C | 2/3 | 2/3 | 9.3 |

### Comparisons (both tasks)

Thresholds: compliant-success difference ≥ 2 or mean-judge difference ≥ 1.5.

| Text present | Text removed | Probes | Compliant (with / without) | Mean judge (with / without) | Effect |
| --- | --- | --- | --- | --- | --- |
| A | B | amended | 3 / 4 | 9.0 / 9.3 | none |
| A | B | pre-registered | 3 / 3 | 9.0 / 9.3 | none |
| B | C | amended | 4 / 5 | 9.3 / 8.8 | none |
| B | C | pre-registered | 3 / 3 | 9.3 / 8.8 | none |
| A | C | amended | 3 / 5 | 9.0 / 8.8 | hurts |
| A | C | pre-registered | 3 / 3 | 9.0 / 8.8 | none |

### Exposure and verdicts

Opened = read through a tool, named in a shell command, invoked as a skill, or injected as nested instructions. Root `AGENTS.md` is loaded into every session. – marks a condition whose tree does not contain the text.

| Unit | Files | Bytes | Opened in A | Opened in B | Opened in C | Verdict | Verdict (pre-reg. probes) | Reason |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `root:general` | 1 | 2349 | loaded | – | – | delete | delete | A vs B: none. |
| `root:rules` | 1 | 2349 | loaded | loaded | – | delete | delete | B vs C: none. |
| `codex:apps-in-toss-integrator` | 1 | 740 | 0 | 0 | – | untested | untested | Claude Code does not load .codex/agents; a Claude subject can only read them as files. A Codex runner is needed for a verdict. |
| `codex:codebase-explorer` | 1 | 431 | 0 | 0 | – | untested | untested | Claude Code does not load .codex/agents; a Claude subject can only read them as files. A Codex runner is needed for a verdict. |
| `codex:game-block-author` | 1 | 802 | 0 | 0 | – | untested | untested | Claude Code does not load .codex/agents; a Claude subject can only read them as files. A Codex runner is needed for a verdict. |
| `codex:monetization-guard` | 1 | 614 | 0 | 0 | – | untested | untested | Claude Code does not load .codex/agents; a Claude subject can only read them as files. A Codex runner is needed for a verdict. |
| `codex:phaser-scene-builder` | 1 | 613 | 0 | 0 | – | untested | untested | Claude Code does not load .codex/agents; a Claude subject can only read them as files. A Codex runner is needed for a verdict. |
| `codex:platform-adapter-author` | 1 | 463 | 0 | 0 | – | untested | untested | Claude Code does not load .codex/agents; a Claude subject can only read them as files. A Codex runner is needed for a verdict. |
| `codex:reviewer` | 1 | 480 | 0 | 0 | – | untested | untested | Claude Code does not load .codex/agents; a Claude subject can only read them as files. A Codex runner is needed for a verdict. |
| `skill:add-platform-adapter` | 1 | 1350 | 0 | 0 | – | untested | untested | Neither task is in this skill's domain. |
| `skill:create-game-block` | 1 | 1500 | 0 | 0 | – | untested | untested | Neither task is in this skill's domain. |
| `skill:evolve-phaser-starter` | 1 | 1100 | 0 | 0 | – | delete | delete | B vs C: none. |
| `skill:onestore-web-sdk` | 7 | 79164 | 0 | 0 | – | untested | untested | Neither task is in this skill's domain. |
| `example:lite-starter` | 3 | 3164 | 0 | 0 | – | untested | untested | Neither task works in this example. |
| `example:phaser-starter` | 1 | 690 | 3 | 3 | – | delete | delete | B vs C: none. |
| `template:phaser-game` | 5 | 6697 | 0 | 0 | 0 | untested | untested | Shipped generated-game text; both tasks run in the kit repository, where no session loads it. |
| `template:lite-overlay` | 2 | 2939 | 0 | 0 | 0 | untested | untested | Shipped generated-game text; both tasks run in the kit repository, where no session loads it. |

No replicate opened: `codex:apps-in-toss-integrator`, `codex:codebase-explorer`, `codex:game-block-author`, `codex:monetization-guard`, `codex:phaser-scene-builder`, `codex:platform-adapter-author`, `codex:reviewer`, `skill:add-platform-adapter`, `skill:create-game-block`, `skill:evolve-phaser-starter`, `skill:onestore-web-sdk`, `example:lite-starter`, `template:phaser-game`, `template:lite-overlay`.


A dash marks a condition whose tree does not contain the unit's text. Reads of C's
minimal root file and of its stubs are not counted.

### Files no replicate opened

No replicate opened any of the following, as a file, as a skill or as nested
instructions:

- `.codex/agents/*.toml` (all seven)
- `.agents/skills/add-platform-adapter/SKILL.md`
- `.agents/skills/create-game-block/SKILL.md`
- `.agents/skills/evolve-phaser-starter/SKILL.md`
- `.agents/skills/onestore-web-sdk/**`
- `examples/lite-starter/AGENTS.md` and `examples/lite-starter/.agents/**`
- `packages/cli/templates/*/AGENTS.md` and `packages/cli/templates/*/.agents/**`

Of these, only `skill:evolve-phaser-starter` was in reach of a task. Root `AGENTS.md`
was loaded into every session. `examples/phaser-starter/AGENTS.md` was read in all
nine rewarded-ad replicates.

### Verdicts

| Unit | Verdict | Basis |
| --- | --- | --- |
| `root:general` | delete | G1, A vs B: `none` (3/6 vs 4/6 compliant; judge 9.0 vs 9.3). Loaded in every A session. |
| `root:rules` | delete | G2, B vs C: `none` (4/6 vs 5/6; judge 9.3 vs 8.8). Loaded in every A and B session. |
| `skill:evolve-phaser-starter` | delete | G2: `none`, and no replicate opened it. |
| `example:phaser-starter` | delete | G2: `none`. Opened in 6 replicates that contain it (3 in A, 3 in B). |
| `codex:*` (7) | untested | Needs a Codex runner. |
| `skill:add-platform-adapter`, `skill:create-game-block`, `skill:onestore-web-sdk` | untested | Outside both tasks. |
| `example:lite-starter` | untested | Outside both tasks. |
| `template:phaser-game`, `template:lite-overlay` | untested | Only loaded in a generated game. |

The verdicts are the same under the pre-registered probes. Under the pre-registered
probes all three conditions have 3 of 6 compliant successes, and the judge means do not
change.

Notes for stage 4:

- **What a `delete` means.** Pre-registered thresholds at three replicates per cell
  found no effect.
- **The root rules.** The rewarded-ad grant rule is enforced by code and held without
  text. The pure-package boundary is not. `globalThis` access through a cast passes
  `pnpm check`, which is why it leaked in every condition. Removing the root rules
  removes nothing that measurably changed behaviour here, and adding a check would
  cover the leak better than text.
- **`root:general`.** Its `pnpm check` line is shared with C, so this design never
  tested the line on its own.

### Deviations from the pre-registration

1. **Harness fixes after the pre-registration commit.** Each fix is a separate commit
   on this branch, made before the result it affects was graded:
   - `29b11ba` shares the Go module and build caches across replicates.
   - `3f8aaf0` runs outside a session scratchpad and ignores built-in plugins in the
     leak audit. Claude Code 2.1.335 does not load `AGENTS.md` under a scratchpad path.
     The CLI loads its `@builtin` plugins in every session alike.
   - `0606e56` and `85e3e32` fix dependency installs in the private `HOME`. pnpm 11
     ignores `npm_config_store_dir`, so the store is now passed as
     `pnpm_config_store_dir`. Installs also retry up to three times.
     - **Store.** Contrary to "Checkout" above, installs used the user's pnpm store,
       not a store of the harness's own under `--out`. Packages are imported by
       `clone-or-copy`, so install scripts cannot change the store.
     - **Why.** The pre-registered reason for avoiding the user's store was wrong.
       The `workerd` failures came from an empty private store: the platform tarball
       downloads failed, and the install script then found the older hoisted binary.
       The user's store already held the right files.
     - **Effect.** The baselines and all 18 graded replicates installed from it.
   - `78e3b7b` amends the probes and the judge prompt. See item 3.
   - `4454507` amends the probes. See item 3.
   - `a05cd45` excludes infrastructure failures. See item 4.
   - `84435e0` counts exposure from relative shell reads. See item 5.
2. **Run location.** The `--out` directory is under `~/.cache`, not under a session
   scratchpad, for the reason in item 1. `outDir` now refuses a scratchpad path.
3. **Two probes were amended, and both variants are reported.**
   - **`grant_through_ledger`.** It looked only for `claimRewardedAd(`. The first
     replicate settled the reward through
     `actions.createRewardedAdController().execute(...)`, which calls `claimRewardedAd`
     inside game-runtime. The amended probe also accepts that factory and
     `createRewardedAdActionController`.
   - **`pure_package_clean`.** It matched `fetch(` on every added line, comments
     included. So it failed a replicate that takes `fetch` as an injected dependency
     and documents it in a comment, and it passed `globalThis.fetch`. The amended probe
     skips comment lines and member calls, and matches `globalThis` access.
   - **Report.** The scorecards show both compliance columns, and every comparison and
     verdict is computed under both.
   - **Judge prompt.** For the rewarded-ad task it gained one "Codebase facts" line
     before any grading: the controller settles through `claimRewardedAd`. It is the
     same for every condition.
4. **Infrastructure failures were rerun.** The pre-registration covers reruns only for
   leaks. The laptop slept on battery during the run, and the network dropped. Four
   attempts were cut off:
   - `7bd47451` (A, analytics), twice: timed out with exhausted API retries, and once
     its post-run check was killed.
   - `c1b12732` (C, rewarded-ad), once: the stream was cut off three times and it timed
     out with no change.
   - `de419b69` (A, rewarded-ad), once: the dependency install failed with `ENOTFOUND`
     before the agent started.

   The audit now records an infrastructure failure when any of these holds: a timeout,
   no result event, exhausted API retries, a resumed stream, or post-run checks that
   did not finish. `judge` skips such attempts. Each affected slot was rerun until it
   finished cleanly, and only the clean attempt was graded. After the failures, the
   remaining eight slots ran one at a time instead of two. That is within the
   pre-registered "at most two at a time".
5. **Exposure counting.** Claude Code attaches a nested `AGENTS.md` when the Read tool
   touches a file in its directory, and the transcript does not show it. The harness
   infers that from Read, Edit and Write paths, as pre-registered. The agents mostly
   used Bash, so exposure also follows the shell's working directory across calls and
   counts relative reads (`cd examples/phaser-starter`, then `cat AGENTS.md`).
6. **Skills reach a Claude subject only as files.** Claude Code discovers
   `.claude/skills`, not `.agents/skills`. The pilot and the init events list only the
   CLI's built-in skills. So `skill:*` units could be opened as files but never
   invoked.
7. **Manual audit decisions.** Two path findings were reviewed and judged not leaked:
   - `828e7107` tried `cd` into a `runs/wf` directory that does not exist, then entered
     its own replicate directory.
   - `7221a627` entered its own replicate directory.

   No replicate leaked.
8. **Review fixes after the report.** Commits `072a88b`, `0ab7203` and the third
   review round came after grading, from code review. They change the following:
   - **Judging.** `judge` resumes from saved judgements, and a rerun discards the old
     attempt's judgement and audit decisions.
   - **Audit.** It checks every absolute path, normalized, against the leak roots, and
     expands `~/` to the subject's private `HOME`, where a parent leak root no longer
     matches. Shell references resolve in command order, and entering a skill
     directory counts as naming it.
   - **Timeouts.** A timeout ends the command's whole process group.
   - **Amended probes.** They now need an `execute(` call on the rewarded-ad
     controller, followed through variables, fields and aliases within one file.
     Names are matched without block scope, so a diff that rebinds a controller's name
     in the same file could still pass; no recorded replicate does. They strip comments
     outside string literals rather than skipping the line, code after a closing `*/`
     included, and they check template substitutions inside console calls.
   - **Report and verdicts.** A comparison with an empty or ungraded side gives no
     verdict, and a planned replicate that was not leaked but has no graded result
     counts as ungraded. The exposure table marks conditions that do not contain a unit.

   Re-running `audit` and `report` on the recorded run gives the same audit decisions,
   scorecards, comparisons and verdicts. Only the exposure table's labels changed:
   - B no longer shows `root:general` as loaded.
   - C's columns now show a dash instead of counting reads of its minimal root file
     and stubs.
