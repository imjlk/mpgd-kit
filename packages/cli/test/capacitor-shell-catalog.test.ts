import assert from 'node:assert/strict';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { installCapacitorShellStandalone } from '../src/capacitor-shell-starter.js';
import { readWorkspaceYaml } from '../src/pnpm-workspace-manifest.js';
import {
  catalogNameOf,
  catalogReferences,
  isShellCatalogWorkspaceFile,
  readWorkspaceCatalogs,
  resolveShellCatalog,
  shellCatalogFileMarker,
  shellCatalogWorkspaceContent,
  withCatalogVersions,
} from '../src/shell-catalog.js';

// The shell's own install with `catalog:` dependencies: the CLI resolves them
// from the workspace file that installs the game, passes the entries the
// shell uses in a temporary workspace file of the shell's own, and reports
// any it cannot resolve before pnpm runs.

const exclude = '--config.minimum-release-age-exclude=';
const catalogInstall = 'pnpm --dir apps/mobile-capacitor install --ignore-scripts --no-frozen-lockfile '
  + '--config.enable-global-virtual-store=false --config.package-import-method=clone-or-copy';
const plainInstall = 'pnpm --dir apps/mobile-capacitor install --ignore-workspace --ignore-scripts '
  + '--no-frozen-lockfile --config.enable-global-virtual-store=false '
  + '--config.package-import-method=clone-or-copy';

// The catalog protocol as pnpm parses it, in every dependency field.
{
  assert.equal(catalogNameOf('catalog:'), 'default');
  assert.equal(catalogNameOf('catalog:default'), 'default');
  assert.equal(catalogNameOf('catalog: tools '), 'tools');
  assert.equal(catalogNameOf('^1.0.0'), undefined);
  assert.equal(catalogNameOf('npm:catalog@1'), undefined);
  assert.deepEqual(
    catalogReferences({
      dependencies: { a: 'catalog:', b: '1.0.0', c: 7 },
      devDependencies: { typescript: 'catalog:' },
      optionalDependencies: { d: 'catalog:tools' },
      peerDependencies: { e: 'catalog:default' },
      overrides: { f: 'catalog:' },
    }),
    [
      { field: 'dependencies', name: 'a', specifier: 'catalog:', catalog: 'default' },
      { field: 'devDependencies', name: 'typescript', specifier: 'catalog:', catalog: 'default' },
      { field: 'optionalDependencies', name: 'd', specifier: 'catalog:tools', catalog: 'tools' },
      { field: 'peerDependencies', name: 'e', specifier: 'catalog:default', catalog: 'default' },
    ],
  );
  assert.deepEqual(catalogReferences(undefined), []);
  assert.deepEqual(catalogReferences({ dependencies: ['catalog:'] }), []);
}

// The catalogs of a workspace file: `catalog` is the default catalog, and
// `catalogs.default` another way to write it; both at once is pnpm's error.
{
  const names = (content: string): unknown => {
    const catalogs = readWorkspaceCatalogs(content);
    return {
      catalogs: Object.fromEntries(
        [...catalogs.catalogs].map(([name, reading]) => [name, reading.state]),
      ),
      namedUnknown: catalogs.namedUnknown !== undefined,
      defaultTwice: catalogs.defaultTwice,
    };
  };
  assert.deepEqual(names('packages: []\n'), {
    catalogs: {},
    namedUnknown: false,
    defaultTwice: false,
  });
  assert.deepEqual(names('catalog:\n  a: 1.0.0\ncatalogs:\n  tools:\n    b: 2.0.0\n  empty:\n'), {
    catalogs: { default: 'set', tools: 'set' },
    namedUnknown: false,
    defaultTwice: false,
  });
  assert.deepEqual(names('catalogs:\n  default: { a: 1.0.0 }\n'), {
    catalogs: { default: 'set' },
    namedUnknown: false,
    defaultTwice: false,
  });
  assert.deepEqual(names('catalog:\n  a: 1.0.0\ncatalogs:\n  default:\n    a: 2.0.0\n'), {
    catalogs: { default: 'set' },
    namedUnknown: false,
    defaultTwice: true,
  });
  assert.deepEqual(names('catalog: *shared\ncatalogs: [tools]\n'), {
    catalogs: { default: 'unknown' },
    namedUnknown: true,
    defaultTwice: false,
  });
  // The `entries` form of later pnpm releases is not read as a catalog.
  assert.deepEqual(names('catalog:\n  entries:\n    a: 1.0.0\n  mode: strict\n'), {
    catalogs: { default: 'unknown' },
    namedUnknown: false,
    defaultTwice: false,
  });
}

