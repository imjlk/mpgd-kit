import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  addIosAppResource,
  androidAppKeepRulesFile,
  androidGradleEnablesMinify,
  androidGradleKeepRuleFiles,
  androidKeepRulesIncludes,
  androidR8KeepRulesAreStrict,
  androidWorkManagerKeepRules,
  applyAndroidManifestAdId,
  applyAndroidManifestOrientation,
  applyAndroidWorkManagerKeepRules,
  applyIosInfoPlistOrientation,
  applyIosInfoPlistStorePolicy,
  applyIosProjectDeviceFamily,
  inspectAndroidManifestAds,
  inspectAndroidManifestOrientation,
  inspectAndroidWorkManagerKeepRules,
  inspectIosAppPrivacyManifest,
  inspectIosInfoPlistAds,
  inspectIosInfoPlistOrientation,
  inspectIosInfoPlistStorePolicy,
  inspectIosProjectDeviceFamily,
  iosAppBundlesResource,
  iosAppPrivacyManifestFile,
  iosAppPrivacyManifestXml,
  missingAndroidWorkManagerKeepRules,
  readAndroidAdIdDeclaration,
  readGameAdvertisingIdPolicy,
  readGameNativeOrientation,
  readIosAppReleaseDeviceFamily,
  readIosDeviceFamily,
  readPlistTopLevelValue,
  setPlistTopLevelValue,
  shellUsesAdMob,
  type NativeShellPolicyIssue,
} from '../src/native-shell-store-policy.js';
import {
  inspectNativeStorePolicy,
  reportNativeStorePolicy,
} from '../../../tools/target/native-store-policy.js';

/** The reference shell lives in the checkout, not next to the compiled test (prepared CI lane). */
function resolveKitRoot(): string {
  const candidates = [
    process.env.MPGD_TOOLS_EMIT_SOURCE_ROOT,
    process.cwd(),
    fileURLToPath(new URL('../../..', import.meta.url)),
  ];
  for (const root of candidates) {
    if (root !== undefined && root.length > 0
      && existsSync(path.join(root, 'apps/mobile-capacitor/ios/App/App/Info.plist'))) {
      return root;
    }
  }
  throw new Error(`Cannot locate the kit checkout from ${candidates.join(', ')}.`);
}

const referenceShell = path.join(resolveKitRoot(), 'apps/mobile-capacitor');

const capacitorTemplatePlist = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<plist version="1.0">',
  '<dict>',
  '\t<key>CFBundleDisplayName</key>',
  '\t<string>My App</string>',
  '\t<key>UIApplicationSceneManifest</key>',
  '\t<dict>',
  '\t\t<key>UIApplicationSupportsMultipleScenes</key>',
  '\t\t<false/>',
  '\t</dict>',
  '\t<key>UIRequiredDeviceCapabilities</key>',
  '\t<array>',
  '\t\t<string>armv7</string>',
  '\t</array>',
  '\t<key>UIViewControllerBasedStatusBarAppearance</key>',
  '\t<true/>',
  '</dict>',
  '</plist>',
  '',
].join('\n');

const applied = applyIosInfoPlistStorePolicy(capacitorTemplatePlist);
assert.equal(readPlistTopLevelValue(applied, 'ITSAppUsesNonExemptEncryption')?.xml, '<false/>');
assert.match(
  applied,
  /<key>ITSAppUsesNonExemptEncryption<\/key>\n\t<false\/>\n<\/dict>\n<\/plist>\n$/u,
);
assert.equal(
  readPlistTopLevelValue(applied, 'UIRequiredDeviceCapabilities')?.xml,
  '<array>\n\t\t<string>arm64</string>\n\t</array>',
);
assert.equal(applyIosInfoPlistStorePolicy(applied), applied, 'idempotent');
assert.deepEqual(inspectIosInfoPlistStorePolicy(applied), []);
const issues = inspectIosInfoPlistStorePolicy(capacitorTemplatePlist);
assert.equal(issues.length, 2);
assert.ok(issues.every((issue) => issue.level === 'warning'));
assert.match(issues[0]?.message ?? '', /ITSAppUsesNonExemptEncryption/u);
assert.match(issues[1]?.message ?? '', /armv7/u);

// A game that declares its own encryption keeps its answer.
const ownEncryption = setPlistTopLevelValue(
  capacitorTemplatePlist,
  'ITSAppUsesNonExemptEncryption',
  '<true/>',
);
assert.equal(
  readPlistTopLevelValue(applyIosInfoPlistStorePolicy(ownEncryption), 'ITSAppUsesNonExemptEncryption')
    ?.xml,
  '<true/>',
);
// armv7 next to arm64 is dropped rather than duplicated.
const both = capacitorTemplatePlist.replace(
  '<string>armv7</string>',
  '<string>armv7</string>\n\t\t<string>arm64</string>',
);
assert.equal(
  readPlistTopLevelValue(applyIosInfoPlistStorePolicy(both), 'UIRequiredDeviceCapabilities')?.xml,
  '<array>\n\t\t<string>arm64</string>\n\t</array>',
);
// A commented-out key is not a value.
assert.equal(
  readPlistTopLevelValue(
    '<plist><dict><!-- <key>ITSAppUsesNonExemptEncryption</key><false/> --></dict></plist>',
    'ITSAppUsesNonExemptEncryption',
  ),
  undefined,
);
assert.throws(
  () => setPlistTopLevelValue('<plist><array/></plist>', 'Key', '<true/>'),
  /root <\/dict><\/plist>/u,
);

// The build preflight reads the shell's release Info.plist through its project.
const shell = mkdtempSync(path.join(tmpdir(), 'mpgd-store-policy-'));
try {
  mkdirSync(path.join(shell, 'ios/App/App.xcodeproj'), { recursive: true });
  mkdirSync(path.join(shell, 'ios/App/App'), { recursive: true });
  const reference = readFileSync(
    path.join(referenceShell, 'ios/App/App.xcodeproj/project.pbxproj'),
    'utf8',
  );
  writeFileSync(path.join(shell, 'ios/App/App.xcodeproj/project.pbxproj'), reference);
  writeFileSync(path.join(shell, 'ios/App/App/Info.plist'), capacitorTemplatePlist);
  const found = inspectNativeStorePolicy({ platform: 'ios', shellApp: shell });
  assert.equal(found.length, 2);
  const printed: string[] = [];
  reportNativeStorePolicy(found, true, (message) => printed.push(message));
  assert.equal(printed.length, 2, 'warnings never fail the build');
  assert.throws(
    () =>
      reportNativeStorePolicy(
        [{ level: 'error', message: 'missing app id' }],
        true,
        () => undefined,
      ),
    /not ready for store release:\n- missing app id/u,
  );
  assert.doesNotThrow(() => reportNativeStorePolicy(
    [{ level: 'error', message: 'missing app id' }],
    false,
    () => undefined,
  ));
  writeFileSync(path.join(shell, 'ios/App/App/Info.plist'), applied);
  assert.deepEqual(inspectNativeStorePolicy({ platform: 'ios', shellApp: shell }), []);
  // The kit's reference shell ships the policy.
  assert.deepEqual(
    inspectIosInfoPlistStorePolicy(
      readFileSync(path.join(referenceShell, 'ios/App/App/Info.plist'), 'utf8'),
    ),
    [],
  );
} finally {
  rmSync(shell, { recursive: true, force: true });
}

