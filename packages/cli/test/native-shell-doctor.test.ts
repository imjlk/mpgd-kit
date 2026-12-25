import assert from 'node:assert/strict';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  applyAndroidManifestBackupPolicy,
  installGameFiles,
  materializeCapacitorShellStarter,
  nativeProjectSteps,
  planCapacitorShellStarter,
} from '../src/capacitor-shell-starter.js';
import { runMpgdCli } from '../src/index.js';
import {
  applyNativeShellMigration,
  formatNativeShellDoctorReport,
  formatNativeShellMigrationPlan,
  inspectNativeShell,
  nativeShellMigrationStepIds,
  planNativeShellMigration,
  unifiedDiff,
} from '../src/native-shell-doctor.js';
import { readLockfileRootSpecifiers, readShellLockfileDrift } from '../src/shell-lockfile.js';

// `mpgd target shell doctor` and `mpgd target shell migrate`.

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
const kitAdapter = JSON.parse(
  readFileSync(path.join(kitRoot, 'adapters/capacitor/package.json'), 'utf8'),
) as {
  readonly version: string;
  readonly exports: Record<string, unknown>;
  readonly peerDependencies: Record<string, string>;
};

function createGame(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'mpgd-native-shell-doctor-'));
  const writeJson = (relative: string, value: unknown): void => {
    const file = path.join(root, relative);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
  };
  writeJson('package.json', {
    name: '@game/shell',
    private: true,
    dependencies: { '@capacitor/core': '8.7.2', '@capacitor/app': '8.1.2' },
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

const appId = 'dev.example.shell';
const displayName = 'Shell Game';
const input = (root: string, providerIds?: readonly string[]) => ({
  gameRoot: root,
  appId,
  displayName,
  ...(providerIds === undefined ? {} : { providerIds }),
});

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
          '<resources><string name="app_name">Shell Game</string></resources>',
        'android/app/src/main/res/values/styles.xml':
          '<resources><style name="AppTheme" /></resources>',
        'android/app/src/main/java/dev/example/shell/MainActivity.java':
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
          '<key>CFBundleDisplayName</key><string>Shell Game</string>',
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

const shellFile = (root: string, relative: string): string =>
  path.join(root, 'apps/mobile-capacitor', relative);
const manifestPath = 'apps/mobile-capacitor/android/app/src/main/AndroidManifest.xml';
const rulesPath = 'apps/mobile-capacitor/android/app/proguard-rules.pro';
const plistPath = 'apps/mobile-capacitor/ios/App/App/Info.plist';
const schemePath = 'apps/mobile-capacitor/ios/App/App.xcodeproj/xcshareddata/xcschemes/App.xcscheme';

/** A shell this release generates: the initializer adds both native projects and edits them. */
function createShell(providerIds?: readonly string[]): string {
  const root = createGame();
  const shellRoot = path.join(root, 'apps/mobile-capacitor');
  materializeCapacitorShellStarter(
    planCapacitorShellStarter(input(root, providerIds)),
    createRunner(root, shellRoot),
  );
  return root;
}

/**
 * A shell an earlier release generated: the native project files are as
 * `cap add` left them, without the edits this release makes to a new project.
 */
function createOlderShell(providerIds?: readonly string[]): string {
  const root = createShell(providerIds);
  const shellRoot = path.join(root, 'apps/mobile-capacitor');
  writeGeneratedNativeProject(shellRoot, 'android');
  writeGeneratedNativeProject(shellRoot, 'ios');
  return root;
}

const stateOf = (plan: ReturnType<typeof planNativeShellMigration>): Record<string, string> =>
  Object.fromEntries(plan.steps.map((step) => [step.id, step.state]));

/** Runs the CLI and returns what it printed with `console.info`. */
async function runCli(args: readonly string[]): Promise<string> {
  const printed: string[] = [];
  const originalInfo = console.info;
  const originalLog = console.log;
  const capture = (...values: unknown[]): void => {
    printed.push(values.map(String).join(' '));
  };
  // The framework prints its banner with console.log.
  console.info = capture;
  console.log = capture;
  try {
    await runMpgdCli(args);
  } finally {
    console.info = originalInfo;
    console.log = originalLog;
  }
  return printed.join('\n');
}

// The ids are the initializer's own steps, each once.
assert.deepEqual(
  nativeShellMigrationStepIds,
  nativeProjectSteps.map((step) => step.id),
);
assert.equal(new Set(nativeShellMigrationStepIds).size, nativeShellMigrationStepIds.length);

// A unified diff: an added file, a change with its context, and a last line without a newline.
{
  assert.deepEqual(unifiedDiff({ path: 'a/new.txt', before: undefined, after: 'one\ntwo\n' }), [
    '--- /dev/null',
    '+++ b/a/new.txt',
    '@@ -0,0 +1,2 @@',
    '+one',
    '+two',
  ]);
  const lines = Array.from({ length: 12 }, (_, index) => `line ${String(index + 1)}`);
  const changed = lines.map((line) => (line === 'line 6' ? 'line six' : line));
  assert.deepEqual(
    unifiedDiff({
      path: 'file.txt',
      before: `${lines.join('\n')}\n`,
      after: `${changed.join('\n')}\n`,
    }),
    [
      '--- a/file.txt',
      '+++ b/file.txt',
      '@@ -3,7 +3,7 @@',
      ' line 3',
      ' line 4',
      ' line 5',
      '-line 6',
      '+line six',
      ' line 7',
      ' line 8',
      ' line 9',
    ],
  );
  // Two changes far apart are two hunks; close together they share one.
  const far = lines.map((line) => (line === 'line 1' || line === 'line 12' ? `${line}!` : line));
  assert.equal(
    unifiedDiff({ path: 'file.txt', before: lines.join('\n'), after: far.join('\n') })
      .filter((line) => line.startsWith('@@')).length,
    2,
  );
  const near = lines.map((line) => (line === 'line 5' || line === 'line 8' ? `${line}!` : line));
  assert.deepEqual(
    unifiedDiff({ path: 'file.txt', before: lines.join('\n'), after: near.join('\n') })
      .filter((line) => line.startsWith('@@')),
    ['@@ -2,10 +2,10 @@'],
  );
  // A long hunk is built line by line: as a spread it would pass the argument limit.
  {
    const many = (prefix: string): string =>
      Array.from({ length: 150_000 }, (_, index) => `${prefix}${String(index)}`).join('\n');
    const change = { path: 'big.txt', before: many('a'), after: many('b') };
    assert.equal(unifiedDiff(change).length, 2 + 1 + 300_000);
    assert.equal(
      formatNativeShellMigrationPlan({ gameRoot: '/game', platforms: [], steps: [], changes: [change] }).length,
      1 + 1 + 2 + 1 + 300_000,
    );
  }
  assert.deepEqual(unifiedDiff({ path: 'file.txt', before: 'same\nend', after: 'same\nend\n' }), [
    '--- a/file.txt',
    '+++ b/file.txt',
    '@@ -1,2 +1,2 @@',
    ' same',
    // The marker follows the line it belongs to, as in `git diff`.
    '-end\n\\ No newline at end of file',
    '+end',
  ]);
}

function canRead(file: string): boolean {
  try {
    readFileSync(file);
    return true;
  } catch {
    return false;
  }
}

function canList(directory: string): boolean {
  try {
    readdirSync(directory);
    return true;
  } catch {
    return false;
  }
}

const roots: string[] = [];
try {
  // A shell this release generated has every step in place: nothing to migrate,
  // and a rerun of the initializer writes nothing.
  {
    const root = createShell();
    roots.push(root);
    const plan = planNativeShellMigration({ gameRoot: root });
    assert.deepEqual(plan.platforms, ['android', 'ios']);
    assert.deepEqual(plan.changes, []);
    assert.deepEqual(stateOf(plan), {
      'android-backup-policy': 'in-place',
      'android-store-policy': 'in-place',
      'android-keep-rules': 'in-place',
      // The fixture's project file is not laid out as Xcode's: the step says
      // what it could not place instead of guessing.
      'ios-store-policy': 'manual',
      'ios-archive-scheme': 'in-place',
    });
    assert.deepEqual(applyNativeShellMigration(plan), []);
    const report = inspectNativeShell({ gameRoot: root });
    assert.deepEqual(report.shell, {
      path: 'apps/mobile-capacitor',
      appId,
      displayName,
      providers: [],
      platforms: ['android', 'ios'],
    });
    assert.deepEqual(
      report.findings.filter((finding) => finding.source === 'initializer'),
      [],
    );
    assert.deepEqual(
      report.findings.filter((finding) => finding.fix !== 'manual'),
      [],
    );
    assert.ok(formatNativeShellDoctorReport(report).includes('  4 of 5 steps in place'));
  }

  // An older shell: the plan lists what a new project has and this one lacks,
  // as a diff, and writes nothing.
  {
    const root = createOlderShell();
    roots.push(root);
    const before = [manifestPath, rulesPath, plistPath].map((file) =>
      readFileSync(path.join(root, file), 'utf8'),
    );
    const plan = planNativeShellMigration({ gameRoot: root });
    assert.deepEqual(stateOf(plan), {
      'android-backup-policy': 'pending',
      'android-store-policy': 'pending',
      'android-keep-rules': 'pending',
      'ios-store-policy': 'pending',
      'ios-archive-scheme': 'in-place',
    });
    assert.deepEqual(
      plan.changes.map((change) => change.path),
      [rulesPath, manifestPath, plistPath],
    );
    assert.deepEqual(
      plan.changes.map((change) => change.before),
      [before[1], before[0], before[2]],
    );
    assert.deepEqual(
      [manifestPath, rulesPath, plistPath].map((file) =>
        readFileSync(path.join(root, file), 'utf8'),
      ),
      before,
      'planning writes nothing',
    );
    // Two steps edit the manifest; the plan holds the file once, with both edits.
    const manifest = plan.changes.find((change) => change.path === manifestPath)?.after ?? '';
    assert.match(manifest, /android:allowBackup="false"/u);
    assert.match(manifest, /android:appCategory="game"/u);
    assert.deepEqual(
      plan.steps.filter((step) => step.files.includes(manifestPath)).map((step) => step.id),
      ['android-backup-policy', 'android-store-policy'],
    );
    const printed = formatNativeShellMigrationPlan(plan);
    assert.ok(printed.includes(`--- a/${rulesPath}`));
    assert.ok(printed.includes(`+++ b/${rulesPath}`));
    assert.ok(printed.includes('+-keep class * extends androidx.room.RoomDatabase { <init>(); }'));
    assert.ok(printed.some((line) => line.startsWith('pending  android-keep-rules: ')));

    // The doctor names the same steps, and tells a check the migration
    // settles from one that stays the game's to make.
    const report = inspectNativeShell({ gameRoot: root });
    assert.deepEqual(
      report.findings.filter((finding) => finding.source === 'migration')
        .map((finding) => [finding.step, finding.fix, finding.level]),
      [
        ['android-backup-policy', 'migrate', 'warning'],
        ['android-store-policy', 'migrate', 'warning'],
        ['android-keep-rules', 'migrate', 'warning'],
        ['ios-store-policy', 'migrate', 'warning'],
      ],
    );
    const enforced = report.findings.filter((finding) => finding.source === 'store-release');
    assert.ok(enforced.some((finding) =>
      finding.fix === 'migrate' && finding.message.includes('ITSAppUsesNonExemptEncryption')));
    assert.ok(enforced.some((finding) =>
      finding.fix === 'manual' && finding.message.includes('PrivacyInfo.xcprivacy')));
    assert.deepEqual(
      [manifestPath, rulesPath, plistPath].map((file) =>
        readFileSync(path.join(root, file), 'utf8'),
      ),
      before,
      'the doctor writes nothing',
    );

    // Applying writes exactly the plan; after it nothing is pending and the
    // checks the migration settled are gone.
    assert.deepEqual(applyNativeShellMigration(plan), [rulesPath, manifestPath, plistPath]);
    for (const change of plan.changes) {
      assert.equal(readFileSync(path.join(root, change.path), 'utf8'), change.after);
    }
    const after = planNativeShellMigration({ gameRoot: root });
    assert.deepEqual(after.changes, []);
    assert.equal(
      after.steps.some((step) => step.state === 'pending'),
      false,
    );
    assert.deepEqual(
      inspectNativeShell({ gameRoot: root }).findings.filter((finding) => finding.fix === 'migrate'),
      [],
    );
    // The initializer accepts the migrated shell and still has nothing to write.
    const rerun = planCapacitorShellStarter(input(root));
    assert.deepEqual(rerun.changedFiles, []);
    assert.deepEqual(rerun.nativePlatformsToAdd, []);
  }

  // `only` plans the named steps; an unknown id is refused before anything runs.
  {
    const root = createOlderShell();
    roots.push(root);
    const plan = planNativeShellMigration({ gameRoot: root, only: ['android-keep-rules'] });
    assert.deepEqual(stateOf(plan), { 'android-keep-rules': 'pending' });
    assert.deepEqual(
      plan.changes.map((change) => change.path),
      [rulesPath],
    );
    assert.throws(
      () =>
        planNativeShellMigration({ gameRoot: root, only: ['android-keep-rules', 'ios-everything'] }),
      /Unknown native project step: ios-everything\. Steps: android-backup-policy, /u,
    );
    // An empty list is not "every step".
    assert.throws(
      () => planNativeShellMigration({ gameRoot: root, only: [] }),
      /Name at least one native project step\. Steps: android-backup-policy, /u,
    );

    // A plan that no longer matches the game writes nothing at all.
    const full = planNativeShellMigration({ gameRoot: root });
    const rules = readFileSync(path.join(root, rulesPath), 'utf8');
    const manifest = readFileSync(path.join(root, manifestPath), 'utf8');
    writeFileSync(
      path.join(root, plistPath),
      `${readFileSync(path.join(root, plistPath), 'utf8')}\n`,
    );
    assert.throws(
      () => applyNativeShellMigration(full),
      /Info\.plist changed since the migration was planned; plan it again\./u,
    );
    assert.equal(readFileSync(path.join(root, rulesPath), 'utf8'), rules);
    assert.equal(readFileSync(path.join(root, manifestPath), 'utf8'), manifest);

    // A write that fails part of the way puts back what was written: the game
    // is as it was, with nothing left beside its files.
    writeFileSync(
      path.join(root, plistPath),
      readFileSync(path.join(root, plistPath), 'utf8').slice(0, -1),
    );
    const retried = planNativeShellMigration({ gameRoot: root });
    assert.deepEqual(
      retried.changes.map((change) => change.path),
      [rulesPath, manifestPath, plistPath],
    );
    const shellFiles = (): readonly string[] =>
      readdirSync(path.join(root, 'apps/mobile-capacitor'), { recursive: true, encoding: 'utf8' }).sort();
    const filesBefore = shellFiles();
    const contentBefore = retried.changes.map((change) =>
      readFileSync(path.join(root, change.path), 'utf8'),
    );
    let moved = 0;
    assert.throws(
      () =>
        applyNativeShellMigration(retried, (temporary, destination) => {
          moved += 1;
          if (moved === 2) {
            throw new Error('The disk is full.');
          }
          renameSync(temporary, destination);
        }),
      /The disk is full\./u,
    );
    assert.equal(moved, 2);
    assert.deepEqual(shellFiles(), filesBefore);
    assert.deepEqual(
      retried.changes.map((change) => readFileSync(path.join(root, change.path), 'utf8')),
      contentBefore,
    );

    // A file the game keeps as a link is read and never written through: the
    // step that would edit it names the manual step.
    const outside = path.join(root, 'shared-rules.pro');
    writeFileSync(outside, rules);
    rmSync(path.join(root, rulesPath));
    symlinkSync(outside, path.join(root, rulesPath));
    const linked = planNativeShellMigration({ gameRoot: root, only: ['android-keep-rules'] });
    assert.deepEqual(stateOf(linked), { 'android-keep-rules': 'manual' });
    assert.deepEqual(linked.changes, []);
    assert.deepEqual(linked.steps[0]?.notes, [
      `${rulesPath} is a symbolic link to ${outside}, so it is not written through; make this step's edit there.`,
    ]);
    assert.equal(readFileSync(outside, 'utf8'), rules);
    // Once the file it points to has the rules, the step is in place.
    writeFileSync(
      outside,
      retried.changes.find((change) => change.path === rulesPath)?.after ?? '',
    );
    assert.deepEqual(
      stateOf(planNativeShellMigration({ gameRoot: root, only: ['android-keep-rules'] })),
      { 'android-keep-rules': 'in-place' },
    );

    // A link to nothing is not a file a step may create.
    rmSync(path.join(root, rulesPath));
    symlinkSync(path.join(root, 'no-such-rules.pro'), path.join(root, rulesPath));
    const dangling = planNativeShellMigration({ gameRoot: root, only: ['android-keep-rules'] });
    assert.deepEqual(stateOf(dangling), { 'android-keep-rules': 'manual' });
    assert.deepEqual(dangling.changes, []);
    assert.deepEqual(dangling.steps[0]?.notes, [
      `${rulesPath} could not be read in the game (it is not a regular file or directory, or it could not be `
        + `copied or listed), so ${rulesPath} is not written.`,
    ]);
    assert.equal(existsSync(path.join(root, 'no-such-rules.pro')), false);
  }

  // A manifest kept as a link: every step that would edit it is a manual
  // step, none is reported as in place, and the file it points to is untouched.
  {
    const root = createOlderShell();
    roots.push(root);
    const shared = path.join(root, 'shared-manifest.xml');
    const manifest = readFileSync(path.join(root, manifestPath), 'utf8');
    writeFileSync(shared, manifest);
    rmSync(path.join(root, manifestPath));
    symlinkSync(shared, path.join(root, manifestPath));
    const plan = planNativeShellMigration({ gameRoot: root });
    assert.equal(stateOf(plan)['android-backup-policy'], 'manual');
    assert.equal(stateOf(plan)['android-store-policy'], 'manual');
    assert.equal(stateOf(plan)['android-keep-rules'], 'pending');
    assert.equal(
      plan.changes.some((change) =>
        change.path.startsWith('apps/mobile-capacitor/android/app/src/'),
      ),
      false,
    );
    const backup = plan.steps.find((step) => step.id === 'android-backup-policy');
    assert.ok(
      backup?.notes.includes(
        `${manifestPath} is a symbolic link to ${shared}, so it is not written through; make this step's edit there.`,
      ),
    );
    // The doctor hands the steps that would edit the manifest to the game,
    // with the link named, and none of them to the migration.
    const report = inspectNativeShell({ gameRoot: root });
    for (const id of ['android-backup-policy', 'android-store-policy']) {
      const findings = report.findings.filter((finding) => finding.step === id);
      assert.deepEqual(
        findings.map((finding) => finding.fix),
        ['manual'],
      );
      assert.ok(findings[0]?.message.includes(`${manifestPath} is a symbolic link to ${shared}`));
    }
    assert.ok(
      report.findings.some(
        (finding) => finding.step === 'android-keep-rules' && finding.fix === 'migrate',
      ),
    );
    applyNativeShellMigration(plan);
    assert.equal(readFileSync(shared, 'utf8'), manifest);
  }

  // A directory kept as a link is not read: a step that would write under it
  // is a manual step, and one that found nothing to do is not called in place.
  {
    const root = createShell();
    roots.push(root);
    const resources = 'apps/mobile-capacitor/android/app/src/main/res/xml';
    const shared = path.join(root, 'shared-xml');
    renameSync(path.join(root, resources), shared);
    symlinkSync(shared, path.join(root, resources));
    const sharedFiles = readdirSync(shared).sort();
    const plan = planNativeShellMigration({ gameRoot: root });
    const android = plan.steps.filter((step) => step.platform === 'android');
    assert.equal(android.length > 0, true);
    assert.deepEqual(
      android.filter((step) => step.state !== 'manual'),
      [],
    );
    const backup = android.find((step) => step.id === 'android-backup-policy');
    assert.ok(
      backup?.notes.some((note) =>
        note.startsWith(`${resources} is a symbolic link to a directory, so ${resources}/`),
      ),
    );
    const rules = android.find((step) => step.id === 'android-keep-rules');
    assert.deepEqual(rules?.notes, [
      `${resources} is a symbolic link to a directory, which the migration does not read, so this step could not be checked.`,
    ]);
    // iOS has no such link, so its steps are read as before.
    assert.equal(stateOf(plan)['ios-archive-scheme'], 'in-place');
    assert.deepEqual(plan.changes, []);
    assert.deepEqual(applyNativeShellMigration(plan), []);
    assert.deepEqual(readdirSync(shared).sort(), sharedFiles);
    assert.equal(
      formatNativeShellDoctorReport(inspectNativeShell({ gameRoot: root })).some((line) =>
        /^ {2}ok: .* steps in place$/u.test(line),
      ),
      false,
    );
  }

  // The links `cap sync ios` makes under CapApp-SPM/symlinks are generated,
  // and leave no iOS step unchecked.
  {
    const root = createShell();
    roots.push(root);
    const before = stateOf(planNativeShellMigration({ gameRoot: root }));
    const links = shellFile(root, 'ios/App/CapApp-SPM/symlinks');
    mkdirSync(links, { recursive: true });
    mkdirSync(path.join(root, 'capacitor-ios-package'));
    symlinkSync(path.join(root, 'capacitor-ios-package'), path.join(links, 'capacitor-ios'));
    const plan = planNativeShellMigration({ gameRoot: root });
    assert.deepEqual(stateOf(plan), before);
    assert.deepEqual(
      plan.steps.flatMap((step) => step.notes).filter((note) => note.includes('symbolic link')),
      [],
    );
    // A link of the same name anywhere else is still not read.
    const elsewhere = shellFile(root, 'ios/App/App/symlinks');
    symlinkSync(path.join(root, 'capacitor-ios-package'), elsewhere);
    assert.ok(
      planNativeShellMigration({ gameRoot: root }).steps
        .flatMap((step) => step.notes)
        .some((note) => note.startsWith('apps/mobile-capacitor/ios/App/App/symlinks is a symbolic link')),
    );
  }

  // The shell's own lockfile against its package: an edit by hand that skipped
  // the shell's install is a warning a rerun of the initializer resolves.
  {
    const root = createShell();
    roots.push(root);
    const lockfilePath = 'apps/mobile-capacitor/pnpm-lock.yaml';
    const shellPackage = JSON.parse(readFileSync(shellFile(root, 'package.json'), 'utf8')) as {
      readonly dependencies?: Record<string, string>;
      readonly devDependencies?: Record<string, string>;
    };
    const section = (
      field: string,
      dependencies: Readonly<Record<string, string>> | undefined,
    ): string[] =>
      Object.keys(dependencies ?? {}).length === 0 ? [] : [
        `    ${field}:`,
        ...Object.entries(dependencies ?? {}).flatMap(([name, specifier]) => [
          `      '${name}':`,
          `        specifier: '${specifier}'`,
          `        version: ${specifier.replace(/^[\^~]/u, '')}`,
        ]),
      ];
    const lockfile = (
      dependencies: Readonly<Record<string, string>> | undefined,
      devDependencies: Readonly<Record<string, string>> | undefined,
    ): string => [
      "lockfileVersion: '9.0'",
      '',
      'settings:',
      '  autoInstallPeers: true',
      '',
      'importers:',
      '',
      '  .:',
      ...section('dependencies', dependencies),
      ...section('devDependencies', devDependencies),
      '',
      'packages:',
      '',
    ].join('\n');
    const lockfileFindings = (): ReturnType<typeof inspectNativeShell>['findings'] =>
      inspectNativeShell({ gameRoot: root }).findings.filter((finding) =>
        finding.message.startsWith(`${lockfilePath} `),
      );
    // No lockfile: nothing to compare.
    assert.deepEqual(lockfileFindings(), []);
    const dependencies = shellPackage.dependencies ?? {};
    const [first] = Object.keys(dependencies).sort();
    assert.ok(first !== undefined);
    writeFileSync(
      path.join(root, lockfilePath),
      lockfile(dependencies, shellPackage.devDependencies),
    );
    assert.deepEqual(readShellLockfileDrift(shellFile(root, '.')), []);
    assert.deepEqual(lockfileFindings(), []);
    // A version bumped in the package only.
    const { [first]: firstSpecifier, ...rest } = dependencies;
    writeFileSync(
      path.join(root, lockfilePath),
      lockfile({ ...rest, [first]: '0.0.1' }, shellPackage.devDependencies),
    );
    const findings = lockfileFindings();
    assert.deepEqual(
      findings.map((finding) => [finding.source, finding.level, finding.fix, finding.files]),
      [['install', 'warning', 'init', [lockfilePath]]],
    );
    assert.equal(
      findings[0]?.message,
      `${lockfilePath} does not match the shell's package.json (${first}: package.json ${firstSpecifier}, `
        + 'lockfile 0.0.1); a rerun of the initializer installs the shell on its own, which rewrites the '
        + 'lockfile for the game to commit.',
    );
    assert.ok(
      formatNativeShellDoctorReport(inspectNativeShell({ gameRoot: root })).some((line) =>
        line.startsWith('    fix: rerun mpgd target init capacitor '),
      ),
    );
    // Under another field, missing on one side, and more than three at once.
    writeFileSync(
      path.join(root, lockfilePath),
      lockfile(
        { ...rest, 'left-over': '1.0.0', 'extra-a': '1.0.0', 'extra-b': '1.0.0' },
        {
          ...shellPackage.devDependencies,
          [first]: firstSpecifier ?? '',
        },
      ),
    );
    const moved = lockfileFindings()[0]?.message ?? '';
    assert.ok(moved.includes('extra-a: package.json not listed, lockfile 1.0.0'), moved);
    assert.ok(
      moved.includes(
        `${first}: package.json ${firstSpecifier} in dependencies, lockfile ${firstSpecifier} in devDependencies`,
      ),
      moved,
    );
    assert.ok(moved.includes('; and 1 more)'), moved);
    // A layout this reader does not take apart is not compared.
    writeFileSync(
      path.join(root, lockfilePath),
      "lockfileVersion: '6.0'\n\ndependencies:\n  a:\n    specifier: 1.0.0\n",
    );
    assert.deepEqual(lockfileFindings(), []);
  }

  // The lockfile reader: pnpm's quoting, an empty importer, and forms it refuses.
  {
    const read = (lines: readonly string[]) => readLockfileRootSpecifiers(lines.join('\n'));
    assert.deepEqual(
      read([
        'importers:',
        '',
        '  .:',
        '    dependencies:',
        "      '@scope/name':",
        "        specifier: 'catalog:'",
        '        version: 1.0.0',
        '      "quoted":',
        '        specifier: "^2.0.0"',
        '        version: 2.1.0',
        '      plain:',
        "        specifier: 'it''s'",
        '    optionalDependencies:',
        '      optional:',
        '        specifier: 3.0.0',
        '',
        'packages:',
      ]),
      new Map([
        ['@scope/name', { field: 'dependencies', specifier: 'catalog:' }],
        ['quoted', { field: 'dependencies', specifier: '^2.0.0' }],
        ['plain', { field: 'dependencies', specifier: "it's" }],
        ['optional', { field: 'optionalDependencies', specifier: '3.0.0' }],
      ]),
    );
    assert.deepEqual(read(['importers:', '', '  .: {}', '']), new Map());
    assert.equal(read(["lockfileVersion: '6.0'", 'dependencies:']), undefined);
    assert.equal(read(['importers:', '  packages/a:', '    dependencies: {}']), undefined);
    assert.equal(
      read(['importers:', '  .:', '    dependencies:', '      a:', '        specifier: >=1 <2']),
      undefined,
    );
  }

  // A plain specifier is read as pnpm writes it, and a package pnpm records
  // differently from its plain fields is not compared.
  {
    const directory = mkdtempSync(path.join(tmpdir(), 'mpgd-shell-lockfile-'));
    roots.push(directory);
    writeFileSync(
      path.join(directory, 'pnpm-lock.yaml'),
      ['importers:', '', '  .:', '    dependencies:', '      a:', '        specifier: ^1.0.0', '        version: 1.2.0', '']
        .join('\n'),
    );
    const writePackage = (value: unknown): void => {
      writeFileSync(path.join(directory, 'package.json'), JSON.stringify(value));
    };
    writePackage({ dependencies: { a: '^1.0.0' } });
    assert.deepEqual(readShellLockfileDrift(directory), []);
    writePackage({ dependencies: { a: '^1.1.0' } });
    assert.deepEqual(readShellLockfileDrift(directory), [
      {
        name: 'a',
        listed: { field: 'dependencies', specifier: '^1.1.0' },
        locked: { field: 'dependencies', specifier: '^1.0.0' },
      },
    ]);
    for (const skipped of [
      { dependencies: { a: '^1.1.0' }, optionalDependencies: { a: '^1.1.0' } },
      { dependencies: { a: '^1.1.0' }, devDependencies: { a: '^1.1.0' } },
      { dependencies: { a: '^1.1.0' }, peerDependencies: { b: '^2.0.0' } },
      { dependencies: { a: '^1.1.0' }, pnpm: { overrides: { a: '1.1.0' } } },
      { dependencies: { a: '^1.1.0' }, overrides: { a: '1.1.0' } },
      { dependencies: { a: '^1.1.0' }, resolutions: { a: '1.1.0' } },
    ]) {
      writePackage(skipped);
      assert.equal(readShellLockfileDrift(directory), undefined, JSON.stringify(skipped));
    }
  }

  // A step that depends on what the shell installs: analytics. The collection
  // default an older project lacks is a step, and the initializer's note and
  // the production check about it are both marked as settled by the migration.
  {
    const root = createOlderShell(['analytics']);
    roots.push(root);
    const plan = planNativeShellMigration({ gameRoot: root });
    assert.equal(stateOf(plan)['android-analytics-collection'], 'pending');
    assert.equal(stateOf(plan)['ios-analytics-collection'], 'pending');
    const report = inspectNativeShell({ gameRoot: root });
    assert.deepEqual(report.shell.providers, ['analytics']);
    const collecting = report.findings.filter((finding) =>
      finding.message.includes('collecting from the first launch'),
    );
    assert.deepEqual(
      collecting.map((finding) => [finding.source, finding.platform, finding.fix]),
      [
        ['initializer', undefined, 'migrate'],
        ['initializer', undefined, 'migrate'],
        ['store-release', 'android', 'migrate'],
        ['store-release', 'ios', 'migrate'],
      ],
    );
    // The Firebase config file is the game's to add: no step writes it.
    const config = report.findings.filter((finding) =>
      finding.message.includes('google-services.json'),
    );
    assert.ok(config.length > 0);
    assert.ok(config.every((finding) => finding.fix === 'manual'));
    assert.ok(report.findings.some((finding) => finding.level === 'error'));

    // A linked directory on a platform (here a Release source set) is left
    // out of the copy, so what the copy settles there is not taken as settled.
    const releaseSources = path.join(root, 'apps/mobile-capacitor/android/app/src/release');
    const sharedSources = mkdtempSync(path.join(tmpdir(), 'mpgd-native-shell-doctor-shared-'));
    roots.push(sharedSources);
    symlinkSync(sharedSources, releaseSources);
    assert.deepEqual(
      inspectNativeShell({ gameRoot: root }).findings
        .filter((finding) => finding.message.includes('collecting from the first launch'))
        .map((finding) => [finding.source, finding.platform, finding.fix]),
      [
        ['initializer', undefined, 'migrate'],
        ['initializer', undefined, 'migrate'],
        ['store-release', 'android', 'manual'],
        ['store-release', 'ios', 'migrate'],
      ],
    );
    rmSync(releaseSources);

    applyNativeShellMigration(plan);
    assert.deepEqual(
      inspectNativeShell({ gameRoot: root }).findings.filter((finding) =>
        finding.message.includes('collecting from the first launch'),
      ),
      [],
    );
    const settled = planNativeShellMigration({ gameRoot: root });
    assert.equal(stateOf(settled)['android-analytics-collection'], 'in-place');
    assert.equal(stateOf(settled)['ios-analytics-collection'], 'in-place');
  }

  // What the initializer refuses is reported, with the step that settles it.
  {
    const root = createShell();
    roots.push(root);
    rmSync(path.join(root, schemePath));
    assert.throws(() => planCapacitorShellStarter(input(root)), /archive scheme is missing/u);
    const report = inspectNativeShell({ gameRoot: root });
    const refusal = report.findings.filter((finding) => finding.source === 'initializer');
    assert.equal(refusal.length, 1);
    assert.equal(refusal[0]?.level, 'error');
    assert.equal(refusal[0]?.fix, 'migrate');
    assert.match(
      refusal[0]?.message ?? '',
      /refuses the shell as it stands.*archive scheme is missing/u,
    );
    const plan = planNativeShellMigration({ gameRoot: root });
    assert.equal(stateOf(plan)['ios-archive-scheme'], 'pending');
    assert.deepEqual(
      plan.changes.map((change) => [change.path, change.before]),
      [[schemePath, undefined]],
    );
    assert.ok(formatNativeShellMigrationPlan(plan).includes('--- /dev/null'));
    applyNativeShellMigration(plan);
    assert.ok(existsSync(path.join(root, schemePath)));
    assert.deepEqual(
      inspectNativeShell({ gameRoot: root }).findings.filter(
        (finding) => finding.source === 'initializer',
      ),
      [],
    );
  }

  // A shell with one native project: the other platform's steps are the initializer's.
  {
    const root = createShell();
    roots.push(root);
    rmSync(shellFile(root, 'ios'), { recursive: true });
    const plan = planNativeShellMigration({ gameRoot: root });
    assert.deepEqual(plan.platforms, ['android']);
    assert.ok(plan.steps.every((step) => step.platform === 'android'));
    const report = inspectNativeShell({ gameRoot: root });
    assert.ok(report.findings.some((finding) =>
      finding.source === 'initializer' && finding.platform === 'ios' && finding.fix === 'init'));
  }

  // No shell, or a manifest this release does not read: a plain refusal.
  {
    const root = createGame();
    roots.push(root);
    assert.throws(() => inspectNativeShell({ gameRoot: root }), /no game-owned Capacitor shell/u);
    assert.throws(
      () => planNativeShellMigration({ gameRoot: root }),
      /no game-owned Capacitor shell/u,
    );
    assert.throws(
      () => planNativeShellMigration({ gameRoot: path.join(root, 'missing') }),
      /Game root does not exist/u,
    );
    mkdirSync(path.join(root, 'apps/mobile-capacitor'), { recursive: true });
    writeFileSync(shellFile(root, 'mpgd.native-shell.json'), JSON.stringify({ schemaVersion: 2 }));
    assert.throws(
      () => inspectNativeShell({ gameRoot: root }),
      /not a schema version 1 shell manifest/u,
    );
  }

  // A file saved while --apply runs is kept, and nothing else is written: each
  // file is compared again as it is replaced, and a file the plan adds is not
  // written over one that has appeared. Directories the write created go too.
  {
    const root = createOlderShell();
    roots.push(root);
    rmSync(path.join(root, 'apps/mobile-capacitor/ios/App/App.xcodeproj/xcshareddata'), {
      recursive: true,
    });
    const plan = planNativeShellMigration({ gameRoot: root });
    const changeOf = (file: string): (typeof plan.changes)[number] => {
      const change = plan.changes.find((entry) => entry.path === file);
      assert.ok(change, file);
      return change;
    };
    const contentOf = (file: string): string => readFileSync(path.join(root, file), 'utf8');
    const rules = contentOf(rulesPath);
    const manifest = contentOf(manifestPath);
    const shellFiles = (): readonly string[] =>
      readdirSync(path.join(root, 'apps/mobile-capacitor'), { recursive: true, encoding: 'utf8' }).sort();

    // The manifest is saved after the plan was checked, before it is replaced.
    const saved = `${manifest}<!-- saved -->\n`;
    assert.throws(
      () =>
        applyNativeShellMigration(
          { ...plan, changes: [changeOf(rulesPath), changeOf(manifestPath)] },
          (temporary, destination) => {
            writeFileSync(path.join(root, manifestPath), saved);
            renameSync(temporary, destination);
          },
        ),
      new RegExp(
        `${manifestPath.replaceAll('.', '\\.')} changed since it was read, so nothing was written\\.`,
        'u',
      ),
    );
    assert.equal(contentOf(rulesPath), rules);
    assert.equal(contentOf(manifestPath), saved);
    writeFileSync(path.join(root, manifestPath), manifest);

    // The scheme appears after the plan was checked: it is not written over.
    const filesBefore = shellFiles();
    assert.throws(
      () =>
        applyNativeShellMigration(
          { ...plan, changes: [changeOf(rulesPath), changeOf(schemePath)] },
          (temporary, destination) => {
            mkdirSync(path.dirname(path.join(root, schemePath)), { recursive: true });
            writeFileSync(path.join(root, schemePath), 'theirs');
            renameSync(temporary, destination);
          },
        ),
      /App\.xcscheme changed since it was read, so nothing was written\./u,
    );
    assert.equal(contentOf(rulesPath), rules);
    assert.equal(contentOf(schemePath), 'theirs');
    rmSync(path.join(root, 'apps/mobile-capacitor/ios/App/App.xcodeproj/xcshareddata'), {
      recursive: true,
    });
    assert.deepEqual(shellFiles(), filesBefore);

    // A write that fails takes back the directories it created for the scheme.
    assert.throws(
      () =>
        applyNativeShellMigration(
          { ...plan, changes: [changeOf(schemePath), changeOf(rulesPath)] },
          () => {
            throw new Error('The disk is full.');
          },
        ),
      /The disk is full\./u,
    );
    assert.equal(
      existsSync(path.join(root, 'apps/mobile-capacitor/ios/App/App.xcodeproj/xcshareddata')),
      false,
    );
    assert.deepEqual(shellFiles(), filesBefore);
    assert.equal(contentOf(rulesPath), rules);
  }

  // A file system without hard links: a new file is written exclusively
  // instead, and one that has appeared in between is still kept.
  {
    const root = createGame();
    roots.push(root);
    const noLinks = (): void => {
      throw Object.assign(new Error('Hard links are not supported.'), { code: 'ENOTSUP' });
    };
    installGameFiles(
      root,
      [{ path: 'added/new.txt', content: 'ours', expectedDigest: null }],
      renameSync,
      noLinks,
    );
    assert.equal(readFileSync(path.join(root, 'added/new.txt'), 'utf8'), 'ours');
    assert.deepEqual(readdirSync(path.join(root, 'added')), ['new.txt']);
    assert.throws(
      () =>
        installGameFiles(
          root,
          [{ path: 'added/other.txt', content: 'ours', expectedDigest: null }],
          renameSync,
          (_temporary, destination) => {
            writeFileSync(destination, 'theirs');
            noLinks();
          },
        ),
      /added\/other\.txt changed since it was read, so nothing was written\./u,
    );
    assert.equal(readFileSync(path.join(root, 'added/other.txt'), 'utf8'), 'theirs');
    assert.deepEqual(readdirSync(path.join(root, 'added')).sort(), ['new.txt', 'other.txt']);

    // A failed write removes the directories it created, and only those: one
    // another process made inside them in the meantime stays, with its parents.
    const failing = (made?: string) => (): void => {
      if (made !== undefined) {
        mkdirSync(path.join(root, made), { recursive: true });
      }
      throw new Error('The disk is full.');
    };
    assert.throws(
      () => installGameFiles(root, [{ path: 'made/deep/a.txt', content: 'a' }], failing()),
      /The disk is full\./u,
    );
    assert.equal(existsSync(path.join(root, 'made')), false);
    assert.throws(
      () =>
        installGameFiles(
          root,
          [{ path: 'made/deep/a.txt', content: 'a' }],
          failing('made/deep/theirs'),
        ),
      /The disk is full\./u,
    );
    assert.deepEqual(
      readdirSync(path.join(root, 'made'), { recursive: true, encoding: 'utf8' }).sort(),
      ['deep', path.join('deep', 'theirs')],
    );
  }

  // Undoing a failed write keeps a file saved in the meantime, and the file it
  // replaced, and says where that one is.
  {
    const root = createOlderShell();
    roots.push(root);
    const plan = planNativeShellMigration({ gameRoot: root });
    const changes = [rulesPath, manifestPath].map((file) => {
      const change = plan.changes.find((entry) => entry.path === file);
      assert.ok(change, file);
      return change;
    });
    const manifest = readFileSync(path.join(root, manifestPath), 'utf8');
    let moves = 0;
    let failure: unknown;
    try {
      applyNativeShellMigration({ ...plan, changes }, (temporary, destination) => {
        moves += 1;
        if (moves === 1) {
          renameSync(temporary, destination);
          return;
        }
        // The rules file, written first, is saved again before the manifest fails.
        writeFileSync(path.join(root, rulesPath), 'saved in the meantime');
        throw new Error('The disk is full.');
      });
    } catch (error) {
      failure = error;
    }
    assert.ok(failure instanceof AggregateError);
    const kept = failure.errors.find((error) =>
      error instanceof Error && error.message.includes('was saved while the write was being undone, so it is kept'),
    );
    assert.ok(kept instanceof Error, String(failure));
    const backup = /the file it replaced is at (.+)\.$/u.exec(kept.message)?.[1];
    assert.ok(backup !== undefined && existsSync(backup));
    assert.equal(readFileSync(backup, 'utf8'), changes[0]?.before);
    assert.equal(readFileSync(path.join(root, rulesPath), 'utf8'), 'saved in the meantime');
    assert.equal(readFileSync(path.join(root, manifestPath), 'utf8'), manifest);
  }

  // A directory the write creates is recorded as it is made: one made before
  // a failure deeper down is removed with the rest.
  {
    const root = createGame();
    roots.push(root);
    assert.throws(
      () => installGameFiles(root, [{ path: `newdir/${'n'.repeat(300)}/file.txt`, content: 'x' }]),
      (error: unknown) => error instanceof Error && (error as NodeJS.ErrnoException).code === 'ENAMETOOLONG',
    );
    assert.equal(existsSync(path.join(root, 'newdir')), false);
  }

  // A commented-out application element is not the one the backup policy edits.
  {
    const manifest = [
      '<manifest xmlns:android="http://schemas.android.com/apk/res/android">',
      '  <!-- <application android:label="old"> -->',
      '  <application android:label="live" android:allowBackup="true">',
      '  </application>',
      '</manifest>',
      '',
    ].join('\n');
    const edited = applyAndroidManifestBackupPolicy(manifest);
    assert.ok(edited.includes('<!-- <application android:label="old"> -->'));
    assert.match(edited, /<application android:allowBackup="false"[^>]*android:label="live"/u);
    // A character outside the Basic Multilingual Plane is two code units; the
    // blanked-out comment keeps both, so the offsets still land on the element.
    const wide = manifest.replace('<!-- <application', '<!-- \u{1F3AE} <application');
    const editedWide = applyAndroidManifestBackupPolicy(wide);
    assert.ok(editedWide.includes('<!-- \u{1F3AE} <application android:label="old"> -->'));
    assert.match(
      editedWide,
      /\n {2}<application android:allowBackup="false"[^>]*android:label="live"/u,
    );
  }

  // The same for the store policy, whose manifest reader blanks comments too:
  // its edit lands on the live elements past a wide character in a comment.
  {
    const root = createOlderShell();
    roots.push(root);
    const manifestFile = path.join(root, manifestPath);
    const original = readFileSync(manifestFile, 'utf8');
    const commented = original.replace(
      /(<manifest\b[^>]*>)/u,
      '$1\n    <!-- \u{1F3AE}\u{1F3AE} -->',
    );
    assert.notEqual(commented, original);
    writeFileSync(manifestFile, commented);
    const change = planNativeShellMigration({ gameRoot: root, only: ['android-store-policy'] }).changes.find(
      (entry) => entry.path === manifestPath,
    );
    assert.ok(change);
    assert.ok(change.after.includes('<!-- \u{1F3AE}\u{1F3AE} -->'));
    assert.match(change.after, /<application\b[^>]*android:appCategory="game"/u);
    assert.doesNotMatch(change.after, /<applicatio[^n]|android:appCategory="game"[^ \n>]/u);
  }

  // A keep-rules file that is not a file is not taken for rules in place.
  {
    const root = createOlderShell();
    roots.push(root);
    rmSync(path.join(root, rulesPath));
    mkdirSync(path.join(root, rulesPath));
    const step = planNativeShellMigration({ gameRoot: root }).steps.find(
      (entry) => entry.id === 'android-keep-rules',
    );
    assert.equal(step?.state, 'manual');
    assert.match(
      step?.notes.join(' ') ?? '',
      /proguard-rules\.pro is not a file, so the R8 keep rules for WorkManager were not written/u,
    );
  }

  // An archive scheme the game already has is checked, not taken as in place.
  {
    const root = createShell();
    roots.push(root);
    writeFileSync(
      path.join(root, schemePath),
      '<?xml version="1.0" encoding="UTF-8"?>\n<Scheme version="1.7"></Scheme>\n',
    );
    const step = planNativeShellMigration({ gameRoot: root }).steps.find(
      (entry) => entry.id === 'ios-archive-scheme',
    );
    assert.equal(step?.state, 'manual');
    assert.match(step?.notes.join(' ') ?? '', /archive scheme does not select the App target/u);
  }

  // Settings the steps read that cannot be read stop every step: the steps
  // would write their defaults over the game's choices.
  {
    const root = createOlderShell();
    roots.push(root);
    const settings = path.join(root, 'mpgd.game.json');
    writeFileSync(settings, '{}\n');
    chmodSync(settings, 0o000);
    try {
      // A superuser reads the file all the same, so the case is checked only
      // where the file is in fact unreadable.
      if (!canRead(settings)) {
        const plan = planNativeShellMigration({ gameRoot: root });
        assert.ok(plan.steps.length > 0);
        for (const step of plan.steps) {
          assert.equal(step.state, 'manual', step.id);
          assert.deepEqual(step.notes, [
            'mpgd.game.json could not be read, and the steps take their settings from it, so this step was not run.',
          ]);
        }
        assert.deepEqual(plan.changes, []);
      }
    } finally {
      chmodSync(settings, 0o644);
    }
  }

  // A directory that cannot be listed is reported, not thrown: the steps
  // that read under it are manual, and the doctor still reports.
  {
    const root = createOlderShell();
    roots.push(root);
    const main = path.join(root, 'apps/mobile-capacitor/android/app/src/main');
    chmodSync(main, 0o000);
    try {
      // A superuser lists it all the same, so the case is checked only where
      // the directory is in fact unreadable.
      if (!canList(main)) {
        const plan = planNativeShellMigration({ gameRoot: root });
        const step = plan.steps.find((entry) => entry.id === 'android-backup-policy');
        assert.equal(step?.state, 'manual');
        assert.deepEqual(step?.notes, [
          'apps/mobile-capacitor/android/app/src/main could not be read (it is not a regular file or directory, '
            + 'or it could not be copied or listed), so this step was not run.',
        ]);
        assert.ok(
          !plan.changes.some((change) => change.path.startsWith('apps/mobile-capacitor/android/app/src/main/')),
        );
        assert.doesNotThrow(() => inspectNativeShell({ gameRoot: root }));
      }
    } finally {
      chmodSync(main, 0o755);
    }
  }

  // A game reached through a link plans and applies: the settings digests
  // are read through it, and compared at --apply through the resolved root.
  {
    const root = createOlderShell();
    roots.push(root);
    const linkedRoot = `${root}-link`;
    symlinkSync(root, linkedRoot);
    roots.push(linkedRoot);
    const plan = planNativeShellMigration({ gameRoot: linkedRoot });
    assert.ok(
      plan.inputs?.some((entry) => entry.path === 'mpgd.targets.json' && entry.digest !== undefined),
    );
    applyNativeShellMigration(plan);
    assert.deepEqual(planNativeShellMigration({ gameRoot: linkedRoot }).changes, []);
  }

  // Settings kept as a directory, or as a link to one, stop every step too.
  for (const linked of [false, true]) {
    const root = createOlderShell();
    roots.push(root);
    const settings = path.join(root, 'mpgd.game.json');
    rmSync(settings, { force: true });
    if (linked) {
      mkdirSync(path.join(root, 'settings-directory'));
      symlinkSync(path.join(root, 'settings-directory'), settings);
    } else {
      mkdirSync(settings);
    }
    const plan = planNativeShellMigration({ gameRoot: root });
    assert.ok(plan.steps.length > 0);
    for (const step of plan.steps) {
      assert.equal(step.state, 'manual', `${step.id} (linked: ${String(linked)})`);
      assert.deepEqual(step.notes, [
        'mpgd.game.json is not a file, and the steps take their settings from it, so this step was not run.',
      ]);
    }
    assert.deepEqual(plan.changes, []);
  }

  // Settings that change between the plan and --apply refuse the plan too.
  {
    const root = createOlderShell();
    roots.push(root);
    const settings = path.join(root, 'mpgd.game.json');
    writeFileSync(settings, '{}\n');
    const plan = planNativeShellMigration({ gameRoot: root });
    assert.ok(
      plan.inputs?.some((input) => input.path === 'mpgd.game.json' && input.digest !== undefined),
    );
    const rules = readFileSync(path.join(root, rulesPath), 'utf8');
    writeFileSync(settings, '{ "native": { "orientation": "portrait" } }\n');
    assert.throws(
      () => applyNativeShellMigration(plan),
      /mpgd\.game\.json changed since the migration was planned; plan it again\./u,
    );
    assert.equal(readFileSync(path.join(root, rulesPath), 'utf8'), rules);
  }

  // So does a shell package that changes: its plugins decide the store
  // policy's advertising ID permission.
  {
    const root = createOlderShell();
    roots.push(root);
    const plan = planNativeShellMigration({ gameRoot: root });
    const shellPackage = path.join(root, 'apps/mobile-capacitor/package.json');
    const manifest = readFileSync(path.join(root, manifestPath), 'utf8');
    writeFileSync(shellPackage, `${readFileSync(shellPackage, 'utf8').trimEnd()}\n\n`);
    assert.throws(
      () => applyNativeShellMigration(plan),
      /apps\/mobile-capacitor\/package\.json changed since the migration was planned; plan it again\./u,
    );
    assert.equal(readFileSync(path.join(root, manifestPath), 'utf8'), manifest);
  }

  // An input of the wrong kind is not taken for a step's edit in place.
  {
    const root = createOlderShell();
    roots.push(root);
    rmSync(path.join(root, manifestPath));
    mkdirSync(path.join(root, manifestPath));
    const step = planNativeShellMigration({ gameRoot: root }).steps.find(
      (entry) => entry.id === 'android-backup-policy',
    );
    assert.equal(step?.state, 'manual');
    assert.deepEqual(step?.notes, [`${manifestPath} is not a file, so this step was not run.`]);
  }

  // A step without the file it reads is not run, and not called in place.
  {
    const root = createOlderShell();
    roots.push(root);
    rmSync(path.join(root, manifestPath));
    const plan = planNativeShellMigration({ gameRoot: root });
    for (const id of ['android-backup-policy', 'android-store-policy']) {
      const step = plan.steps.find((entry) => entry.id === id);
      assert.equal(step?.state, 'manual');
      assert.deepEqual(step?.notes, [`${manifestPath} is missing, so this step was not run.`]);
    }
    assert.equal(stateOf(plan)['android-keep-rules'], 'pending');
    assert.equal(
      plan.changes.some((change) => change.path === manifestPath),
      false,
    );
  }

  // Backup rules the game already has are kept; rules that leave a domain in
  // are named for the game to finish.
  {
    const root = createOlderShell();
    roots.push(root);
    const extraction = 'apps/mobile-capacitor/android/app/src/main/res/xml/data_extraction_rules.xml';
    mkdirSync(path.dirname(path.join(root, extraction)), { recursive: true });
    const own = '<data-extraction-rules>\n  <cloud-backup>\n'
      + ['root', 'file', 'database', 'sharedpref', 'external']
        .map((domain) => `    <exclude domain="${domain}" path="." />\n`).join('')
      + '  </cloud-backup>\n</data-extraction-rules>\n';
    writeFileSync(path.join(root, extraction), own);
    const step = planNativeShellMigration({ gameRoot: root }).steps.find(
      (entry) => entry.id === 'android-backup-policy',
    );
    assert.equal(step?.state, 'pending');
    assert.ok(step?.files.includes(manifestPath));
    assert.equal(step?.files.includes(extraction), false);
    assert.ok(
      step?.notes.some((note) =>
        note.includes('res/xml/data_extraction_rules.xml, which is kept as it is')
        && note.includes('<cloud-backup> and <device-transfer>')),
    );
    // Rules that exclude every domain in both sections pass without a note.
    writeFileSync(
      path.join(root, extraction),
      own.replace('</data-extraction-rules>', `  <device-transfer>\n${
        ['root', 'file', 'database', 'sharedpref', 'external']
          .map((domain) => `    <exclude path="." domain='${domain}'/>\n`).join('')}  </device-transfer>\n</data-extraction-rules>`),
    );
    assert.deepEqual(
      planNativeShellMigration({ gameRoot: root }).steps.find((entry) => entry.id === 'android-backup-policy')?.notes,
      [],
    );
  }

  // A Release configuration that names another plist: the steps that edit
  // Info.plist say so instead of editing a file the release does not use.
  {
    const root = createShell(['analytics']);
    roots.push(root);
    const projectPath = 'apps/mobile-capacitor/ios/App/App.xcodeproj/project.pbxproj';
    const project = readFileSync(path.join(root, projectPath), 'utf8');
    const renamed = project.replace(
      /(\/\* Release \*\/ = \{ isa = XCBuildConfiguration; buildSettings = \{[^}]*?)INFOPLIST_FILE = App\/Info\.plist;/u,
      '$1INFOPLIST_FILE = App/Release.plist;',
    );
    assert.notEqual(renamed, project);
    writeFileSync(path.join(root, projectPath), renamed);
    writeFileSync(
      path.join(root, 'apps/mobile-capacitor/ios/App/App/Release.plist'),
      readFileSync(path.join(root, plistPath)),
    );
    const plan = planNativeShellMigration({ gameRoot: root });
    for (const id of ['ios-store-policy', 'ios-analytics-collection']) {
      const step = plan.steps.find((entry) => entry.id === id);
      assert.equal(step?.state, 'manual', id);
      assert.deepEqual(step?.notes, [
        'The Release configuration reads apps/mobile-capacitor/ios/App/App/Release.plist, and this step edits '
          + 'apps/mobile-capacitor/ios/App/App/Info.plist; make its edit in the Release plist yourself.',
      ]);
    }
    assert.equal(
      plan.changes.some((change) => change.path === plistPath),
      false,
    );
  }

  // A platform whose store checks cannot run does not hide the other's.
  {
    const root = createOlderShell();
    roots.push(root);
    const android = (report: ReturnType<typeof inspectNativeShell>): readonly string[] =>
      report.findings
        .filter((finding) => finding.source === 'store-release' && finding.platform === 'android')
        .map((finding) => finding.message);
    const before = android(inspectNativeShell({ gameRoot: root }));
    assert.ok(before.length > 0);
    const projectPath = 'apps/mobile-capacitor/ios/App/App.xcodeproj/project.pbxproj';
    writeFileSync(
      path.join(root, projectPath),
      readFileSync(path.join(root, projectPath), 'utf8').replace(
        /(\/\* Release \*\/ = \{ isa = XCBuildConfiguration; buildSettings = \{[^}]*?)INFOPLIST_FILE = App\/Info\.plist;/u,
        '$1INFOPLIST_FILE = "$(SRCROOT)/App/Info.plist";',
      ),
    );
    const report = inspectNativeShell({ gameRoot: root });
    assert.deepEqual(android(report), before);
    const failure = report.findings.filter(
      (finding) => finding.source === 'store-release' && finding.platform === 'ios',
    );
    assert.equal(failure.length, 1);
    assert.equal(failure[0]?.level, 'error');
    assert.match(
      failure[0]?.message ?? '',
      /^The store release checks could not read the iOS project: /u,
    );
  }

  // A shell reached through a linked directory is refused, as the initializer refuses it.
  {
    const root = createShell();
    roots.push(root);
    renameSync(path.join(root, 'apps'), path.join(root, 'apps-real'));
    symlinkSync(path.join(root, 'apps-real'), path.join(root, 'apps'));
    for (const run of [
      () => planNativeShellMigration({ gameRoot: root }),
      () => inspectNativeShell({ gameRoot: root }),
    ]) {
      assert.throws(run, /apps\/mobile-capacitor is reached through a symbolic link/u);
    }
  }

  // A target that names the game by its absolute path: the copy is checked as
  // the game, so the refusal the migration settles is marked so.
  {
    const root = createShell();
    roots.push(root);
    const targetsFile = path.join(root, 'mpgd.targets.json');
    const targets = JSON.parse(readFileSync(targetsFile, 'utf8')) as {
      targets: Record<string, Record<string, unknown>>;
    };
    for (const target of Object.values(targets.targets)) {
      target.gameApp = realpathSync(root);
    }
    writeFileSync(targetsFile, JSON.stringify(targets, null, 2));
    rmSync(path.join(root, schemePath));
    assert.throws(() => planCapacitorShellStarter(input(root)), /archive scheme is missing/u);
    const refusal = inspectNativeShell({ gameRoot: root }).findings.filter(
      (finding) => finding.source === 'initializer',
    );
    assert.deepEqual(
      refusal.map((finding) => finding.fix),
      ['migrate'],
    );
    // The copy rewrites those paths; the plan's settings digests are the game's
    // own, so --apply goes through.
    applyNativeShellMigration(planNativeShellMigration({ gameRoot: root }));
    assert.ok(existsSync(path.join(root, schemePath)));
  }

  // A workspace file that cannot be read is reported, not taken for an empty list.
  {
    const root = createShell();
    roots.push(root);
    mkdirSync(path.join(root, 'pnpm-workspace.yaml'));
    const install = inspectNativeShell({ gameRoot: root }).findings.filter(
      (finding) => finding.source === 'install',
    );
    assert.equal(install.length, 1);
    assert.match(
      install[0]?.message ?? '',
      /pnpm-workspace\.yaml could not be read \(.+\), so the shell's own install gets none of its minimumReleaseAgeExclude entries\./u,
    );
  }

  // A shell that takes a version from the game's catalog: the initializer and
  // the doctor read the entry the shell's own install would get.
  {
    const root = createShell();
    roots.push(root);
    const shellManifestFile = shellFile(root, 'package.json');
    const shellManifest = JSON.parse(readFileSync(shellManifestFile, 'utf8')) as {
      devDependencies: Record<string, string>;
    };
    const typescriptVersion = String(shellManifest.devDependencies.typescript);
    shellManifest.devDependencies.typescript = 'catalog:';
    writeFileSync(shellManifestFile, `${JSON.stringify(shellManifest, null, 2)}\n`);
    const workspaceFile = path.join(root, 'pnpm-workspace.yaml');
    const errorsOf = (): readonly string[] => inspectNativeShell({ gameRoot: root }).findings
      .filter((finding) => finding.level === 'error')
      .map((finding) => finding.message);

    writeFileSync(workspaceFile, `catalog:\n  typescript: '${typescriptVersion}'\n`);
    assert.deepEqual(planCapacitorShellStarter(input(root)).changedFiles, []);
    assert.deepEqual(errorsOf(), []);

    // An earlier CLI generated shells with another 7.x, which stays as it is.
    writeFileSync(workspaceFile, 'catalog:\n  typescript: 7.0.2\n');
    assert.deepEqual(planCapacitorShellStarter(input(root)).changedFiles, []);
    assert.deepEqual(errorsOf(), []);

    // A catalog version of another major is shown with where it came from.
    writeFileSync(workspaceFile, 'catalog:\n  typescript: 6.0.3\n');
    assert.throws(
      () => planCapacitorShellStarter(input(root)),
      new RegExp(
        `typescript 7\\.x \\(a new shell gets ${typescriptVersion.replaceAll('.', '\\.')}\\); it has .+ and catalog: \\(6\\.0\\.3 in .+pnpm-workspace\\.yaml\\)\\.`,
        'u',
      ),
    );
    assert.equal(errorsOf().length, 1);
    assert.match(
      errorsOf()[0] ?? '',
      /^The initializer refuses the shell as it stands.+catalog: \(6\.0\.3 in /u,
    );

    // An entry the catalog lacks is named, before any version check.
    writeFileSync(workspaceFile, 'catalog:\n  vite: 8.4.4\n');
    assert.throws(
      () => planCapacitorShellStarter(input(root)),
      /^Error: The shell's own install cannot resolve its catalog dependencies: typescript \("catalog:" in devDependencies\): the default catalog in .+ has no entry for typescript\./u,
    );
    assert.equal(errorsOf().length, 1);
    assert.match(errorsOf()[0] ?? '', /has no entry for typescript/u);

    // A workspace file of the shell's own would stop the install.
    writeFileSync(workspaceFile, `catalog:\n  typescript: '${typescriptVersion}'\n`);
    writeFileSync(shellFile(root, 'pnpm-workspace.yaml'), 'packages: []\n');
    const install = inspectNativeShell({ gameRoot: root }).findings.filter(
      (finding) => finding.source === 'install',
    );
    assert.equal(install.length, 1);
    assert.equal(install[0]?.level, 'error');
    assert.match(
      install[0]?.message ?? '',
      /^apps\/mobile-capacitor\/pnpm-workspace\.yaml exists and was not written by mpgd\. The shell names catalog entries \(typescript\)/u,
    );
  }

  // The initializer's fix names the identity the shell records.
  {
    const root = createShell();
    roots.push(root);
    rmSync(shellFile(root, 'ios'), { recursive: true });
    // A fixed game root: the temporary directory's own name may need quoting.
    const lines = formatNativeShellDoctorReport({
      ...inspectNativeShell({ gameRoot: root }),
      gameRoot: '/games/shell',
    });
    assert.ok(
      lines.includes(
        `    fix: rerun mpgd target init capacitor --game /games/shell --app-id ${appId} --display-name '${displayName}' (add --dry-run to see its plan first)`,
      ),
      lines.join('\n'),
    );
  }

  // The migration's fix names the game too, so it can be run from anywhere.
  {
    const root = createOlderShell();
    roots.push(root);
    const lines = formatNativeShellDoctorReport({
      ...inspectNativeShell({ gameRoot: root }),
      gameRoot: '/games/my game',
    });
    assert.ok(
      lines.includes(
        "    fix: mpgd target shell migrate --game '/games/my game' --apply (without --apply it prints the diff)",
      ),
      lines.join('\n'),
    );
  }

  // The printed command is quoted for a shell: a path with a space and a name
  // with quotes or a dollar sign each stay one argument, unexpanded.
  {
    const root = createShell();
    roots.push(root);
    rmSync(shellFile(root, 'ios'), { recursive: true });
    const report = inspectNativeShell({ gameRoot: root });
    const lines = formatNativeShellDoctorReport({
      ...report,
      gameRoot: '/games/my game',
      shell: {
        ...report.shell,
        displayName: `It's $HOME "now"`,
        providers: ['analytics', 'crash-reporting'],
      },
    });
    assert.ok(
      lines.includes(
        "    fix: rerun mpgd target init capacitor --game '/games/my game' --app-id dev.example.shell "
          + `--display-name 'It'\\''s $HOME "now"' --providers analytics,crash-reporting `
          + '(add --dry-run to see its plan first)',
      ),
      lines.join('\n'),
    );
  }

  // A Capacitor release with a known security flaw is a warning on each
  // platform, in the report and in its JSON. Only the game can raise it.
  {
    const root = createShell();
    roots.push(root);
    const securityFindings = (): ReturnType<typeof inspectNativeShell>['findings'] =>
      inspectNativeShell({ gameRoot: root }).findings.filter((finding) =>
        finding.message.includes('GHSA-7h4g-wwcm-g79w'),
      );
    assert.deepEqual(securityFindings(), [], 'the shell is on a fixed release');
    for (const platform of ['android', 'ios']) {
      const installed = shellFile(root, `node_modules/@capacitor/${platform}/package.json`);
      mkdirSync(path.dirname(installed), { recursive: true });
      writeFileSync(installed, JSON.stringify({ version: '8.6.3' }));
    }
    const expected = [
      ['store-release', 'warning', 'android', 'manual'],
      ['store-release', 'warning', 'ios', 'manual'],
    ];
    const findings = securityFindings();
    assert.deepEqual(
      findings.map((finding) => [finding.source, finding.level, finding.platform, finding.fix]),
      expected,
    );
    assert.match(
      findings[0]?.message ?? '',
      /^The shell's installed @capacitor\/android 8\.6\.3 has .*8\.7\.0 fixes: .*already lists 8\.7\.2/u,
    );
    const printed = await runCli(['target', 'shell', 'doctor', '--game', root]);
    assert.match(printed, /warning \[ios\][^\n]*The shell's installed @capacitor\/ios 8\.6\.3/u);
    assert.notEqual(process.exitCode, 1, 'a warning does not fail the command');
    const json = JSON.parse(
      await runCli(['target', 'shell', 'doctor', '--game', root, '--json']),
    ) as Pick<ReturnType<typeof inspectNativeShell>, 'findings'>;
    assert.deepEqual(
      json.findings
        .filter((finding) => finding.message.includes('GHSA-7h4g-wwcm-g79w'))
        .map((finding) => [finding.source, finding.level, finding.platform, finding.fix]),
      expected,
    );
  }

  // The commands: the doctor and the plan print and write nothing; --apply writes.
  {
    const root = createOlderShell();
    roots.push(root);
    const rules = readFileSync(path.join(root, rulesPath), 'utf8');
    const doctor = await runCli(['target', 'shell', 'doctor', '--game', root]);
    assert.match(
      doctor,
      /^Native shell: apps\/mobile-capacitor \(dev\.example\.shell, "Shell Game"\)$/mu,
    );
    assert.match(doctor, /pending \[android\] android-keep-rules: /u);
    assert.match(doctor, /0 errors, \d+ warnings\. Nothing was written\./u);
    assert.notEqual(process.exitCode, 1);
    const json = JSON.parse(
      await runCli(['target', 'shell', 'doctor', '--game', root, '--json']),
    ) as {
      readonly findings: readonly { readonly source: string; readonly step?: string }[];
    };
    assert.ok(json.findings.some((finding) => finding.step === 'android-keep-rules'));
    // The plan in JSON is one document too, with nothing before it.
    const planJson = JSON.parse(
      await runCli(['target', 'shell', 'migrate', '--game', root, '--json']),
    ) as { readonly changes: readonly { readonly path: string; readonly beforeDigest?: string }[] };
    assert.ok(
      planJson.changes.some(
        (change) => change.path === rulesPath && change.beforeDigest !== undefined,
      ),
    );

    const planned = await runCli([
      'target',
      'shell',
      'migrate',
      '--game',
      root,
      '--only',
      'android-keep-rules',
    ]);
    assert.match(planned, /Nothing was written\. Rerun with --apply to write 1 file\(s\)\./u);
    assert.equal(readFileSync(path.join(root, rulesPath), 'utf8'), rules);
    await assert.rejects(
      runCli(['target', 'shell', 'migrate', '--game', root, '--plan', '--apply']),
      /Choose --plan or --apply, not both\./u,
    );
    // An empty --only names no step; it is not "every step".
    await assert.rejects(
      runCli(['target', 'shell', 'migrate', '--game', root, '--only', '', '--apply']),
      /Name at least one native project step/u,
    );
    assert.equal(readFileSync(path.join(root, rulesPath), 'utf8'), rules);
    const applied = await runCli(['target', 'shell', 'migrate', '--game', root, '--apply']);
    assert.match(applied, /Wrote 3 file\(s\)\./u);
    assert.notEqual(readFileSync(path.join(root, rulesPath), 'utf8'), rules);
    assert.match(
      await runCli(['target', 'shell', 'migrate', '--game', root, '--apply']),
      /Nothing to write\./u,
    );

    // An error-level finding sets the exit code; the report is still printed.
    rmSync(path.join(root, schemePath));
    const failing = await runCli(['target', 'shell', 'doctor', '--game', root]);
    assert.match(failing, /1 error, /u);
    assert.equal(process.exitCode, 1);
    process.exitCode = 0;
  }
} finally {
  for (const root of roots) {
    rmSync(root, { recursive: true, force: true });
  }
}

console.info('native shell doctor and migration passed');
