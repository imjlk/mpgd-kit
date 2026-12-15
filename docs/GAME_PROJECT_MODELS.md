# Game Project Models

`mpgd-kit` supports the same target contracts from different repository
layouts. Choose the model based on project ownership, not on the target being
built. The public kit does not require an organization-specific package scope
or workspace name.

## Choose a Model

| Model | Use it when | Public command entrypoint | Product owner |
| --- | --- | --- | --- |
| Single-game repository | One repository releases one game | `pnpm exec mpgd ...` from the game root | The game repository |
| Multi-game workspace | One repository releases several games and may share private packages or services | `pnpm exec mpgd ... --targets-file games/<game>/mpgd.targets.json`, optionally behind thin workspace wrappers | Each `games/<game>` project |
| Kit contributor checkout | You are changing the CLI, packages, adapters, templates, or target builders | Repository scripts and `examples/phaser-starter` | `mpgd-kit` maintainers |

These models share a boundary: `mpgd-kit` supplies reusable CLI, adapter,
configuration, build, smoke, and evidence contracts. A game owns its identity,
content, target wrappers, production credentials, console records, and release
decision.

## Single-Game Repository

A generated game is self-contained:

```text
my-game/
  apps/
    target-ait/
    target-devvit/
    target-cloudflare-pages/  # when selected
  src/
  agent/
  artifacts/
  mpgd.game.json
  mpgd.targets.json
  mpgd.target-config.json     # optional additive policy
  package.json
```

Create and validate it from outside the kit checkout:

```sh
pnpm create @mpgd/game my-game
cd my-game
pnpm install
pnpm check
pnpm build

pnpm exec mpgd target build-all \
  --targets-file ./mpgd.targets.json \
  --targets web,ait,reddit \
  --profile staging \
  --ait-variant wrapper \
  --kit-path ../mpgd-kit
pnpm exec mpgd target smoke-all \
  --targets-file ./mpgd.targets.json \
  --targets web,ait,reddit \
  --kit-path ../mpgd-kit
```

The game root is the authority for target paths and generated evidence. Use a
clean released kit checkout for production artifacts, and record both the game
revision and kit revision in release provenance. A downstream build refuses a
missing or non-commit game revision instead of copying the kit revision or
writing `uncommitted`. An in-repo kit build, where this repository is the game,
records the kit revision under that name.

<!-- @link ../packages/release-manifest/src/index.ts#assertReleaseManifest Requires gitSha to be a lowercase 40-character SHA and digest fields to be lowercase 64-character SHA-256. -->
<!-- @link ../tools/target/generate-release-manifest.ts#resolveReleaseProvenance Downstream builds fail closed when the game SHA is missing; only an in-repo kit build records the kit revision. -->

## Multi-Game Workspace

A workspace adds discovery, shared private code, and release coordination
without changing the kit's target contract:

```text
game-workspace/
  apps/                 # deployable shared or game-owned services
  games/
    puzzle-one/
      apps/target-*/
      artifacts/
      src/
      mpgd.game.json
      mpgd.targets.json
    puzzle-two/
      ...
  packages/             # optional workspace-private shared packages
  tools/                # optional thin dispatch and acceptance wrappers
  package.json
```

Call the public CLI with the selected game's target file:

```sh
pnpm exec mpgd target build-all \
  --targets-file ./games/puzzle-one/mpgd.targets.json \
  --targets web,ait,reddit \
  --profile staging \
  --ait-variant wrapper \
  --kit-path ../mpgd-kit
pnpm exec mpgd target smoke-all \
  --targets-file ./games/puzzle-one/mpgd.targets.json \
  --targets web,ait,reddit \
  --kit-path ../mpgd-kit
```

A workspace may expose shorter commands such as:

```text
game:check <game>
game:accept <game>
target:build <game> <target> <profile>
target:build-all <game> --targets <targets>
target:smoke <game> <target>
target:smoke-all <game> --targets <targets>
```

Those commands are workspace conveniences. They should resolve the game,
expand the configured kit path, and delegate to the public CLI or kit target
builder. They must not introduce a second target schema, silently replace
game-owned configuration, or omit the game and kit revisions from provenance.

Shared code does not imply shared product identity. Each game continues to own:

- `mpgd.game.json`, `mpgd.targets.json`, and additive runtime policy;
- Apps in Toss, Devvit, native, web, and store wrapper directories;
- product IDs, placement IDs, package identities, app records, and signing;
- release artifacts, target smoke evidence, and deployment history;
- game-specific server verification and authoritative grant policy.

## Workspace games and kit dependency links

A `--workspace` game lists `../mpgd-kit/packages/*` (and the adapter, plugin
and backend globs) in its own `pnpm-workspace.yaml`. Running `pnpm install` in
the game therefore re-links each kit package's `node_modules` into the game's
store, for example
`mpgd-kit/adapters/devvit/node_modules/@devvit/web -> ../nem-demo/node_modules/...`.
The last game installed owns those links.

