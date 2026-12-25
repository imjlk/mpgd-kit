# ttsc toolchain maintenance

The root `package.json` pins `ttsc` and its graph, lint, paths, strip, and unplugin
packages to one exact release. Workspace manifests and the published CLI's game
templates use the same version. `pnpm validate:toolchain` detects drift before
`pnpm check` starts compiling, including nested generated target templates and
`pnpm-workspace.yaml` native-package age exceptions.

## TypeScript is the authored-source default

Author game code, tests, templates, and ordinary development tools in `.ts`.
Select them in an owning strict TypeScript project and include that project in
`check`. Execute scripts with `ttsx`; when a consumer needs JavaScript, build
JavaScript from the typed source instead of maintaining a second implementation.
An extension rename without type-check coverage is not a migration. Avoid `any`,
blanket assertions, and ignored diagnostics to get a green check: parse external
JSON as `unknown`, narrow it at the boundary, and use concrete internal contracts.

Generated Phaser and Lite games have a `tsconfig.tools.json` selecting
`tools/**/*.ts`. Their `check`, `lint`, `format`, and `fix` commands include both
the game and tools projects. A generated game does not install `@ttsc/lint`, so
`lint`, `format`, and `fix` apply no rules until `mpgd game lint init <game>`
declares the package at the game's `ttsc` version and writes a starter
`lint.config.ts`. Lint is opt-in because ttsc builds the plugin from Go source
in each game: a first run measured about four minutes and 1.7 GB of cache on a
loaded machine. `pnpm test:template-tools` runs that command in both templates
and lints them through the kit's plugin cache (`TTSC_CACHE_DIR`), so the test
builds no second copy. `pnpm accept` executes the typed acceptance entry
through that project with no authored JavaScript bootstrap. ttsx 0.32.1 and
later (the pin is 0.41.2) forward terminal flags such as `--help` after the
entry; the old 0.30.4 runner intercepted them even after `--`. Keep the argument-forwarding regression
check when changing the runner.
`pnpm test:template-tools` creates both templates in
supported standalone/workspace modes (Lite currently requires workspace), checks
the tools, introduces deliberate type errors in a nested tool, and verifies successful and failed assertions at runtime.
This does not migrate existing consumer checkouts automatically.

Authored `.mjs`, `.cjs`, or `.js` needs a concrete constraint and a nearby comment
explaining why it cannot use the normal typed path. The following are intentional
boundaries, not a precedent for unrelated scripts:

- `tools/run-ttsx.mjs`, `tools/ttsx-project-entry.mjs`, and the compiled runner/loader
  must start or select the TypeScript execution path before that path can run.
- The untransformed `tools/smoke/ttsx-assertions.mjs` must independently detect
  when compilation strips a failing assertion. Running that observer through
  the compiler under test could hide the same failure. Keep its source and
  compiled-path checks; see the assertion-preservation fix `8aa896f2`.
- Published-JavaScript import tests run in a plain Node consumer without TS
  loaders or source aliases. Browser-executed JS fixtures test that same boundary.
- The authored `.js` sibling fixture tests that runners preserve existing
  JavaScript sources.

The strip config is `strip.config.ts`, checked with `satisfies ITtscStripConfig`
by the maintenance project. From 0.32.1 through 0.37.2 it had to be the
checked-JSDoc `strip.config.js`: under the default macOS `TMPDIR`
(`/var/folders/...`, a symlink into `/private`) the native strip loader looked
for a TS config at `/private/<checkout>/strip.config.js`, so `pnpm check`,
`pnpm test:ttsx-assertions`, `pnpm test:template-tools`, and
`pnpm test:cli-output` stopped. Measured on 0.39.3 and again on 0.41.2 with the
default `TMPDIR`: from a checkout under `/private/tmp`, `pnpm test:ttsx-assertions` passes; from
a checkout under `/Users`, both of its canary runs (passing and
`--expect-failure`) behave as the smoke requires, `console.log` is removed from
an emitted tool while `console.info` stays, and adding `console.info` to the
config's `calls` removes it too, so the TS file is what the loader reads. If a
later ttsc fails to load it again, record the failure here; do not normalize
users' environments to hide it. The lint entry is `lint.config.ts` with typed
Evidence options. Source rules live in `lint.source.config.ts` with `satisfies`
and a checkout-relative `files` scope so external workspace dependencies are
not linted as Kit sources.
`lint.pure-packages.config.ts` adds the `files`-scoped pure-package entry that
`lint.source.config.ts` defines; a lint config file holds one entry.

