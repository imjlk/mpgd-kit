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

import { satisfies } from 'semver';

import {
  inspectNativeStorePolicy,
  reportNativeStorePolicy,
} from '../../../tools/target/native-store-policy.js';
import {
  analyticsPlugin,
  analyticsPluginVersion,
  androidManifestsKeepAnalyticsOff,
  applyAndroidManifestAnalyticsCollectionOff,
  applyIosInfoPlistAnalyticsCollectionOff,
  inspectAnalyticsShell,
  inspectAndroidManifestAnalyticsCollection,
  inspectIosInfoPlistAnalyticsCollectionOff,
  iosInfoPlistKeepsAnalyticsOff,
  iosInfoPlistsKeepAnalyticsOff,
  materializeNativeAnalyticsCollectionOff,
  nativeShellKeepsAnalyticsOff,
  planAnalyticsProvider,
  readAndroidManifestAnalyticsCollection,
  readAndroidReleaseAnalyticsCollection,
  shellUsesFirebaseAnalytics,
} from '../src/analytics-starter.js';
import {
  applyCapacitorShellStarter,
  materializeCapacitorShellStarter,
  planCapacitorShellStarter,
} from '../src/capacitor-shell-starter.js';
import { runMpgdCli } from '../src/index.js';
import { addIosAppResource } from '../src/native-shell-store-policy.js';

// `mpgd target init capacitor --providers analytics`.

/**
 * The reference shell lives in the checkout, not next to the compiled test:
 * the prepared CI lane runs this entry from its emit root.
 */
function resolveKitRoot(): string {
  const candidates = [
    process.env.MPGD_TOOLS_EMIT_SOURCE_ROOT,
    process.cwd(),
    fileURLToPath(new URL('../../..', import.meta.url)),
  ];
  for (const root of candidates) {
    if (root !== undefined && root.length > 0
      && existsSync(path.join(root, 'apps/mobile-capacitor/android/app/build.gradle'))) {
      return root;
    }
  }
  throw new Error(`Cannot locate the kit checkout from ${candidates.join(', ')}.`);
}

const kitRoot = resolveKitRoot();
const referenceShell = path.join(kitRoot, 'apps/mobile-capacitor');
const referenceManifest = readFileSync(
  path.join(referenceShell, 'android/app/src/main/AndroidManifest.xml'),
  'utf8',
);
const referencePlist = readFileSync(path.join(referenceShell, 'ios/App/App/Info.plist'), 'utf8');
const kitAdapter = JSON.parse(
  readFileSync(path.join(kitRoot, 'adapters/capacitor/package.json'), 'utf8'),
) as {
  readonly version: string;
  readonly exports: Record<string, unknown>;
  readonly peerDependencies: Record<string, string>;
  readonly devDependencies: Record<string, string>;
};
const collectionOff = '<meta-data android:name="firebase_analytics_collection_enabled" android:value="false" />';

// The adapter accepts the plugin version the CLI installs, and is tested with it.
assert.ok(kitAdapter.exports['./analytics'] !== undefined);
assert.ok(
  satisfies(analyticsPluginVersion, kitAdapter.peerDependencies[analyticsPlugin] ?? ''),
  `the adapter's ${analyticsPlugin} peer must accept ${analyticsPluginVersion}`,
);
assert.equal(kitAdapter.devDependencies[analyticsPlugin], analyticsPluginVersion);

