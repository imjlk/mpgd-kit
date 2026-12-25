import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  androidAdvertisingRendererEntries,
  androidAdvertisingRendererMetaData,
  androidAdvertisingRendererService,
  androidAdvertisingRendererWarning,
  androidInexactAlarmPermission,
  androidManifestRemovesExactAlarm,
  androidManifestRendersAdvertising,
  androidMessagingPluginService,
  applyAndroidManifestAdvertisingRenderer,
  applyAndroidManifestInexactAlarms,
  applyCapacitorShellStarter,
  planCapacitorShellStarter,
} from '../src/capacitor-shell-starter.js';
import {
  applyAndroidManifestAdId,
  applyAndroidManifestOrientation,
} from '../src/native-shell-store-policy.js';
import {
  capacitorGatewayRegistersNotifications,
  notificationsCapacitorSupportFiles,
  notificationsCapacitorTemplateSupportFiles,
  notificationsGameDependencies,
  sourceReferencesRelativeModule,
  wireCapacitorGatewayNotifications,
} from '../src/notifications-starter.js';

// `mpgd target init capacitor --providers notifications`: the adopt path for
// an existing game's Capacitor shell (notifications RFC, PR C1).

/**
 * The templates live in the checkout, not next to the compiled test: the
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
      && existsSync(path.join(root, 'packages/cli/templates/notifications-overlay/common'))) {
      return root;
    }
  }
  throw new Error(`Cannot locate the kit checkout from ${candidates.join(', ')}.`);
}

const kitRoot = resolveKitRoot();
const templateRoot = path.join(kitRoot, 'packages/cli/templates/phaser-game');
const androidGateway = 'src/platform/buildGateways/capacitorAndroid.ts';
const iosGateway = 'src/platform/buildGateways/capacitorIos.ts';
const readTemplate = (relative: string): string => readFileSync(
  path.join(templateRoot, relative),
  'utf8',
);
const kitAdapter = JSON.parse(
  readFileSync(path.join(kitRoot, 'adapters/capacitor/package.json'), 'utf8'),
) as {
  readonly version: string;
  readonly exports: Record<string, unknown>;
  readonly peerDependencies: Record<string, string>;
};

function createGame(gateways: { readonly android?: string; readonly ios?: string } = {}): string {
  const root = mkdtempSync(path.join(tmpdir(), 'mpgd-capacitor-notifications-'));
  const write = (relative: string, content: string): void => {
    const file = path.join(root, relative);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content);
  };
  const writeJson = (relative: string, value: unknown): void => {
    write(relative, `${JSON.stringify(value, null, 2)}\n`);
  };
  writeJson('package.json', {
    name: '@game/notifications',
    private: true,
    scripts: { check: 'ttsc --noEmit' },
    dependencies: { '@capacitor/core': '8.6.3', '@capacitor/app': '8.1.2' },
  });
  writeJson('node_modules/@mpgd/adapter-capacitor/package.json', {
    name: '@mpgd/adapter-capacitor',
    version: kitAdapter.version,
    exports: kitAdapter.exports,
    peerDependencies: kitAdapter.peerDependencies,
    dependencies: { '@mpgd/capacitor-game-services': 'workspace:*' },
  });
  writeJson(
    'node_modules/@mpgd/adapter-capacitor/node_modules/@mpgd/capacitor-game-services/package.json',
    { name: '@mpgd/capacitor-game-services', version: '0.7.1' },
  );
  writeJson('mpgd.targets.json', {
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
  write(androidGateway, gateways.android ?? readTemplate(androidGateway));
  write(iosGateway, gateways.ios ?? readTemplate(iosGateway));
  return root;
}

const input = (root: string, providerIds: readonly string[]) => ({
  gameRoot: root,
  appId: 'dev.example.notify',
  displayName: 'Notify "Game"',
  templateRoot,
  providerIds,
});
const readJson = (root: string, relative: string): Record<string, unknown> =>
  JSON.parse(readFileSync(path.join(root, relative), 'utf8')) as Record<string, unknown>;

const roots: string[] = [];
try {
  // The template's gateways get the notifications wiring and the starter
  // modules; the shell and the game get the plugins at the starter versions.
  {
    const root = createGame();
    roots.push(root);
    const plan = planCapacitorShellStarter(input(root, ['notifications']));
    assert.deepEqual(plan.notificationPlugins, [
      {
        packageName: '@capacitor-firebase/messaging',
        version: notificationsGameDependencies['@capacitor-firebase/messaging'],
      },
      {
        packageName: '@capacitor/local-notifications',
        version: notificationsGameDependencies['@capacitor/local-notifications'],
      },
    ]);
    assert.deepEqual(plan.providerPlugins, []);
    for (const file of [
      androidGateway,
      iosGateway,
      ...notificationsCapacitorSupportFiles,
      ...notificationsCapacitorTemplateSupportFiles,
      'package.json',
    ]) {
      assert.ok(plan.changedFiles.includes(file), `the plan lists ${file}`);
    }
    assert.ok(plan.warnings.some((warning) => /google-services\.json/u.test(warning)));
    assert.ok(
      plan.warnings.some((warning) =>
        /GoogleService-Info\.plist in the App target and an APNs key/u.test(warning),
      ),
    );
    assert.ok(
      plan.warnings.some((warning) => /notification settings screen is not added/u.test(warning)),
    );
    // No iOS project yet: the run generates it with the push wiring.
    assert.ok(!plan.warnings.some((warning) => /ios is game-owned/u.test(warning)));
    // No Android project yet: nothing to warn about the renderer.
    assert.equal(
      plan.warnings.some((warning) => /advertising renderer/u.test(warning)),
      false,
    );

    applyCapacitorShellStarter(plan);
    for (const [gateway, platform] of [
      [androidGateway, 'android'],
      [iosGateway, 'ios'],
    ] as const) {
      const wired = readFileSync(path.join(root, gateway), 'utf8');
      assert.equal(wired, wireCapacitorGatewayNotifications(gateway, readTemplate(gateway)));
      assert.match(wired, new RegExp(`createStarterCapacitorNotifications\\('${platform}'`, 'u'));
    }
    // The game title reaches the catalog as valid JSON.
    const deployment = readJson(root, 'notifications/deployment.json') as {
      readonly advertisingSender: { readonly name: string };
    };
    assert.equal(deployment.advertisingSender.name, 'Notify "Game"');
    assert.match(
      readFileSync(path.join(root, 'notifications/topics.json'), 'utf8'),
      /\[Notify \\"Game\\"\]/u,
    );
    const game = readJson(root, 'package.json') as {
      readonly scripts: Record<string, string>;
      readonly dependencies: Record<string, string>;
    };
    assert.equal(game.scripts.check, 'ttsc --noEmit');
    assert.equal(
      game.scripts['validate:notifications'],
      'ttsx --project tsconfig.tools.json tools/validate-notifications.ts',
    );
    for (const [name, version] of Object.entries(notificationsGameDependencies)) {
      assert.equal(game.dependencies[name], version);
    }
    const shell = readJson(root, 'apps/mobile-capacitor/package.json') as {
      readonly dependencies: Record<string, string>;
    };
    assert.equal(shell.dependencies['@capacitor-firebase/messaging'], '8.7.0');
    assert.equal(shell.dependencies['@capacitor/local-notifications'], '8.3.2');
    assert.equal(shell.dependencies.firebase, undefined, 'the web SDK stays in the game');
    const targets = readJson(root, 'mpgd.targets.json') as {
      readonly targets: Record<string, { readonly integrations?: Record<string, string> }>;
    };
    assert.equal(targets.targets.android?.integrations?.notifications, 'available');
    assert.equal(targets.targets.ios?.integrations?.notifications, 'available');
    const manifest = readJson(root, 'apps/mobile-capacitor/mpgd.native-shell.json');
    assert.deepEqual(manifest.requestedProviderIds, ['notifications']);
    assert.deepEqual(manifest.providers, {
      notifications: {
        packages: {
          '@capacitor-firebase/messaging': '8.7.0',
          '@capacitor/local-notifications': '8.3.2',
        },
        platforms: ['android', 'ios'],
      },
    });
    assert.match(
      readFileSync(path.join(root, 'apps/mobile-capacitor/README.md'), 'utf8'),
      /never\n@capacitor\/push-notifications/u,
    );

    // A rerun once the game installed the plugins changes nothing it owns:
    // the wired gateways and the starter modules stay.
    for (const [name, version] of Object.entries(notificationsGameDependencies)) {
      const file = path.join(root, 'node_modules', name, 'package.json');
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify({ name, version }));
    }
    const rerun = planCapacitorShellStarter({ ...input(root, ['notifications']) });
    assert.deepEqual(rerun.changedFiles, ['apps/mobile-capacitor/ios/App/App/Info-Smoke.plist']);
    assert.equal(
      rerun.warnings.some((warning) => /settings screen/u.test(warning)),
      false,
    );
    // Without --providers the recorded selection is planned again.
    const { providerIds: _ignored, ...withoutProviders } = input(root, []);
    const recorded = planCapacitorShellStarter(withoutProviders);
    assert.equal(recorded.notificationPlugins.length, 2);
    assert.deepEqual(recorded.changedFiles, ['apps/mobile-capacitor/ios/App/App/Info-Smoke.plist']);
    // Dropping notifications never uninstalls the plugins, and says so.
    const dropped = planCapacitorShellStarter(input(root, ['identity']));
    assert.equal(dropped.notificationPlugins.length, 0);
    assert.equal(
      dropped.warnings.filter((warning) => /still lists @capacitor/u.test(warning)).length,
      2,
    );

    // An installed version other than the shell's pin is refused.
    writeFileSync(
      path.join(root, 'node_modules/@capacitor/local-notifications/package.json'),
      JSON.stringify({ name: '@capacitor/local-notifications', version: '8.4.0' }),
    );
    assert.throws(
      () => planCapacitorShellStarter(input(root, ['notifications'])),
      /Existing shell @capacitor\/local-notifications is 8\.3\.2 but the game uses 8\.4\.0/u,
    );
  }

  // pnpm 11 stops the game install on firebase's unreviewed build scripts, so
  // the plan lists them in a game workspace that predates the decision, and
  // says what to add where it cannot edit one.
  {
    const root = createGame();
    roots.push(root);
    const withoutWorkspace = planCapacitorShellStarter(input(root, ['notifications']));
    assert.equal(withoutWorkspace.changedFiles.includes('pnpm-workspace.yaml'), false);
    assert.ok(
      withoutWorkspace.warnings.some((warning) =>
        /no pnpm-workspace\.yaml.*\n {2}'@firebase\/util': false/su.test(warning),
      ),
    );
    const older = readTemplate('pnpm-workspace.yaml').replace(/^ {2}'@firebase\/util'.*\n/mu, '');
    assert.doesNotMatch(older, /@firebase\/util/u);
    writeFileSync(path.join(root, 'pnpm-workspace.yaml'), older);
    const plan = planCapacitorShellStarter(input(root, ['notifications']));
    assert.ok(plan.changedFiles.includes('pnpm-workspace.yaml'));
    assert.equal(
      plan.warnings.some((warning) => /pnpm-workspace\.yaml/u.test(warning)),
      false,
    );
    applyCapacitorShellStarter(plan);
    const workspace = readFileSync(path.join(root, 'pnpm-workspace.yaml'), 'utf8');
    assert.equal(workspace.match(/'@firebase\/util': false/gu)?.length, 1);
    assert.equal(workspace.match(/protobufjs: true/gu)?.length, 1);
    for (const [name, version] of Object.entries(notificationsGameDependencies)) {
      const file = path.join(root, 'node_modules', name, 'package.json');
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify({ name, version }));
    }
    const rerun = planCapacitorShellStarter(input(root, ['notifications']));
    assert.equal(rerun.changedFiles.includes('pnpm-workspace.yaml'), false);
    // Without notifications the workspace is not touched.
    const other = createGame();
    roots.push(other);
    writeFileSync(path.join(other, 'pnpm-workspace.yaml'), older);
    const plain = planCapacitorShellStarter(input(other, []));
    assert.equal(plain.changedFiles.includes('pnpm-workspace.yaml'), false);
  }

  // A game that keeps its own serverSession.ts (an earlier release's) gets no
  // developmentServerSession.ts, which nothing in it would import, and a warning.
  {
    const root = createGame();
    roots.push(root);
    // It names the module in a comment only, which is not an import.
    const ownSession =
      "// the game's own session module; see developmentServerSession.ts\nexport {};\n";
    mkdirSync(path.join(root, 'src/platform'), { recursive: true });
    writeFileSync(path.join(root, 'src/platform/serverSession.ts'), ownSession);
    const plan = planCapacitorShellStarter(input(root, ['notifications']));
    assert.equal(plan.changedFiles.includes('src/platform/serverSession.ts'), false);
    assert.equal(plan.changedFiles.includes('src/platform/developmentServerSession.ts'), false);
    assert.ok(
      plan.warnings.some((warning) => /predates development notification sessions/u.test(warning)),
    );
    applyCapacitorShellStarter(plan);
    assert.equal(
      readFileSync(path.join(root, 'src/platform/serverSession.ts'), 'utf8'),
      ownSession,
    );
    assert.equal(existsSync(path.join(root, 'src/platform/developmentServerSession.ts')), false);
  }

  // A current serverSession.ts names the module, so a missing one is written back.
  {
    const root = createGame();
    roots.push(root);
    mkdirSync(path.join(root, 'src/platform'), { recursive: true });
    writeFileSync(
      path.join(root, 'src/platform/serverSession.ts'),
      readTemplate('src/platform/serverSession.ts'),
    );
    const plan = planCapacitorShellStarter(input(root, ['notifications']));
    assert.equal(plan.changedFiles.includes('src/platform/developmentServerSession.ts'), true);
    assert.equal(
      plan.warnings.some((warning) => /predates development notification sessions/u.test(warning)),
      false,
    );
  }

  // developmentServerSession.ts imports createDevelopmentServerSession: a game whose
  // installed @mpgd/game-services provably lacks it is told to upgrade, not given a module
  // that would not build. A game that keeps its own serverSession.ts gets no module to check.
  {
    const installGameServices = (root: string, exportsDevelopmentSession: boolean): void => {
      const packageRoot = path.join(root, 'node_modules/@mpgd/game-services');
      mkdirSync(path.join(packageRoot, 'dist'), { recursive: true });
      writeFileSync(
        path.join(packageRoot, 'package.json'),
        JSON.stringify({
          name: '@mpgd/game-services',
          version: exportsDevelopmentSession ? '0.28.0' : '0.27.2',
          exports: { '.': { types: './dist/index.d.ts', default: './dist/index.js' } },
        }),
      );
      writeFileSync(
        path.join(packageRoot, 'dist/index.d.ts'),
        exportsDevelopmentSession
          ? "export * from './runtime.js';\nexport * from './development-session.js';\n"
          : "export * from './runtime.js';\n",
      );
      writeFileSync(
        path.join(packageRoot, 'dist/runtime.d.ts'),
        'export declare function resolveGameServicesAuthorityMode(profile: string): string;\n',
      );
      if (exportsDevelopmentSession) {
        writeFileSync(
          path.join(packageRoot, 'dist/development-session.d.ts'),
          'export declare function createDevelopmentServerSession(input: object): object;\n',
        );
      }
    };
    const older = createGame();
    roots.push(older);
    installGameServices(older, false);
    assert.throws(
      () => planCapacitorShellStarter(input(older, ['notifications'])),
      /imports createDevelopmentServerSession from @mpgd\/game-services; the game's @mpgd\/game-services 0\.27\.2 does not export it\. Upgrade the game's kit packages \(mpgd kit upgrade\) first\./u,
    );
    const current = createGame();
    roots.push(current);
    installGameServices(current, true);
    const plan = planCapacitorShellStarter(input(current, ['notifications']));
    assert.ok(plan.changedFiles.includes('src/platform/developmentServerSession.ts'));
    const ownSession = createGame();
    roots.push(ownSession);
    installGameServices(ownSession, false);
    mkdirSync(path.join(ownSession, 'src/platform'), { recursive: true });
    writeFileSync(path.join(ownSession, 'src/platform/serverSession.ts'), 'export {};\n');
    const kept = planCapacitorShellStarter(input(ownSession, ['notifications']));
    assert.equal(kept.changedFiles.includes('src/platform/developmentServerSession.ts'), false);
    // The real package's layout: modules re-export further (client.d.ts from ./operations.js),
    // which the check follows. The built dist with and without development-session.d.ts.
    // Like the other CLI smokes that read package dists, it needs `pnpm build:packages` first;
    // CI's prepared jobs extract the built dists before they run, so there it is required.
    const realDist = path.join(kitRoot, 'packages/game-services/dist');
    const realDistBuilt = existsSync(path.join(realDist, 'index.d.ts'));
    if (!realDistBuilt) {
      assert.ok(
        process.env.CI !== 'true',
        'packages/game-services/dist is missing in CI: the prepared job must extract the built dists.',
      );
      console.info(
        'Skipping the built @mpgd/game-services layout check: run `pnpm build:packages` first to include it.',
      );
    }
    for (const withDevelopmentSession of realDistBuilt ? [true, false] : []) {
      const root = createGame();
      roots.push(root);
      installGameServices(root, withDevelopmentSession);
      const dist = path.join(root, 'node_modules/@mpgd/game-services/dist');
      for (const file of readdirSync(realDist)) {
        if (
          file.endsWith('.d.ts') &&
          (withDevelopmentSession ||
          file !== 'development-session.d.ts')
        ) {
          const content = readFileSync(path.join(realDist, file), 'utf8');
          writeFileSync(
            path.join(dist, file),
            file === 'index.d.ts' && !withDevelopmentSession
              ? content.replace(/^export \* from '\.\/development-session\.js';\n/mu, '')
              : content,
          );
        }
      }
      if (withDevelopmentSession) {
        assert.ok(
          planCapacitorShellStarter(input(root, ['notifications'])).changedFiles
            .includes('src/platform/developmentServerSession.ts'),
        );
      } else {
        assert.throws(
          () => planCapacitorShellStarter(input(root, ['notifications'])),
          /does not export it/u,
        );
      }
    }
    // A specifier that names the declaration file itself is followed to it: refused when that
    // file lacks the export (an unfollowed link would pass instead).
    {
      const root = createGame();
      roots.push(root);
      installGameServices(root, false);
      const dist = path.join(root, 'node_modules/@mpgd/game-services/dist');
      writeFileSync(path.join(dist, 'index.d.ts'), "export * from './session.d.ts';\n");
      writeFileSync(path.join(dist, 'session.d.ts'), 'export declare function other(): void;\n');
      assert.throws(
        () => planCapacitorShellStarter(input(root, ['notifications'])),
        /does not export it/u,
      );
    }
    // Declarations the check cannot follow are not proof of absence: the build decides.
    for (const [index, files] of [
      // A nested barrel that leads to a module the check cannot read.
      { 'index.d.ts': "export * from './services/index.js';\n", 'services/index.d.ts': "export * from './development-session.js';\n" },
      // A re-export from another package.
      { 'index.d.ts': "export * from './runtime.js';\nexport * from '@mpgd/game-services-core';\n", 'runtime.d.ts': 'export {};\n' },
      // A re-exported module that is not there.
      { 'index.d.ts': "export * from './gone.js';\n" },
      // Compact re-exports, followed to the module that names it.
      { 'index.d.ts': "export*from'./runtime.js';export{x}from'./session.mjs';\n", 'session.d.mts': 'export declare function createDevelopmentServerSession(): void;\n' },
      // A type-only star re-export from another package.
      { 'index.d.ts': "export * from './runtime.js';\nexport type * from '@mpgd/game-services-core';\n" },
    ].entries()) {
      const root = createGame();
      roots.push(root);
      installGameServices(root, false);
      const dist = path.join(root, 'node_modules/@mpgd/game-services/dist');
      for (const [file, content] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(dist, file)), { recursive: true });
        writeFileSync(path.join(dist, file), content);
      }
      const unfollowed = planCapacitorShellStarter(input(root, ['notifications']));
      assert.ok(
        unfollowed.changedFiles.includes('src/platform/developmentServerSession.ts'),
        String(index),
      );
    }
  }

  // What counts as importing a module: its specifier in a string outside comments.
  {
    const name = 'developmentServerSession';
    for (const source of [
      "import { a } from './developmentServerSession';",
      'import {\n  a,\n  b,\n} from "./developmentServerSession.js";',
      "import './developmentServerSession';",
      "const m = await import('./developmentServerSession');",
      "export * from './developmentServerSession.ts';",
      "import { a } /* ; */ from './developmentServerSession';",
    ]) {
      assert.equal(sourceReferencesRelativeModule(source, name), true, source);
    }
    for (const source of [
      '// see developmentServerSession.ts',
      "// import { a } from './developmentServerSession';",
      "/*\nimport { a } from './developmentServerSession';\n*/",
      "import { a } from './developmentServerSession2';",
      "import { a } from '../developmentServerSession';",
    ]) {
      assert.equal(sourceReferencesRelativeModule(source, name), false, source);
    }
  }

  // With the store plugins on an unwired legacy gateway, the gateway gets the
  // store wiring and the notifications wiring on top of it.
  {
    const unwired = (target: 'android' | 'ios'): string => [
      "import { createCapacitorPlatformGateway } from '@mpgd/adapter-capacitor';",
      "import type { PlatformGateway } from '@mpgd/platform';",
      '',
      "import type { RuntimeConfig } from '../runtimeDetector';",
      '',
      'export async function createBuildGateway(runtime: RuntimeConfig): Promise<PlatformGateway> {',
      '  return createCapacitorPlatformGateway({',
      `    target: '${target}',`,
      '    appVersion: runtime.appVersion,',
      '    buildId: runtime.buildId,',
      '  });',
      '}',
      '',
    ].join('\n');
    const root = createGame({ android: unwired('android'), ios: unwired('ios') });
    roots.push(root);
    const plan = planCapacitorShellStarter(
      input(root, ['play-billing', 'storekit', 'notifications']),
    );
    applyCapacitorShellStarter(plan);
    for (const gateway of [androidGateway, iosGateway]) {
      const wired = readFileSync(path.join(root, gateway), 'utf8');
      assert.equal(wired, wireCapacitorGatewayNotifications(gateway, readTemplate(gateway)));
    }
    assert.match(
      readFileSync(path.join(root, androidGateway), 'utf8'),
      /createCapacitorPlayBillingServiceProvider\(/u,
    );
  }

  // A game-owned gateway and game-owned modules are never rewritten; an
  // already wired gateway needs nothing.
  {
    const owned = `${readTemplate(androidGateway)}// game-owned change\n`;
    const alreadyWired = `${readTemplate(iosGateway)}export const notify = createCapacitorNotificationServiceProvider(options);\n`;
    const root = createGame({ android: owned, ios: alreadyWired });
    roots.push(root);
    const ownCatalog = '{ "version": "game", "defaultLocale": "en", "topics": [] }\n';
    mkdirSync(path.join(root, 'notifications'), { recursive: true });
    writeFileSync(path.join(root, 'notifications/topics.json'), ownCatalog);
    const plan = planCapacitorShellStarter(input(root, ['notifications']));
    assert.equal(plan.changedFiles.includes(androidGateway), false);
    assert.equal(plan.changedFiles.includes(iosGateway), false);
    assert.deepEqual(
      plan.changedFiles.filter(
        (file) => file.startsWith('src/') || file.startsWith('notifications/'),
      ),
      [],
      'no starter module is written without a gateway to wire',
    );
    assert.ok(
      plan.warnings.some((warning) =>
        /capacitorAndroid\.ts does not register notifications and is game-owned/u.test(warning),
      ),
    );
    assert.equal(
      plan.warnings.some((warning) => /capacitorIos\.ts/u.test(warning)),
      false,
    );
    // The plugins are installed all the same, but no validator script
    // without the validator, and the game's catalog is untouched.
    assert.equal(plan.notificationPlugins.length, 2);
    applyCapacitorShellStarter(plan);
    const game = readJson(root, 'package.json') as { readonly scripts: Record<string, string> };
    assert.equal(game.scripts['validate:notifications'], undefined);
    assert.equal(readFileSync(path.join(root, 'notifications/topics.json'), 'utf8'), ownCatalog);
    // A comment or a string that names the factory registers nothing; a call
    // after a string holding `//` or `/*` still counts.
    assert.equal(
      capacitorGatewayRegistersNotifications(
        '// createCapacitorNotificationServiceProvider(\n/* createStarterCapacitorNotifications( */',
      ),
      false,
    );
    assert.equal(
      capacitorGatewayRegistersNotifications("const s = 'createStarterCapacitorNotifications(';"),
      false,
    );
    assert.equal(
      capacitorGatewayRegistersNotifications(
        "const url = 'https://x/*'; createCapacitorNotificationServiceProvider(input);",
      ),
      true,
    );
    assert.equal(
      capacitorGatewayRegistersNotifications(
        '// see /* docs\ncreateStarterCapacitorNotifications(a);\n/* x */',
      ),
      true,
    );
  }

  // Without the template's files, the game's own gateways are read: one that
  // registers notifications needs nothing, one that does not is named, and
  // neither is rewritten.
  {
    const root = createGame();
    roots.push(root);
    rmSync(path.join(root, androidGateway));
    rmSync(path.join(root, iosGateway));
    const ownAndroid = 'src/platform/gateways/android.ts';
    const ownIos = 'src/platform/gateways/ios.ts';
    mkdirSync(path.join(root, 'src/platform/gateways'), { recursive: true });
    writeFileSync(
      path.join(root, ownAndroid),
      "export const gateway = createCapacitorPlatformGateway({ target: 'android', "
        + 'providers: [createCapacitorNotificationServiceProvider(options)] });\n',
    );
    writeFileSync(
      path.join(root, ownIos),
      "export const gateway = createCapacitorPlatformGateway({ target: 'ios' });\n",
    );
    const plan = planCapacitorShellStarter(input(root, ['notifications']));
    assert.deepEqual(
      plan.changedFiles.filter((file) => file.startsWith('src/')),
      [],
    );
    assert.deepEqual(
      plan.warnings.filter((warning) => warning.includes('register createStarterCapacitorNotifications')),
      [
        `No iOS gateway registers notifications (the game creates its gateway in ${ownIos}); register `
          + 'createStarterCapacitorNotifications (src/platform/capacitorNotifications.ts) or '
          + 'createCapacitorNotificationServiceProvider from @mpgd/adapter-capacitor/notifications in its '
          + 'providers.',
      ],
    );
  }

  // Local notifications without the messaging plugin are reminders of the
  // game's own, not something the provider left behind.
  {
    const root = createGame();
    roots.push(root);
    applyCapacitorShellStarter(planCapacitorShellStarter(input(root, ['notifications'])));
    const shellPackageFile = path.join(root, 'apps/mobile-capacitor/package.json');
    const shellPackage = readJson(root, 'apps/mobile-capacitor/package.json') as {
      dependencies: Record<string, string>;
    };
    const { '@capacitor-firebase/messaging': _messaging, ...localOnly } = shellPackage.dependencies;
    writeFileSync(
      shellPackageFile,
      `${JSON.stringify({ ...shellPackage, dependencies: localOnly }, null, 2)}\n`,
    );
    const dropped = planCapacitorShellStarter(input(root, []));
    assert.deepEqual(
      dropped.warnings.filter((warning) => /still lists @capacitor/u.test(warning)),
      [],
    );
  }

  // A differing game-owned module the wired gateway imports keeps the
  // gateway as it is; a target state the game set itself is kept; a `$&` in
  // the display name stays literal.
  {
    const root = createGame();
    roots.push(root);
    mkdirSync(path.join(root, 'src/platform'), { recursive: true });
    writeFileSync(path.join(root, 'src/platform/notifications.ts'), 'export const own = true;\n');
    const targets = readJson(root, 'mpgd.targets.json') as {
      targets: Record<string, Record<string, unknown>>;
    };
    targets.targets.ios = {
      ...targets.targets.ios,
      integrations: { notifications: 'configuration-required' },
    };
    writeFileSync(path.join(root, 'mpgd.targets.json'), JSON.stringify(targets));
    const plan = planCapacitorShellStarter({
      ...input(root, ['notifications']),
      displayName: 'Cash $& Co',
    });
    assert.equal(plan.changedFiles.includes('src/platform/notifications.ts'), false);
    assert.equal(plan.changedFiles.includes(androidGateway), false);
    assert.equal(plan.changedFiles.includes(iosGateway), false);
    assert.ok(
      plan.warnings.some((warning) =>
        /capacitorAndroid\.ts was not rewritten because the game-owned src\/platform\/notifications\.ts differs/u
          .test(warning),
      ),
    );
    assert.ok(
      plan.warnings.some((warning) =>
        /keeps ios\.integrations\.notifications at configuration-required/u.test(warning),
      ),
    );
    applyCapacitorShellStarter(plan);
    const onDisk = readJson(root, 'mpgd.targets.json') as {
      readonly targets: Record<string, { readonly integrations?: Record<string, string> }>;
    };
    assert.equal(onDisk.targets.ios?.integrations?.notifications, 'configuration-required');
    assert.equal(onDisk.targets.android?.integrations?.notifications, 'available');
    assert.equal(
      readFileSync(path.join(root, 'src/platform/notifications.ts'), 'utf8'),
      'export const own = true;\n',
    );
    // action-required is a callable state: no warning for it.
    const actionRequired = readJson(root, 'mpgd.targets.json') as {
      targets: Record<string, Record<string, unknown>>;
    };
    actionRequired.targets.ios = {
      ...actionRequired.targets.ios,
      integrations: { notifications: 'action-required' },
    };
    writeFileSync(path.join(root, 'mpgd.targets.json'), JSON.stringify(actionRequired));
    // Without the game-owned module the gateways are wired and the catalog
    // takes the display name literally.
    rmSync(path.join(root, 'src/platform/notifications.ts'));
    // The first run declared the packages in the game; install them.
    for (const [name, version] of Object.entries(notificationsGameDependencies)) {
      const file = path.join(root, 'node_modules', name, 'package.json');
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify({ name, version }));
    }
    const wired = planCapacitorShellStarter({
      ...input(root, ['notifications']),
      displayName: 'Cash $& Co',
    });
    assert.equal(
      wired.warnings.some((warning) => /integrations\.notifications/u.test(warning)),
      false,
    );
    applyCapacitorShellStarter(wired);
    const deployment = readJson(root, 'notifications/deployment.json') as {
      readonly advertisingSender: { readonly name: string };
    };
    assert.equal(deployment.advertisingSender.name, 'Cash $& Co');
    assert.ok(
      capacitorGatewayRegistersNotifications(readFileSync(path.join(root, androidGateway), 'utf8')),
    );
  }

  // The settings module the starter's notifications.ts imports counts too.
  {
    const root = createGame();
    roots.push(root);
    mkdirSync(path.join(root, 'src/platform'), { recursive: true });
    writeFileSync(path.join(root, 'src/platform/notificationSettings.ts'), 'export {};\n');
    const plan = planCapacitorShellStarter(input(root, ['notifications']));
    assert.equal(plan.changedFiles.includes(androidGateway), false);
    assert.ok(
      plan.warnings.some((warning) =>
        /game-owned src\/platform\/notificationSettings\.ts differs/u.test(warning),
      ),
    );
  }

  // The game's kit packages must have the notifications subpath and accept the plugins.
  {
    const root = createGame();
    roots.push(root);
    const adapterFile = path.join(root, 'node_modules/@mpgd/adapter-capacitor/package.json');
    const adapter = JSON.parse(readFileSync(adapterFile, 'utf8')) as Record<string, unknown>;
    writeFileSync(adapterFile, JSON.stringify({ ...adapter, exports: { '.': './dist/index.js' } }));
    assert.throws(
      () => planCapacitorShellStarter(input(root, ['notifications'])),
      /does not export; upgrade the game's kit packages/u,
    );
    // The adapter's peer range against the version this CLI would add.
    writeFileSync(
      adapterFile,
      JSON.stringify({
        ...adapter,
        peerDependencies: {
          ...(adapter.peerDependencies as Record<string, string>),
          '@capacitor/local-notifications': '^9.0.0',
        },
      }),
    );
    assert.throws(
      () => planCapacitorShellStarter(input(root, ['notifications'])),
      /needs @capacitor\/local-notifications \^9\.0\.0, but this CLI would add 8\.3\.2/u,
    );
    writeFileSync(adapterFile, JSON.stringify(adapter));
    // An adapter whose notifications subpath predates the settings opener.
    const types = path.join(root, 'node_modules/@mpgd/adapter-capacitor/dist/notifications.d.ts');
    mkdirSync(path.dirname(types), { recursive: true });
    writeFileSync(types, 'export declare function loadCapacitorNotificationSdks(): void;\n');
    assert.throws(
      () => planCapacitorShellStarter(input(root, ['notifications'])),
      /has no openCapacitorNotificationSettings/u,
    );
    // One that has the opener but predates the advertising renderer read (AR1).
    writeFileSync(
      types,
      'export declare function loadCapacitorNotificationSdks(): void;\n'
        + 'export declare function openCapacitorNotificationSettings(): Promise<void>;\n',
    );
    assert.throws(
      () => planCapacitorShellStarter(input(root, ['notifications'])),
      /has no readCapacitorAdvertisingPushRenderer/u,
    );
    // A subpath that re-exports the opener with `export *` still passes.
    writeFileSync(types, "export * from './notifications-settings.js';\n");
    writeFileSync(
      path.join(path.dirname(types), 'notifications-settings.d.ts'),
      'export declare function openCapacitorNotificationSettings(): Promise<void>;\n',
    );
    const plugin = path.join(root, 'node_modules/@capacitor-firebase/messaging/package.json');
    mkdirSync(path.dirname(plugin), { recursive: true });
    writeFileSync(
      plugin,
      JSON.stringify({ name: '@capacitor-firebase/messaging', version: '7.0.0' }),
    );
    assert.throws(
      () => planCapacitorShellStarter(input(root, ['notifications'])),
      /@mpgd\/adapter-capacitor \S+ needs @capacitor-firebase\/messaging .* but the game has 7\.0\.0; align the game's version before rerunning/u,
    );
    // A plugin whose own Capacitor peer the game's core does not satisfy.
    writeFileSync(
      plugin,
      JSON.stringify({
        name: '@capacitor-firebase/messaging',
        version: '8.7.0',
        peerDependencies: { '@capacitor/core': '>=9.0.0' },
      }),
    );
    const core = path.join(root, 'node_modules/@capacitor/core/package.json');
    mkdirSync(path.dirname(core), { recursive: true });
    writeFileSync(core, JSON.stringify({ name: '@capacitor/core', version: '8.6.3' }));
    assert.throws(
      () => planCapacitorShellStarter(input(root, ['notifications'])),
      /@capacitor-firebase\/messaging@8\.7\.0 needs @capacitor\/core >=9\.0\.0, but the game has 8\.6\.3/u,
    );
  }

  // The game's own firebase must be in the messaging plugin's peer range:
  // the kit's pinned range for the plugin the starter adds, else the
  // installed plugin's.
  {
    const root = createGame();
    const firebase = path.join(root, 'node_modules/firebase/package.json');
    mkdirSync(path.dirname(firebase), { recursive: true });
    writeFileSync(firebase, JSON.stringify({ name: 'firebase', version: '11.10.0' }));
    assert.throws(
      () => planCapacitorShellStarter(input(root, ['notifications'])),
      /@capacitor-firebase\/messaging 8\.7\.0 needs firebase \^12\.6\.0, but the game has 11\.10\.0/u,
    );
    writeFileSync(firebase, JSON.stringify({ name: 'firebase', version: '12.7.0' }));
    // In range: the plan goes ahead with the game's copy.
    assert.equal(
      planCapacitorShellStarter(input(root, ['notifications'])).notificationPlugins.length,
      2,
    );
    const plugin = path.join(root, 'node_modules/@capacitor-firebase/messaging/package.json');
    mkdirSync(path.dirname(plugin), { recursive: true });
    writeFileSync(
      plugin,
      JSON.stringify({
        name: '@capacitor-firebase/messaging',
        version: '8.7.0',
        peerDependencies: { firebase: '^13.0.0' },
      }),
    );
    // With the game's firebase installed, the plugin's own peer check reports it.
    assert.throws(
      () => planCapacitorShellStarter(input(root, ['notifications'])),
      /@capacitor-firebase\/messaging@8\.7\.0 needs firebase \^13\.0\.0, but the game has 12\.7\.0/u,
    );
    // Without it, the firebase the CLI would add is checked against the
    // installed plugin's range.
    rmSync(path.dirname(firebase), { recursive: true });
    assert.throws(
      () => planCapacitorShellStarter(input(root, ['notifications'])),
      /@capacitor-firebase\/messaging 8\.7\.0 needs firebase \^13\.0\.0, but this CLI would add 12\.19\.0/u,
    );
  }

  // @capacitor/push-notifications claims the same iOS push handler: refused.
  {
    const root = createGame();
    roots.push(root);
    const gamePackage = readJson(root, 'package.json');
    writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({
        ...gamePackage,
        dependencies: {
          ...(gamePackage.dependencies as Record<string, string>),
          '@capacitor/push-notifications': '8.0.0',
        },
      }),
    );
    assert.throws(
      () => planCapacitorShellStarter(input(root, ['notifications'])),
      /cannot run next to @capacitor\/push-notifications/u,
    );
  }

  // A declared but uninstalled plugin is refused before anything is written.
  {
    const root = createGame();
    roots.push(root);
    const gamePackage = readJson(root, 'package.json');
    writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({
        ...gamePackage,
        dependencies: {
          ...(gamePackage.dependencies as Record<string, string>),
          '@capacitor/local-notifications': '8.3.2',
        },
      }),
    );
    assert.throws(
      () => planCapacitorShellStarter(input(root, ['notifications'])),
      /declares @capacitor\/local-notifications but it is not installed/u,
    );
  }
} finally {
  for (const root of roots) {
    rmSync(root, { recursive: true, force: true });
  }
}

