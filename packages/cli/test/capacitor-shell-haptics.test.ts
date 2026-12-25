import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { satisfies } from 'semver';

import {
  materializeCapacitorShellStarter,
  planCapacitorShellStarter,
} from '../src/capacitor-shell-starter.js';
import {
  hapticsPlugin,
  hapticsPluginVersions,
  hapticsProviderId,
  hapticsRemovalWarning,
  planHapticsProvider,
} from '../src/haptics-starter.js';
import { runMpgdCli } from '../src/index.js';
import { createCapacitorRunner, syncedPlatforms } from './generated-native-project-fixture.js';

// `mpgd target init capacitor --providers haptics`.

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
      && existsSync(path.join(root, 'adapters/capacitor/package.json'))) {
      return root;
    }
  }
  throw new Error(`Cannot locate the kit checkout from ${candidates.join(', ')}.`);
}

const kitAdapter = JSON.parse(
  readFileSync(path.join(resolveKitRoot(), 'adapters/capacitor/package.json'), 'utf8'),
) as {
  readonly version: string;
  readonly exports: Record<string, unknown>;
  readonly dependencies: Record<string, string>;
  readonly peerDependencies: Record<string, string>;
  readonly devDependencies: Record<string, string>;
};

// The kit ships what the provider installs: the adapter's haptics entry, and a
// plugin release for each Capacitor major the adapter accepts. The adapter's
// tests check its calls against the Capacitor 9 release.
assert.equal(hapticsProviderId, 'haptics');
assert.ok(kitAdapter.exports['./haptics'] !== undefined);
assert.deepEqual(Object.keys(hapticsPluginVersions), ['8', '9']);
for (const [major, version] of Object.entries(hapticsPluginVersions)) {
  assert.equal(version.split('.')[0], major);
  assert.ok(satisfies(`${major}.99.0`, kitAdapter.peerDependencies['@capacitor/core'] ?? ''));
}
assert.equal(kitAdapter.devDependencies[hapticsPlugin], hapticsPluginVersions['9']);
// The game's bundle never imports the plugin, so the adapter does not depend on it.
assert.equal(kitAdapter.dependencies[hapticsPlugin], undefined);
assert.equal(kitAdapter.peerDependencies[hapticsPlugin], undefined);

const appId = 'dev.example.haptics';
const displayName = 'Haptics Game';
const shellPackageFile = 'apps/mobile-capacitor/package.json';
const shellManifestFile = 'apps/mobile-capacitor/mpgd.native-shell.json';