Windows package builds run in parallel, like the other platforms. They built
one package at a time from 0.32.1, whose isolated config evaluator raced on
emitted-source ownership during parallel emission (it uses ttsx for JS as well
as TS, so a JS wrapper did not avoid it). On 0.37.1 the limit was lifted on an
experiment branch and three Windows CI runs passed: six
`prepare-windows-starter` shard builds, and both installed starter variants on
x64 and ARM64. The 0.35 to 0.37 release notes do not name a fix for that
evaluator, and an intermittent race can pass three runs, so this is evidence,
not proof. If a Windows build fails an ownership check again, set
`MPGD_PACKAGE_BUILD_CONCURRENCY=1` on the Windows jobs and record the failure
here; keep TS configs and the ownership checks either way.

Windows CI builds `--shard=starter` and `--shard=remaining` on separate runners.
The starter shard owns the create-game dependency closure; the remaining shard
owns every other buildable package. Each builds its workspace runtime, dev and
peer dependencies locally, but only transfers the dists it owns. Consumers verify
both shard identities, hashes, matching inventories and disjoint, exhaustive
ownership before extraction. Compiler emits and node_modules never cross runners.
The normal `build:packages` command still rebuilds the entire workspace.
Package task durations are printed to CI logs to expose the remaining bottlenecks.
Windows tooling tests run independently of the package producers and consumers;
`ci-required` still rejects missing, skipped or failing tooling coverage.

Existing JavaScript is not automatically an approved exception. Review ordinary
scripts when touching them and convert those without a runtime constraint. This
change converts the share-link validator/tests and Evidence export validator;
other existing CI and browser-test orchestration remains a migration backlog,
not a claim that all `.mjs` files are required. New shipped game tools have no
JavaScript exceptions; `validate:starter-workflow` rejects them.

`tsconfig.maintenance-tools.json` keeps the converted metadata-only validators
and tests independent of generated i18n or built package output, so pre-build CI
can still run them. They also remain included in the full tools check.

`build:packages` uses `tsconfig.package-tools.json` to check and execute its
orchestration and imported helpers without first compiling every unrelated tool,
test and package source. Those helpers remain covered by the full tools check in
`pnpm check`. Every selected package still builds from scratch through `ttsc`
and the stock TypeScript declaration emitter, and the CLI native builder retains
its own checked project.

## Updating the toolchain

1. Start from the current integration branch in an isolated worktree. Read the
   target release notes.
2. Update the root and workspace `ttsc`/`@ttsc/*` dependencies, shipped templates,
   and matching version-specific age exceptions. Keep TypeScript, typia, Node,
   and Go changes scoped to compatibility requirements: ttsc 0.41 accepts only
   TypeScript 7.1 or later, and typia 15.7 only ttsc 0.41 or later, so those
   three move together. Regenerate the lockfile
   with pnpm and verify a frozen install and peer dependencies.
   `pnpm format` uses `tsconfig.format.json` so tools, Vite configs, and generated
   template sources are formatted along with workspace code. Installed dependency
   sources and generated Paraglide output stay outside the lint/format scope.
   ttsc loads `@ttsc/lint`, which supplies the lint rules, `ttsc format` and
   `ttsc fix`, only for a project whose own `package.json` declares it, and only
   the root does. `pnpm lint` and `pnpm fix` therefore run the root
   `tsconfig.tools.json` project that `pnpm check` lints, and workspace packages
   have no `lint`, `format` or `fix` scripts of their own (the manifest policy
   rejects them). Generated games keep theirs until `mpgd game lint init`.