// The Android manifest drops SCHEDULE_EXACT_ALARM, which the local plugin adds.
{
  const plain = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<manifest xmlns:android="http://schemas.android.com/apk/res/android">',
    '    <application android:label="Game" />',
    '    <uses-permission android:name="android.permission.INTERNET" />',
    '</manifest>',
    '',
  ].join('\n');
  const hardened = applyAndroidManifestInexactAlarms(plain);
  assert.match(
    hardened,
    /<manifest xmlns:tools="http:\/\/schemas\.android\.com\/tools" xmlns:android=/u,
  );
  assert.ok(hardened.includes(`    ${androidInexactAlarmPermission}\n</manifest>`));
  assert.ok(androidManifestRemovesExactAlarm(hardened));
  assert.equal(applyAndroidManifestInexactAlarms(hardened), hardened, 'idempotent');
  assert.equal(androidManifestRemovesExactAlarm(plain), false);
  // Attribute order does not matter.
  assert.ok(androidManifestRemovesExactAlarm(
    '<uses-permission tools:node="remove" android:name="android.permission.SCHEDULE_EXACT_ALARM"/>',
  ));
  // Comments do not count, CRLF and an existing tools namespace are kept,
  // and a manifest without a closing root is left alone.
  const commented = plain.replace(
    '</manifest>',
    `<!-- ${androidInexactAlarmPermission} </manifest> -->\n</manifest>`,
  );
  assert.equal(androidManifestRemovesExactAlarm(commented), false);
  const fixed = applyAndroidManifestInexactAlarms(commented);
  assert.ok(androidManifestRemovesExactAlarm(fixed));
  assert.ok(fixed.endsWith(`    ${androidInexactAlarmPermission}\n</manifest>\n`));
  const crlf = plain.replaceAll('\n', '\r\n')
    .replace('<manifest ', '<manifest xmlns:tools="http://schemas.android.com/tools" ');
  const crlfFixed = applyAndroidManifestInexactAlarms(crlf);
  assert.ok(crlfFixed.includes(`\r\n    ${androidInexactAlarmPermission}\r\n</manifest>`));
  assert.equal(crlfFixed.match(/xmlns:tools=/gu)?.length, 1);
  assert.equal(applyAndroidManifestInexactAlarms('<manifest/>'), '<manifest/>');
  // A self-closing root before a stray closing tag is left alone too.
  const selfClosing = '<manifest xmlns:android="a"/>\n<!-- --></manifest>';
  assert.equal(applyAndroidManifestInexactAlarms(selfClosing), selfClosing);
  // The kit's reference shell drops it already.
  assert.ok(
    androidManifestRemovesExactAlarm(
      readFileSync(
        path.join(kitRoot, 'apps/mobile-capacitor/android/app/src/main/AndroidManifest.xml'),
        'utf8',
      ),
    ),
  );
}