function writeJson(root: string, relative: string, value: unknown): void {
  const file = path.join(root, relative);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

function createGame(input: {
  readonly capacitor?: string;
  readonly adapterExports?: Record<string, unknown>;
} = {}): string {
  const capacitor = input.capacitor ?? '9.2.1';
  const root = mkdtempSync(path.join(tmpdir(), 'mpgd-capacitor-haptics-'));
  writeJson(root, 'package.json', {
    name: '@game/haptics',
    private: true,
    dependencies: {
      '@capacitor/core': capacitor,
      '@capacitor/app': capacitor.startsWith('9.') ? '9.0.3' : '8.1.2',
    },
  });
  writeJson(root, 'node_modules/@capacitor/core/package.json', {
    name: '@capacitor/core',
    version: capacitor,
  });
  writeJson(root, 'node_modules/@mpgd/adapter-capacitor/package.json', {
    name: '@mpgd/adapter-capacitor',
    version: kitAdapter.version,
    exports: input.adapterExports ?? kitAdapter.exports,
    peerDependencies: kitAdapter.peerDependencies,
    dependencies: { '@mpgd/capacitor-game-services': 'workspace:*' },
  });
  writeJson(
    root,
    'node_modules/@mpgd/adapter-capacitor/node_modules/@mpgd/capacitor-game-services/package.json',
    { name: '@mpgd/capacitor-game-services', version: '0.7.1' },
  );
  writeJson(root, 'mpgd.targets.json', {
    targets: Object.fromEntries(
      (['android', 'ios'] as const).map((platform) => [
        platform,
        {
          kind: `capacitor-${platform}`,
          adapter: 'capacitor',
          gameApp: '.',
          shellApp: '${MPGD_KIT_PATH}/apps/mobile-capacitor',
        },
      ]),
    ),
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
const shellDependencies = (root: string): Record<string, string> =>
  readJson(root, shellPackageFile).dependencies as Record<string, string>;

const roots: string[] = [];
try {
  // A new shell gets the official plugin for its Capacitor, on both platforms.
  for (const [capacitor, version] of [
    ['9.2.1', '9.0.0'],
    ['8.7.0', '8.0.3'],
  ] as const) {
    const root = createGame({ capacitor });
    roots.push(root);
    const before = readJson(root, 'package.json');
    const runner = createCapacitorRunner(root, { appId, displayName });
    const plan = planCapacitorShellStarter(input(root, ['haptics']));
    assert.deepEqual(plan.hapticsPlugins, [{ packageName: hapticsPlugin, version }]);
    // The plugin needs no setup, so the plan asks for none.
    assert.ok(!plan.warnings.some((warning) => /haptic/iu.test(warning)), plan.warnings.join('\n'));
    materializeCapacitorShellStarter(plan, runner);
    assert.equal(shellDependencies(root)[hapticsPlugin], version);
    assert.deepEqual(readJson(root, shellManifestFile).providers, {
      haptics: { packages: { [hapticsPlugin]: version }, platforms: ['android', 'ios'] },
    });
    // The game's package is untouched: its bundle never imports the plugin.
    assert.deepEqual(readJson(root, 'package.json'), before);
    // `cap add` syncs a new project itself.
    assert.deepEqual(syncedPlatforms(runner.commands), []);

    // A rerun keeps the provider from the manifest and syncs both platforms.
    const rerun = createCapacitorRunner(root, { appId, displayName });
    const later = planCapacitorShellStarter(input(root));
    assert.deepEqual(later.hapticsPlugins, plan.hapticsPlugins);
    assert.deepEqual(later.changedFiles, []);
    materializeCapacitorShellStarter(later, rerun);
    assert.deepEqual(syncedPlatforms(rerun.commands), ['android', 'ios']);
  }

  // A shell without the provider can add it later, and dropping it never
  // removes the plugin: the plan says so.
  {
    const root = createGame();
    roots.push(root);
    const materialize = (providerIds: readonly string[]) => {
      const plan = planCapacitorShellStarter(input(root, providerIds));
      materializeCapacitorShellStarter(plan, createCapacitorRunner(root, { appId, displayName }));
      return plan;
    };
    assert.deepEqual(materialize([]).hapticsPlugins, []);
    assert.equal(shellDependencies(root)[hapticsPlugin], undefined);
    materialize(['haptics']);
    assert.equal(shellDependencies(root)[hapticsPlugin], '9.0.0');
    const { warnings } = materialize([]);
    assert.ok(
      warnings.some((warning) =>
        warning.startsWith(
          `The shell still lists ${hapticsPlugin} although haptics is no longer requested`,
        ),
      ),
      warnings.join('\n'),
    );
    assert.equal(shellDependencies(root)[hapticsPlugin], '9.0.0');
    assert.equal(hapticsRemovalWarning({}), undefined);
  }

  // The shell's own exact version stays; a range, and a plugin for another
  // Capacitor major, are refused before anything is written.
  {
    const root = createGame();
    roots.push(root);
    const plan = (listed: unknown) => planHapticsProvider({
      gameRoot: root,
      capacitorVersion: '9.2.1',
      existingShellDependencies: { [hapticsPlugin]: listed },
    });
    assert.deepEqual(plan('9.1.4').shellPlugins, [
      { packageName: hapticsPlugin, version: '9.1.4' },
    ]);
    assert.throws(
      () => plan('^9.0.0'),
      /The shell lists @capacitor\/haptics as \^9\.0\.0; pin an exact version/u,
    );
    assert.throws(
      () => plan('8.0.3'),
      /The shell lists @capacitor\/haptics 8\.0\.3, but its Capacitor is 9\.2\.1.*Pin @capacitor\/haptics 9\.0\.0/u,
    );
  }

  // An adapter from before haptics is refused with the way forward.
  {
    const { './haptics': _haptics, ...olderExports } = kitAdapter.exports;
    const root = createGame({ adapterExports: olderExports });
    roots.push(root);
    assert.throws(
      () => planCapacitorShellStarter(input(root, ['haptics'])),
      /--providers haptics needs the haptics of @mpgd\/adapter-capacitor.*mpgd kit upgrade/u,
    );
    assert.ok(!existsSync(path.join(root, 'apps/mobile-capacitor')));
    // Without the provider the same game initializes as before.
    assert.deepEqual(planCapacitorShellStarter(input(root, [])).hapticsPlugins, []);
  }

  // The command says which plugin it installs.
  {
    const root = createGame();
    roots.push(root);
    const lines: string[] = [];
    const { info, warn } = console;
    console.info = (...values: unknown[]): void => {
      lines.push(values.join(' '));
    };
    console.warn = console.info;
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
        'haptics',
        '--dry-run',
      ]);
    } finally {
      console.info = info;
      console.warn = warn;
    }
    assert.ok(
      lines.includes(
        `Would install haptics plugin ${hapticsPlugin}@9.0.0 into the shell for android and ios; `
          + 'cap add or cap sync registers it.',
      ),
      lines.join('\n'),
    );
    assert.ok(!existsSync(path.join(root, 'apps/mobile-capacitor')));
  }
} finally {
  for (const root of roots) {
    rmSync(root, { recursive: true, force: true });
  }
}

console.info('capacitor shell haptics provider passed');
