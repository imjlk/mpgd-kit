import assert from 'node:assert/strict';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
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

/** What `cap add` leaves behind, as far as the initializer checks it. */
function writeGeneratedNativeProject(shellRoot: string, platform: string): void {
  const files: Record<string, string> = platform === 'android'
    ? {
        'android/gradlew': 'generated-native-project',
        'android/build.gradle': 'apply from: "variables.gradle"',
        'android/variables.gradle': 'generated-native-project',
        'android/gradle/wrapper/gradle-wrapper.jar': 'generated-native-project',
        'android/gradle/wrapper/gradle-wrapper.properties': 'generated-native-project',
        'android/settings.gradle': "include ':app'\napply from: 'capacitor.settings.gradle'",
        'android/capacitor.settings.gradle': 'generated-native-project',
        'android/app/build.gradle': [
          `namespace "${appId}"`,
          `applicationId "${appId}"`,
          "apply from: 'capacitor.build.gradle'",
        ].join('\n'),
        'android/app/capacitor.build.gradle':
          'apply from: "../capacitor-cordova-android-plugins/cordova.variables.gradle"',
        'android/app/proguard-rules.pro': '# Add project specific ProGuard rules here.\n',
        'android/capacitor-cordova-android-plugins/cordova.variables.gradle': 'generated-native-project',
        'android/app/src/main/AndroidManifest.xml': [
          `<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="${appId}">`,
          '<application android:label="@string/app_name" android:theme="@style/AppTheme">',
          '<activity android:name=".MainActivity" android:exported="true"><intent-filter>',
          '<action android:name="android.intent.action.MAIN"/>',
          '<category android:name="android.intent.category.LAUNCHER"/>',
          '</intent-filter></activity></application></manifest>',
        ].join(''),
        'android/app/src/main/res/values/strings.xml':
          `<resources><string name="app_name">${displayName}</string></resources>`,
        'android/app/src/main/res/values/styles.xml':
          '<resources><style name="AppTheme" /></resources>',
        'android/app/src/main/java/dev/example/integrity/MainActivity.java':
          `package ${appId}; import com.getcapacitor.BridgeActivity; public class MainActivity extends BridgeActivity {}`,
      }
    : {
        'ios/App/App.xcodeproj/project.pbxproj': [
          'AAAAAAAA /* App */ = { isa = PBXNativeTarget; name = App; buildConfigurationList = BBBBBBBB; buildPhases = (11111111 /* Sources */); productReference = 77777777 /* App.app */; productType = "com.apple.product-type.application"; };',
          '77777777 /* App.app */ = { isa = PBXFileReference; explicitFileType = wrapper.application; path = App.app; sourceTree = BUILT_PRODUCTS_DIR; };',
          '11111111 /* Sources */ = { isa = PBXSourcesBuildPhase; files = (22222222 /* SceneDelegate.swift in Sources */); };',
          '22222222 /* SceneDelegate.swift in Sources */ = { isa = PBXBuildFile; fileRef = 33333333 /* SceneDelegate.swift */; };',
          '33333333 /* SceneDelegate.swift */ = { isa = PBXFileReference; path = SceneDelegate.swift; sourceTree = "<group>"; };',
          'BBBBBBBB /* App configurations */ = { isa = XCConfigurationList; buildConfigurations = (',
          '  CCCCCCCC /* Debug */, DDDDDDDD /* Release */,); };',
          `CCCCCCCC /* Debug */ = { isa = XCBuildConfiguration; buildSettings = { PRODUCT_BUNDLE_IDENTIFIER = ${appId}; }; };`,
          `DDDDDDDD /* Release */ = { isa = XCBuildConfiguration; buildSettings = { PRODUCT_BUNDLE_IDENTIFIER = ${appId}; INFOPLIST_FILE = App/Info.plist; }; };`,
          '/* SceneDelegate.swift in Sources */',
          '/* Main.storyboard in Resources */',
          '/* LaunchScreen.storyboard in Resources */',
          '/* Assets.xcassets in Resources */',
        ].join('\n'),
        'ios/App/App/AppDelegate.swift': 'generated-native-project',
        'ios/App/App/SceneDelegate.swift': 'class SceneDelegate: UIResponder, UIWindowSceneDelegate {}',
        'ios/App/App/Info.plist': [
          '<plist><dict>',
          `<key>CFBundleDisplayName</key><string>${displayName}</string>`,
          '<key>CFBundleExecutable</key><string>$(EXECUTABLE_NAME)</string>',
          '<key>CFBundleIdentifier</key><string>$(PRODUCT_BUNDLE_IDENTIFIER)</string>',
          '<key>CFBundleName</key><string>$(PRODUCT_NAME)</string>',
          '<key>CFBundlePackageType</key><string>APPL</string>',
          '<key>CFBundleShortVersionString</key><string>$(MARKETING_VERSION)</string>',
          '<key>CFBundleVersion</key><string>$(CURRENT_PROJECT_VERSION)</string>',
          '</dict></plist>',
        ].join(''),
        'ios/App/App/Base.lproj/Main.storyboard': 'generated-native-project',
        'ios/App/App/Base.lproj/LaunchScreen.storyboard': 'generated-native-project',
        'ios/App/App/Assets.xcassets/Contents.json': 'generated-native-project',
        'ios/App/CapApp-SPM/Package.swift': 'generated-native-project',
      };
  for (const [relative, content] of Object.entries(files)) {
    const file = path.join(shellRoot, relative);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
  if (platform === 'android') {
    chmodSync(path.join(shellRoot, 'android/gradlew'), 0o755);
  }
}

/** A runner whose `cap add` leaves the generated project. */
function createRunner(root: string, shellRoot: string): {
  readonly commands: string[];
  run(command: string, args: readonly string[], cwd: string): void;
} {
  const commands: string[] = [];
  return {
    commands,
    run(command: string, args: readonly string[], cwd: string): void {
      assert.equal(cwd, realpathSync(root));
      commands.push(`${command} ${args.join(' ')}`);
      if (args[0] === 'install') {
        const cli = path.join(shellRoot, 'node_modules/.bin/cap');
        mkdirSync(path.dirname(cli), { recursive: true });
        writeFileSync(cli, 'pinned-capacitor-cli');
      }
      if (args.at(-2) === 'add') {
        writeGeneratedNativeProject(shellRoot, String(args.at(-1)));
      }
    },
  };
}

const syncedPlatforms = (commands: readonly string[]): (string | undefined)[] =>
  commands.filter((command) => / cap sync (?:android|ios)$/u.test(command))
    .map((command) => command.split(' ').at(-1));
const integrityWarnings = (warnings: readonly string[]): string[] =>
  warnings.filter((warning) => warning.startsWith(`${playIntegrityProviderId}:`));

const roots: string[] = [];
try {
  // A new shell gets the kit plugin at the kit's version, recorded for Android.
  {
    const root = createGame();
    roots.push(root);
    const shellRoot = path.join(root, 'apps/mobile-capacitor');
    const runner = createRunner(root, shellRoot);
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
    const rerun = createRunner(root, shellRoot);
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
    materializeCapacitorShellStarter(dropped, createRunner(root, shellRoot));
    assert.equal(
      (readJson(root, 'apps/mobile-capacitor/package.json').dependencies as Record<string, string>)[
        playIntegrityPlugin
      ],
      kitPlugin.version,
    );
    // Asking for it again restores the manifest entry.
    materializeCapacitorShellStarter(
      planCapacitorShellStarter(input(root, ['play-integrity'])),
      createRunner(root, shellRoot),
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
    const shellRoot = path.join(root, 'apps/mobile-capacitor');
    materializeCapacitorShellStarter(
      planCapacitorShellStarter(input(root, ['analytics', 'play-integrity'])),
      createRunner(root, shellRoot),
    );
    const manifest = readJson(root, 'apps/mobile-capacitor/mpgd.native-shell.json');
    assert.deepEqual(Object.keys(manifest.providers as object), ['analytics', 'play-integrity']);
    const rerun = createRunner(root, shellRoot);
    materializeCapacitorShellStarter(planCapacitorShellStarter(input(root)), rerun);
    assert.deepEqual(syncedPlatforms(rerun.commands), ['android', 'ios']);
  }

  // The version: the game's installed copy before the CLI's pin before the kit checkout.
  {
    const root = createGame();
    roots.push(root);
    const plan = (cliDevelopmentDependencies: Record<string, unknown>, capacitorVersion = '8.6.3') =>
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