// Orientation and device family.
{
  assert.equal(readGameNativeOrientation({}), undefined);
  assert.equal(readGameNativeOrientation({ native: { orientation: 'portrait' } }), 'portrait');
  assert.throws(() => readGameNativeOrientation({ native: { orientation: 'up' } }), /must be/u);
  assert.throws(() => readGameNativeOrientation({ native: { lock: true } }), /not supported/u);
  assert.equal(readIosDeviceFamily({ iosDeviceFamily: 'iphone' }), 'iphone');
  assert.equal(readIosDeviceFamily(undefined), undefined);
  assert.throws(() => readIosDeviceFamily({ iosDeviceFamily: 'ipad' }), /must be/u);

  const template = readFileSync(path.join(referenceShell, 'ios/App/App/Info.plist'), 'utf8');
  const landscape = applyIosInfoPlistOrientation(template, 'landscape');
  assert.deepEqual(
    [...(readPlistTopLevelValue(landscape, 'UISupportedInterfaceOrientations')?.xml ?? '')
      .matchAll(/<string>([^<]+)<\/string>/gu)].map((match) => match[1]),
    ['UIInterfaceOrientationLandscapeLeft', 'UIInterfaceOrientationLandscapeRight'],
  );
  assert.equal(
    (readPlistTopLevelValue(landscape, 'UISupportedInterfaceOrientations~ipad')?.xml.match(/<string>/gu) ?? [])
      .length,
    4,
    'iPad keeps every orientation (TN3192)',
  );
  assert.equal(applyIosInfoPlistOrientation(landscape, 'landscape'), landscape);
  assert.deepEqual(inspectIosInfoPlistOrientation(landscape, 'landscape', 'universal'), []);
  assert.deepEqual(inspectIosInfoPlistOrientation(template, undefined, 'universal'), []);
  assert.equal(
    inspectIosInfoPlistOrientation(template, 'landscape', 'universal')[0]?.level,
    'error',
  );
  assert.equal(
    inspectIosInfoPlistOrientation(template, 'portrait', 'universal')[0]?.level,
    'error',
  );
  assert.deepEqual(inspectIosInfoPlistOrientation(template, 'any', 'universal'), []);
  const portraitOnlyIpad = setPlistTopLevelValue(
    applyIosInfoPlistOrientation(template, 'portrait'),
    'UISupportedInterfaceOrientations~ipad',
    '<array><string>UIInterfaceOrientationPortrait</string></array>',
  );
  assert.deepEqual(
    inspectIosInfoPlistOrientation(portraitOnlyIpad, 'portrait', 'universal').map(
      (issue) => issue.level,
    ),
    ['warning'],
  );
  assert.deepEqual(inspectIosInfoPlistOrientation(portraitOnlyIpad, 'portrait', 'iphone'), []);
  // Without the ~ipad key iPad falls back to the iPhone list.
  const noIpadKey = applyIosInfoPlistOrientation(template, 'portrait').replace(
    /<key>UISupportedInterfaceOrientations~ipad<\/key>\s*<array>[\s\S]*?<\/array>/u,
    '',
  );
  assert.deepEqual(
    inspectIosInfoPlistOrientation(noIpadKey, 'portrait', 'universal').map((issue) => issue.level),
    ['warning'],
  );

  const project = readFileSync(
    path.join(referenceShell, 'ios/App/App.xcodeproj/project.pbxproj'),
    'utf8',
  );
  assert.equal(readIosAppReleaseDeviceFamily(project), '1,2');
  assert.deepEqual(inspectIosProjectDeviceFamily(project, undefined), []);
  assert.deepEqual(inspectIosProjectDeviceFamily(project, 'universal'), []);
  assert.equal(inspectIosProjectDeviceFamily(project, 'iphone')[0]?.level, 'error');
  const iphoneOnly = applyIosProjectDeviceFamily(project, 'iphone');
  assert.equal(readIosAppReleaseDeviceFamily(iphoneOnly), '1');
  assert.equal(
    (iphoneOnly.match(/TARGETED_DEVICE_FAMILY = "1";/gu) ?? []).length,
    2,
    'Debug and Release',
  );
  assert.deepEqual(inspectIosProjectDeviceFamily(iphoneOnly, 'iphone'), []);
  // A target without the setting gets one; project-level settings are untouched.
  const unset = project.replace(/\n\s*TARGETED_DEVICE_FAMILY = "1,2";/gu, '');
  assert.equal(readIosAppReleaseDeviceFamily(unset), undefined);
  assert.equal(
    readIosAppReleaseDeviceFamily(applyIosProjectDeviceFamily(unset, 'universal')),
    '1,2',
  );

  const manifest = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<manifest xmlns:android="http://schemas.android.com/apk/res/android">',
    '    <application',
    '        android:label="@string/app_name">',
    '        <!-- <activity android:name=".Old"><intent-filter><category android:name="android.intent.category.LAUNCHER" /></intent-filter></activity> -->',
    '        <activity',
    '            android:name=".MainActivity"',
    '            android:exported="true">',
    '            <intent-filter>',
    '                <action android:name="android.intent.action.MAIN" />',
    '                <category android:name="android.intent.category.LAUNCHER" />',
    '            </intent-filter>',
    '        </activity>',
    '    </application>',
    '</manifest>',
  ].join('\n');
  const androidLandscape = applyAndroidManifestOrientation(manifest, 'landscape');
  assert.match(
    androidLandscape,
    /android:exported="true"\n {12}android:screenOrientation="sensorLandscape">/u,
  );
  assert.match(
    androidLandscape,
    /android:label="@string\/app_name"\n {8}android:appCategory="game">/u,
  );
  assert.equal(applyAndroidManifestOrientation(androidLandscape, 'landscape'), androidLandscape);
  assert.deepEqual(inspectAndroidManifestOrientation(androidLandscape, 'landscape'), []);
  const androidPortrait = applyAndroidManifestOrientation(androidLandscape, 'portrait');
  assert.match(androidPortrait, /android:screenOrientation="portrait">/u);
  assert.doesNotMatch(androidPortrait, /sensorLandscape/u);
  assert.doesNotMatch(
    applyAndroidManifestOrientation(androidLandscape, 'any'),
    /screenOrientation/u,
  );
  assert.equal(inspectAndroidManifestOrientation(manifest, 'landscape')[0]?.level, 'error');
  assert.deepEqual(
    inspectAndroidManifestOrientation(
      manifest.replace('android:exported="true">', 'android:exported="true" android:screenOrientation="landscape">'),
      'landscape',
    ).map((issue) => issue.level),
    ['warning'],
    'a missing appCategory is a warning',
  );
  assert.deepEqual(inspectAndroidManifestOrientation(manifest, undefined), []);
  // A self-closing activity or an alias before the launcher is never oriented.
  const siblings = manifest.replace(
    '        <activity\n',
    '        <activity android:name=".Other" android:exported="false" />\n'
      + '        <activity-alias android:name=".Alias" android:targetActivity=".MainActivity" />\n'
      + '        <activity\n',
  );
  const orientedSiblings = applyAndroidManifestOrientation(siblings, 'portrait');
  assert.match(orientedSiblings, /<activity android:name="\.Other" android:exported="false" \/>/u);
  assert.match(
    orientedSiblings,
    /<activity-alias android:name="\.Alias" android:targetActivity="\.MainActivity" \/>/u,
  );
  assert.match(
    orientedSiblings,
    /android:exported="true"\n {12}android:screenOrientation="portrait">/u,
  );
  assert.deepEqual(inspectAndroidManifestOrientation(orientedSiblings, 'portrait'), []);
  // A launcher <activity-alias> orients its target activity.
  const aliased = manifest
    .replace(/\n {12}<intent-filter>\n[\s\S]*? {12}<\/intent-filter>/u, '')
    .replace(
      '    </application>',
      '        <activity-alias android:name=".Launcher" android:targetActivity=".MainActivity" android:exported="true">\n'
        + '            <intent-filter><action android:name="android.intent.action.MAIN" />'
        + '<category android:name="android.intent.category.LAUNCHER" /></intent-filter>\n'
        + '        </activity-alias>\n    </application>',
    );
  const orientedAlias = applyAndroidManifestOrientation(aliased, 'landscape');
  assert.match(
    orientedAlias,
    /android:name="\.MainActivity"\n {12}android:exported="true"\n {12}android:screenOrientation="sensorLandscape">/u,
  );
  assert.deepEqual(inspectAndroidManifestOrientation(orientedAlias, 'landscape'), []);
  assert.equal(inspectAndroidManifestOrientation(aliased, 'landscape')[0]?.level, 'error');
  // A fully qualified or dotless target matches a relative activity name; a
  // differently named class (including a dot-boundary near miss) does not.
  const qualified = aliased.replace(
    'android:targetActivity=".MainActivity"',
    'android:targetActivity="dev.example.puzzle.MainActivity"',
  );
  assert.match(
    applyAndroidManifestOrientation(qualified, 'portrait'),
    /android:screenOrientation="portrait"/u,
  );
  assert.throws(
    () =>
      applyAndroidManifestOrientation(
        aliased.replace(
          'android:targetActivity=".MainActivity"',
          'android:targetActivity="com.other.Main"',
        ),
        'portrait',
      ),
    /no launcher activity/u,
  );
  assert.match(
    applyAndroidManifestOrientation(
      aliased.replace(
        'android:targetActivity=".MainActivity"',
        'android:targetActivity="MainActivity"',
      ),
      'portrait',
    ),
    /android:screenOrientation="portrait"/u,
  );
  assert.throws(
    () =>
      applyAndroidManifestOrientation(
        aliased.replace(
          'android:targetActivity=".MainActivity"',
          'android:targetActivity="dev.example.SubMainActivity"',
        ),
        'portrait',
      ),
    /no launcher activity/u,
  );
  // A `>` or `/>` inside an attribute value does not end the tag.
  const quoted = manifest.replace(
    '        <activity\n',
    '        <activity android:name=".A" android:label="a>b" />\n        <activity android:label="x/>y"\n',
  );
  const orientedQuoted = applyAndroidManifestOrientation(quoted, 'portrait');
  assert.match(orientedQuoted, /<activity android:name="\.A" android:label="a>b" \/>/u);
  assert.match(
    orientedQuoted,
    /android:exported="true"\n {12}android:screenOrientation="portrait">/u,
  );
  // Without the key, iOS allows every orientation.
  const noIphoneKey = template.replace(
    /<key>UISupportedInterfaceOrientations<\/key>\s*<array>[\s\S]*?<\/array>/u,
    '',
  );
  assert.deepEqual(inspectIosInfoPlistOrientation(noIphoneKey, 'any', 'universal'), []);
  assert.equal(
    inspectIosInfoPlistOrientation(noIphoneKey, 'portrait', 'universal')[0]?.level,
    'error',
  );
  // Configuration IDs come from the list entries, not from their comments.
  const hexNamed = project.replace(
    /(buildConfigurations = \(\s*\n\s*[A-F0-9]+ \/\* )Debug( \*\/)/u,
    '$1ADD$2',
  );
  assert.notEqual(hexNamed, project);
  const commaNamed = project.replace(
    /(buildConfigurations = \(\s*\n\s*[A-F0-9]+ \/\* )Debug( \*\/)/u,
    '$1Debug, ADD$2',
  );
  assert.equal(
    readIosAppReleaseDeviceFamily(applyIosProjectDeviceFamily(commaNamed, 'iphone')),
    '1',
  );
  assert.equal(readIosAppReleaseDeviceFamily(applyIosProjectDeviceFamily(hexNamed, 'iphone')), '1');

  // The build preflight reads native.orientation and iosDeviceFamily from the game.
  const game = mkdtempSync(path.join(tmpdir(), 'mpgd-store-policy-game-'));
  try {
    const gameShell = path.join(game, 'apps/mobile-capacitor');
    mkdirSync(path.join(gameShell, 'ios/App/App.xcodeproj'), { recursive: true });
    mkdirSync(path.join(gameShell, 'ios/App/App'), { recursive: true });
    mkdirSync(path.join(gameShell, 'android/app/src/main'), { recursive: true });
    writeFileSync(path.join(gameShell, 'ios/App/App.xcodeproj/project.pbxproj'), project);
    writeFileSync(path.join(gameShell, 'ios/App/App/Info.plist'), template);
    writeFileSync(path.join(gameShell, 'android/app/src/main/AndroidManifest.xml'), manifest);
    writeFileSync(path.join(game, 'mpgd.game.json'), '{"native":{"orientation":"landscape"}}');
    const iosIssues = inspectNativeStorePolicy({
      platform: 'ios',
      shellApp: gameShell,
      gameRoot: game,
      metadata: { iosDeviceFamily: 'iphone' },
    });
    assert.deepEqual(
      iosIssues.map((issue) => issue.level),
      ['error', 'error'],
      'device family and iPhone orientations both contradict the game',
    );
    assert.equal(
      inspectNativeStorePolicy({ platform: 'android', shellApp: gameShell, gameRoot: game })[0]?.level,
      'error',
    );
    assert.deepEqual(
      inspectNativeStorePolicy({ platform: 'android', shellApp: gameShell })
        .map((issue) => issue.message.includes('AD_ID')),
      [true],
      'without a game config only the advertising ID warning remains',
    );
    writeFileSync(
      path.join(gameShell, 'package.json'),
      JSON.stringify({ dependencies: { '@capacitor-community/admob': '8.1.0' } }),
    );
    assert.deepEqual(
      inspectNativeStorePolicy({ platform: 'android', shellApp: gameShell }).map(
        (issue) => issue.level,
      ),
      ['error'],
      'a shell with AdMob needs its application ID',
    );
    // The release source set may carry the production application ID.
    mkdirSync(path.join(gameShell, 'android/app/src/release'), { recursive: true });
    writeFileSync(
      path.join(gameShell, 'android/app/src/release/AndroidManifest.xml'),
      '<manifest xmlns:android="http://schemas.android.com/apk/res/android"><application>'
        + '<meta-data android:name="com.google.android.gms.ads.APPLICATION_ID" android:value="ca-app-pub-0000000000000000~0000000000" />'
        + '<uses-permission android:name="com.google.android.gms.permission.AD_ID" />'
        + '</application></manifest>',
    );
    assert.deepEqual(inspectNativeStorePolicy({ platform: 'android', shellApp: gameShell }), []);
    writeFileSync(path.join(game, 'mpgd.game.json'), '{"native":');
    assert.throws(
      () => inspectNativeStorePolicy({ platform: 'android', shellApp: gameShell, gameRoot: game }),
      /mpgd\.game\.json is not valid JSON/u,
    );
  } finally {
    rmSync(game, { recursive: true, force: true });
  }
  assert.throws(
    () =>
      applyAndroidManifestOrientation(
        '<manifest><application></application></manifest>',
        'portrait',
      ),
    /no launcher activity/u,
  );
}

// App privacy manifest.
{
  const project = readFileSync(
    path.join(referenceShell, 'ios/App/App.xcodeproj/project.pbxproj'),
    'utf8',
  );
  assert.equal(iosAppBundlesResource(project, iosAppPrivacyManifestFile), true);
  assert.deepEqual(inspectIosAppPrivacyManifest(project), []);
  assert.equal(addIosAppResource(project, iosAppPrivacyManifestFile), project, 'idempotent');
  const without = project
    .split('\n')
    .filter((line) => !line.includes('PrivacyInfo.xcprivacy'))
    .join('\n');
  assert.equal(iosAppBundlesResource(without, iosAppPrivacyManifestFile), false);
  assert.deepEqual(
    inspectIosAppPrivacyManifest(without).map((issue) => issue.level),
    ['warning'],
  );
  const added = addIosAppResource(without, iosAppPrivacyManifestFile) ?? '';
  assert.equal(iosAppBundlesResource(added, iosAppPrivacyManifestFile), true);
  assert.equal(
    (added.match(/PrivacyInfo\.xcprivacy/gu) ?? []).length,
    6,
    'file, build file, group, phase',
  );
  assert.match(
    added,
    /\/\* PrivacyInfo\.xcprivacy \*\/ = \{isa = PBXFileReference; lastKnownFileType = text\.xml; path = PrivacyInfo\.xcprivacy; sourceTree = "<group>"; \};/u,
  );
  const ids = [...added.matchAll(/\b([A-F0-9]{24}) \/\* PrivacyInfo\.xcprivacy(?: in Resources)? \*\/ = /gu)]
    .map((match) => match[1]);
  assert.equal(new Set(ids).size, 2);
  assert.equal(addIosAppResource(added, iosAppPrivacyManifestFile), added);
  assert.equal(
    addIosAppResource('// !$*UTF8*$!\n{ objects = { }; }', iosAppPrivacyManifestFile),
    undefined,
  );
  // A `)` inside a comment does not end a list.
  const parenthesized = without.replace('/* Info.plist */,\n', '/* Info (1).plist */,\n');
  assert.notEqual(parenthesized, without);
  const addedAfterParen = addIosAppResource(parenthesized, iosAppPrivacyManifestFile) ?? '';
  assert.match(addedAfterParen, /\/\* Info \(1\)\.plist \*\/,\n/u);
  assert.equal(iosAppBundlesResource(addedAfterParen, iosAppPrivacyManifestFile), true);
  // Only the App group of the main group is used, not a nested folder also called App.
  const nested = without.replace(
    '/* Begin PBXGroup section */\n',
    '/* Begin PBXGroup section */\n\t\t000000000000000000000001 /* App */ = {\n\t\t\tisa = PBXGroup;\n'
      + '\t\t\tchildren = (\n\t\t\t);\n\t\t\tpath = App;\n\t\t\tsourceTree = "<group>";\n\t\t};\n',
  );
  const addedNested = addIosAppResource(nested, iosAppPrivacyManifestFile) ?? '';
  assert.match(
    addedNested,
    /000000000000000000000001 \/\* App \*\/ = \{\n\t\t\tisa = PBXGroup;\n\t\t\tchildren = \(\n\t\t\t\);/u,
  );
  assert.match(
    addedNested,
    /\/\* public \*\/,\n\t\t\t\t[A-F0-9]{24} \/\* PrivacyInfo\.xcprivacy \*\/,/u,
  );
  // Referenced in the group but not bundled: left to the game.
  const groupOnly = added.replace(
    /\n\t+[A-F0-9]{24} \/\* PrivacyInfo\.xcprivacy in Resources \*\/,/u,
    '',
  );
  assert.equal(addIosAppResource(groupOnly, iosAppPrivacyManifestFile), undefined);
  assert.match(iosAppPrivacyManifestXml, /<key>NSPrivacyTracking<\/key>\n\t<false\/>/u);
  assert.equal(
    readFileSync(path.join(referenceShell, 'ios/App/App', iosAppPrivacyManifestFile), 'utf8'),
    iosAppPrivacyManifestXml,
    'the reference shell ships the same manifest the initializer writes',
  );
}

// Advertising declarations.
{
  assert.equal(shellUsesAdMob({ dependencies: { '@capacitor-community/admob': '8.1.0' } }), true);
  assert.equal(shellUsesAdMob({ dependencies: { '@capacitor/core': '8.6.3' } }), false);
  assert.equal(shellUsesAdMob(undefined), false);
  const manifest = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<manifest xmlns:android="http://schemas.android.com/apk/res/android">',
    '    <application android:label="Game">',
    '    </application>',
    '    <uses-permission android:name="android.permission.INTERNET" />',
    '</manifest>',
    '',
  ].join('\n');
  assert.equal(readAndroidAdIdDeclaration(manifest), 'absent');
  const removed = applyAndroidManifestAdId(manifest, false);
  assert.equal(readAndroidAdIdDeclaration(removed), 'removed');
  assert.match(
    removed,
    /<manifest xmlns:android="[^"]+" xmlns:tools="http:\/\/schemas\.android\.com\/tools">/u,
  );
  assert.match(
    removed,
    /INTERNET" \/>\n {4}<uses-permission android:name="com\.google\.android\.gms\.permission\.AD_ID" tools:node="remove" \/>\n<\/manifest>/u,
  );
  assert.equal(applyAndroidManifestAdId(removed, false), removed, 'idempotent');
  const reference = readFileSync(
    path.join(referenceShell, 'android/app/src/main/AndroidManifest.xml'),
    'utf8',
  );
  assert.equal(
    applyAndroidManifestAdId(reference, false),
    reference,
    'an existing removal stays in place',
  );
  // `uses-permission-sdk-23` is a different element.
  assert.equal(
    readAndroidAdIdDeclaration(manifest.replace(
      '</manifest>',
      '    <uses-permission-sdk-23 android:name="com.google.android.gms.permission.AD_ID" />\n</manifest>',
    )),
    'absent',
  );
  const declared = applyAndroidManifestAdId(removed, true);
  assert.equal(readAndroidAdIdDeclaration(declared), 'declared');
  assert.equal((declared.match(/AD_ID/gu) ?? []).length, 1, 'the removal is replaced');
  assert.deepEqual(inspectAndroidManifestAds(removed, false), []);
  assert.deepEqual(
    inspectAndroidManifestAds(manifest, false).map((issue) => issue.level),
    ['warning'],
  );
  assert.deepEqual(
    inspectAndroidManifestAds(declared, true).map((issue) => issue.level),
    ['error'],
    'AdMob without its application ID meta-data crashes at launch',
  );
  const withAppId = declared.replace(
    '<application android:label="Game">',
    '<application android:label="Game">\n        <meta-data android:name="com.google.android.gms.ads.APPLICATION_ID" android:value="ca-app-pub-0000000000000000~0000000000" />',
  );
  assert.deepEqual(inspectAndroidManifestAds(withAppId, true), []);
  assert.deepEqual(
    inspectAndroidManifestAds(applyAndroidManifestAdId(withAppId, false), true).map(
      (issue) => issue.level,
    ),
    ['error'],
    'AdMob with the advertising ID removed fails a production build',
  );
  assert.deepEqual(
    inspectAndroidManifestAds(applyAndroidManifestAdId(withAppId, false), true, 'removed'),
    [],
    'unless the game records a no-advertising-ID policy',
  );
  assert.deepEqual(
    inspectAndroidManifestAds(withAppId, true, 'removed').map((issue) => issue.level),
    ['error'],
    'a recorded no-advertising-ID policy needs the removal in the manifest',
  );
  assert.equal(
    readGameAdvertisingIdPolicy({ ads: { admob: { advertisingId: 'removed' } } }),
    'removed',
  );
  assert.equal(readGameAdvertisingIdPolicy(undefined), 'declared');
  assert.throws(
    () => readGameAdvertisingIdPolicy({ ads: { admob: { advertisingId: 'off' } } }),
    /must be/u,
  );
  // A mixed manifest is normalised in both directions.
  const mixed = removed.replace(
    '</manifest>',
    '    <uses-permission android:name="com.google.android.gms.permission.AD_ID" />\n</manifest>',
  );
  assert.equal((applyAndroidManifestAdId(mixed, false).match(/AD_ID/gu) ?? []).length, 1);
  assert.equal(readAndroidAdIdDeclaration(applyAndroidManifestAdId(mixed, false)), 'removed');
  // A commented-out declaration does not count.
  assert.equal(
    readAndroidAdIdDeclaration(manifest.replace(
      '</manifest>',
      '<!-- <uses-permission android:name="com.google.android.gms.permission.AD_ID" tools:node="remove" /> --></manifest>',
    )),
    'absent',
  );
  // The reference shell shows no ads and removes the permission.
  assert.equal(
    readAndroidAdIdDeclaration(
      readFileSync(path.join(referenceShell, 'android/app/src/main/AndroidManifest.xml'), 'utf8'),
    ),
    'removed',
  );

  const plist = readFileSync(path.join(referenceShell, 'ios/App/App/Info.plist'), 'utf8');
  assert.deepEqual(inspectIosInfoPlistAds(plist, false), []);
  assert.deepEqual(
    inspectIosInfoPlistAds(plist, true).map((issue) => issue.level),
    ['error', 'warning'],
  );
  const withAdMob = setPlistTopLevelValue(
    setPlistTopLevelValue(
      plist,
      'GADApplicationIdentifier',
      '<string>ca-app-pub-0000000000000000~0000000000</string>',
    ),
    'SKAdNetworkItems',
    '<array><dict><key>SKAdNetworkIdentifier</key><string>cstr6suwn9.skadnetwork</string></dict></array>',
  );
  assert.deepEqual(inspectIosInfoPlistAds(withAdMob, true), []);
}