3. Run `pnpm test:tooling`, `pnpm check`, `pnpm test`, and `pnpm graph:preflight`.
   Exercise the generated starter and the affected target builds. The assertion
   and CLI-output canaries must pass from both source and compiled entrypoints.
   Compare the built `dist` of the packages that ship typia validators with the
   previous build: a validator that lost its checks still type-checks.
   Run `pnpm check` and `pnpm test:tooling` in a checkout without built packages
   too, as CI does: a tool that needs `dist`, or reads an old one, passes elsewhere.
4. Add Sampo changesets for affected publishable package metadata and templates.
   Record the cold/warm build timings and unresolved environment limitations in
   the PR. Do not update historical changelogs or pinned submission worktrees.

`mise exec -- <command>` uses the checked-in Node and Go versions. Kit workflows
<!--
@link ../tools/validate-toolchain.mjs#inspectNodePins Rejects a setup-node step whose parsed node-version is missing, nested, non-literal, or different from the [tools] node pin, a node pin outside [tools], and an engines.node range that is missing, non-string, or does not accept that pin.
-->
that call `actions/setup-node` pin that same exact Node release as a literal
`node-version` value directly under that step's `with` block. The check parses
the workflow, so a folded or continued scalar is the value setup-node receives.
An omitted pin, a pin buried in another key, or any other value is rejected.
The mise pin is `node` in the `[tools]` table of `.mise.toml`. Jobs using
mise-action read that file directly. `pnpm validate:toolchain` rejects drift
between that pin, root `engines.node`, and those workflow pins. `engines.node`
must be a string semver range that accepts the pin; a missing or non-string
value is rejected too. The project's
`TTSC_GO_BINARY` override keeps Go and GOROOT aligned. `tools/run-ttsx.mjs` keeps
TypeScript-Go resolution and application arguments consistent. It does not delete
authored `.js` or `.d.ts` source siblings.

An entry of the default project, `tsconfig.tools.json`, runs from one compile.
The runner emits `tsconfig.ci-tools.json` into
`node_modules/.cache/mpgd-tools-emit/<pid>-*`, which type-checks and lints the
whole tools program, and starts the entry from there with every `@mpgd/*` import
pointed at that package's source. Inline source maps keep stack traces on the
authored files. A failed compile prints its diagnostics and ends the run. One run
takes about 10 seconds here (macOS arm64); a `ttsx` process took about 20 seconds
on 0.34.2 and 0.37.1.

`ttsx` itself is not the default because, from 0.40, it builds a file of another
workspace package on its own and leaves that package's `@mpgd/*` imports to Node,
which finds `dist`. A checkout without built packages, such as the one CI runs
`pnpm check` in, then stops with `ERR_MODULE_NOT_FOUND`, and after an edit the
run silently uses the previous build. `tools/fixtures/workspace-source-canary.ts`
fails when a run reads `dist` there.

Nested `run-ttsx.mjs` invocations from the same checkout reuse the emit through
`MPGD_CI_EMIT_ROOT` and `MPGD_TOOLS_EMIT_SOURCE_ROOT`, so `build:target` compiles
once for its validators and package build too. The directory is removed when the
command exits. If a signal kills the command, the next run prunes the leftover
directory. CI jobs compile once with `pnpm ci:emit-tools:prepared`, and every
runner uses that emit, except a `--compile-once` command: it never reuses an
inherited emit that does not name this checkout.

`MPGD_FORCE_TTSX=1` starts the entry through `ttsx` instead and needs built
packages. `smoke:game-config` sets it, because it imports an authored `.ts`
config whose extensionless imports only `ttsx` resolves, and
`test:ttsx-assertions` sets it for the cases that test `ttsx` itself. Entries of
another project (`--project`) always run through `ttsx`.

`build:target` also passes `--reuse-unchanged` to `tools/package/build-packages.ts`.
A workspace package is not rebuilt when two things hold:

- Its input fingerprint matches the build recorded in
  `node_modules/.cache/mpgd-package-build/fingerprints/`. The fingerprint covers
  the package files (without `dist` and `node_modules`), the fingerprints of its
  workspace dependencies, and the build toolchain files.
- Its `dist` still hashes to the recorded output.