- Builds started from that game work. Kit lint is scoped to files inside the
  kit checkout (`lint.source.config.ts`), so dependencies that ship raw `.ts`
  sources from `../<game>/node_modules` are no longer linted and no longer
  fail `build:devvit` or `build:ait`.
- `build:target` prints a warning when the links belong to a different install
  than the game being built, or are broken because that game moved.
- With pnpm 11's global virtual store, shared package links can point outside
  the workspace. The check reads the selected installation's pnpm metadata,
  verifies that the importer belongs to that workspace, and matches the package
  name and the configured store's `links` directory. Missing or unreadable
  metadata leaves the ordinary local ownership check in effect.
- Before kit-only work, or after switching games, restore kit-owned links from
  the kit root with `pnpm workspace:relink`. `pnpm install --force` alone is not
  enough: it reports "Already up to date" and keeps the game's links.
  `pnpm workspace:check-links` exits non-zero while foreign links remain.
  Relinking first verifies the frozen root install without lifecycle scripts;
  if a nested independent game makes the root lockfile stale, it exits before
  removing any dependency link folders. Resolve the reported workspace/lockfile
  mismatch before retrying. Independent installs in `apps/` and `examples/`
  are not removed. To return shared packages to a game workspace, run
  `pnpm workspace:relink --owner /path/to/game` from the Kit root. It finds the
  nearest workspace, checks its frozen install, removes only shared Kit package
  link folders listed by that workspace, and reinstalls from that owner.

## Devvit output file names

The Devvit client build writes unhashed `[name].js` files, and Vite writes the
bundle over any `public/` file of the same name without a warning.
`build:target reddit` now fails with a list of the conflicting paths when a
file from the configured Vite `publicDir` conflicts with a bundle file, or when
two output files differ only by letter case. Bundle names and the resolved Vite
public directory are checked before bundle files are written, including on
Windows and macOS. Rename the public file or the
entry and rebuild.

## Upgrade Published Kit Dependencies

Run the public CLI from the owning game or workspace. Planning is read-only;
it uses each declared public Kit package's npm latest tag and does not infer
one common version number from the CLI:

    pnpm exec mpgd kit upgrade --game ./games/puzzle-one
    pnpm exec mpgd kit upgrade --game ./games/puzzle-one --json
    pnpm exec mpgd kit upgrade --game ./games/puzzle-one --apply

If the target config has another game-owned filename, pass
--targets-file <filename> relative to that game directory. The plan does
not read or rewrite game-owned target files outside the owning game directory;
readiness hints also consult the CLI's published built-in target policy.

The plan covers the game manifest and wrappers or shells referenced by
mpgd.targets.json. It skips Kit-owned external shells and non-SemVer local
dependencies, reports unsupported SemVer ranges and incompatible declared peers,
and lists every pnpm lockfile that the apply step will refresh. Apply refuses a
blocked or stale plan and restores the original manifests and lockfiles if a
lockfile update fails.

The plan also reports non-blocking target advisories for missing product or ad
placement platform IDs when a configured built-in target enables those features.
These read-only hints use the current CLI policy and default game-owned catalog
and placement files. Custom target policies and custom catalog paths are marked
not assessed; use target validation after applying the upgrade. An unassessed
target is not claimed ready. Advisories never edit IDs or prevent dependency
updates.

The plan also reports game advisories: what the current CLI checks or offers
that this game may not be ready for. Each has a `kind`, a `message`, and the
game-relative `file` when it is about one file (`gameAdvisories` in `--json`).
Like target advisories they are read-only and never block an upgrade.

| Kind | Meaning | What to do |
| --- | --- | --- |
| `sdk-import` | A file under `src` imports a platform SDK; `mpgd game accept` fails on it. | Move the call behind `PlatformGateway`, or pass `--skip-sdk-imports` if the import is intended. |
| `lint-optional` | `lint`, `format` and `fix` apply no rules, because the game does not declare `@ttsc/lint`. | Nothing, or `mpgd game lint init <game>` to turn lint on. |
| `lint-version` | `@ttsc/lint` and `ttsc` have different versions. | `mpgd kit migrate-tools` aligns an older `@ttsc` package. |
| `lint-config` | `@ttsc/lint` is declared and `lint.config.ts` is missing. | `mpgd game lint init <game>` writes a starter config. |
| `agent-text` | `AGENTS.md` or the `use-mpgd-kit` skill has a statement from an earlier template that does not hold in a generated game. | Compare it with the same file under `templates/` in the installed `@mpgd/cli` and edit the game's copy. |

## Migrate A Game After A Kit Upgrade

A Kit release reaches an existing game in three ways, and each has its own
step. Run them per game; a workspace with several games repeats the commands
with each `--game` directory.

