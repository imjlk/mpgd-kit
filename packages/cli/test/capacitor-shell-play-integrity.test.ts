import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  materializeCapacitorShellStarter,
  planCapacitorShellStarter,
} from '../src/capacitor-shell-starter.js';
import { runMpgdCli } from '../src/index.js';
import {
  planPlayIntegrityProvider,
  playIntegrityCapacitorRange,
  playIntegrityPlugin,
  playIntegrityProviderId,
  playIntegrityRemovalWarning,
} from '../src/play-integrity-starter.js';
import { createCapacitorRunner, syncedPlatforms } from './generated-native-project-fixture.js';

// `mpgd target init capacitor --providers play-integrity`.

/**
 * The kit packages live in the checkout, not next to the compiled test: the
 * prepared CI lane runs this entry from its emit root.
 */
function resolveKitRoot(): string {
  const candidates = [
    process.env.MPGD_TOOLS_EMIT_SOURCE_ROOT,
    process.cwd(),
    fileURLToPath(new URL('../../..', import.meta.url)),
  ];
  for (const root of candidates) {
    if (root !== undefined && root.length > 0
      && existsSync(path.join(root, 'native-plugins/capacitor-play-integrity/package.json'))) {
      return root;
    }
  }
  throw new Error(`Cannot locate the kit checkout from ${candidates.join(', ')}.`);
}

const kitRoot = resolveKitRoot();
const readKitJson = <T>(relative: string): T =>
  JSON.parse(readFileSync(path.join(kitRoot, relative), 'utf8')) as T;
const kitAdapter = readKitJson<{
  readonly version: string;
  readonly exports: Record<string, unknown>;
  readonly dependencies: Record<string, string>;
  readonly peerDependencies: Record<string, string>;
}>('adapters/capacitor/package.json');
const kitPlugin = readKitJson<{
  readonly name: string;
  readonly version: string;
  readonly capacitor: Record<string, unknown>;
  readonly peerDependencies: Record<string, string>;
}>('native-plugins/capacitor-play-integrity/package.json');
const kitCli = readKitJson<{ readonly devDependencies: Record<string, string> }>(
  'packages/cli/package.json',
);

// The kit ships what the provider installs: the adapter's integrity entry, an
// Android-only plugin, and the pin a published CLI installs it at.
assert.equal(playIntegrityProviderId, 'play-integrity');
assert.equal(kitPlugin.name, playIntegrityPlugin);
assert.ok(kitAdapter.exports['./integrity'] !== undefined);
assert.deepEqual(kitPlugin.capacitor, { android: { src: 'android' } });
assert.equal(kitCli.devDependencies[playIntegrityPlugin], 'workspace:*');
// The game's bundle never imports the plugin, so the adapter does not depend on it.
assert.equal(kitAdapter.dependencies[playIntegrityPlugin], undefined);
assert.equal(kitAdapter.peerDependencies[playIntegrityPlugin], undefined);

const appId = 'dev.example.integrity';
const displayName = 'Integrity Game';
const gatewayFile = 'src/platform/buildGateways/capacitorAndroid.ts';