`@mpgd/cli` records the Kit Git SHA, so it is reused only from a clean checkout at
the same `HEAD`. `build:packages`, which release builds use, always rebuilds every
package. `MPGD_REBUILD_PACKAGES=1` forces a full rebuild from `build:target` too.

Packages that are rebuilt compile concurrently: each starts once the workspace
packages it depends on (including dev and peer dependencies) are built, up to
`os.availableParallelism()` at a time. `MPGD_PACKAGE_BUILD_CONCURRENCY=1` builds
one package at a time. The compilers run with Node directly rather than through
`pnpm exec`, which costs about two seconds per call. Each package runs `ttsc`
(JavaScript and lint) and then `tsc --emitDeclarationOnly`: published
declarations come from the stock TypeScript printer, because ttsc's declaration
emit formats some types differently.

The shared tsconfig pins `rootDir` to the repository root. Workspace projects
include/import sibling sources; a narrower inferred root can make TypeScript-Go
emit those outside-root files beside their sources when ttsx loads a Vite config
as a separate dependency project. The runtime-boundary canary verifies that this
path leaves source siblings unchanged. Package builds still explicitly set their
own `src` root and `dist` output in the generated build configuration.
Generated standalone games use their own root; `--workspace` games explicitly
use the common ancestor of the game and kit. Target wrappers inherit that game
setting, so a sibling checkout does not inherit the kit's narrower root.

## Keep the type check in every emitting command

Every command that writes JavaScript with the root's plugins passes
`--noCheck false`: `tools/run-ttsx.mjs` (its own compile and `ttsx`), the
`ci:emit-tools:prepared` script, and the package builds and the native builder in
`tools/package/build-packages.ts`. Do not remove it, and add it to a new one.

From 0.39.4, ttsc emits with `--noCheck` once `@ttsc/lint` has checked the
program. `@ttsc/paths` then rewrites `@mpgd/*` aliases before the compiler has
resolved them, and typia reads every type behind such an import as `any`. The
emitted validators accept every value and the JSON schemas are empty, while the
command exits 0 and type checks stay green. On 0.41.2 this removed 169 checks
from the published CLI's `native-build-target.js`. The value must be on the
command line; `"noCheck": false` in a tsconfig does not win. It costs no
measurable time. The fault is reported upstream as
[samchon/ttsc#2911](https://github.com/samchon/ttsc/issues/2911); keep the option
until a release that fixes it passes the canary without it.

`tools/fixtures/alias-validator-canary.ts` fails when a validator for an aliased
type accepts a wrong value. `pnpm test:ttsx-assertions` runs it both compiled and
through `ttsx`, and the package build runs the copy that the native builder's
program emitted. Workspace packages declare neither plugin, but their build
configs lie below the repository root, so ttsc loads the root's plugins for them.

One build takes no option from the command line. From 0.40, `ttsx` builds a file
of another workspace package with the nearest `tsconfig.json` in that package, and
always with `--noCheck`; a lint error in that project fails the run. `tools/`
belongs to the root package, so a package test that imports it is served from
`tools/tsconfig.json`. That project turns `@ttsc/paths` off, which keeps the
validators whole, and spares the test the root `tsconfig.json`, whose sources
`pnpm check` does not all lint. `notificationsLiveDriver.test.ts` in
`apps/game-services-worker` is such a test and imports the same canary.

A game is affected only if one project uses `@ttsc/paths`, `@ttsc/lint` and typia
together, which generated games do not. It then needs `--noCheck false` on its
`ttsc` and `ttsx` commands too, and `mpgd kit migrate-tools` says so.

In a workspace, a package with `@ttsc/paths` and typia that a `ttsx` run in
another package imports is affected even without lint; turn `@ttsc/paths` off
there. A Vite or Vitest build through `@ttsc/unplugin` has the same fault without
lint, and on 0.39.3 as well, when the tsconfig sets `outDir`; leave `outDir` out
of that tsconfig.

## Go and typia requirements

ttsc builds its plugins (typia, lint, strip, paths) from Go source on each
machine. ttsc 0.41's own module declares `go 1.27` and its platform package
bundles go1.27.5; typia has stated since 15.2 that its native plugin needs Go 1.27 or
later, even though typia's own `native/go.mod` still says `go 1.26` (the build
runs inside ttsc's module). `.mise.toml` therefore pins `go = "1.27.5"`, the
bundled release, and its `TTSC_GO_BINARY` points ttsc at that SDK so the
compiler and `GOROOT` agree. With Go 1.26.x and `GOTOOLCHAIN=local` the typia
plugin build stops with `go.mod requires go >= 1.27`; with the default
`GOTOOLCHAIN=auto` Go would fetch another toolchain instead, outside the pinned
SDK. A shell that still exports an older mise `GOROOT` makes the build fail
with a message such as `compile: version "go1.26.5" does not match go tool
version "go1.27.3"` (seen on the 1.27.3 bump);
run builds through `mise exec --` (or re-activate mise) after a Go bump. Jobs
without mise leave `TTSC_GO_BINARY` unset and use the bundled compiler. CI's
mise-action jobs install the `.mise.toml` Go, so they get 1.27.5 too. Games on
ttsc 0.34 or later have the same floor: a game whose own mise or CI pins Go for ttsc
(through `TTSC_GO_BINARY`) must pin Go 1.27 or later; the generated README
says so. The
Windows plugin cache key hashes `pnpm-lock.yaml` and `.mise.toml`, which cover
the ttsc, typia, and Go versions the plugin binaries depend on.

typia 15 changes generated output that the Kit commits or pins:

- JSON Schema components are keyed by declaration, and an alias's JSDoc becomes
  its `description`. Share one alias declaration (as `@mpgd/platform` does for
  `NonEmptyString`, `IsoTimestamp`, `NonNegativeInteger`, and
  `PositiveInteger`) instead of redeclaring it per module, and keep module
  comments above the imports, or the schemas gain `-oN` duplicates and a
  module comment as a type description. Distinct aliases that remain are
  suffixed `-oN` instead of 13.x's `.oN`.
- `tags.MinLength`/`MaxLength` count code points, and `Type<'int64'>` checks
  bigint ranges. `@mpgd/platform`'s typia-free commerce contract mirrors those
  tag records under typia's own alias names (`MinLength`, `Format`, `Type`,
  `Minimum`), because typia prints the alias name in validation errors; its
  parity test fails when they drift.