// The collection default on the Capacitor template files the reference shell keeps.
{
  assert.equal(readAndroidManifestAnalyticsCollection(referenceManifest), undefined);
  const manifest = applyAndroidManifestAnalyticsCollectionOff(referenceManifest);
  assert.match(
    manifest,
    new RegExp(`\\n {8}${collectionOff.replaceAll('.', '\\.')}\\n {4}</application>`, 'u'),
  );
  assert.equal(readAndroidManifestAnalyticsCollection(manifest), 'false');
  assert.equal(
    applyAndroidManifestAnalyticsCollectionOff(manifest),
    manifest,
    'the manifest patch is idempotent',
  );
  // CRLF files keep their line endings.
  assert.ok(
    applyAndroidManifestAnalyticsCollectionOff(referenceManifest.replaceAll('\n', '\r\n'))
      .includes(`\r\n        ${collectionOff}\r\n    </application>`),
  );
  // A commented-out entry does not count, and a default the game set stays.
  assert.equal(readAndroidManifestAnalyticsCollection(`<!-- ${collectionOff} -->`), undefined);
  const on = referenceManifest.replace(
    '</application>',
    "<meta-data android:value='true' android:name='firebase_analytics_collection_enabled'/>\n    </application>",
  );
  assert.equal(readAndroidManifestAnalyticsCollection(on), 'true');
  assert.equal(applyAndroidManifestAnalyticsCollectionOff(on), on);
  // A manifest without an application element is left alone.
  assert.equal(applyAndroidManifestAnalyticsCollectionOff('<manifest />'), '<manifest />');
  const unclosed = '<manifest><application></manifest>';
  assert.equal(applyAndroidManifestAnalyticsCollectionOff(unclosed), unclosed);
  // Gradle merges the release source set's manifest over the main one.
  const releaseOn = `<manifest><application>${
    collectionOff.replace('"false" />', '"true" tools:replace="android:value" />')
  }</application></manifest>`;
  assert.equal(readAndroidReleaseAnalyticsCollection(manifest, releaseOn), 'true');
  assert.equal(readAndroidReleaseAnalyticsCollection(manifest, undefined), 'false');
  assert.equal(readAndroidReleaseAnalyticsCollection(manifest, '<manifest />'), 'false');
  assert.equal(
    readAndroidReleaseAnalyticsCollection(
      referenceManifest,
      `<manifest><application>${collectionOff}</application></manifest>`,
    ),
    'false',
  );
  assert.equal(
    readAndroidReleaseAnalyticsCollection(
      manifest,
      '<manifest><application><meta-data android:name="firebase_analytics_collection_enabled" tools:node="remove" /></application></manifest>',
    ),
    '',
    'a release entry that removes the main one leaves the default on',
  );

  // Firebase reads the application's meta-data. An entry of the same name on
  // an activity, a service, or outside <application> sets nothing, wherever
  // it stands in the file, and must neither pass the check nor stop the patch.
  const onActivity = referenceManifest.replace(
    /(<activity\b[^>]*>)/u,
    `$1\n            ${collectionOff}`,
  );
  assert.notEqual(onActivity, referenceManifest);
  assert.deepEqual(inspectAndroidManifestAnalyticsCollection(onActivity), { state: 'unset' });
  assert.equal(androidManifestsKeepAnalyticsOff(onActivity, undefined), false);
  const patchedBesideActivity = applyAndroidManifestAnalyticsCollectionOff(onActivity);
  assert.deepEqual(inspectAndroidManifestAnalyticsCollection(patchedBesideActivity), {
    state: 'set',
    value: 'false',
  });
  assert.equal(
    patchedBesideActivity.split(collectionOff).length,
    3,
    'the application gets its own entry',
  );
  for (const misplaced of [
    `<manifest>${collectionOff}<application /></manifest>`,
    `<manifest><application><service android:name=".S">${collectionOff}</service></application></manifest>`,
    `<manifest><queries>${collectionOff}</queries><application></application></manifest>`,
  ]) {
    assert.deepEqual(
      inspectAndroidManifestAnalyticsCollection(misplaced),
      { state: 'unset' },
      misplaced,
    );
  }
  // An application-level "true" is read although an activity says "false" first.
  const activityOffApplicationOn = `<manifest><application><activity android:name=".A">${collectionOff}</activity>${
    collectionOff.replace('"false"', '"true"')
  }</application></manifest>`;
  assert.deepEqual(inspectAndroidManifestAnalyticsCollection(activityOffApplicationOn), {
    state: 'set',
    value: 'true',
  });
  // The patch goes to the application's own end tag: a later element or a
  // comment that spells the tag does not move it.
  const trailing = `<manifest><application>\n    </application>\n    <!-- </application> -->\n    <queries />\n</manifest>`;
  assert.equal(
    applyAndroidManifestAnalyticsCollectionOff(trailing),
    `<manifest><application>\n        ${collectionOff}\n    </application>\n    <!-- </application> -->\n    <queries />\n</manifest>`,
  );
  // A ">" inside an attribute value does not end the tag early.
  assert.deepEqual(
    inspectAndroidManifestAnalyticsCollection(
      `<manifest><application android:label="a > b">${collectionOff}</application></manifest>`,
    ),
    { state: 'set', value: 'false' },
  );
  // A manifest that cannot be followed answers "unknown", never yes or no,
  // and is not edited.
  for (const unreadable of [
    '',
    'not xml',
    `<manifest><application>${collectionOff}</manifest>`,
    `<manifest><application>${collectionOff}</application>`,
    `<manifest><application>${collectionOff}</application><application /></manifest>`,
    `<resources>${collectionOff}</resources>`,
    `<manifest><application><meta-data android:name="a" android:name="b" /></application></manifest>`,
  ]) {
    assert.deepEqual(
      inspectAndroidManifestAnalyticsCollection(unreadable),
      { state: 'unknown' },
      unreadable,
    );
    assert.equal(androidManifestsKeepAnalyticsOff(unreadable, undefined), 'unknown');
    assert.equal(readAndroidManifestAnalyticsCollection(unreadable), undefined);
    assert.equal(applyAndroidManifestAnalyticsCollectionOff(unreadable), unreadable);
  }
  // An unreadable release manifest may override the main one, so the answer is unknown.
  assert.equal(androidManifestsKeepAnalyticsOff(manifest, '<manifest><application>'), 'unknown');
  assert.equal(androidManifestsKeepAnalyticsOff(manifest, undefined), true);
  assert.equal(
    androidManifestsKeepAnalyticsOff(manifest, ''),
    true,
    'an empty source is a missing release manifest',
  );
  assert.equal(androidManifestsKeepAnalyticsOff(on, undefined), false);

  assert.equal(iosInfoPlistKeepsAnalyticsOff(referencePlist), false);
  const plist = applyIosInfoPlistAnalyticsCollectionOff(referencePlist);
  assert.match(
    plist,
    /\t<key>FIREBASE_ANALYTICS_COLLECTION_ENABLED<\/key>\n\t<false\/>\n<\/dict>\n<\/plist>\s*$/u,
  );
  assert.equal(iosInfoPlistKeepsAnalyticsOff(plist), true);
  assert.equal(
    applyIosInfoPlistAnalyticsCollectionOff(plist),
    plist,
    'the plist patch is idempotent',
  );
  const plistOn = plist.replace('<false/>\n</dict>', '<true/>\n</dict>');
  assert.equal(iosInfoPlistKeepsAnalyticsOff(plistOn), false);

  // Only the root dictionary's key counts: the same key inside another value
  // is that value's, wherever it stands in the file.
  const nestedOff = referencePlist.replace(
    /<dict>/u,
    '<dict>\n\t<key>Nested</key>\n\t<dict>\n\t\t<key>FIREBASE_ANALYTICS_COLLECTION_ENABLED</key>\n\t\t<false/>\n\t</dict>',
  );
  assert.deepEqual(inspectIosInfoPlistAnalyticsCollectionOff(nestedOff), { state: 'unset' });
  assert.equal(iosInfoPlistKeepsAnalyticsOff(nestedOff), false);
  const nestedThenRoot = applyIosInfoPlistAnalyticsCollectionOff(nestedOff);
  assert.deepEqual(inspectIosInfoPlistAnalyticsCollectionOff(nestedThenRoot), {
    state: 'set',
    value: true,
  });
  assert.equal(nestedThenRoot.split('FIREBASE_ANALYTICS_COLLECTION_ENABLED').length, 3);
  // A nested "off" before the root's "on" does not hide the root's value.
  assert.deepEqual(
    inspectIosInfoPlistAnalyticsCollectionOff(
      nestedThenRoot.replace(/<false\/>\n<\/dict>\n<\/plist>/u, '<true/>\n</dict>\n</plist>'),
    ),
    { state: 'set', value: false },
  );
  // A commented-out entry does not count.
  assert.deepEqual(
    inspectIosInfoPlistAnalyticsCollectionOff(
      referencePlist.replace(
        /<dict>/u,
        '<dict>\n\t<!-- <key>FIREBASE_ANALYTICS_COLLECTION_ENABLED</key><false/> -->',
      ),
    ),
    { state: 'unset' },
  );
  // A file that is not a dictionary of pairs is unknown, and is not patched by guesswork.
  for (const unreadable of [
    '',
    '<plist><array/></plist>',
    '<plist><dict><key>A</key></dict></plist>',
    '<plist><dict>',
  ]) {
    assert.deepEqual(
      inspectIosInfoPlistAnalyticsCollectionOff(unreadable),
      { state: 'unknown' },
      unreadable,
    );
    assert.equal(iosInfoPlistKeepsAnalyticsOff(unreadable), false);
    assert.throws(
      () => applyIosInfoPlistAnalyticsCollectionOff(unreadable),
      /not a property list/u,
    );
  }
  assert.equal(iosInfoPlistsKeepAnalyticsOff([plist]), true);
  assert.equal(iosInfoPlistsKeepAnalyticsOff([plist, plistOn]), false);
  assert.equal(iosInfoPlistsKeepAnalyticsOff([plist, '<plist>']), 'unknown');
  assert.equal(
    iosInfoPlistsKeepAnalyticsOff(['<plist>', referencePlist]),
    false,
    'a file that leaves it on decides',
  );

  // The preflight says "could not be read" for such a file instead of "collects by default".
  {
    const shellPackage = { dependencies: { [analyticsPlugin]: analyticsPluginVersion } };
    const issuesFor = (androidManifest: string): readonly string[] =>
      inspectAnalyticsShell({ platform: 'android', shellApp: '/nonexistent', shellPackage, androidManifest })
        .filter((issue) => issue.level === 'warning')
        .map((issue) => issue.message);
    assert.deepEqual(issuesFor(manifest), []);
    assert.match(issuesFor(on).join('\n'), /leaves Firebase collecting/u);
    assert.match(issuesFor('<manifest><application>').join('\n'), /could not be read.*unknown/u);
    const iosIssues = inspectAnalyticsShell({
      platform: 'ios',
      shellApp: '/nonexistent',
      shellPackage,
      iosInfoPlist: plist,
      iosSmokeInfoPlist: '<plist><array/></plist>',
    }).map((issue) => issue.message);
    assert.equal(iosIssues.length, 1);
    assert.match(iosIssues[0] ?? '', /iOS Info\.plist could not be read/u);
  }
  assert.equal(
    applyIosInfoPlistAnalyticsCollectionOff(plistOn),
    plistOn,
    'a default the game set stays',
  );
}