1. Versions. `mpgd kit upgrade --game <game>` plans the published Kit package
   versions, and `--apply` writes them. Read the blockers, the target
   advisories and the game advisories before applying.
2. Generated tool files. `mpgd kit migrate-tools --game <game>` plans the
   scripts, the acceptance runner, the tools project and the `ttsc` and
   `@ttsc/*` pins that the current template uses, and `--apply` writes them. It
   stops on a file the game has customized instead of overwriting it.
3. Game-owned files. The CLI does not rewrite game source, `lint.config.ts`, or
   the agent instructions (`AGENTS.md`, `.agents/skills`). The game advisories
   name what to look at; the table above says what each one needs.

Then run `pnpm check`, `pnpm build` and `pnpm accept` in the game.

A check that ships inside the CLI, such as the platform SDK import scan in
`mpgd game accept`, applies to a game as soon as step 1 raises its `@mpgd/cli`
version, with no change to the game. A tool the game has to install, such as
`@ttsc/lint`, stays off until the game runs its `init` command. Text in a
game-owned file changes only when someone edits that game.

Without a Git boundary, lockfile discovery stays inside the game directory
instead of adopting an unrelated ancestor's lockfile.
Existing workspace-root package dependencies are not rewritten on behalf of
other games. The command does not install packages, commit, allocate versions,
change platform SDKs, or deploy.

After applying, install with the updated frozen lockfiles and select a clean
released Kit checkout matching the CLI version resolved in the refreshed
lockfile. Then run the relevant game checks, target build/smoke, and release
dry-run. A peer range warning still requires inspection of the resolved version;
the command does not claim that registry metadata alone certifies a native target.

## Kit Contributor Checkout

The kit repository has two internal representations that downstream users
should not copy directly:

- `packages/cli/templates/phaser-game` is the source consumed by the game
  initializer.
- `examples/phaser-starter` is the checked-in reference fixture used to test
  starter and target behavior while changing the kit.

Use `--workspace` only when generating a temporary game inside the kit
workspace:

```sh
pnpm install
pnpm mpgd game create examples/my-game --title "My Game" --workspace --kit-path .
pnpm --dir examples/my-game install --filter . --filter ./apps/target-devvit
pnpm --dir examples/my-game exec mpgd game accept . \
  --targets default \
  --profile staging \
  --kit-path ../..
```

For the permanent reference fixture, use repository-maintainer commands:

```sh
pnpm dev:game
pnpm --dir examples/phaser-starter check
pnpm --dir examples/phaser-starter build
pnpm graph:starter
```

These are kit regression commands, not the recommended entrypoint for releasing
a downstream game.

## Build Is Not Deployment

Target build and smoke commands produce and validate artifacts. They do not
create external app records, activate a release, or submit a store review.

| Target | Kit responsibility | Game or workspace responsibility |
| --- | --- | --- |
| Web or Cloudflare Pages | Build the web/PWA artifact, effective config, and evidence | Own the Pages project or other host, deploy the exact artifact, and run production-origin smoke tests |
| Apps in Toss | Build and validate the game-owned wrapper and `.ait` artifact | Own the console app, credentials, metadata, promotion and product records, upload, and review submission |
| Reddit Devvit | Build and validate the game-owned Devvit wrapper | Own the Reddit app name, upload, playtest, publish, and App Directory lifecycle |
| Microsoft Store | Build the PWA target and provide preflight, package-generation, and acceptance commands | Host the exact PWA, own Partner Center identity and listing data, run Windows acceptance, and submit packages |
| Android and iOS | Build through the configured game-owned shell and record target evidence | Own bundle or package identity, signing, store metadata, upload, review, and rollout |

Keep external mutations behind explicit game-owned scripts. A workspace may
coordinate those scripts, but a generic `build-all` must remain safe to run
without publishing, promoting, or submitting anything.

## Production Checklist

Regardless of repository model:

1. Select a clean game revision and a clean released kit revision.
2. Validate game metadata and effective target configuration.
3. Build one target or a shared-identity target matrix.
4. Run target smoke and game-owned gameplay acceptance.
5. Preserve artifact hashes and game/kit provenance.
6. Deploy the unchanged reviewed artifact with a target-owned command.
7. Smoke the immutable deployment and stable production entrypoint.
8. Submit or promote only after the external checks pass.
9. Record the external deployment, review, and rollback evidence with the game.

See the target-specific runbooks for platform requirements. Repository layout
changes command routing and ownership organization; it does not weaken any
target's release gates.

Generated Devvit wrappers register the shared `devvitOutputCollisionPlugin` in
their Vite config. Workspace-generated wrappers and the checked-in Lite starter
import Kit TypeScript source, so a fresh checkout needs no prebuilt CLI output.
Standalone games use `@mpgd/cli/devvit` from the published package. Keep that
registration when customizing the wrapper: Devvit playtests invoke the staging
watch script directly and must check output collisions like production builds.