function writeJson(root: string, relative: string, value: unknown): void {
  const file = path.join(root, relative);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

function createGame(adapterExports: Record<string, unknown> = kitAdapter.exports): string {
  const root = mkdtempSync(path.join(tmpdir(), 'mpgd-capacitor-play-integrity-'));
  writeJson(root, 'package.json', {
    name: '@game/integrity',
    private: true,
    dependencies: { '@capacitor/core': '8.6.3', '@capacitor/app': '8.1.2' },
  });
  writeJson(root, 'node_modules/@capacitor/core/package.json', {
    name: '@capacitor/core',
    version: '8.6.3',
  });
  writeJson(root, 'node_modules/@mpgd/adapter-capacitor/package.json', {
    name: '@mpgd/adapter-capacitor',
    version: kitAdapter.version,
    exports: adapterExports,
    peerDependencies: kitAdapter.peerDependencies,
    dependencies: { '@mpgd/capacitor-game-services': 'workspace:*' },
  });
  writeJson(
    root,
    'node_modules/@mpgd/adapter-capacitor/node_modules/@mpgd/capacitor-game-services/package.json',
    { name: '@mpgd/capacitor-game-services', version: '0.7.1' },
  );
  writeJson(root, 'mpgd.targets.json', {
    targets: {
      android: {
        kind: 'capacitor-android',
        adapter: 'capacitor',
        gameApp: '.',
        shellApp: '${MPGD_KIT_PATH}/apps/mobile-capacitor',
      },
      ios: {
        kind: 'capacitor-ios',
        adapter: 'capacitor',
        gameApp: '.',
        shellApp: '${MPGD_KIT_PATH}/apps/mobile-capacitor',
      },
    },
  });
  return root;
}

const input = (root: string, providerIds?: readonly string[]) => ({
  gameRoot: root,
  appId,
  displayName,
  ...(providerIds === undefined ? {} : { providerIds }),
});
const readJson = (root: string, relative: string): Record<string, unknown> =>
  JSON.parse(readFileSync(path.join(root, relative), 'utf8')) as Record<string, unknown>;

const integrityWarnings = (warnings: readonly string[]): string[] =>
  warnings.filter((warning) => warning.startsWith(`${playIntegrityProviderId}:`));

const roots: string[] = [];
try {
  // A new shell gets the kit plugin at the kit's version, recorded for Android.
  {
    const root = createGame();
    roots.push(root);
    const runner = createCapacitorRunner(root, { appId, displayName });
    const plan = planCapacitorShellStarter(input(root, ['play-integrity']));
    assert.deepEqual(plan.playIntegrityPlugins, [
      { packageName: playIntegrityPlugin, version: kitPlugin.version },
    ]);
    assert.deepEqual(plan.providerPlugins, []);
    assert.deepEqual(plan.analyticsPlugins, []);
    assert.deepEqual(plan.nativePlatformsToAdd, ['android', 'ios']);
    // The number is the game's own, so the plan says where it goes.
    assert.deepEqual(integrityWarnings(plan.warnings), [
      `play-integrity: ${gatewayFile} is missing; where the game creates its Android gateway, `
        + 'pass integrity: { cloudProjectNumber } (the number of the Google Cloud project linked in '
        + 'Play Console) to createCapacitorPlatformGateway; until then gateway.integrity answers '
        + 'not-configured.',
    ]);
    materializeCapacitorShellStarter(plan, runner);
    const shellPackage = readJson(root, 'apps/mobile-capacitor/package.json');
    assert.equal(
      (shellPackage.dependencies as Record<string, string>)[playIntegrityPlugin],
      kitPlugin.version,
    );
    const manifest = readJson(root, 'apps/mobile-capacitor/mpgd.native-shell.json');
    assert.deepEqual(manifest.requestedProviderIds, ['play-integrity']);
    assert.deepEqual(manifest.providers, {
      'play-integrity': {
        packages: { [playIntegrityPlugin]: kitPlugin.version },
        platforms: ['android'],
      },
    });
    // The game's package is untouched: its bundle never imports the plugin.
    assert.deepEqual(readJson(root, 'package.json').dependencies, {
      '@capacitor/core': '8.6.3',
      '@capacitor/app': '8.1.2',
    });
    // `cap add` syncs a new project itself.
    assert.equal(
      runner.commands.filter((command) => / cap add (?:android|ios)$/u.test(command)).length,
      2,
    );
    assert.deepEqual(syncedPlatforms(runner.commands), []);

    // A rerun keeps the provider from the manifest and syncs Android only:
    // the plugin has no iOS code.
    const later = planCapacitorShellStarter(input(root));
    assert.deepEqual(later.playIntegrityPlugins, plan.playIntegrityPlugins);
    assert.deepEqual(later.nativePlatformsToAdd, []);
    const rerun = createCapacitorRunner(root, { appId, displayName });
    materializeCapacitorShellStarter(later, rerun);
    assert.deepEqual(syncedPlatforms(rerun.commands), ['android']);
    assert.deepEqual(readJson(root, 'apps/mobile-capacitor/mpgd.native-shell.json'), manifest);

    // A gateway that passes the number needs no reminder; one that does not gets it.
    mkdirSync(path.dirname(path.join(root, gatewayFile)), { recursive: true });
    writeFileSync(
      path.join(root, gatewayFile),
      "createCapacitorPlatformGateway({ target: 'android', integrity: { cloudProjectNumber } });\n",
    );
    assert.deepEqual(integrityWarnings(planCapacitorShellStarter(input(root)).warnings), []);
    writeFileSync(
      path.join(root, gatewayFile),
      "createCapacitorPlatformGateway({ target: 'android' });\n",
    );
    const reminder = [
      `play-integrity: ${gatewayFile} sets no cloudProjectNumber; pass integrity: { cloudProjectNumber } `
        + '(the number of the Google Cloud project linked in Play Console) to '
        + 'createCapacitorPlatformGateway; until then gateway.integrity answers not-configured.',
    ];
    assert.deepEqual(integrityWarnings(planCapacitorShellStarter(input(root)).warnings), reminder);
    // A note about the option is not the option.
    writeFileSync(
      path.join(root, gatewayFile),
      '// TODO: cloudProjectNumber\n/* integrity: { cloudProjectNumber } */\n'
        + "createCapacitorPlatformGateway({ target: 'android', site: 'https://example.com' });\n",
    );
    assert.deepEqual(integrityWarnings(planCapacitorShellStarter(input(root)).warnings), reminder);
    // A URL in a string is not a comment: the option after it on the same line still counts.
    writeFileSync(
      path.join(root, gatewayFile),
      "createCapacitorPlatformGateway({ target: 'android', site: 'https://example.com', "
        + 'integrity: { cloudProjectNumber } }); // set\n',
    );
    assert.deepEqual(integrityWarnings(planCapacitorShellStarter(input(root)).warnings), []);
    // Comment marks inside string and template literals start no comment.
    for (const literals of [
      "const endpoint = '//example.com'; ",
      "const globs = ['src/**']; ",
      'const page = `//${host}/*`; ',
      "const quoted = 'it\\'s // here'; ",
    ]) {
      writeFileSync(
        path.join(root, gatewayFile),
        `${literals}createCapacitorPlatformGateway({ target: 'android', `
          + 'integrity: { cloudProjectNumber } }); /* set */\n',
      );
      assert.deepEqual(
        integrityWarnings(planCapacitorShellStarter(input(root)).warnings),
        [],
        literals,
      );
    }
    // A line comment ends at any JavaScript line terminator, not only at a line feed.
    for (const terminator of ['\r', '\r\n', '\u2028', '\u2029']) {
      writeFileSync(
        path.join(root, gatewayFile),
        `// the Android gateway${terminator}createCapacitorPlatformGateway({ target: 'android', `
          + 'integrity: { cloudProjectNumber } });\n',
      );
      assert.deepEqual(
        integrityWarnings(planCapacitorShellStarter(input(root)).warnings),
        [],
        JSON.stringify(terminator),
      );
    }
    // A comment after such a literal is still a comment.
    writeFileSync(
      path.join(root, gatewayFile),
      "const globs = ['src/**']; // integrity: { cloudProjectNumber }\n"
        + "createCapacitorPlatformGateway({ target: 'android' }); /* cloudProjectNumber */\n",
    );
    assert.deepEqual(integrityWarnings(planCapacitorShellStarter(input(root)).warnings), reminder);

    // Without the template's file, the plan reads the gateway where the game creates it.
    const templateGateway = readFileSync(path.join(root, gatewayFile), 'utf8');
    rmSync(path.join(root, gatewayFile));
    const ownGateway = 'src/platform/gateways/android.ts';
    mkdirSync(path.dirname(path.join(root, ownGateway)), { recursive: true });
    writeFileSync(
      path.join(root, ownGateway),
      "export const gateway = createCapacitorPlatformGateway({ target: 'android', "
        + "integrity: { cloudProjectNumber: '1' } });\n",
    );
    assert.deepEqual(integrityWarnings(planCapacitorShellStarter(input(root)).warnings), []);
    writeFileSync(
      path.join(root, ownGateway),
      "export const gateway = createCapacitorPlatformGateway({ target: 'android' });\n",
    );
    assert.deepEqual(integrityWarnings(planCapacitorShellStarter(input(root)).warnings), [
      `play-integrity: no Android gateway sets cloudProjectNumber (the game creates its gateway in ${ownGateway}); `
        + 'pass integrity: { cloudProjectNumber } (the number of the Google Cloud project linked in Play '
        + 'Console) to createCapacitorPlatformGateway; until then gateway.integrity answers not-configured.',
    ]);
    // An iOS gateway, a test, and a call in a comment are no Android gateway.
    rmSync(path.join(root, ownGateway));
    const unrelated = {
      'src/platform/gateways/ios.ts':
        "createCapacitorPlatformGateway({ target: 'ios', integrity: { cloudProjectNumber } });\n",
      'src/platform/gateways/android.test.ts':
        "createCapacitorPlatformGateway({ target: 'android', integrity: { cloudProjectNumber } });\n",
      'src/platform/gateways/notes.ts':
        "// createCapacitorPlatformGateway({ target: 'android', integrity: { cloudProjectNumber } });\n",
    };
    for (const [file, content] of Object.entries(unrelated)) {
      writeFileSync(path.join(root, file), content);
    }
    assert.deepEqual(integrityWarnings(planCapacitorShellStarter(input(root)).warnings), [
      `play-integrity: ${gatewayFile} is missing; where the game creates its Android gateway, `
        + 'pass integrity: { cloudProjectNumber } (the number of the Google Cloud project linked in '
        + 'Play Console) to createCapacitorPlatformGateway; until then gateway.integrity answers '
        + 'not-configured.',
    ]);
    rmSync(path.join(root, 'src/platform/gateways'), { recursive: true });
    writeFileSync(path.join(root, gatewayFile), templateGateway);

    // Dropping the provider never removes the plugin; the plan says so.
    const dropped = planCapacitorShellStarter(input(root, []));
    assert.deepEqual(dropped.playIntegrityPlugins, []);
    assert.ok(
      dropped.warnings.some((warning) =>
        warning.startsWith(
          `The shell still lists ${playIntegrityPlugin} although play-integrity is no longer requested`,
        ),
      ),
    );
    // The plan leaves the shell package as it is, plugin included.
    assert.ok(
      !dropped.changedFiles.some((changed) => changed.endsWith('mobile-capacitor/package.json')),
    );
    materializeCapacitorShellStarter(dropped, createCapacitorRunner(root, { appId, displayName }));
    assert.equal(
      (readJson(root, 'apps/mobile-capacitor/package.json').dependencies as Record<string, string>)[
        playIntegrityPlugin
      ],
      kitPlugin.version,
    );
    // Asking for it again restores the manifest entry.
    materializeCapacitorShellStarter(
      planCapacitorShellStarter(input(root, ['play-integrity'])),
      createCapacitorRunner(root, { appId, displayName }),
    );
    assert.equal(playIntegrityRemovalWarning({}), undefined);

    // A shell that pins another exact version keeps it; a range is refused.
    writeJson(root, 'apps/mobile-capacitor/package.json', {
      ...shellPackage,
      dependencies: {
        ...(shellPackage.dependencies as Record<string, string>),
        [playIntegrityPlugin]: '3.2.1',
      },
    });
    assert.deepEqual(planCapacitorShellStarter(input(root)).playIntegrityPlugins, [
      { packageName: playIntegrityPlugin, version: '3.2.1' },
    ]);
    writeJson(root, 'apps/mobile-capacitor/package.json', {
      ...shellPackage,
      dependencies: {
        ...(shellPackage.dependencies as Record<string, string>),
        [playIntegrityPlugin]: '^3.2.1',
      },
    });
    assert.throws(
      () => planCapacitorShellStarter(input(root)),
      /The shell lists @mpgd\/capacitor-play-integrity as \^3\.2\.1; pin an exact version/u,
    );
  }

  // Play Integrity next to other providers: one sync covers Android, and iOS
  // is synced only for the providers that have iOS code.
  {
    const root = createGame();
    roots.push(root);
    materializeCapacitorShellStarter(
      planCapacitorShellStarter(input(root, ['analytics', 'play-integrity'])),
      createCapacitorRunner(root, { appId, displayName }),
    );
    const manifest = readJson(root, 'apps/mobile-capacitor/mpgd.native-shell.json');
    assert.deepEqual(Object.keys(manifest.providers as object), ['analytics', 'play-integrity']);
    const rerun = createCapacitorRunner(root, { appId, displayName });
    materializeCapacitorShellStarter(planCapacitorShellStarter(input(root)), rerun);
    assert.deepEqual(syncedPlatforms(rerun.commands), ['android', 'ios']);
  }

  // The version: the game's installed copy before the CLI's pin before the kit checkout.
  {
    const root = createGame();
    roots.push(root);
    const plan = (
      cliDevelopmentDependencies: Record<string, unknown>,
      capacitorVersion = '8.6.3',
    ) =>
      planPlayIntegrityProvider({
        gameRoot: root,
        capacitorVersion,
        existingShellDependencies: undefined,
        cliDevelopmentDependencies,
        warnings: [],
      });
    // A CLI in a kit checkout lists workspace:*, so the checkout's package decides.
    assert.deepEqual(plan({ [playIntegrityPlugin]: 'workspace:*' }).shellPlugins, [
      { packageName: playIntegrityPlugin, version: kitPlugin.version },
    ]);
    // A published CLI pins the version it was released with.
    assert.deepEqual(plan({ [playIntegrityPlugin]: '1.2.3' }), {
      shellPlugins: [{ packageName: playIntegrityPlugin, version: '1.2.3' }],
      manifestEntry: { packages: { [playIntegrityPlugin]: '1.2.3' }, platforms: ['android'] },
    });
    // No copy of 1.2.3 is at hand, so the range this CLI was built with
    // decides, against the Capacitor the shell pins (not node_modules).
    assert.throws(
      () => plan({ [playIntegrityPlugin]: '1.2.3' }, '8.4.0'),
      /Provider play-integrity \(@mpgd\/capacitor-play-integrity@1\.2\.3\) needs @capacitor\/core \^8\.5\.1 \|\| \^9\.0\.0, but the game has 8\.4\.0/u,
    );
    writeJson(root, `node_modules/${playIntegrityPlugin}/package.json`, {
      name: playIntegrityPlugin,
      version: '1.4.0',
      peerDependencies: { '@capacitor/core': '^8.5.1 || ^9.0.0' },
    });
    assert.deepEqual(plan({ [playIntegrityPlugin]: '1.2.3' }).shellPlugins, [
      { packageName: playIntegrityPlugin, version: '1.4.0' },
    ]);
    // A plugin that does not accept the game's Capacitor is refused before anything is written.
    writeJson(root, `node_modules/${playIntegrityPlugin}/package.json`, {
      name: playIntegrityPlugin,
      version: '2.0.0',
      peerDependencies: { '@capacitor/core': '^9.0.0' },
    });
    assert.throws(
      () => planCapacitorShellStarter(input(root, ['play-integrity'])),
      /Provider play-integrity \(@mpgd\/capacitor-play-integrity@2\.0\.0\) needs @capacitor\/core \^9\.0\.0, but the game has 8\.6\.3/u,
    );
    assert.ok(!existsSync(path.join(root, 'apps/mobile-capacitor')));
  }

  // The kit plugin accepts the Capacitor the test game uses, and the range
  // the CLI falls back to is the plugin's own.
  assert.equal(kitPlugin.peerDependencies['@capacitor/core'], '^8.5.1 || ^9.0.0');
  assert.equal(playIntegrityCapacitorRange, kitPlugin.peerDependencies['@capacitor/core']);

  // A game whose dependencies are not installed is told to install them.
  {
    const root = createGame();
    roots.push(root);
    rmSync(path.join(root, 'node_modules/@mpgd/adapter-capacitor'), { recursive: true });
    assert.throws(
      () =>
        planPlayIntegrityProvider({
          gameRoot: root,
          capacitorVersion: '8.6.3',
          existingShellDependencies: undefined,
          cliDevelopmentDependencies: {},
          warnings: [],
        }),
      /needs @mpgd\/adapter-capacitor installed in the game; install the game's dependencies first/u,
    );
  }

  // An adapter from before the integrity provider is refused with the way forward.
  {
    const { './integrity': _integrity, ...olderExports } = kitAdapter.exports;
    const root = createGame(olderExports);
    roots.push(root);
    assert.throws(
      () => planCapacitorShellStarter(input(root, ['play-integrity'])),
      /--providers play-integrity needs the integrity provider of @mpgd\/adapter-capacitor.*mpgd kit upgrade/u,
    );
    // Without the provider the same game initializes as before.
    assert.deepEqual(planCapacitorShellStarter(input(root, [])).playIntegrityPlugins, []);
  }

  // The command says which plugin it installs, and for which platform.
  {
    const root = createGame();
    roots.push(root);
    const lines: string[] = [];
    const { info, warn } = console;
    console.info = (...values: unknown[]): void => {
      lines.push(values.join(' '));
    };
    console.warn = (...values: unknown[]): void => {
      lines.push(values.join(' '));
    };
    try {
      await runMpgdCli([
        'target',
        'init',
        'capacitor',
        '--game',
        root,
        '--app-id',
        appId,
        '--display-name',
        displayName,
        '--providers',
        'play-integrity',
        '--dry-run',
      ]);
    } finally {
      console.info = info;
      console.warn = warn;
    }
    assert.ok(
      lines.includes(
        `Would install Play Integrity plugin ${playIntegrityPlugin}@${kitPlugin.version} into the shell `
          + 'for android; cap add or cap sync registers it.',
      ),
      lines.join('\n'),
    );
    assert.ok(
      lines.some((line) => line.startsWith('Warning: play-integrity: ')),
      lines.join('\n'),
    );
    assert.ok(!existsSync(path.join(root, 'apps/mobile-capacitor')));
  }
} finally {
  for (const root of roots) {
    rmSync(root, { recursive: true, force: true });
  }
}

console.info('capacitor shell play-integrity provider passed');
