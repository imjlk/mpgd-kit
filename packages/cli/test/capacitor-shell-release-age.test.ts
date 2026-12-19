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
import {
  findPnpmWorkspaceFile,
  inspectMinimumReleaseAgeExclude,
  kitReleaseAgeExclusions,
  readMinimumReleaseAgeExclude,
  readShellReleaseAgeExclusions,
  shellReleaseAgeFailureHint,
} from '../src/shell-release-age.js';

// The shell's standalone install on the day of a kit release: the game's
// release-age exclusions for kit packages go along, and nothing else does.

const shellInstall = 'pnpm --dir apps/mobile-capacitor install --ignore-workspace --ignore-scripts '
  + '--no-frozen-lockfile --config.enable-global-virtual-store=false '
  + '--config.package-import-method=clone-or-copy';
const exclude = '--config.minimum-release-age-exclude=';

// The list as pnpm writes it, and as a game writes it by hand.
{
  assert.deepEqual(readMinimumReleaseAgeExclude(''), []);
  assert.deepEqual(readMinimumReleaseAgeExclude('packages:\n  - apps/*\n'), []);
  assert.deepEqual(
    readMinimumReleaseAgeExclude([
      'packages:',
      "  - 'apps/*'",
      'minimumReleaseAgeExclude:',
      '  # trusted first-party packages',
      "  - '@mpgd/platform'",
      '  - "@mpgd/bridge@0.20.5"',
      '',
      "  - '@mpgd/capacitor-play-billing@0.7.4 || 0.7.5' # two releases",
      '  - left-pad # plain scalar',
      'allowBuilds:',
      '  esbuild: true',
      '',
    ].join('\n')),
    [
      '@mpgd/platform',
      '@mpgd/bridge@0.20.5',
      '@mpgd/capacitor-play-billing@0.7.4 || 0.7.5',
      'left-pad',
    ],
  );
  // A sequence at the key's own indentation, CRLF line endings, and a BOM.
  assert.deepEqual(
    readMinimumReleaseAgeExclude(
      "\uFEFFminimumReleaseAgeExclude:\r\n- '@mpgd/*'\r\n- other\r\nnext: 1\r\n",
    ),
    ['@mpgd/*', 'other'],
  );
  // A flow sequence on the key's line.
  assert.deepEqual(
    readMinimumReleaseAgeExclude(
      'minimumReleaseAgeExclude: [\'@mpgd/platform\', "left-pad", plain] # reviewed\n',
    ),
    ['@mpgd/platform', 'left-pad', 'plain'],
  );
  assert.deepEqual(readMinimumReleaseAgeExclude('minimumReleaseAgeExclude: []\n'), []);
  // Only the top-level key counts, and a form the reader does not know yields nothing.
  assert.deepEqual(
    readMinimumReleaseAgeExclude("settings:\n  minimumReleaseAgeExclude:\n    - '@mpgd/platform'\n"),
    [],
  );
  assert.deepEqual(readMinimumReleaseAgeExclude('minimumReleaseAgeExclude: *trusted\n'), []);
  assert.deepEqual(readMinimumReleaseAgeExclude('minimumReleaseAgeExclude:\nnext: 1\n'), []);
}