function createGame(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'mpgd-capacitor-analytics-'));
  const writeJson = (relative: string, value: unknown): void => {
    const file = path.join(root, relative);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
  };
  writeJson('package.json', {
    name: '@game/analytics',
    private: true,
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
  return root;
}

const appId = 'dev.example.analytics';
const input = (root: string, providerIds?: readonly string[]) => ({
  gameRoot: root,
  appId,
  displayName: 'Analytics Game',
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
          '<resources><string name="app_name">Analytics Game</string></resources>',
        'android/app/src/main/res/values/styles.xml':
          '<resources><style name="AppTheme" /></resources>',
        'android/app/src/main/java/dev/example/analytics/MainActivity.java':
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
          '<key>CFBundleDisplayName</key><string>Analytics Game</string>',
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

/** A runner whose `cap add` leaves the generated project, then lets a case alter it. */
function createRunner(
  root: string,
  shellRoot: string,
  afterAdd: (platform: string) => void = () => undefined,
): {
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
        const platform = String(args.at(-1));
        writeGeneratedNativeProject(shellRoot, platform);
        afterAdd(platform);
      }
    },
  };
}

const collectionOn = collectionOff.replace('"false"', '"true"');
const syncedPlatforms = (commands: readonly string[]): (string | undefined)[] =>
  commands.filter((command) => / cap sync (?:android|ios)$/u.test(command))
    .map((command) => command.split(' ').at(-1));