- The `date-time` and `date` formats refuse a day the month does not have and a
  space for `T`, so typia's error can precede the Kit's own timestamp checks.
- Kit packages ship typia-transformed JavaScript, so a game needs no typia to
  consume them. A game that runs its own typia transform over Kit types (for
  example `typia.assert<StorePurchase>()` in its own contract package) needs
  typia 15.2 or later: the `@mpgd/platform` commerce mirrors and the typia 15
  tags in Kit declarations emit runtime helpers such as `_stringLengthGte` and
  `isTypeInt64Bigint` that typia 13 does not have.

typia 14 removed the `typia` CLI (`typia setup`, `typia generate`); the Kit and
its templates use only the ttsc transform.

## Entries must belong to the selected project

`run-ttsx.mjs` runs the entry through the project named by `--project` (or
`TTSC_PROJECT`, default `tsconfig.tools.json`). The entry must be one of that
project's root files, that is, matched by its `files`/`include` globs after
`exclude`. The runner asks TypeScript-Go for that set (`tsgo --showConfig`,
a few milliseconds) and refuses any other entry before ttsx starts, naming the
project and the fix. Being imported by a project file is not enough: the entry
itself must be selected. `--project <directory>` names that directory's
`tsconfig.json`, as with `tsc -p`. A project that selects no files is reported as
a project problem, not blamed on the entry. From TypeScript 7.1,
`tsgo --showConfig` exits 1 for globs that match nothing, a missing `extends`
target or an unknown option, and the runner passes that message on. Malformed
JSON still yields a file set and is reported by ttsx when it builds.