// The Android manifest declares the kit's advertising renderer as the one
// Firebase messaging service and removes the messaging plugin's (AR1).
{
  const plain = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<manifest xmlns:android="http://schemas.android.com/apk/res/android">',
    '    <application android:label="Game">',
    '        <activity android:name=".MainActivity" />',
    '    </application>',
    '</manifest>',
    '',
  ].join('\n');
  assert.equal(androidManifestRendersAdvertising(plain), false);
  const rendered = applyAndroidManifestAdvertisingRenderer(plain);
  assert.ok(androidManifestRendersAdvertising(rendered));
  assert.match(
    rendered,
    /<manifest xmlns:tools="http:\/\/schemas\.android\.com\/tools" xmlns:android=/u,
  );
  for (const line of androidAdvertisingRendererEntries) {
    assert.ok(rendered.includes(`        ${line}\n`), line);
  }
  // Inside <application>, after what it had.
  assert.ok(
    rendered.indexOf('.MainActivity') < rendered.indexOf(androidAdvertisingRendererService),
  );
  assert.ok(rendered.indexOf(androidMessagingPluginService) < rendered.indexOf('</application>'));
  assert.equal(applyAndroidManifestAdvertisingRenderer(rendered), rendered, 'idempotent');
  // A game-owned manifest without it gets every step it needs as a warning.
  const warned = androidAdvertisingRendererWarning(plain);
  assert.ok(warned);
  for (const step of [
    androidAdvertisingRendererService,
    androidMessagingPluginService,
    'readCapacitorAdvertisingPushRenderer',
    'shellRendersAdvertising',
  ]) {
    assert.ok(warned.includes(step), step);
  }
  assert.equal(androidAdvertisingRendererWarning(rendered), undefined);
  // The names the Android library reads.
  assert.equal(androidAdvertisingRendererService, 'dev.mpgd.capacitor.AdvertisingMessagingService');
  assert.equal(androidAdvertisingRendererMetaData, 'dev.mpgd.notifications.advertising_renderer');
  const library = readFileSync(
    path.join(
      kitRoot,
      'native-plugins/capacitor-game-services/android/src/main/java/dev/mpgd/capacitor/AdvertisingPushRenderer.java',
    ),
    'utf8',
  );
  assert.ok(library.includes(`"${androidAdvertisingRendererMetaData}"`));
  assert.ok(existsSync(path.join(
    kitRoot,
    'native-plugins/capacitor-game-services/android/src/main/java/dev/mpgd/capacitor/AdvertisingMessagingService.java',
  )));
  // Each part is needed: the plugin's service left in, the meta-data, or a comment.
  assert.equal(
    androidManifestRendersAdvertising(
      rendered.replace(/\s*<service[^>]*tools:node="remove" \/>/u, ''),
    ),
    false,
  );
  assert.equal(
    androidManifestRendersAdvertising(rendered.replace(/\s*<meta-data[^>]*\/>/u, '')),
    false,
  );
  assert.equal(
    androidManifestRendersAdvertising(
      plain.replace(
        '</application>',
        `<!-- ${androidAdvertisingRendererEntries.join('')} -->\n    </application>`,
      ),
    ),
    false,
  );
  // A part already there is not added again; an incomplete renderer is left alone.
  const removalOnly = plain.replace(
    '</application>',
    `    <service android:name='${androidMessagingPluginService}' tools:node='remove' />\n    </application>`,
  ).replace('<manifest ', '<manifest xmlns:tools="http://schemas.android.com/tools" ');
  const completed = applyAndroidManifestAdvertisingRenderer(removalOnly);
  assert.ok(androidManifestRendersAdvertising(completed));
  assert.equal(completed.split(androidMessagingPluginService).length - 1, 1);
  const rendererOnly = rendered.replace(/\s*<service[^>]*tools:node="remove" \/>/u, '');
  const restored = applyAndroidManifestAdvertisingRenderer(rendererOnly);
  assert.ok(androidManifestRendersAdvertising(restored));
  assert.equal(restored.split(androidAdvertisingRendererService).length - 1, 1);
  const incomplete = rendered.replace(/\s*<meta-data[^>]*\/>/u, '');
  assert.equal(applyAndroidManifestAdvertisingRenderer(incomplete), incomplete);
  // An incomplete renderer without the removal gets only the removal.
  const incompleteAlone = incomplete.replace(/\s*<service[^>]*tools:node="remove" \/>/u, '');
  const removalAdded = applyAndroidManifestAdvertisingRenderer(incompleteAlone);
  assert.equal(removalAdded.split(androidAdvertisingRendererService).length - 1, 1);
  assert.equal(removalAdded.split(androidMessagingPluginService).length - 1, 1);
  assert.ok(androidAdvertisingRendererWarning(removalAdded));
  // Mismatched quotes do not count as the attribute.
  assert.equal(
    androidManifestRendersAdvertising(
      completed.replace(
        `android:name='${androidMessagingPluginService}'`,
        `android:name="${androidMessagingPluginService}'`,
      ),
    ),
    false,
  );
  // A self-closed renderer is not completed by another service's body.
  const selfClosedRenderer = plain.replace(
    '</application>',
    [
      `    <service android:name="${androidAdvertisingRendererService}" />`,
      '        <service android:name=".Other">',
      '            <intent-filter><action android:name="com.google.firebase.MESSAGING_EVENT" /></intent-filter>',
      `            <meta-data android:name="${androidAdvertisingRendererMetaData}" android:value="true" />`,
      '        </service>',
      `        <service android:name="${androidMessagingPluginService}" tools:node="remove" />`,
      '    </application>',
    ].join('\n'),
  );
  assert.equal(androidManifestRendersAdvertising(selfClosedRenderer), false);
  // CRLF is kept, and a manifest without an <application> body is left alone.
  const crlf = applyAndroidManifestAdvertisingRenderer(plain.replaceAll('\n', '\r\n'));
  assert.ok(androidManifestRendersAdvertising(crlf));
  assert.equal(crlf.replaceAll('\r\n', '').includes('\n'), false);
  const bare = '<manifest xmlns:android="a">\n    <application android:label="Game" />\n</manifest>\n';
  assert.equal(applyAndroidManifestAdvertisingRenderer(bare), bare);
}