// A flow sequence is read item by item, not split as text.
{
  const flow = (list: string): unknown => inspectMinimumReleaseAgeExclude(
    `minimumReleaseAgeExclude: ${list}\n`,
  );
  const set = (entries: readonly string[]): unknown => ({ state: 'set', entries, unread: 0 });
  // The list ends at its own bracket: one inside the comment after it is not the end.
  assert.deepEqual(flow("['@mpgd/platform'] # reviewed [kit only]"), set(['@mpgd/platform']));
  assert.deepEqual(flow("['@mpgd/platform']   #]"), set(['@mpgd/platform']));
  // A comma or a bracket inside a quoted item belongs to the item. This one
  // names no kit package, so nothing of it is carried to the shell.
  assert.deepEqual(flow("['left-pad, @mpgd/*, right-pad']"), set(['left-pad, @mpgd/*, right-pad']));
  assert.deepEqual(
    kitReleaseAgeExclusions(
      readMinimumReleaseAgeExclude("minimumReleaseAgeExclude: ['left-pad, @mpgd/*, right-pad']\n"),
    ),
    [],
  );
  assert.deepEqual(
    flow(`["a]b", 'it''s, here', plain#not-a-comment]`),
    set(['a]b', "it's, here", 'plain#not-a-comment']),
  );
  // Over several lines, with comments and a trailing comma.
  assert.deepEqual(
    flow(
      '[\n  \'@mpgd/platform\', # first\n  # a whole-line comment\n  "@mpgd/bridge@0.20.5",\n]  # done',
    ),
    set(['@mpgd/platform', '@mpgd/bridge@0.20.5']),
  );
  assert.deepEqual(flow('[ ]'), set([]));
  assert.deepEqual(
    inspectMinimumReleaseAgeExclude(
      "packages:\r\n  - a\r\nminimumReleaseAgeExclude: ['@mpgd/platform']\r\nnext: 1\r\n",
    ),
    set(['@mpgd/platform']),
  );
  // Anything the reader does not follow is unknown, never a partial list.
  for (const list of [
    "['@mpgd/platform'",
    "['@mpgd/platform'] trailing",
    "['@mpgd/platform' '@mpgd/bridge']",
    "[, '@mpgd/platform']",
    "['@mpgd/platform',, '@mpgd/bridge']",
    "[['@mpgd/platform']]",
    "[{ name: '@mpgd/platform' }]",
    '["@mpgd\\/platform"]',
    "['@mpgd/platform\n']",
    '[*trusted]',
    '[key: value]',
    '*trusted',
    '!!seq []',
    "'@mpgd/platform'",
  ]) {
    assert.deepEqual(flow(list), { state: 'unknown' }, list);
    assert.deepEqual(readMinimumReleaseAgeExclude(`minimumReleaseAgeExclude: ${list}\n`), [], list);
  }
  assert.deepEqual(inspectMinimumReleaseAgeExclude('packages: []\n'), { state: 'unset' });
  // A block item the reader cannot read is counted, and the rest is kept.
  assert.deepEqual(
    inspectMinimumReleaseAgeExclude(
      'minimumReleaseAgeExclude:\n  - "@mpgd\\/platform"\n  - \'@mpgd/bridge\'\n',
    ),
    { state: 'set', entries: ['@mpgd/bridge'], unread: 1 },
  );
}

// Only entries for kit packages are carried, one package or exact version each.
{
  assert.deepEqual(
    kitReleaseAgeExclusions([
      '@mpgd/platform',
      ' @mpgd/bridge@0.20.5 ',
      '@mpgd/capacitor-play-billing@0.7.4 || 0.7.5',
      '@mpgd/capacitor-storekit@0.8.5||0.9.0-rc.1',
      '@mpgd/*',
      '@mpgd/adapter-*',
      '@mpgd/platform',
    ]),
    [
      '@mpgd/platform',
      '@mpgd/bridge@0.20.5',
      '@mpgd/capacitor-play-billing@0.7.4',
      '@mpgd/capacitor-play-billing@0.7.5',
      '@mpgd/capacitor-storekit@0.8.5',
      '@mpgd/capacitor-storekit@0.9.0-rc.1',
      '@mpgd/*',
      '@mpgd/adapter-*',
    ],
  );
  // Another scope, a pattern wider than the kit's scope, or an entry that is
  // not a package name with exact versions stays behind.
  for (const entry of [
    'left-pad',
    '@capacitor/core',
    '@capacitor/core@9.1.2',
    '@mpgdx/platform',
    '@mpgd',
    '@mpgd/',
    '@*/*',
    '*',
    '@mpgd*/platform',
    '@mpgd/Platform',
    '@mpgd/platform@^0.39.0',
    '@mpgd/platform@latest',
    '@mpgd/platform@0.39.0 || ',
    '@mpgd/*@0.39.0',
    '@mpgd/platform --config.minimum-release-age=0',
    '@mpgd/platform&calc',
    '@mpgd/platform@0.39.0 | cat',
  ]) {
    assert.deepEqual(kitReleaseAgeExclusions([entry]), [], `${entry} must not be carried`);
  }
  // Every carried entry is one shell word, also for cmd.exe.
  for (const entry of kitReleaseAgeExclusions([
    '@mpgd/platform@1.2.3-beta.1+build.5 || 2.0.0',
    '@mpgd/*',
  ])) {
    assert.match(entry, /^[A-Za-z0-9@/._*+-]+$/u);
  }
}