// R8 keep rules for WorkManager, which AdMob's Google Mobile Ads SDK brings in.
{
  const stockRules = [
    '# Add project specific ProGuard rules here.',
    '#-keepattributes SourceFile,LineNumberTable',
    '',
  ].join('\n');
  assert.deepEqual(androidWorkManagerKeepRules, [
    '-keep class * extends androidx.room.RoomDatabase { <init>(); }',
    '-keep class * extends androidx.work.InputMerger { <init>(); }',
  ]);
  assert.deepEqual(missingAndroidWorkManagerKeepRules(stockRules), androidWorkManagerKeepRules);
  const withRules = applyAndroidWorkManagerKeepRules(stockRules);
  assert.ok(withRules.startsWith(`${stockRules}\n# Added by mpgd target init capacitor.`));
  assert.ok(withRules.endsWith(`\n${androidWorkManagerKeepRules.join('\n')}\n`));
  assert.deepEqual(missingAndroidWorkManagerKeepRules(withRules), []);
  assert.equal(applyAndroidWorkManagerKeepRules(withRules), withRules, 'idempotent');
  // An empty or missing file gets the block alone; CRLF files keep their line ends.
  assert.ok(
    applyAndroidWorkManagerKeepRules('').startsWith('# Added by mpgd target init capacitor.'),
  );
  const crlf = applyAndroidWorkManagerKeepRules('# stock\r\n');
  assert.ok(crlf.startsWith('# stock\r\n\r\n# Added by'));
  assert.doesNotMatch(crlf, /[^\r]\n/u);
  // Only the missing rule is added to a file that has one of them.
  const roomOnly = `${androidWorkManagerKeepRules[0]}\n`;
  assert.deepEqual(missingAndroidWorkManagerKeepRules(roomOnly), [androidWorkManagerKeepRules[1]]);
  const completed = applyAndroidWorkManagerKeepRules(roomOnly);
  assert.equal((completed.match(/androidx\.room\.RoomDatabase/gu) ?? []).length, 1);
  assert.deepEqual(missingAndroidWorkManagerKeepRules(completed), []);
  // The libraries' own rules name no members, and a commented-out rule keeps nothing.
  assert.deepEqual(
    missingAndroidWorkManagerKeepRules([
      '-keep class * extends androidx.room.RoomDatabase',
      '-keep class * extends androidx.work.InputMerger',
      ...androidWorkManagerKeepRules.map((rule) => `# ${rule}`),
      // A rule that keeps another member, or another class, does not keep the constructor.
      '-keep class * extends androidx.room.RoomDatabase { void close(); }',
      '-keep class * extends androidx.work.Worker { <init>(...); }',
    ].join('\n')),
    androidWorkManagerKeepRules,
  );
  // A rule that allows shrinking keeps nothing, alone or ahead of a real rule.
  assert.deepEqual(
    missingAndroidWorkManagerKeepRules([
      '-keepnames class * extends androidx.room.RoomDatabase { <init>(); }',
      '-keep,allowshrinking class * extends androidx.work.InputMerger { <init>(); }',
    ].join('\n')),
    androidWorkManagerKeepRules,
  );
  assert.deepEqual(
    missingAndroidWorkManagerKeepRules([
      '-keep,allowshrinking class com.example.Model',
      androidWorkManagerKeepRules[0],
      '-keepnames class * extends androidx.work.InputMerger { <init>(); }',
      androidWorkManagerKeepRules[1],
    ].join('\n')),
    [],
  );
  // Other ways to write the same rule are accepted.
  for (const rules of [
    '-keep public class * extends androidx.room.RoomDatabase {\n    public <init>();\n}\n'
      + '-keepclassmembers class * extends androidx.work.InputMerger { void <init>(); }',
    '-keep,allowobfuscation class * extends androidx.room.RoomDatabase { <init>(...); }\n'
      + '-keep class ** implements androidx.work.InputMerger { *; }',
    '-keep class * extends androidx.room.RoomDatabase { <methods>; } # trailing comment\n'
      + '-keepclasseswithmembers class * extends androidx.work.InputMerger { public <init>(); }',
  ]) {
    assert.deepEqual(missingAndroidWorkManagerKeepRules(rules), [], rules);
  }

  assert.equal(androidGradleEnablesMinify('release {\n  minifyEnabled true\n}'), true);
  assert.equal(androidGradleEnablesMinify('release { isMinifyEnabled = true }'), true);
  assert.equal(androidGradleEnablesMinify('release { minifyEnabled = true }'), true);
  assert.equal(androidGradleEnablesMinify('release { setMinifyEnabled(true) }'), true);
  assert.equal(androidGradleEnablesMinify('release { minifyEnabled false }'), false);
  assert.equal(androidGradleEnablesMinify('release {\n  // minifyEnabled true\n}'), false);
  assert.equal(androidGradleEnablesMinify('release { /* minifyEnabled true */ }'), false);
  assert.equal(androidGradleEnablesMinify(''), false);
  // The release build type decides, whatever another build type sets.
  assert.equal(
    androidGradleEnablesMinify(
      'buildTypes {\n  debug { minifyEnabled true }\n  release { minifyEnabled false }\n}',
    ),
    false,
    'a minified debug build does not minify the release',
  );
  assert.equal(
    androidGradleEnablesMinify(
      'buildTypes {\n  release { minifyEnabled true }\n  debug { minifyEnabled false }\n}',
    ),
    true,
  );
  assert.equal(
    androidGradleEnablesMinify([
      'buildTypes {',
      '  getByName("debug") { isMinifyEnabled = true }',
      '  getByName("release") { isMinifyEnabled = false }',
      '}',
    ].join('\n')),
    false,
    'Kotlin DSL',
  );
  assert.equal(
    androidGradleEnablesMinify('buildTypes { named("release") { isMinifyEnabled = true } }'),
    true,
  );
  // A signing config named release sets nothing; nested braces and strings stay inside the block.
  assert.equal(
    androidGradleEnablesMinify([
      'signingConfigs { release { storeFile file("release.jks") } }',
      'buildTypes {',
      '  release {',
      '    resValue "string", "brace", "}"',
      '    if (project.hasProperty("x")) { versionNameSuffix "-x" }',
      '    minifyEnabled true',
      '  }',
      '  debug { minifyEnabled false }',
      '}',
    ].join('\n')),
    true,
  );
  // With no setting in a release block, a setting for every build type counts.
  assert.equal(androidGradleEnablesMinify('buildTypes.all { minifyEnabled true }'), true);
  assert.equal(androidGradleEnablesMinify('android.buildTypes.release.minifyEnabled = true'), true);
  assert.equal(
    androidGradleEnablesMinify('release { minifyEnabled rootProject.ext.minify }'),
    undefined,
    'a value the script computes is left to the game',
  );
  for (const computed of [
    'android.buildTypes.release.minifyEnabled = project.ext.minifyRelease',
    'android.buildTypes.getByName("release").isMinifyEnabled = !debuggable',
    'buildTypes.release.setMinifyEnabled(minifyRelease)',
    'buildTypes.all { minifyEnabled = it.name == "release" }',
  ]) {
    assert.equal(
      androidGradleEnablesMinify(`buildTypes { release { minifyEnabled true } }\n${computed}`),
      undefined,
      `a later computed value is the one Gradle applies: ${computed}`,
    );
  }
  // Reading the setting, or naming it in a string, writes nothing.
  for (const reading of [
    "logger.lifecycle('minifyEnabled false')",
    'println "isMinifyEnabled = false"',
    'if (android.buildTypes.release.minifyEnabled) { println "minified" }',
    'def minified = android.buildTypes.release.minifyEnabled',
    'def label = android.buildTypes.release.minifyEnabled ? "r8" : "plain"',
    'if (android.buildTypes.release.minifyEnabled == false) { throw new GradleException("x") }',
    'val minified = android.buildTypes.getByName("release").isMinifyEnabled',
    'android.buildTypes.getByName("debug").isMinifyEnabled = false',
    'android.buildTypes.debug.minifyEnabled rootProject.ext.minifyDebug',
  ]) {
    assert.equal(
      androidGradleEnablesMinify(`buildTypes { release { minifyEnabled true } }\n${reading}`),
      true,
      reading,
    );
  }
  assert.equal(
    androidGradleEnablesMinify('buildTypes {\n  debug { minifyEnabled true }\n  release { }\n}'),
    false,
    'a release block that sets nothing is not minified by the debug block',
  );
  // Any other build type is left out, however it is declared.
  assert.equal(
    androidGradleEnablesMinify([
      'buildTypes {',
      '  release { minifyEnabled false }',
      '  benchmark { minifyEnabled true }',
      '  create("staging") { isMinifyEnabled = true }',
      '}',
      'android.buildTypes.benchmark.minifyEnabled = true',
      'android.buildTypes.debug.minifyEnabled = true',
    ].join('\n')),
    false,
  );
  // The last setting of the release build type wins, as it does when Gradle runs the script.
  assert.equal(
    androidGradleEnablesMinify(
      'buildTypes { release { minifyEnabled true } }\nandroid.buildTypes.release.minifyEnabled = false',
    ),
    false,
    'a later assignment turns the minified release off',
  );
  assert.equal(
    androidGradleEnablesMinify(
      'buildTypes { release { minifyEnabled false } }\nandroid.buildTypes.release.minifyEnabled = true',
    ),
    true,
  );
  assert.equal(
    androidGradleEnablesMinify(
      'buildTypes { release { minifyEnabled true } }\nbuildTypes.configureEach { isMinifyEnabled = false }',
    ),
    false,
  );

  const appFile = (file: string): { path: string; base: 'app' | 'root' } => ({
    path: file,
    base: 'app',
  });
  assert.deepEqual(
    androidGradleKeepRuleFiles(
      "proguardFiles getDefaultProguardFile('proguard-android-optimize.txt'), 'proguard-rules.pro'",
    ),
    [appFile('proguard-rules.pro')],
    "AGP's default file is not the game's",
  );
  assert.deepEqual(
    androidGradleKeepRuleFiles([
      'proguardFiles(',
      '    getDefaultProguardFile("proguard-android-optimize.txt"),',
      '    "proguard-rules.pro",',
      '    file("proguard/ads.txt"),',
      '    project.file("../shared-rules.pro"),',
      '    rootProject.file("proguard-rules.pro"),',
      '    "proguard-rules.pro",',
      ')',
    ].join('\n')),
    [
      appFile('proguard-rules.pro'),
      appFile('proguard/ads.txt'),
      appFile('../shared-rules.pro'),
      { path: 'proguard-rules.pro', base: 'root' },
    ],
    'rootProject.file() is relative to the Android project, not the app module',
  );
  assert.deepEqual(
    androidGradleKeepRuleFiles(
      "// proguardFiles 'unused.pro'\n/* 'old.pro' */\nfile('google-services.json')",
    ),
    [],
    'only proguardFiles statements name rules files',
  );
  assert.deepEqual(
    androidGradleKeepRuleFiles(
      "defaultConfig { consumerProguardFiles 'consumer.pro'\n testProguardFiles 'test.pro' }",
    ),
    [],
  );
  assert.deepEqual(
    androidGradleKeepRuleFiles("release { proguardFile 'a.pro'; proguardFile 'b.pro' }"),
    [appFile('a.pro'), appFile('b.pro')],
    'statements on one line',
  );
  assert.deepEqual(
    androidGradleKeepRuleFiles(
      "proguardFiles getDefaultProguardFile('proguard-android.txt'),\n    'a.pro',\n    'b.pro'\nminifyEnabled true",
    ),
    [appFile('a.pro'), appFile('b.pro')],
    'a Groovy statement continued after a comma',
  );
  assert.deepEqual(androidGradleKeepRuleFiles("proguardFiles = ['a.pro', file('b.pro')]"), [
    appFile('a.pro'),
    appFile('b.pro'),
  ]);
  assert.deepEqual(
    androidGradleKeepRuleFiles([
      'defaultConfig { proguardFiles "shared.pro" }',
      'buildTypes {',
      "  debug { proguardFiles 'debug-rules.pro' }",
      "  release { proguardFiles 'proguard-rules.pro' }",
      "  benchmark { proguardFiles 'benchmark-rules.pro' }",
      '  create("staging") { proguardFiles("staging-rules.pro") }',
      '}',
    ].join('\n')),
    [appFile('shared.pro'), appFile('proguard-rules.pro')],
    'a rules file of another build type is not applied to the release',
  );
  assert.deepEqual(androidGradleKeepRuleFiles("release { setProguardFiles(['a.pro']) }"), [
    appFile('a.pro'),
  ]);
  assert.deepEqual(
    androidGradleKeepRuleFiles('logger.lifecycle("proguardFiles \'logged.pro\'")'),
    [],
    'a string that mentions the statement names nothing',
  );
  // A statement that replaces a list after an earlier one: which files remain is not read.
  for (const replaced of [
    "proguardFiles 'old.pro'\nproguardFiles = ['new.pro']",
    "proguardFiles 'old.pro'\nsetProguardFiles(['new.pro'])",
    "defaultConfig { proguardFiles 'shared.pro' }\nbuildTypes { release { proguardFiles = ['new.pro'] } }",
  ]) {
    assert.equal(androidGradleKeepRuleFiles(replaced), undefined, replaced);
  }
  // A file named another way cannot be read from the script: the list would not be complete.
  for (const unreadable of [
    "proguardFiles 'proguard-rules.pro', rulesFile",
    'proguardFiles("proguard-rules.pro", "$rootDir/shared.pro")',
    "proguardFiles fileTree('proguard')",
    "proguardFiles 'proguard-rules.pro', other.file('ads.pro')",
    'setProguardFiles(listOf("proguard-rules.pro"))',
  ]) {
    assert.equal(androidGradleKeepRuleFiles(`release { ${unreadable} }`), undefined, unreadable);
  }
  assert.deepEqual(
    androidGradleKeepRuleFiles(
      "buildTypes {\n  debug { proguardFiles fileTree('debug') }\n  release { proguardFiles 'a.pro' }\n}",
    ),
    [appFile('a.pro')],
    'what another build type names does not matter',
  );
  assert.deepEqual(
    androidKeepRulesIncludes([
      '-include ads.pro',
      '# -include commented.pro',
      '-keep class a.B  -include "with space.pro"',
      "-include '../shared.pro'",
    ].join('\n')),
    ['ads.pro', 'with space.pro', '../shared.pro'],
  );

  const agp = (version: string): string =>
    `buildscript { dependencies { classpath 'com.android.tools.build:gradle:${version}' } }`;
  assert.equal(androidR8KeepRulesAreStrict(agp('9.4.1'), ''), true, 'AGP 9 turns the option on');
  assert.equal(androidR8KeepRulesAreStrict(agp('10.0.0'), ''), true);
  assert.equal(androidR8KeepRulesAreStrict(agp('8.13.0'), ''), false, 'AGP 8 leaves it off');
  assert.equal(
    androidR8KeepRulesAreStrict(
      'plugins { id("com.android.application") version "9.4.1" apply false }',
      '',
    ),
    true,
  );
  assert.equal(
    androidR8KeepRulesAreStrict(
      "plugins { id 'com.android.application' version '8.13.0' apply false }",
      '',
    ),
    false,
  );
  assert.equal(androidR8KeepRulesAreStrict(`// ${agp('9.4.1')}`, ''), undefined);
  assert.equal(
    androidR8KeepRulesAreStrict('plugins { alias(libs.plugins.android.application) }', ''),
    undefined,
  );
  // gradle.properties decides when it sets the option, whatever the AGP version.
  assert.equal(
    androidR8KeepRulesAreStrict(
      agp('9.4.1'),
      'android.useAndroidX=true\nandroid.r8.strictFullModeForKeepRules=false\n',
    ),
    false,
  );
  assert.equal(
    androidR8KeepRulesAreStrict(agp('8.13.0'), 'android.r8.strictFullModeForKeepRules = true\r\n'),
    true,
  );
  assert.equal(
    androidR8KeepRulesAreStrict(agp('9.4.1'), '# android.r8.strictFullModeForKeepRules=false\n'),
    true,
    'a commented-out property sets nothing',
  );
  assert.equal(
    androidR8KeepRulesAreStrict(
      agp('9.4.1'),
      'android.r8.strictFullModeForKeepRules=true\nandroid.r8.strictFullModeForKeepRules=false\n',
    ),
    false,
    'the last assignment wins, as in a properties file',
  );

  const minified = {
    usesAds: true,
    appGradle: 'android { buildTypes { release { minifyEnabled true } } }',
    rootGradle: agp('9.4.1'),
    gradleProperties: 'android.useAndroidX=true\n',
    proguardRules: stockRules,
  };
  const found = inspectAndroidWorkManagerKeepRules(minified);
  assert.deepEqual(
    found.map((issue) => issue.level),
    ['error'],
  );
  assert.match(
    found[0]?.message ?? '',
    /Failed to create an instance of androidx\.work\.impl\.WorkDatabase/u,
  );
  assert.ok(found[0]?.message.includes(`Add to ${androidAppKeepRulesFile}: `));
  assert.ok(
    inspectAndroidWorkManagerKeepRules({ ...minified, rulesFile: 'android/shared-rules.pro' })[0]
      ?.message.includes('Add to android/shared-rules.pro: '),
    'the message names the rules file the release build reads',
  );
  assert.deepEqual(
    inspectAndroidWorkManagerKeepRules({ ...minified, proguardRules: undefined }),
    [],
    'rules files that cannot be read are left to the game',
  );
  for (const rule of androidWorkManagerKeepRules) {
    assert.ok(found[0]?.message.includes(rule), `the message names ${rule}`);
  }
  assert.match(found[0]?.message ?? '', /Could not create Input Merger/u);
  const roomMissing = inspectAndroidWorkManagerKeepRules({
    ...minified,
    proguardRules: `${androidWorkManagerKeepRules[1]}\n`,
  });
  assert.ok(roomMissing[0]?.message.includes(androidWorkManagerKeepRules[0] ?? ''));
  assert.ok(
    !roomMissing[0]?.message.includes(androidWorkManagerKeepRules[1] ?? ''),
    'only the missing rule is named',
  );
  assert.doesNotMatch(roomMissing[0]?.message ?? '', /Input Merger/u);
  const mergerMissing = inspectAndroidWorkManagerKeepRules({
    ...minified,
    proguardRules: `${androidWorkManagerKeepRules[0]}\n`,
  });
  assert.deepEqual(
    mergerMissing.map((issue) => issue.level),
    ['error'],
  );
  assert.match(mergerMissing[0]?.message ?? '', /Could not create Input Merger/u);
  assert.doesNotMatch(
    mergerMissing[0]?.message ?? '',
    /WorkDatabase/u,
    'with the database kept the app starts; only its jobs fail',
  );
  assert.deepEqual(
    inspectAndroidWorkManagerKeepRules({ ...minified, proguardRules: withRules }),
    [],
  );
  assert.deepEqual(
    inspectAndroidWorkManagerKeepRules({ ...minified, usesAds: false }),
    [],
    'a shell without AdMob has no WorkManager from the kit',
  );
  assert.deepEqual(
    inspectAndroidWorkManagerKeepRules({
      ...minified,
      appGradle: 'release { minifyEnabled false }',
    }),
    [],
    'an unminified release keeps every constructor',
  );
  assert.deepEqual(
    inspectAndroidWorkManagerKeepRules({ ...minified, rootGradle: agp('8.13.0') }),
    [],
    'AGP 8 keeps the constructor of a kept class',
  );
  assert.deepEqual(
    inspectAndroidWorkManagerKeepRules({
      ...minified,
      gradleProperties: 'android.r8.strictFullModeForKeepRules=false\n',
    }),
    [],
    'a game that turns the strict option off needs no rules',
  );
  assert.deepEqual(
    inspectAndroidWorkManagerKeepRules({ ...minified, rootGradle: '' }),
    [],
    'a layout whose AGP version cannot be read is left to the game',
  );

  // The reference shell carries what the initializer writes into a generated shell.
  const referenceRules = readFileSync(path.join(referenceShell, androidAppKeepRulesFile), 'utf8');
  assert.equal(applyAndroidWorkManagerKeepRules(referenceRules), referenceRules);
  const referenceGradle = {
    appGradle: readFileSync(path.join(referenceShell, 'android/app/build.gradle'), 'utf8'),
    rootGradle: readFileSync(path.join(referenceShell, 'android/build.gradle'), 'utf8'),
    gradleProperties: readFileSync(path.join(referenceShell, 'android/gradle.properties'), 'utf8'),
  };
  assert.equal(androidGradleEnablesMinify(referenceGradle.appGradle), true);
  assert.equal(
    androidR8KeepRulesAreStrict(referenceGradle.rootGradle, referenceGradle.gradleProperties),
    true,
  );
  assert.deepEqual(
    inspectAndroidWorkManagerKeepRules({
      usesAds: true,
      ...referenceGradle,
      proguardRules: referenceRules,
    }),
    [],
  );

  // The build preflight reads the shell's Gradle files and every rules file of the app module.
  const adShell = mkdtempSync(path.join(tmpdir(), 'mpgd-store-policy-r8-'));
  try {
    mkdirSync(path.join(adShell, 'android/app/src/main'), { recursive: true });
    const manifest = readFileSync(
      path.join(referenceShell, 'android/app/src/main/AndroidManifest.xml'),
      'utf8',
    );
    writeFileSync(
      path.join(adShell, 'android/app/src/main/AndroidManifest.xml'),
      applyAndroidManifestAdId(manifest, true).replace(
        /(<application\b[^>]*>)/u,
        '$1\n        <meta-data android:name="com.google.android.gms.ads.APPLICATION_ID" android:value="ca-app-pub-0000000000000000~0000000000" />',
      ),
    );
    writeFileSync(path.join(adShell, 'android/app/build.gradle'), referenceGradle.appGradle);
    writeFileSync(path.join(adShell, 'android/build.gradle'), referenceGradle.rootGradle);
    writeFileSync(
      path.join(adShell, 'android/gradle.properties'),
      referenceGradle.gradleProperties,
    );
    writeFileSync(path.join(adShell, 'android/app/proguard-rules.pro'), stockRules);
    const shellPackage = (dependencies: Record<string, string>): void =>
      writeFileSync(path.join(adShell, 'package.json'), JSON.stringify({ dependencies }));
    const keepRuleMessages = (): readonly NativeShellPolicyIssue[] =>
      inspectNativeStorePolicy({ platform: 'android', shellApp: adShell })
        .filter((issue) => issue.message.includes('WorkManager'));
    const keepRuleIssues = (): readonly string[] => keepRuleMessages().map((issue) => issue.level);
    shellPackage({ '@capacitor/android': '9.1.1' });
    assert.deepEqual(keepRuleIssues(), [], 'no AdMob, no check');
    shellPackage({ '@capacitor/android': '9.1.1', '@capacitor-community/admob': '9.0.0' });
    assert.deepEqual(keepRuleIssues(), ['error']);
    assert.throws(
      () =>
        reportNativeStorePolicy(
          inspectNativeStorePolicy({ platform: 'android', shellApp: adShell }),
          true,
          () => undefined,
        ),
      /not ready for store release:[\s\S]*WorkDatabase/u,
      'a production build fails',
    );
    // R8 applies only the files proguardFiles names: a rules file left
    // beside them keeps nothing.
    const adRules = `${androidWorkManagerKeepRules.join('\n')}\n`;
    writeFileSync(path.join(adShell, 'android/app/proguard-ads.pro'), adRules);
    assert.deepEqual(keepRuleIssues(), ['error'], 'an unreferenced rules file does not count');
    const proguardFiles = "'proguard-rules.pro'";
    assert.ok(referenceGradle.appGradle.includes(proguardFiles));
    const appGradleFile = path.join(adShell, 'android/app/build.gradle');
    const nameRulesFile = (name: string): void => writeFileSync(
      appGradleFile,
      referenceGradle.appGradle.replace(proguardFiles, `${proguardFiles}, '${name}'`),
    );
    nameRulesFile('proguard-ads.pro');
    assert.deepEqual(keepRuleIssues(), [], 'a second rules file the build names');
    rmSync(path.join(adShell, 'android/app/proguard-ads.pro'));
    assert.deepEqual(keepRuleIssues(), ['error']);
    // A rules file in a subdirectory, and one shared from outside the app module.
    mkdirSync(path.join(adShell, 'android/app/proguard'));
    writeFileSync(path.join(adShell, 'android/app/proguard/ads.txt'), adRules);
    nameRulesFile('proguard/ads.txt');
    assert.deepEqual(keepRuleIssues(), []);
    rmSync(path.join(adShell, 'android/app/proguard'), { recursive: true });
    writeFileSync(path.join(adShell, 'android/shared-rules.pro'), adRules);
    nameRulesFile('../shared-rules.pro');
    assert.deepEqual(keepRuleIssues(), []);
    rmSync(path.join(adShell, 'android/shared-rules.pro'));
    assert.deepEqual(keepRuleIssues(), ['error'], 'a named file that does not exist keeps nothing');
    // rootProject.file() names a file of the Android project, whatever the
    // app module has under the same name.
    const nameOnlyRulesFile = (argument: string): void => writeFileSync(
      appGradleFile,
      referenceGradle.appGradle.replace(proguardFiles, argument),
    );
    nameOnlyRulesFile("rootProject.file('proguard-rules.pro')");
    writeFileSync(path.join(adShell, 'android/app/proguard-rules.pro'), adRules);
    assert.deepEqual(keepRuleIssues(), ['error'], 'the app module file is not the one named');
    assert.ok(
      keepRuleMessages()[0]?.message.includes('Add to android/proguard-rules.pro: '),
      'the message names the file the build reads',
    );
    writeFileSync(path.join(adShell, 'android/app/proguard-rules.pro'), stockRules);
    writeFileSync(path.join(adShell, 'android/proguard-rules.pro'), adRules);
    assert.deepEqual(keepRuleIssues(), [], 'rules in the Android project file');
    rmSync(path.join(adShell, 'android/proguard-rules.pro'));
    // Rules of another build type do not reach the release build.
    writeFileSync(path.join(adShell, 'android/app/benchmark-rules.pro'), adRules);
    writeFileSync(
      appGradleFile,
      referenceGradle.appGradle.replace(
        /\n(\s*)release \{/u,
        "\n$1benchmark {\n$1    minifyEnabled true\n$1    proguardFiles 'benchmark-rules.pro'\n$1}\n$1release {",
      ),
    );
    assert.ok(readFileSync(appGradleFile, 'utf8').includes('benchmark-rules.pro'));
    assert.deepEqual(keepRuleIssues(), ['error'], 'rules of another build type do not count');
    rmSync(path.join(adShell, 'android/app/benchmark-rules.pro'));
    // A file the script names another way cannot be read: nothing is reported.
    nameOnlyRulesFile("'proguard-rules.pro', fileTree('proguard')");
    assert.deepEqual(keepRuleIssues(), [], 'a file tree is left to the game');
    // A list replaced after it was first set: which rules remain is not read.
    writeFileSync(
      appGradleFile,
      `${referenceGradle.appGradle}\nandroid.buildTypes.release.proguardFiles = ['other-rules.pro']\n`,
    );
    assert.deepEqual(keepRuleIssues(), [], 'a replaced list is left to the game');
    // A value the script computes after the release block decides, and is not read.
    writeFileSync(
      appGradleFile,
      `${referenceGradle.appGradle}\nandroid.buildTypes.release.minifyEnabled = project.ext.minifyRelease\n`,
    );
    assert.deepEqual(keepRuleIssues(), [], 'a computed setting is left to the game');
    // A string that mentions the setting changes nothing.
    writeFileSync(
      appGradleFile,
      `${referenceGradle.appGradle}\nlogger.lifecycle('minifyEnabled false')\n`,
    );
    assert.deepEqual(keepRuleIssues(), ['error'], 'a logged message does not turn the check off');
    // A later assignment that turns minification off is the one Gradle applies.
    writeFileSync(
      appGradleFile,
      `${referenceGradle.appGradle}\nandroid.buildTypes.release.minifyEnabled = false\n`,
    );
    assert.deepEqual(keepRuleIssues(), [], 'minification turned off after the release block');
    // A named rules file may include the one that carries the rules; a cycle ends.
    writeFileSync(appGradleFile, referenceGradle.appGradle);
    mkdirSync(path.join(adShell, 'android/app/rules'));
    writeFileSync(
      path.join(adShell, 'android/app/proguard-rules.pro'),
      `${stockRules}-include rules/ads.pro\n`,
    );
    writeFileSync(
      path.join(adShell, 'android/app/rules/ads.pro'),
      `-include ../proguard-rules.pro\n${adRules}`,
    );
    assert.deepEqual(keepRuleIssues(), [], 'rules in an included file');
    rmSync(path.join(adShell, 'android/app/rules'), { recursive: true });
    assert.deepEqual(keepRuleIssues(), ['error']);
    writeFileSync(path.join(adShell, 'android/app/proguard-rules.pro'), stockRules);
    // A Kotlin DSL app module is read the same way.
    rmSync(appGradleFile);
    const kotlinGradleFile = path.join(adShell, 'android/app/build.gradle.kts');
    const kotlinGradle = (minify: boolean): string => [
      'android {',
      '    buildTypes {',
      '        getByName("release") {',
      `            isMinifyEnabled = ${String(minify)}`,
      '            proguardFiles(',
      '                getDefaultProguardFile("proguard-android-optimize.txt"),',
      '                "proguard-rules.pro",',
      '            )',
      '        }',
      '    }',
      '}',
      '',
    ].join('\n');
    writeFileSync(kotlinGradleFile, kotlinGradle(true));
    assert.deepEqual(keepRuleIssues(), ['error']);
    writeFileSync(kotlinGradleFile, kotlinGradle(false));
    assert.deepEqual(keepRuleIssues(), [], 'an unminified release');
    rmSync(kotlinGradleFile);
    writeFileSync(appGradleFile, referenceGradle.appGradle);
    assert.deepEqual(keepRuleIssues(), ['error']);
    writeFileSync(
      path.join(adShell, 'android/gradle.properties'),
      `${referenceGradle.gradleProperties}android.r8.strictFullModeForKeepRules=false\n`,
    );
    assert.deepEqual(keepRuleIssues(), [], 'the strict option turned off');
    writeFileSync(
      path.join(adShell, 'android/gradle.properties'),
      referenceGradle.gradleProperties,
    );
    writeFileSync(path.join(adShell, 'android/app/proguard-rules.pro'), referenceRules);
    assert.deepEqual(keepRuleIssues(), []);
    assert.deepEqual(
      inspectNativeStorePolicy({ platform: 'android', shellApp: adShell })
        .filter((issue) => issue.level === 'error'),
      [],
      'the shell with AdMob and the rules passes the production preflight',
    );
  } finally {
    rmSync(adShell, { recursive: true, force: true });
  }
}

// The pinned Capacitor CLI's own native templates: what `cap add` generates.
{
  const assets = path.join(referenceShell, 'node_modules/@capacitor/cli/assets');
  const templatesPresent = existsSync(path.join(assets, 'ios-spm-template.tar.gz'))
    && existsSync(path.join(assets, 'android-template.tar.gz'));
  assert.ok(
    templatesPresent || process.env.CI === undefined,
    `CI must test the Capacitor CLI templates in ${assets}.`,
  );
  if (templatesPresent) {
    const extracted = mkdtempSync(path.join(tmpdir(), 'mpgd-capacitor-template-'));
    try {
      for (const [archive, directory] of [
        ['ios-spm-template.tar.gz', 'ios'],
        ['android-template.tar.gz', 'android'],
      ] as const) {
        mkdirSync(path.join(extracted, directory));
        const result = spawnSync('tar', [
          '-xzf',
          path.join(assets, archive),
          '-C',
          path.join(extracted, directory),
        ]);
        assert.equal(result.status, 0, `extract ${archive}`);
      }
      const project = readFileSync(
        path.join(extracted, 'ios/App/App.xcodeproj/project.pbxproj'),
        'utf8',
      );
      const added = addIosAppResource(project, iosAppPrivacyManifestFile);
      assert.ok(added !== undefined, 'the generated iOS layout takes the privacy manifest');
      assert.equal(iosAppBundlesResource(added, iosAppPrivacyManifestFile), true);
      assert.equal(
        readIosAppReleaseDeviceFamily(applyIosProjectDeviceFamily(added, 'iphone')),
        '1',
      );
      const plist = applyIosInfoPlistOrientation(
        applyIosInfoPlistStorePolicy(
          readFileSync(path.join(extracted, 'ios/App/App/Info.plist'), 'utf8'),
        ),
        'portrait',
      );
      assert.deepEqual(inspectIosInfoPlistStorePolicy(plist), []);
      assert.deepEqual(inspectIosInfoPlistOrientation(plist, 'portrait', 'universal'), []);
      const manifest = applyAndroidManifestAdId(
        applyAndroidManifestOrientation(
          readFileSync(path.join(extracted, 'android/app/src/main/AndroidManifest.xml'), 'utf8'),
          'landscape',
        ),
        false,
      );
      assert.deepEqual(inspectAndroidManifestOrientation(manifest, 'landscape'), []);
      assert.deepEqual(inspectAndroidManifestAds(manifest, false), []);
      // The template's release build is minified under AGP 9 and its rules
      // file keeps nothing; the initializer's rules make it pass with AdMob.
      const templateGradle = {
        appGradle: readFileSync(path.join(extracted, 'android/app/build.gradle'), 'utf8'),
        rootGradle: readFileSync(path.join(extracted, 'android/build.gradle'), 'utf8'),
        gradleProperties: readFileSync(path.join(extracted, 'android/gradle.properties'), 'utf8'),
      };
      const templateRules = readFileSync(path.join(extracted, androidAppKeepRulesFile), 'utf8');
      assert.deepEqual(
        inspectAndroidWorkManagerKeepRules({
          usesAds: true,
          ...templateGradle,
          proguardRules: templateRules,
        }).map((issue) => issue.level),
        ['error'],
      );
      const generatedRules = applyAndroidWorkManagerKeepRules(templateRules);
      assert.deepEqual(
        inspectAndroidWorkManagerKeepRules({
          usesAds: true,
          ...templateGradle,
          proguardRules: generatedRules,
        }),
        [],
      );
      assert.equal(
        readFileSync(path.join(referenceShell, androidAppKeepRulesFile), 'utf8'),
        generatedRules,
        'the reference shell ships the rules file the initializer generates',
      );
    } finally {
      rmSync(extracted, { recursive: true, force: true });
    }
  }
}