The gate originally protected against ttsx 0.30.x's trailing-path-stem fallback:
an excluded `commerce-provider.test.ts` could run another project's same-named
file. The 0.32.1 and later runtimes fix source ownership. An untransformed test in
`tools/run-ttsx.test.mjs` now proves the raw runner executes the requested source.
We retain the wrapper's narrower inclusion rule as repository policy: scripts
must also be covered by the selected project during ordinary `check`, not just
checked opportunistically when executed. The compiled lane already uses the
entry's exact mirrored path. Refused entries continue to record their CI timing.

Workspace packages whose sources are outside `tsconfig.tools.json` (the
`native-plugins/capacitor-storekit` and `native-plugins/capacitor-play-billing`
test scripts) pass `--project native-plugins/<plugin>/tsconfig.json`; those
configs select `src/**` and the `test/**` fixtures. `tools/run-ttsx.test.mjs`
keeps the gate and that wiring under test.

## Cache ownership and measurement

Run `pnpm cache:paths` to distinguish compiled plugin binaries (`requiredRoots`)
from Go build objects (`acceleratorRoots`). For inspection without pnpm's
automatic dependency reconciliation, invoke the installed launcher directly:

```sh
node node_modules/ttsc/lib/launcher/ttsc.js cache paths --json
```

Go objects accelerate future plugin rebuilds; an already-matching compiled
plugin does not need them to run. The `ttsx` runtime cache and graph JSON exports
are separate outputs. Measure each category rather than attributing all of
`node_modules/.cache/ttsc` to graph dumps. Filesystem clone/hardlink sharing also
means directory-size sums are not an exact estimate of reclaimable disk space.

The current default Go cache has an 8 GiB maintenance ceiling and a 6 GiB target;
active builds and recent objects can delay eviction. This is a per-root policy,
not a budget across all worktrees. Older inactive worktrees do not gain the new
policy just because another checkout upgrades.

CI restores and saves only `node_modules/.cache/ttsc/plugins`, after installation,
with OS, architecture, and lockfile keys. Go objects and runtime output are not
part of that persisted cache. Native plugin content keys independently reject
incompatible restored binaries.

Vitest 5 keeps its own transform cache in `node_modules/.vitest-cache`, keyed by
each file's source and the Vite config but not by other files a plugin reads. A
typia call expands types declared in other files, so a cached test keeps its old
validator after such a type changes. A vitest config that runs `@ttsc/unplugin`
sets `fsModuleCache: false`, as `packages/platform/vitest.config.ts` does.