const roots: string[] = [];
try {
  // The initializer turns collection off in the native projects it generates,
  // and leaves a project that already exists as the game has it.
  {
    const root = createGame();
    roots.push(root);
    const shellRoot = path.join(root, 'apps/mobile-capacitor');
    const manifestFile = path.join(shellRoot, 'android/app/src/main/AndroidManifest.xml');
    const plistFile = path.join(shellRoot, 'ios/App/App/Info.plist');
    const runner = createRunner(root, shellRoot);
    const { commands } = runner;
    const plan = planCapacitorShellStarter(input(root, ['analytics']));
    assert.deepEqual(plan.nativePlatformsToAdd, ['android', 'ios']);
    materializeCapacitorShellStarter(plan, runner);
    assert.equal(
      commands.filter((command) => / cap add (?:android|ios)$/u.test(command)).length,
      2,
    );
    assert.equal(
      readAndroidManifestAnalyticsCollection(readFileSync(manifestFile, 'utf8')),
      'false',
    );
    assert.equal(iosInfoPlistKeepsAnalyticsOff(readFileSync(plistFile, 'utf8')), true);
    // A simulator build reads its own plist, generated with the same default.
    const smokeFile = path.join(shellRoot, 'ios/App/App/Info-Smoke.plist');
    assert.equal(
      iosInfoPlistKeepsAnalyticsOff(
        plan.files.find((file) => file.path.endsWith('/Info-Smoke.plist'))?.content ?? '',
      ),
      true,
    );
    assert.equal(iosInfoPlistKeepsAnalyticsOff(readFileSync(smokeFile, 'utf8')), true);
    assert.equal(nativeShellKeepsAnalyticsOff(shellRoot, 'ios'), true);
    assert.equal(nativeShellKeepsAnalyticsOff(shellRoot, 'android'), true);
    // A release manifest that turns collection back on, or a simulator plist
    // without the key, is a project that collects by default.
    const releaseManifestFile = path.join(shellRoot, 'android/app/src/release/AndroidManifest.xml');
    mkdirSync(path.dirname(releaseManifestFile), { recursive: true });
    writeFileSync(
      releaseManifestFile,
      `<manifest><application>${collectionOn}</application></manifest>`,
    );
    assert.equal(nativeShellKeepsAnalyticsOff(shellRoot, 'android'), false);
    rmSync(path.dirname(releaseManifestFile), { recursive: true });
    const smokeWith = readFileSync(smokeFile, 'utf8');
    writeFileSync(
      smokeFile,
      smokeWith.replace(/<key>FIREBASE_ANALYTICS_COLLECTION_ENABLED<\/key>\s*<false\/>/u, ''),
    );
    assert.equal(nativeShellKeepsAnalyticsOff(shellRoot, 'ios'), false);
    assert.ok(
      planCapacitorShellStarter(input(root)).warnings.some((warning) =>
        warning.includes('existing iOS project') && warning.includes('Info-Smoke.plist')),
    );
    writeFileSync(smokeFile, smokeWith);
    assert.equal(nativeShellKeepsAnalyticsOff(shellRoot, 'ios'), true);

    // The game removes both lines: a later run reports them and rewrites nothing.
    const manifestWithout = readFileSync(manifestFile, 'utf8').replace(collectionOff, '');
    const plistWithout = readFileSync(plistFile, 'utf8')
      .replace(/<key>FIREBASE_ANALYTICS_COLLECTION_ENABLED<\/key>\s*<false\/>/u, '');
    assert.equal(readAndroidManifestAnalyticsCollection(manifestWithout), undefined);
    assert.equal(iosInfoPlistKeepsAnalyticsOff(plistWithout), false);
    writeFileSync(manifestFile, manifestWithout);
    writeFileSync(plistFile, plistWithout);
    const later = planCapacitorShellStarter(input(root));
    assert.deepEqual(later.nativePlatformsToAdd, []);
    assert.equal(
      later.warnings.filter((warning) => warning.includes('collecting from the first launch')).length,
      2,
    );
    materializeCapacitorShellStarter(later, runner);
    assert.equal(readFileSync(manifestFile, 'utf8'), manifestWithout);
    assert.equal(readFileSync(plistFile, 'utf8'), plistWithout);

    // A generated project the step cannot switch off stops the run with the line to add.
    writeFileSync(manifestFile, '<manifest><application /></manifest>');
    assert.throws(
      () => materializeNativeAnalyticsCollectionOff(shellRoot, 'android'),
      (error: unknown) => error instanceof Error
        && /unexpected layout/u.test(error.message) && error.message.includes(collectionOff),
    );
    assert.equal(readFileSync(manifestFile, 'utf8'), '<manifest><application /></manifest>');
    rmSync(plistFile);
    assert.throws(
      () => materializeNativeAnalyticsCollectionOff(shellRoot, 'ios'),
      /FIREBASE_ANALYTICS_COLLECTION_ENABLED/u,
    );
    // A plist the edit cannot read ends in the same error, with the reason attached.
    writeFileSync(plistFile, '<plist><array></array></plist>');
    assert.throws(
      () => materializeNativeAnalyticsCollectionOff(shellRoot, 'ios'),
      (error: unknown) => error instanceof Error
        && /unexpected layout/u.test(error.message)
        && error.message.includes('<key>FIREBASE_ANALYTICS_COLLECTION_ENABLED</key><false/>')
        && error.cause instanceof Error
        && /not a property list with a root dictionary/u.test(error.cause.message),
    );
    assert.equal(readFileSync(plistFile, 'utf8'), '<plist><array></array></plist>');
    // A comment after the document does not make it unreadable: the entry goes into the root dictionary.
    writeFileSync(plistFile, '<plist><dict></dict></plist><!-- trailing -->');
    materializeNativeAnalyticsCollectionOff(shellRoot, 'ios');
    assert.equal(nativeShellKeepsAnalyticsOff(shellRoot, 'ios'), true);
    assert.ok(readFileSync(plistFile, 'utf8').endsWith('</dict></plist><!-- trailing -->'));
  }

  // One platform the step cannot switch off does not cost the other its
  // project: the run finishes, ends with the line to add, and a later run warns.
  {
    const root = createGame();
    roots.push(root);
    const shellRoot = path.join(root, 'apps/mobile-capacitor');
    const manifestFile = path.join(shellRoot, 'android/app/src/main/AndroidManifest.xml');
    const plistFile = path.join(shellRoot, 'ios/App/App/Info.plist');
    const runner = createRunner(root, shellRoot, (platform) => {
      if (platform === 'android') {
        writeFileSync(
          manifestFile,
          readFileSync(manifestFile, 'utf8').replace(
            '</application>',
            `${collectionOn}</application>`,
          ),
        );
      }
    });
    assert.throws(
      () => materializeCapacitorShellStarter(
        planCapacitorShellStarter(input(root, ['analytics'])),
        runner,
      ),
      (error: unknown) => error instanceof Error
        && error.message.startsWith('The generated Android project has an unexpected layout')
        && error.message.includes(collectionOff)
        && !error.message.includes('iOS')
        && error.message.endsWith('The rest of the shell is in place.'),
    );
    assert.equal(
      runner.commands.filter((command) => / cap add (?:android|ios)$/u.test(command)).length,
      2,
    );
    assert.equal(iosInfoPlistKeepsAnalyticsOff(readFileSync(plistFile, 'utf8')), true);
    assert.equal(
      readAndroidManifestAnalyticsCollection(readFileSync(manifestFile, 'utf8')),
      'true',
    );

    const later = planCapacitorShellStarter(input(root, ['analytics']));
    assert.deepEqual(later.nativePlatformsToAdd, []);
    assert.deepEqual(later.changedFiles, []);
    const reported = later.warnings
      .filter((warning) => warning.includes('collecting from the first launch'));
    assert.equal(reported.length, 1);
    assert.ok(
      reported[0]?.includes('existing Android project') && reported[0].includes(collectionOff),
    );
    const before = runner.commands.length;
    materializeCapacitorShellStarter(later, runner);
    assert.deepEqual(syncedPlatforms(runner.commands.slice(before)), ['android', 'ios']);
    assert.equal(
      readAndroidManifestAnalyticsCollection(readFileSync(manifestFile, 'utf8')),
      'true',
    );
  }

  // Both platforms: one error names both lines.
  {
    const root = createGame();
    roots.push(root);
    const shellRoot = path.join(root, 'apps/mobile-capacitor');
    const manifestFile = path.join(shellRoot, 'android/app/src/main/AndroidManifest.xml');
    const plistFile = path.join(shellRoot, 'ios/App/App/Info.plist');
    const runner = createRunner(root, shellRoot, (platform) => {
      const [file, close, entry] = platform === 'android'
        ? [manifestFile, '</application>', collectionOn]
        : [plistFile, '</dict></plist>', '<key>FIREBASE_ANALYTICS_COLLECTION_ENABLED</key><true/>'];
      writeFileSync(file, readFileSync(file, 'utf8').replace(close, `${entry}${close}`));
    });
    assert.throws(
      () => materializeCapacitorShellStarter(
        planCapacitorShellStarter(input(root, ['analytics'])),
        runner,
      ),
      (error: unknown) => error instanceof Error
        && error.message.includes('The generated Android project')
        && error.message.includes(collectionOff)
        && error.message.includes('The generated iOS project')
        && error.message.includes('<key>FIREBASE_ANALYTICS_COLLECTION_ENABLED</key><false/>')
        && error.message.endsWith('The rest of the shell is in place.'),
    );
  }

  // A later failure does not hide the line to add.
  {
    const root = createGame();
    roots.push(root);
    const shellRoot = path.join(root, 'apps/mobile-capacitor');
    const manifestFile = path.join(shellRoot, 'android/app/src/main/AndroidManifest.xml');
    const runner = createRunner(root, shellRoot, (platform) => {
      if (platform === 'android') {
        writeFileSync(
          manifestFile,
          readFileSync(manifestFile, 'utf8').replace(
            '</application>',
            `${collectionOn}</application>`,
          ),
        );
      } else {
        rmSync(path.join(shellRoot, 'ios/App/App/AppDelegate.swift'));
      }
    });
    assert.throws(
      () => materializeCapacitorShellStarter(
        planCapacitorShellStarter(input(root, ['analytics'])),
        runner,
      ),
      (error: unknown) => error instanceof Error
        && error.message.startsWith('The generated Android project has an unexpected layout')
        && error.message.includes(collectionOff)
        && error.cause instanceof Error
        && error.message.endsWith(error.cause.message),
    );
  }

  // A shell whose native projects already exist gets the plugin through cap
  // sync; its projects are reported, not rewritten.
  {
    const root = createGame();
    roots.push(root);
    const shellRoot = path.join(root, 'apps/mobile-capacitor');
    const manifestFile = path.join(shellRoot, 'android/app/src/main/AndroidManifest.xml');
    const plistFile = path.join(shellRoot, 'ios/App/App/Info.plist');
    const runner = createRunner(root, shellRoot);
    materializeCapacitorShellStarter(planCapacitorShellStarter(input(root)), runner);
    const manifestBefore = readFileSync(manifestFile, 'utf8');
    const plistBefore = readFileSync(plistFile, 'utf8');
    assert.equal(readAndroidManifestAnalyticsCollection(manifestBefore), undefined);
    assert.equal(iosInfoPlistKeepsAnalyticsOff(plistBefore), false);
    const plan = planCapacitorShellStarter(input(root, ['analytics']));
    assert.deepEqual(plan.nativePlatformsToAdd, []);
    assert.equal(
      plan.warnings.filter((warning) => warning.includes('collecting from the first launch')).length,
      2,
    );
    const before = runner.commands.length;
    materializeCapacitorShellStarter(plan, runner);
    assert.deepEqual(syncedPlatforms(runner.commands.slice(before)), ['android', 'ios']);
    assert.equal(readFileSync(manifestFile, 'utf8'), manifestBefore);
    assert.equal(readFileSync(plistFile, 'utf8'), plistBefore);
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
    console.warn = (): void => undefined;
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
        'Analytics Game',
        '--providers',
        'analytics',
        '--dry-run',
      ]);
    } finally {
      console.info = info;
      console.warn = warn;
    }
    assert.ok(
      lines.includes(
        `Would install analytics plugin ${analyticsPlugin}@${analyticsPluginVersion} into the shell `
          + 'for android and ios; cap add or cap sync registers it.',
      ),
      lines.join('\n'),
    );
  }

  // A fresh shell gets the plugin and a manifest entry; the game does not change.
  {
    const root = createGame();
    roots.push(root);
    const gameBefore = readFileSync(path.join(root, 'package.json'), 'utf8');
    const plan = planCapacitorShellStarter(input(root, ['analytics']));
    assert.deepEqual(plan.analyticsPlugins, [
      { packageName: analyticsPlugin, version: analyticsPluginVersion },
    ]);
    assert.deepEqual(plan.crashReportingPlugins, []);
    assert.deepEqual(plan.notificationPlugins, []);
    assert.deepEqual(plan.providerPlugins, []);
    assert.equal(
      plan.changedFiles.includes('package.json'),
      false,
      'the game package is unchanged',
    );
    for (const file of [
      'android/app/google-services.json',
      'ios/App/App/GoogleService-Info.plist',
    ]) {
      assert.ok(
        plan.warnings.some((warning) => warning.startsWith('analytics:') && warning.includes(file)),
        `the missing ${file} is reported`,
      );
    }
    assert.equal(
      plan.warnings.some((warning) => warning.includes('collecting from the first launch')),
      false,
      'a project that does not exist yet is not reported',
    );
    applyCapacitorShellStarter(plan);
    assert.equal(readFileSync(path.join(root, 'package.json'), 'utf8'), gameBefore);
    const shell = readJson(root, 'apps/mobile-capacitor/package.json') as {
      readonly dependencies: Record<string, string>;
    };
    assert.equal(shell.dependencies[analyticsPlugin], analyticsPluginVersion);
    const manifest = readJson(root, 'apps/mobile-capacitor/mpgd.native-shell.json') as {
      readonly requestedProviderIds: readonly string[];
      readonly providers: Record<string, unknown>;
    };
    assert.deepEqual(manifest.requestedProviderIds, ['analytics']);
    assert.deepEqual(manifest.providers.analytics, {
      packages: { [analyticsPlugin]: analyticsPluginVersion },
      platforms: ['android', 'ios'],
    });

    // A rerun reads the selection from the manifest and keeps the shell's version.
    const rerun = planCapacitorShellStarter(input(root));
    assert.deepEqual(rerun.analyticsPlugins, plan.analyticsPlugins);
    assert.equal(
      rerun.changedFiles.some((file) => file.startsWith('apps/mobile-capacitor/package.json')),
      false,
    );

    // An existing native project is not rewritten: one that leaves Firebase
    // collecting by default is reported with the line to add.
    const shellRoot = path.join(root, 'apps/mobile-capacitor');
    const manifestFile = path.join(shellRoot, 'android/app/src/main/AndroidManifest.xml');
    const plistFile = path.join(shellRoot, 'ios/App/App/Info.plist');
    mkdirSync(path.dirname(manifestFile), { recursive: true });
    mkdirSync(path.dirname(plistFile), { recursive: true });
    writeFileSync(manifestFile, referenceManifest);
    writeFileSync(plistFile, referencePlist);
    assert.equal(nativeShellKeepsAnalyticsOff(shellRoot, 'android'), false);
    const defaultWarnings = (): string[] => {
      const warnings: string[] = [];
      planAnalyticsProvider({
        gameRoot: root,
        shellPath: 'apps/mobile-capacitor',
        existingShellDependencies: undefined,
        warnings,
      });
      return warnings.filter((warning) => warning.includes('collecting from the first launch'));
    };
    const existing = defaultWarnings();
    assert.equal(existing.length, 2);
    assert.ok(existing[0]?.includes(collectionOff));
    assert.ok(existing[1]?.includes('<key>FIREBASE_ANALYTICS_COLLECTION_ENABLED</key><false/>'));
    assert.equal(readFileSync(manifestFile, 'utf8'), referenceManifest);

    // What a freshly generated project gets.
    for (const platform of ['android', 'ios'] as const) {
      materializeNativeAnalyticsCollectionOff(shellRoot, platform);
      assert.equal(nativeShellKeepsAnalyticsOff(shellRoot, platform), true);
    }
    const patched = readFileSync(manifestFile, 'utf8');
    materializeNativeAnalyticsCollectionOff(shellRoot, 'android');
    assert.equal(
      readFileSync(manifestFile, 'utf8'),
      patched,
      'materializing twice changes nothing',
    );
    assert.deepEqual(defaultWarnings(), []);
    rmSync(path.join(shellRoot, 'android'), { recursive: true });
    rmSync(path.join(shellRoot, 'ios'), { recursive: true });
    assert.equal(nativeShellKeepsAnalyticsOff(shellRoot, 'android'), undefined);

    // Dropping the provider warns about the plugin the shell still lists.
    const dropped = planCapacitorShellStarter(input(root, []));
    assert.deepEqual(dropped.analyticsPlugins, []);
    assert.ok(
      dropped.warnings.some((warning) => warning.includes(`still lists ${analyticsPlugin}`)),
    );
  }

  // The build preflight: a production build fails while a shell with the
  // plugin lacks its platform's Firebase file; a project that collects by
  // default is printed.
  {
    const shell = mkdtempSync(path.join(tmpdir(), 'mpgd-analytics-preflight-'));
    roots.push(shell);
    for (const relative of [
      'ios/App/App.xcodeproj/project.pbxproj',
      'ios/App/App/Info.plist',
      'android/app/src/main/AndroidManifest.xml',
      'android/build.gradle',
      'android/app/build.gradle',
    ]) {
      mkdirSync(path.dirname(path.join(shell, relative)), { recursive: true });
      writeFileSync(path.join(shell, relative), readFileSync(path.join(referenceShell, relative)));
    }
    const analyticsMessages = (platform: 'android' | 'ios'): string[] =>
      inspectNativeStorePolicy({ platform, shellApp: shell })
        .filter((issue) => issue.message.includes(analyticsPlugin))
        .map((issue) => `${issue.level}: ${issue.message}`);
    // Without the plugin nothing about analytics is reported.
    const shellPackage = {
      name: 'shell',
      private: true,
      dependencies: { '@capacitor/core': '8.6.3' },
    };
    writeFileSync(path.join(shell, 'package.json'), JSON.stringify(shellPackage));
    assert.equal(shellUsesFirebaseAnalytics(shellPackage), false);
    assert.deepEqual(analyticsMessages('ios'), []);
    assert.deepEqual(analyticsMessages('android'), []);

    const withPlugin = {
      ...shellPackage,
      dependencies: { ...shellPackage.dependencies, [analyticsPlugin]: analyticsPluginVersion },
    };
    writeFileSync(path.join(shell, 'package.json'), JSON.stringify(withPlugin));
    assert.equal(shellUsesFirebaseAnalytics(withPlugin), true);
    const ios = analyticsMessages('ios');
    assert.equal(ios.length, 2);
    assert.match(ios[0] ?? '', /^error: .*does not bundle GoogleService-Info\.plist/u);
    assert.match(
      ios[1] ?? '',
      /^warning: .*collecting from the first launch.*FIREBASE_ANALYTICS_COLLECTION_ENABLED/u,
    );
    const android = analyticsMessages('android');
    assert.equal(android.length, 2);
    assert.match(android[0] ?? '', /^error: .*google-services\.json is missing/u);
    assert.match(
      android[1] ?? '',
      /^warning: .*collecting from the first launch.*firebase_analytics_collection_enabled/u,
    );
    for (const platform of ['android', 'ios'] as const) {
      const issues = inspectNativeStorePolicy({ platform, shellApp: shell });
      assert.throws(
        () => reportNativeStorePolicy(issues, true, () => undefined),
        /not ready for store release[\s\S]*@capacitor-firebase\/analytics/u,
      );
    }

    // The Firebase files clear the errors; the collection default clears the warnings.
    const project = path.join(shell, 'ios/App/App.xcodeproj/project.pbxproj');
    const bundled = addIosAppResource(readFileSync(project, 'utf8'), 'GoogleService-Info.plist');
    assert.ok(bundled !== undefined);
    writeFileSync(project, bundled);
    writeFileSync(path.join(shell, 'android/app/google-services.json'), '{}\n');
    for (const platform of ['android', 'ios'] as const) {
      const left = analyticsMessages(platform);
      assert.equal(left.length, 1);
      assert.match(left[0] ?? '', /^warning: /u);
      // A warning alone does not stop a production build.
      const printed: string[] = [];
      assert.doesNotThrow(() => reportNativeStorePolicy(
        inspectNativeStorePolicy({ platform, shellApp: shell })
          .filter((issue) => issue.message.includes(analyticsPlugin)),
        true,
        (message) => printed.push(message),
      ));
      assert.ok(printed.some((message) => message.includes(analyticsPlugin)));
      materializeNativeAnalyticsCollectionOff(shell, platform);
      assert.deepEqual(analyticsMessages(platform), []);
    }
    // The release source set wins over the main manifest, and a simulator
    // plist that leaves collection on is reported like the release one.
    const releaseManifest = path.join(shell, 'android/app/src/release/AndroidManifest.xml');
    mkdirSync(path.dirname(releaseManifest), { recursive: true });
    writeFileSync(
      releaseManifest,
      `<manifest><application>${collectionOn}</application></manifest>`,
    );
    assert.match(
      analyticsMessages('android').join('\n'),
      /^warning: .*collecting from the first launch.*src\/release\/AndroidManifest\.xml/u,
    );
    rmSync(releaseManifest);
    assert.deepEqual(analyticsMessages('android'), []);
    const smokePlist = path.join(shell, 'ios/App/App/Info-Smoke.plist');
    writeFileSync(smokePlist, referencePlist);
    assert.match(
      analyticsMessages('ios').join('\n'),
      /^warning: .*collecting from the first launch.*Info-Smoke\.plist/u,
    );
    materializeNativeAnalyticsCollectionOff(shell, 'ios');
    assert.equal(iosInfoPlistKeepsAnalyticsOff(readFileSync(smokePlist, 'utf8')), true);
    assert.deepEqual(analyticsMessages('ios'), []);

    // An empty file is what the template's own check treats as missing.
    writeFileSync(path.join(shell, 'android/app/google-services.json'), '  \n');
    assert.equal(analyticsMessages('android').length, 1);
  }

  // An adapter without the Firebase sink, or a shell pinned outside the
  // adapter's range, is refused.
  {
    const root = createGame();
    roots.push(root);
    const adapterFile = path.join(root, 'node_modules/@mpgd/adapter-capacitor/package.json');
    const adapter = readJson(root, 'node_modules/@mpgd/adapter-capacitor/package.json');
    const { './analytics': _analytics, ...olderExports } = kitAdapter.exports;
    writeFileSync(adapterFile, JSON.stringify({ ...adapter, exports: olderExports }));
    assert.throws(
      () => planCapacitorShellStarter(input(root, ['analytics'])),
      /upgrade the game's kit packages/u,
    );
    writeFileSync(adapterFile, JSON.stringify(adapter));
    const shellPackage = path.join(root, 'apps/mobile-capacitor/package.json');
    mkdirSync(path.dirname(shellPackage), { recursive: true });
    const dependencies = {
      '@capacitor/android': '8.6.3',
      '@capacitor/app': '8.1.2',
      '@capacitor/core': '8.6.3',
      '@capacitor/ios': '8.6.3',
      '@mpgd/capacitor-game-services': '0.7.1',
    };
    const writeShell = (version: string): void => writeFileSync(
      shellPackage,
      JSON.stringify({
        name: '@game/analytics-native-shell',
        private: true,
        dependencies: { ...dependencies, [analyticsPlugin]: version },
      }),
    );
    writeShell('7.0.0');
    assert.throws(
      () => planCapacitorShellStarter(input(root, ['analytics'])),
      /needs @capacitor-firebase\/analytics \^8\.5\.2 \|\| \^9\.0\.0, but the shell would get 7\.0\.0/u,
    );
    // A shell on the plugin's Capacitor 9 line keeps its version.
    assert.deepEqual(
      planAnalyticsProvider({
        gameRoot: root,
        shellPath: 'apps/mobile-capacitor',
        existingShellDependencies: { [analyticsPlugin]: '9.0.0' },
        warnings: [],
      }).shellPlugins,
      [{ packageName: analyticsPlugin, version: '9.0.0' }],
    );
  }
} finally {
  for (const root of roots) {
    rmSync(root, { recursive: true, force: true });
  }
}

console.info('capacitor shell analytics provider passed');