const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'mpgd-shell-catalog-')));
try {
  // A game inside a workspace whose pnpm-workspace.yaml holds the catalogs.
  const workspace = path.join(root, 'workspace');
  const game = path.join(workspace, 'games/puzzle');
  const shell = path.join(game, 'apps/mobile-capacitor');
  const shellWorkspaceFile = path.join(shell, 'pnpm-workspace.yaml');
  const workspaceFile = path.join(workspace, 'pnpm-workspace.yaml');
  mkdirSync(shell, { recursive: true });
  const writeShell = (manifest: Record<string, unknown>): void => {
    writeFileSync(
      path.join(shell, 'package.json'),
      `${JSON.stringify({ name: 'shell', private: true, ...manifest })}\n`,
    );
  };
  const catalogs = [
    'packages:',
    "  - 'games/*'",
    'catalog:',
    "  typescript: '7.0.2'",
    '  "@capacitor/cli": 9.1.1 # the shell pins it too',
    'catalogs:',
    '  legacy:',
    '    is-odd: ^3.0.1',
    'minimumReleaseAgeExclude:',
    "  - '@mpgd/bridge@0.20.5'",
    '',
  ].join('\n');
  writeFileSync(workspaceFile, catalogs);
  writeShell({
    dependencies: { 'is-odd': 'catalog:legacy', '@capacitor/core': '9.1.1' },
    devDependencies: { '@capacitor/cli': 'catalog:', typescript: 'catalog:' },
  });
  const manifest = JSON.parse(readFileSync(path.join(shell, 'package.json'), 'utf8')) as unknown;

  // Every reference resolves; the temporary file holds those entries and nothing else.
  const resolution = resolveShellCatalog(manifest, workspaceFile);
  assert.deepEqual(resolution.problems, []);
  assert.deepEqual(
    Object.fromEntries(
      [...resolution.resolved].map(([name, entries]) => [name, Object.fromEntries(entries)]),
    ),
    { legacy: { 'is-odd': '^3.0.1' }, default: { '@capacitor/cli': '9.1.1', typescript: '7.0.2' } },
  );
  assert.deepEqual(
    withCatalogVersions(
      { 'is-odd': 'catalog:legacy', typescript: 'catalog:', other: '1.0.0' },
      resolution,
    ),
    { 'is-odd': '^3.0.1', typescript: '7.0.2', other: '1.0.0' },
  );
  const content = shellCatalogWorkspaceContent(resolution, shell);
  assert.equal(
    content,
    [
      shellCatalogFileMarker,
      '# It holds the catalog entries the shell uses from "../../../../pnpm-workspace.yaml". Do not commit it.',
      'catalog:',
      '  "@capacitor/cli": "9.1.1"',
      '  "typescript": "7.0.2"',
      'catalogs:',
      '  "legacy":',
      '    "is-odd": "^3.0.1"',
      '',
    ].join('\n'),
  );
  assert.ok(isShellCatalogWorkspaceFile(content));
  assert.ok(isShellCatalogWorkspaceFile(`\uFEFF${content.replaceAll('\n', '\r\n')}`));
  assert.ok(!isShellCatalogWorkspaceFile(`# reviewed\n${content}`));
  // The file reads back as the same catalogs.
  const written = readWorkspaceCatalogs(content);
  assert.equal(written.catalogs.size, 2);
  assert.deepEqual(readWorkspaceCatalogs(content).defaultTwice, false);

  // Each entry that cannot be resolved is named with its catalog and the reason.
  const problemsFor = (workspace: string, shellManifest: unknown): readonly string[] => {
    writeFileSync(workspaceFile, workspace);
    return resolveShellCatalog(shellManifest, workspaceFile).problems;
  };
  const devTypescript = { devDependencies: { typescript: 'catalog:' } };
  const legacyOdd = { dependencies: { 'is-odd': 'catalog:legacy' } };
  const cases: readonly [string, unknown, RegExp][] = [
    ['packages: []\n', devTypescript, /^typescript \("catalog:" in devDependencies\): .+ defines no default catalog$/u],
    ['catalog:\n  vite: 8.4.4\n', devTypescript, /the default catalog in .+ has no entry for typescript$/u],
    ['catalog:\n  is-odd: 1.0.0\n', legacyOdd, /defines no catalog named "legacy"$/u],
    ['catalogs:\n  legacy:\n    vite: 8.4.4\n', legacyOdd, /the catalog "legacy" in .+ has no entry for is-odd$/u],
    ['catalog: *shared\n', devTypescript, /the default catalog in .+ is written in a form this tool does not read \(an anchor, an alias or a tag\)$/u],
    ['catalogs: !!map {}\n', legacyOdd, /writes catalogs in a form this tool does not read/u],
    ['catalog:\n  typescript: 7\n', devTypescript, /is written as 7, which YAML does not read as a version string; quote it$/u],
    ['catalog:\n  typescript:\n', devTypescript, /is written as nothing/u],
    ["catalog:\n  typescript: ''\n", devTypescript, /is empty or holds a control character$/u],
    ['catalog:\n  typescript: "catalog:tools"\n', devTypescript, /ERR_PNPM_CATALOG_ENTRY_INVALID_RECURSIVE_DEFINITION/u],
    ["catalog:\n  typescript: 'workspace:*'\n", devTypescript, /is "workspace:\*", a location in the game's workspace/u],
    ['catalog:\n  typescript: file:../ts\n', devTypescript, /a location in the game's workspace/u],
    ['catalog:\n  typescript: link:../ts\n', devTypescript, /a location in the game's workspace/u],
    ['catalog:\n  typescript: ../ts.tgz\n', devTypescript, /a location in the game's workspace/u],
    [
      'catalog:\n  typescript: 7.0.2\ncatalogs:\n  default:\n    typescript: 7.0.2\n',
      devTypescript,
      /defines the default catalog twice.+ERR_PNPM_INVALID_CATALOGS_CONFIGURATION/u,
    ],
    // A top-level line the reader cannot follow may hold the catalog.
    ['? complex\n: key\n', devTypescript, /is written in a form this tool does not read/u],
  ];
  for (const [workspaceContent, shellManifest, expected] of cases) {
    const problems = problemsFor(workspaceContent, shellManifest);
    assert.equal(problems.length, 1, workspaceContent);
    assert.match(problems[0] ?? '', expected, workspaceContent);
  }
  // A tilde range is a version, not a home-relative path.
  assert.deepEqual(problemsFor('catalog:\n  typescript: ~7.0.2\n', devTypescript), []);
  // No workspace file, or one that cannot be read.
  assert.match(
    resolveShellCatalog(devTypescript, undefined).problems[0] ?? '',
    /no pnpm-workspace\.yaml governs this game, so no catalog defines it$/u,
  );
  assert.match(
    resolveShellCatalog(devTypescript, path.join(root, 'missing.yaml')).problems[0] ?? '',
    /missing\.yaml could not be read \(.*ENOENT/u,
  );
  // A shell without catalog references needs no workspace file at all.
  assert.deepEqual(resolveShellCatalog({ dependencies: { a: '1.0.0' } }, undefined).problems, []);
  writeFileSync(workspaceFile, catalogs);

  const notices: string[] = [];
  const originalWarn = console.warn;
  console.warn = (...values: unknown[]): void => {
    notices.push(values.map(String).join(' '));
  };
  try {
    // The install: no --ignore-workspace, the workspace kept on the shell, the
    // kit release-age entries as flags, and the file gone afterwards.
    const commands: string[] = [];
    let seen: string | undefined;
    installCapacitorShellStandalone(game, {
      run(command, args, cwd, options) {
        assert.equal(cwd, game);
        commands.push(`${command} ${args.join(' ')}`);
        assert.deepEqual(options?.env, {
          PNPM_CONFIG_WORKSPACE_DIR: shell,
          pnpm_config_workspace_dir: shell,
          NPM_CONFIG_WORKSPACE_DIR: shell,
          npm_config_workspace_dir: shell,
        });
        seen = readFileSync(shellWorkspaceFile, 'utf8');
      },
    });
    assert.deepEqual(commands, [`${catalogInstall} ${exclude}@mpgd/bridge@0.20.5`]);
    assert.equal(seen, content);
    assert.equal(existsSync(shellWorkspaceFile), false);
    assert.deepEqual(notices, []);

    // pnpm records versions it took early in that file, which goes with the
    // rest; the notice lists them and any other key pnpm wrote.
    installCapacitorShellStandalone(game, {
      run() {
        writeFileSync(
          shellWorkspaceFile,
          `${readFileSync(shellWorkspaceFile, 'utf8')}minimumReleaseAgeExclude:\n  - is-odd@3.0.1\n`
            + "  - '@capacitor/cli@9.1.1'\nallowBuilds:\n  esbuild: true\n",
        );
      },
    });
    assert.equal(existsSync(shellWorkspaceFile), false);
    assert.equal(notices.length, 1);
    assert.match(
      notices[0] ?? '',
      /^\[mpgd\] pnpm recorded versions newer than its release-age window/u,
    );
    assert.match(notices[0] ?? '', /\(is-odd@3\.0\.1, @capacitor\/cli@9\.1\.1\)/u);
    assert.match(
      notices[0] ?? '',
      /pnpm also wrote allowBuilds to that file, which was removed with it\./u,
    );
    notices.length = 0;

    // A failed install keeps pnpm's error and the release-age hint, and
    // still removes the file.
    const failure = new Error('pnpm install failed. The shell files remain for a safe retry.');
    assert.throws(
      () =>
        installCapacitorShellStandalone(game, {
          run() {
            throw failure;
          },
        }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.equal(error.cause, failure);
        assert.ok(error.message.startsWith(`${failure.message} If pnpm reported `));
        assert.ok(error.message.includes(`(1 from ${workspaceFile} applied)`));
        return true;
      },
    );
    assert.equal(existsSync(shellWorkspaceFile), false);
    assert.deepEqual(notices, []);

    // A file replaced during the install is not the CLI's any more: it stays.
    installCapacitorShellStandalone(game, {
      run() {
        writeFileSync(shellWorkspaceFile, 'packages: []\n');
      },
    });
    assert.equal(readFileSync(shellWorkspaceFile, 'utf8'), 'packages: []\n');
    assert.equal(notices.length, 1);
    assert.match(notices[0] ?? '', /was replaced during it and is left in place/u);
    notices.length = 0;

    // A workspace file the shell already has is never written over: the
    // install stops before pnpm runs, and names the way out.
    for (const existing of ['packages: []\n', `# reviewed\n${content}`]) {
      writeFileSync(shellWorkspaceFile, existing);
      let ran = false;
      assert.throws(
        () =>
          installCapacitorShellStandalone(game, {
            run() {
              ran = true;
            },
          }),
        /apps\/mobile-capacitor\/pnpm-workspace\.yaml exists and was not written by mpgd\. The shell names catalog entries \(is-odd, @capacitor\/cli, typescript\)/u,
      );
      assert.equal(ran, false);
      assert.equal(readFileSync(shellWorkspaceFile, 'utf8'), existing);
    }
    rmSync(shellWorkspaceFile);
    // So is a link there, even a dangling one.
    symlinkSync(path.join(root, 'missing-target.yaml'), shellWorkspaceFile);
    assert.throws(
      () => installCapacitorShellStandalone(game, { run: () => undefined }),
      /exists and was not written by mpgd/u,
    );
    assert.equal(lstatSync(shellWorkspaceFile).isSymbolicLink(), true);
    rmSync(shellWorkspaceFile);
    assert.deepEqual(notices, []);

    // A file an interrupted install left behind is the CLI's: it is removed
    // and reported, and the install goes on.
    writeFileSync(shellWorkspaceFile, `${content}minimumReleaseAgeExclude:\n  - is-odd@3.0.1\n`);
    commands.length = 0;
    installCapacitorShellStandalone(game, {
      run(command, args) {
        commands.push(`${command} ${args.join(' ')}`);
        assert.equal(readFileSync(shellWorkspaceFile, 'utf8'), content);
      },
    });
    assert.equal(commands.length, 1);
    assert.equal(existsSync(shellWorkspaceFile), false);
    assert.equal(notices.length, 1);
    assert.match(
      notices[0] ?? '',
      /^\[mpgd\] Removed apps\/mobile-capacitor\/pnpm-workspace\.yaml, which an interrupted mpgd shell install left behind\./u,
    );
    assert.match(notices[0] ?? '', /\(is-odd@3\.0\.1\)/u);
    notices.length = 0;
    // Also before an install that names no catalog entries.
    writeFileSync(shellWorkspaceFile, content);
    writeShell({ dependencies: { '@capacitor/core': '9.1.1' } });
    commands.length = 0;
    installCapacitorShellStandalone(game, {
      run(command, args) {
        commands.push(`${command} ${args.join(' ')}`);
      },
    });
    assert.deepEqual(commands, [`${plainInstall} ${exclude}@mpgd/bridge@0.20.5`]);
    assert.equal(existsSync(shellWorkspaceFile), false);
    assert.equal(notices.length, 1);
    notices.length = 0;

    // An entry that cannot be resolved stops the install before pnpm runs,
    // and nothing is written into the shell.
    writeShell({ devDependencies: { typescript: 'catalog:', vite: 'catalog:tools' } });
    assert.throws(
      () =>
        installCapacitorShellStandalone(game, {
          run() {
            assert.fail('pnpm must not run');
          },
        }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(
          error.message,
          /^The shell's own install cannot resolve its catalog dependencies: vite \("catalog:tools" in devDependencies\): .+ defines no catalog named "tools"\. /u,
        );
        assert.match(
          error.message,
          /or pin an exact version in apps\/mobile-capacitor\/package\.json, and rerun\.$/u,
        );
        return true;
      },
    );
    assert.equal(existsSync(shellWorkspaceFile), false);

    // Without a workspace file above the game, nothing defines a catalog.
    rmSync(workspaceFile);
    writeShell({ devDependencies: { typescript: 'catalog:' } });
    assert.throws(
      () => installCapacitorShellStandalone(game, { run: () => assert.fail('pnpm must not run') }),
      /no pnpm-workspace\.yaml governs this game/u,
    );
    // A game's own workspace file wins over one further up.
    writeFileSync(workspaceFile, catalogs);
    writeFileSync(path.join(game, 'pnpm-workspace.yaml'), "catalog:\n  typescript: '7.0.3'\n");
    installCapacitorShellStandalone(game, {
      run() {
        const document = readWorkspaceYaml(readFileSync(shellWorkspaceFile, 'utf8'));
        const catalog = document.entries.get('catalog');
        assert.equal(catalog?.kind, 'mapping');
        const typescript = catalog?.kind === 'mapping'
          ? catalog.entries.get('typescript')
          : undefined;
        assert.deepEqual(typescript, { kind: 'scalar', value: '7.0.3', string: true });
      },
    });
    assert.equal(existsSync(shellWorkspaceFile), false);
    assert.deepEqual(notices, []);
  } finally {
    console.warn = originalWarn;
  }

  console.info('Capacitor shell catalog install passed.');
} finally {
  rmSync(root, { recursive: true, force: true });
}