`TTSC_CACHE_DIR` and `TTSC_GO_CACHE_DIR` select caller-owned paths and disable the
corresponding automatic cleanup. Sharing a path across worktrees therefore needs
an explicit retention/size policy and coordination with active builds. Keep that
as a separate change from the toolchain upgrade; do not symlink entire
`node_modules` trees or bulk-delete other worktrees' caches. See the
[upstream cache guide](https://ttsc.dev/docs/ttsc/cache/) and
[Go cache lifecycle issue](https://github.com/samchon/ttsc/issues/1185).

## Graph compatibility

Starting with 0.32, `ttscgraph` belongs to the exact-version
`@ttsc/graph-<platform>-<arch>` dependency of `@ttsc/graph`, not the compiler's
platform package. Keep those native packages in the lockfile and scoped release-age
exceptions. The local resolver delegates to the installed graph package;
`graph:preflight` exercises the JavaScript client and native producer together.

Local presets carry `{ reason, type }` in `draft`. Tours use the question plus
`request.reinterpretations` symbol names; details and traces keep their selected
handles. The runner preserves the outer `{ audit, next, result }` envelope and
requires answer-ready results that cite each preset's `namedEntrypoints` by
file and symbol name. It does not check which directories the ranked anchors
land in, because that ranking drifts with unrelated code; see
[`tools/graph/README.md`](https://github.com/imjlk/mpgd-kit/blob/main/tools/graph/README.md)
for the preset contract,
how to add a preset, and why feature PRs must not edit presets to make
`pnpm graph:preflight` pass.

`pnpm graph:preflight` reuses one dump per cwd/tsconfig within the invocation.
The upstream resident graph session supports incremental refreshes, but this
runner does not claim persistent cross-worktree sharing. A future shared graph
store must account for compiler/schema versions, config and dependency changes,
uncommitted inputs, and reference-document changes before reusing graph shards.

## Migrating existing generated games

Run the installed CLI from the game's workspace (Node 24.11 or newer):

```sh
pnpm exec mpgd kit migrate-tools --game ./games/puzzle-one --json
pnpm exec mpgd kit migrate-tools --game ./games/puzzle-one --apply
```

The first command only prints the plan. The second recomputes and applies it.
The command recognizes the generated acceptance runner and standard check/lint/
format/fix scripts, adds a strict tools project, and aligns compiler dependencies
with the shipped template. It preserves the runner's Kit location and unrelated
scripts. Custom runners, comments, scripts, configurations, or version specifiers
block automatic application; migrate those manually without discarding changes.

Standalone dependency changes refresh the game lockfile with lifecycle scripts
disabled. Failure restores this invocation's unchanged outputs and, if it
attempted a lockfile update, checks that the previous lockfile is unchanged.
Changed lockfiles are preserved and reported for manual inspection: an ordinary
pnpm install does not honor the migration lock, so ownership cannot be inferred.
Concurrent output edits are preserved and reported. Concurrent migrations, changed plan inputs, and linked
managed paths are rejected. A game nested in a parent pnpm workspace is blocked
even when its local pins match; migrate its tools manually after verifying the
parent and sibling toolchains and shared lockfile. This command does not change
parent workspace files. Game-owned child package
manifests are inspected too; mismatched compiler pins block application until
you align them manually. Custom non-dev compiler declarations and incompatible
peer toolchain declarations also block application. After applying, install the
updated dependencies normally and run `pnpm check` and `pnpm accept --help`.

If an interrupted process leaves `.mpgd-tooling-migration.lock`, inspect its
host, PID and start time. Verify that migration and its pnpm child have stopped
on that host; do not remove the lock of a live or uncertain owner. Inspect the
game's Git diff and reconcile any partially applied files and lockfile before
removing only `.mpgd-tooling-migration.lock`. Then run a new preview followed by
`--apply`. Legacy token-only locks require the same manual process check. Locks
are never automatically reaped based on age or PID reuse. On ordinary failure,
rollback restores only files this invocation wrote and preserves concurrent
edits to its outputs, reporting those paths as incomplete rollback.

## JavaScript exception inventory

`pnpm validate:javascript-policy` checks authored JS tracked by Git and untracked,
non-ignored JS. Every file must have an exact entry in
`tools/policy/javascript-inventory.ts`. New ordinary scripts must be TypeScript;
a genuine runtime constraint requires an explained `runtime-exception` entry.
Existing ordinary JS is separately marked `migration-backlog`, not grandfathered
as a permanent exception. Do not add new files to that backlog. Remove the entry
when a file is migrated or deleted. The validator rejects new unregistered files,
stale entries, duplicate entries, globs, and empty reasons; review must still
assess whether the claimed runtime constraint is valid.

## Typed maintenance and bootstrap boundaries

Capacitor alignment/fail-closed validators, graph request normalization, graph
answer checks, graph commands, and their ordinary regression tests are checked
through `tsconfig.maintenance-tools.json`. External JSON enters as `unknown`;
manifest dependency maps, preset metadata, entrypoints and answer surfaces are
narrowed before use. The graph's version-pinned internal application/identity
bridge is isolated from those contracts; its public binary resolver is imported
from `@ttsc/graph`. Keep the real preset smoke tests when upgrading that package.

`tools/ci/native-scope.mjs` runs before dependency installation, and
`tools/ci/verify-coverage.mjs` runs in the checkout-only CI gate. They therefore
remain dependency-free JS with JSDoc, `@ts-check`, and a strict
`tsconfig.bootstrap-js.json` check in `pnpm check`. Their plain-Node tests keep
covering the environment in which CI actually executes them.

Dependency ownership inspection and relinking also remain dependency-free Node
entries: the compiler may be unavailable until those links are repaired. They
are covered by the bootstrap JS type check. Their plain-Node observer verifies
the no-compiler recovery path; the exception inventory records all three paths.