// AR1's renderer and L1's store policy edit the same newly generated
// manifest, in that order: both survive, the tools namespace is bound once,
// and applying both again changes nothing.
{
  const template = readFileSync(
    path.join(kitRoot, 'apps/mobile-capacitor/android/app/src/main/AndroidManifest.xml'),
    'utf8',
  )
    .replace(/\s*<uses-permission[^>]*SCHEDULE_EXACT_ALARM[^>]*\/>/u, '')
    // L1 must write its AD_ID line itself, after AR1's entries.
    .replace(/\s*<uses-permission[^>]*permission\.AD_ID[^>]*\/>/u, '');
  const once = (manifest: string): string =>
    applyAndroidManifestAdId(
      applyAndroidManifestOrientation(
        applyAndroidManifestAdvertisingRenderer(applyAndroidManifestInexactAlarms(manifest)),
        'landscape',
      ),
      false,
    );
  const final = once(template);
  assert.ok(androidManifestRendersAdvertising(final));
  assert.ok(androidManifestRemovesExactAlarm(final));
  assert.equal(final.match(/xmlns:tools=/gu)?.length, 1);
  assert.match(final, /android:screenOrientation="sensorLandscape"/u);
  assert.equal(final.match(/permission\.AD_ID/gu)?.length, 1);
  assert.match(final, /com\.google\.android\.gms\.permission\.AD_ID"[^>]*tools:node="remove"/u);
  assert.equal(once(final), final, 'idempotent');
}

console.info('Capacitor shell notifications checks passed.');