const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'mpgd-shell-release-age-')));
try {
  // A game inside a workspace: the nearest pnpm-workspace.yaml at or above the game governs it.
  const workspace = path.join(root, 'workspace');
  const game = path.join(workspace, 'games/puzzle');
  const shell = path.join(game, 'apps/mobile-capacitor');
  const shellWorkspaceFile = path.join(shell, 'pnpm-workspace.yaml');
  mkdirSync(shell, { recursive: true });
  const workspaceFile = path.join(workspace, 'pnpm-workspace.yaml');
  assert.equal(findPnpmWorkspaceFile(game), undefined);
  assert.deepEqual(readShellReleaseAgeExclusions(game), {
    workspaceFile: undefined,
    entries: [],
    flags: [],
    unread: false,
  });
  writeFileSync(workspaceFile, [
    'packages:',
    "  - 'games/*'",
    'minimumReleaseAgeExclude:',
    "  - '@devvit/web@0.15.7'",
    "  - '@mpgd/capacitor-game-services'",
    "  - '@mpgd/capacitor-play-billing@0.7.4 || 0.7.5'",
    '',
  ].join('\n'));
  assert.equal(findPnpmWorkspaceFile(game), workspaceFile);
  assert.equal(findPnpmWorkspaceFile(shell), workspaceFile);
  const carried = [
    `${exclude}@mpgd/capacitor-game-services`,
    `${exclude}@mpgd/capacitor-play-billing@0.7.4`,
    `${exclude}@mpgd/capacitor-play-billing@0.7.5`,
  ];
  assert.deepEqual(readShellReleaseAgeExclusions(game).flags, carried);

  const notices: string[] = [];
  const originalWarn = console.warn;
  console.warn = (...values: unknown[]): void => {
    notices.push(values.map(String).join(' '));
  };
  try {
    // The kit entries go on the install, and nothing is written or reported.
    const commands: string[] = [];
    installCapacitorShellStandalone(game, {
      run(command, args, cwd) {
        assert.equal(cwd, game);
        commands.push(`${command} ${args.join(' ')}`);
      },
    });
    assert.deepEqual(commands, [`${shellInstall} ${carried.join(' ')}`]);
    assert.deepEqual(notices, []);
    assert.equal(existsSync(shellWorkspaceFile), false);

    // The entries are read when the shell install starts, after the game's
    // own install, where pnpm may have added the kit versions it took early.
    writeFileSync(workspaceFile, "minimumReleaseAgeExclude:\n  - '@mpgd/platform@0.39.0'\n");
    commands.length = 0;
    installCapacitorShellStandalone(game, {
      run(command, args) {
        commands.push(`${command} ${args.join(' ')}`);
      },
    });
    assert.deepEqual(commands, [`${shellInstall} ${exclude}@mpgd/platform@0.39.0`]);

    // A game's own pnpm-workspace.yaml wins over one further up.
    const gameWorkspaceFile = path.join(game, 'pnpm-workspace.yaml');
    writeFileSync(gameWorkspaceFile, "packages:\n  - '.'\n  - 'apps/*'\n");
    commands.length = 0;
    installCapacitorShellStandalone(game, {
      run(command, args) {
        commands.push(`${command} ${args.join(' ')}`);
      },
    });
    assert.deepEqual(commands, [shellInstall], 'a workspace without the list carries nothing');
    rmSync(gameWorkspaceFile);

    // pnpm records the versions a fresh resolution takes early in a
    // pnpm-workspace.yaml of the shell. No shell install reads it, so it is
    // removed and its entries are reported.
    installCapacitorShellStandalone(game, {
      run() {
        writeFileSync(shellWorkspaceFile, [
          'minimumReleaseAgeExclude:',
          "  - '@capacitor/core@9.1.2'",
          "  - '@mpgd/bridge@0.20.5'",
          '',
        ].join('\n'));
      },
    });
    assert.equal(existsSync(shellWorkspaceFile), false);
    assert.equal(notices.length, 1);
    assert.match(
      notices[0] ?? '',
      /^\[mpgd\] Removed apps\/mobile-capacitor\/pnpm-workspace\.yaml/u,
    );
    assert.match(notices[0] ?? '', /\(@capacitor\/core@9\.1\.2, @mpgd\/bridge@0\.20\.5\)/u);
    assert.match(notices[0] ?? '', /ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION/u);
    assert.match(notices[0] ?? '', /minimumReleaseAgeExclude/u);
    notices.length = 0;

    // A failed install names the release-age cause and the fix, keeps pnpm's
    // error, and still leaves no workspace file behind.
    const failure = new Error('pnpm install failed. The shell files remain for a safe retry.');
    assert.throws(
      () =>
        installCapacitorShellStandalone(game, {
          run() {
            writeFileSync(shellWorkspaceFile, 'minimumReleaseAgeExclude: []\n');
            throw failure;
          },
        }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.equal(error.cause, failure);
        assert.ok(error.message.startsWith(`${failure.message} If pnpm reported `));
        assert.match(error.message, /ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION/u);
        assert.match(error.message, /ERR_PNPM_NO_MATURE_MATCHING_VERSION/u);
        assert.ok(error.message.includes(`(1 from ${workspaceFile} applied)`));
        assert.match(
          error.message,
          /add it to minimumReleaseAgeExclude in the pnpm-workspace\.yaml/u,
        );
        assert.match(error.message, /for any other package, rerun once that version is older/u);
        return true;
      },
    );
    assert.equal(existsSync(shellWorkspaceFile), false);
    assert.equal(notices.length, 1);
    notices.length = 0;

    // A new file with anything besides that list is not pnpm's record alone:
    // it stays, and the notice says so.
    const mixed = "# reviewed\nminimumReleaseAgeExclude:\n  - '@mpgd/bridge@0.20.5'\nallowBuilds:\n  esbuild: true\n";
    for (const content of [mixed, "packages:\n  - '.'\n", '']) {
      installCapacitorShellStandalone(game, {
        run() {
          writeFileSync(shellWorkspaceFile, content);
        },
      });
      assert.equal(readFileSync(shellWorkspaceFile, 'utf8'), content);
      assert.equal(notices.length, 1);
      assert.match(
        notices[0] ?? '',
        /^\[mpgd\] The shell install left apps\/mobile-capacitor\/pnpm-workspace\.yaml/u,
      );
      assert.match(notices[0] ?? '', /was not removed/u);
      notices.length = 0;
      rmSync(shellWorkspaceFile);
    }

    // A workspace file the shell already had is the game's: kept as it is.
    writeFileSync(shellWorkspaceFile, 'packages: []\n');
    installCapacitorShellStandalone(game, {
      run() {
        writeFileSync(
          shellWorkspaceFile,
          "packages: []\nminimumReleaseAgeExclude:\n  - 'left-pad@1.3.0'\n",
        );
      },
    });
    assert.equal(
      readFileSync(shellWorkspaceFile, 'utf8'),
      "packages: []\nminimumReleaseAgeExclude:\n  - 'left-pad@1.3.0'\n",
    );
    assert.deepEqual(notices, []);
    rmSync(shellWorkspaceFile);

    // Neither is a link, even a dangling one: the initializer did not write it.
    symlinkSync(path.join(root, 'missing-target.yaml'), shellWorkspaceFile);
    installCapacitorShellStandalone(game, { run: () => undefined });
    assert.equal(lstatSync(shellWorkspaceFile).isSymbolicLink(), true, 'the link stays');
    rmSync(shellWorkspaceFile);
    assert.deepEqual(notices, []);
  } finally {
    console.warn = originalWarn;
  }

  // The hint says where the applied entries came from.
  assert.ok(
    shellReleaseAgeFailureHint({ workspaceFile: undefined, entries: [], flags: [], unread: false })
      .includes('(no pnpm-workspace.yaml governs this game, so none applied)'),
  );
  assert.ok(
    shellReleaseAgeFailureHint({ workspaceFile, entries: [], flags: [], unread: false })
      .includes(`(${workspaceFile} lists none)`),
  );
  assert.ok(
    shellReleaseAgeFailureHint({ workspaceFile, entries: [], flags: [], unread: false, readFailure: 'EISDIR' })
      .includes(`(${workspaceFile} could not be read, so none applied)`),
  );

  // A list the reader cannot follow carries nothing, and the hint says why.
  writeFileSync(workspaceFile, "minimumReleaseAgeExclude: ['@mpgd/platform'\n");
  const unreadList = readShellReleaseAgeExclusions(game);
  assert.deepEqual(unreadList, { workspaceFile, entries: [], flags: [], unread: true });
  assert.ok(
    shellReleaseAgeFailureHint(unreadList)
      .includes(`(${workspaceFile} lists none; part of that list is written in a form this tool does not read`),
  );
  // One unreadable item keeps the others, and is still reported.
  writeFileSync(
    workspaceFile,
    'minimumReleaseAgeExclude:\n  - "@mpgd\\/bridge"\n  - \'@mpgd/platform\'\n',
  );
  assert.deepEqual(readShellReleaseAgeExclusions(game), {
    workspaceFile,
    entries: ['@mpgd/platform'],
    flags: [`${exclude}@mpgd/platform`],
    unread: true,
  });
  // The flow list the earlier pattern cut at the comment's bracket is carried.
  writeFileSync(
    workspaceFile,
    "minimumReleaseAgeExclude: ['@mpgd/platform'] # reviewed [kit only]\n",
  );
  assert.deepEqual(readShellReleaseAgeExclusions(game), {
    workspaceFile,
    entries: ['@mpgd/platform'],
    flags: [`${exclude}@mpgd/platform`],
    unread: false,
  });

  console.info('Capacitor shell release-age exclusions passed.');
} finally {
  rmSync(root, { recursive: true, force: true });
}
