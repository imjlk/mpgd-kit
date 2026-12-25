import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  capacitorSecurityAdvisories,
  capacitorSecurityFix,
  inspectCapacitorSecurity,
} from '../src/capacitor-security.js';
import {
  addIosAppResource,
  androidAppKeepRulesFile,
  androidGradleAppliedScripts,
  androidGradleConfiguresShrinking,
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
  inspectPlistTopLevelValue,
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

// Keys are read from the root dictionary by structure. A key of the same name
// inside a nested dictionary or an array of dictionaries is that value's,
// whichever comes first in the file.
{
  const nested = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    '\t<key>Scenes</key>',
    '\t<array>',
    '\t\t<dict>',
    '\t\t\t<key>Flag</key>',
    '\t\t\t<true/>',
    '\t\t</dict>',
    '\t</array>',
    '\t<key>Settings</key>',
    '\t<dict>',
    '\t\t<key>Flag</key>',
    '\t\t<string>nested</string>',
    '\t</dict>',
    '\t<key> Spaced </key>',
    '\t<string>a &amp; b</string>',
    '</dict>',
    '</plist>',
    '',
  ].join('\n');
  assert.equal(readPlistTopLevelValue(nested, 'Flag'), undefined);
  assert.deepEqual(inspectPlistTopLevelValue(nested, 'Flag'), { state: 'unset' });
  assert.equal(readPlistTopLevelValue(nested, 'Spaced')?.xml, '<string>a &amp; b</string>');
  assert.match(readPlistTopLevelValue(nested, 'Settings')?.xml ?? '', /^<dict>[\s\S]*<\/dict>$/u);
  // Setting the key adds a root entry and leaves both nested ones alone.
  const withRoot = setPlistTopLevelValue(nested, 'Flag', '<false/>');
  assert.equal(readPlistTopLevelValue(withRoot, 'Flag')?.xml, '<false/>');
  assert.ok(withRoot.includes('<key>Flag</key>\n\t\t\t<true/>'));
  assert.ok(withRoot.includes('<key>Flag</key>\n\t\t<string>nested</string>'));
  assert.ok(withRoot.endsWith('\t<key>Flag</key>\n\t<false/>\n</dict>\n</plist>\n'));
  // Replacing it then touches only the root entry.
  const replaced = setPlistTopLevelValue(withRoot, 'Flag', '<true/>');
  assert.equal(readPlistTopLevelValue(replaced, 'Flag')?.xml, '<true/>');
  assert.ok(replaced.includes('<string>nested</string>'));
  // The root dictionary's end is found by structure: a trailing comment that
  // spells the end tags, or white space and a comment after </plist>, does
  // not move or refuse the new entry.
  const commented = '<plist>\n<dict>\n\t<key>A</key>\n\t<true/>\n</dict>\n<!-- </dict></plist> -->\n</plist>\n<!-- end -->\n';
  assert.equal(
    setPlistTopLevelValue(commented, 'B', '<false/>'),
    '<plist>\n<dict>\n\t<key>A</key>\n\t<true/>\n\t<key>B</key>\n\t<false/>\n</dict>\n<!-- </dict></plist> -->\n</plist>\n<!-- end -->\n',
  );
  // Text around the document, as in a tool's output, is not read.
  assert.equal(
    readPlistTopLevelValue('Executable=/App\n<plist><dict><key>A</key><string>x</string></dict></plist>\ntrailing <', 'A')?.xml,
    '<string>x</string>',
  );
  // A document that is not a dictionary of pairs is unknown: reading it for an
  // edit fails, and nothing is appended by guesswork.
  for (const unreadable of [
    '<plist><dict><key>A</key></dict></plist>',
    '<plist><dict><true/><key>A</key></dict></plist>',
    '<plist><dict><key>A</key><key>B</key></dict></plist>',
    '<plist><dict><key>A</key><true/></plist>',
  ]) {
    assert.deepEqual(inspectPlistTopLevelValue(unreadable, 'A'), { state: 'unknown' }, unreadable);
    assert.throws(() => readPlistTopLevelValue(unreadable, 'A'), /not a root dictionary/u);
    assert.throws(
      () => setPlistTopLevelValue(unreadable, 'A', '<true/>'),
      /key and value pairs|root <\/dict>/u,
    );
  }
}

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
  const androidWorkManagerReflectiveSuperclasses = [
    'androidx.room.RoomDatabase',
    'androidx.work.InputMerger',
  ];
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
  // A rule that covers only some subclasses, or applies only under a condition, does not count.
  for (const narrowed of [
    '-keep @com.example.OptionalFeature class * extends SUPER { <init>(); }',
    '-keep abstract class * extends SUPER { <init>(); }',
    '-keep class com.example.** extends SUPER { <init>(); }',
    '-if class com.example.OptionalFeature\n-keep class * extends SUPER { <init>(); }',
    '-if class com.example.OptionalFeature -keep class * extends SUPER { <init>(); }',
    '-if @com.example.Marker class com.example.OptionalFeature\n-keep class * extends SUPER { <init>(); }',
    '-keep\n@com.example.OptionalFeature class * extends SUPER { <init>(); }',
    '-keep class * extends SUPER { private <init>(); }',
    '-keep class * extends SUPER { <init>(java.lang.String); }',
    '-keep class * extends SUPER { <fields>; }',
    // Applies only to a class that also has the other member.
    '-keepclasseswithmembers class * extends SUPER { <init>(); void optional(); }',
  ]) {
    assert.deepEqual(
      missingAndroidWorkManagerKeepRules(
        androidWorkManagerReflectiveSuperclasses
          .map((superclass) => narrowed.replaceAll('SUPER', superclass))
          .join('\n'),
      ),
      androidWorkManagerKeepRules,
      narrowed,
    );
  }
  assert.deepEqual(
    missingAndroidWorkManagerKeepRules(
      androidWorkManagerReflectiveSuperclasses
        .map((superclass) =>
          `-keepclasseswithmembers class * extends ${superclass} { <init>(); <init>(...); }`)
        .join('\n'),
    ),
    [],
    'every listed member is a constructor the classes have',
  );
  // An annotation inside the member list restricts another member, not the constructor.
  assert.deepEqual(
    missingAndroidWorkManagerKeepRules(
      androidWorkManagerReflectiveSuperclasses
        .map((superclass) =>
          `-keep class * extends ${superclass} { <init>(); @com.example.Keep <fields>; }`)
        .join('\n@shared.pro\n'),
    ),
    [],
    'a rule followed by an @file include',
  );
  // An unconditional rule next to a conditional one still counts.
  assert.deepEqual(
    missingAndroidWorkManagerKeepRules([
      '-if class com.example.OptionalFeature',
      androidWorkManagerKeepRules[1],
      ...androidWorkManagerKeepRules,
      '-keepattributes Signature',
    ].join('\n')),
    [],
  );

  // The Gradle script is read by structure: a setting counts where the reader
  // knows which build type it configures.
  const inAndroid = (...lines: readonly string[]): string =>
    ['android {', ...lines, '}', ''].join('\n');
  const inBuildTypes = (...lines: readonly string[]): string =>
    inAndroid('buildTypes {', ...lines, '}');
  for (const [release, expected] of [
    ['release {\n  minifyEnabled true\n}', true],
    ['release { isMinifyEnabled = true }', true],
    ['release { minifyEnabled = true }', true],
    ['release { setMinifyEnabled(true) }', true],
    ['release { it.minifyEnabled = true }', true],
    ['getByName("release") { isMinifyEnabled = true }', true],
    ["named('release') { isMinifyEnabled = true }", true],
    ['release { minifyEnabled false }', false],
    ['release {\n  // minifyEnabled true\n}', false],
    ['release { /* minifyEnabled true */ }', false],
    ['release { }', false],
    ['all { minifyEnabled true }', true],
    ['configureEach { isMinifyEnabled = true }', true],
    ['release.minifyEnabled = true', true],
    ['getByName("release").isMinifyEnabled = true', true],
  ] as const) {
    assert.equal(androidGradleEnablesMinify(inBuildTypes(release)), expected, release);
  }
  assert.equal(androidGradleEnablesMinify(''), false, 'no setting: the AGP default');
  assert.equal(
    androidGradleEnablesMinify('android.buildTypes.release.minifyEnabled = true'),
    true,
    'a dotted statement at the top of the script',
  );
  assert.equal(
    androidGradleEnablesMinify('android.buildTypes { release { minifyEnabled true } }'),
    true,
  );
  assert.equal(
    androidGradleEnablesMinify(inAndroid('buildTypes.release.minifyEnabled = true')),
    true,
  );
  // The release build type decides, whatever another build type sets.
  for (const [others, expected] of [
    [['debug { minifyEnabled true }', 'release { minifyEnabled false }'], false],
    [['release { minifyEnabled true }', 'debug { minifyEnabled false }'], true],
    [
      [
        'getByName("debug") { isMinifyEnabled = true }',
        'getByName("release") { isMinifyEnabled = false }',
      ],
      false,
    ],
    [['debug { minifyEnabled true }', 'release { }'], false],
    [
      [
        'release { minifyEnabled false }',
        'benchmark { minifyEnabled true }',
        'create("staging") { isMinifyEnabled = true }',
        'debug { if (project.hasProperty("x")) { minifyEnabled true } }',
      ],
      false,
    ],
    [['release { minifyEnabled true }', 'debug.minifyEnabled = false'], true],
  ] as const) {
    assert.equal(androidGradleEnablesMinify(inBuildTypes(...others)), expected, others.join(' '));
  }
  assert.equal(
    androidGradleEnablesMinify([
      inBuildTypes('release { minifyEnabled false }'),
      'android.buildTypes.benchmark.minifyEnabled = true',
      'android.buildTypes.debug.minifyEnabled = true',
      "android.buildTypes.debug.proguardFiles 'debug.pro'",
    ].join('\n')),
    false,
    'dotted statements of other build types',
  );
  // A signing config named release sets nothing; nested braces and strings stay inside the block.
  assert.equal(
    androidGradleEnablesMinify(
      inAndroid(
        'signingConfigs { release { storeFile file("release.jks") } }',
        'buildTypes {',
        '  release {',
        '    resValue "string", "brace", "}"',
        '    manifestPlaceholders = [label: "minifyEnabled false {"]',
        '    minifyEnabled true',
        '  }',
        '  debug { minifyEnabled false }',
        '}',
      ),
    ),
    true,
  );
  // The last setting of the release build type wins, as it does when Gradle runs the script.
  const minifiedRelease = inBuildTypes('release { minifyEnabled true }');
  assert.equal(
    androidGradleEnablesMinify(
      `${minifiedRelease}android.buildTypes.release.minifyEnabled = false`,
    ),
    false,
    'a later assignment turns the minified release off',
  );
  assert.equal(
    androidGradleEnablesMinify(
      `${inBuildTypes('release { minifyEnabled false }')}android.buildTypes.release.minifyEnabled = true`,
    ),
    true,
  );
  assert.equal(
    androidGradleEnablesMinify(
      `${minifiedRelease}android.buildTypes.configureEach { isMinifyEnabled = false }`,
    ),
    false,
  );
  // A value the script computes, or a write it makes only sometimes, is left to the game.
  for (const computed of [
    'android.buildTypes.release.minifyEnabled = project.ext.minifyRelease',
    'android.buildTypes.getByName("release").isMinifyEnabled = !debuggable',
    'android.buildTypes.release.setMinifyEnabled(minifyRelease)',
    'android.buildTypes.all { minifyEnabled = it.name == "release" }',
    'android.buildTypes.all { buildType -> buildType.minifyEnabled = false }',
    // The value is on the next line.
    'android.buildTypes.getByName("release").isMinifyEnabled =\n    false',
    'android.buildTypes.release.setMinifyEnabled(\n    false)',
    // A condition decides whether the write happens.
    'if (project.hasProperty("plain")) { android.buildTypes.release.minifyEnabled = false }',
    'if (project.hasProperty("plain")) android.buildTypes.release.minifyEnabled = false',
    'android { buildTypes { release { if (project.hasProperty("plain")) { minifyEnabled false } } } }',
    'android { buildTypes { release { if (plain) minifyEnabled false } } }',
    // The condition and its braceless body are on separate lines.
    'android { buildTypes { release {\n  if (plain)\n    minifyEnabled false\n} } }',
    'android { buildTypes { release {\n  if (plain)\n\n    minifyEnabled false\n} } }',
    'android { buildTypes { release {\n  if (r8) { }\n  else\n    minifyEnabled false\n} } }',
    'android { buildTypes { release {\n  if (r8) { } else if (plain)\n    minifyEnabled false\n} } }',
    'for (name in names)\n  android.buildTypes.release.minifyEnabled = false',
    'if (plain)\nandroid {\n  buildTypes { release { minifyEnabled false } }\n}',
    'android { buildTypes { if (plain) { release { minifyEnabled false } } } }',
    'android { buildTypes { release { minifyEnabled true } } }\nelse { }',
    'afterEvaluate { android.buildTypes.release.minifyEnabled = false }',
    'android.applicationVariants.all { variant -> variant.buildType.minifyEnabled = false }',
    // A path the reader does not know.
    'buildTypes { release { minifyEnabled false } }',
    'release { minifyEnabled false }',
    'configure<ApplicationExtension> { buildTypes { release { isMinifyEnabled = false } } }',
    'android.buildTypes\n    .getByName("release")\n    .isMinifyEnabled = false',
  ]) {
    const expected = computed.endsWith('else { }') ? true : undefined;
    assert.equal(androidGradleEnablesMinify(`${minifiedRelease}${computed}`), expected, computed);
  }
  assert.equal(
    androidGradleEnablesMinify(inBuildTypes('release { minifyEnabled rootProject.ext.minify }')),
    undefined,
  );
  assert.equal(
    androidGradleEnablesMinify(
      inBuildTypes(
        'release {',
        '  minifyEnabled false',
        "  if (project.hasProperty('enableR8')) { minifyEnabled true }",
        '}',
      ),
    ),
    undefined,
    'a conditional write after an unconditional one',
  );
  assert.equal(
    androidGradleEnablesMinify(
      inBuildTypes(
        'release {',
        "  if (project.hasProperty('enableR8')) { minifyEnabled true }",
        '  minifyEnabled false',
        '}',
      ),
    ),
    undefined,
    'a write the reader cannot place leaves the setting unknown, wherever it stands',
  );
  // A callback registered above the release block runs after it.
  assert.equal(
    androidGradleEnablesMinify(
      [
        'androidComponents.finalizeDsl { dsl ->',
        "  dsl.buildTypes.getByName('release').minifyEnabled = false",
        '}',
        minifiedRelease,
      ].join('\n'),
    ),
    undefined,
    'a deferred write before a literal one',
  );
  // A computed value written in place is overwritten by a later literal, as Gradle does.
  assert.equal(
    androidGradleEnablesMinify(
      `${inBuildTypes('release { minifyEnabled rootProject.ext.minify }')}android.buildTypes.release.minifyEnabled = true`,
    ),
    true,
  );
  // A condition that spans lines still governs its braceless body.
  assert.equal(
    androidGradleEnablesMinify(
      inBuildTypes(
        'release {',
        '  minifyEnabled false',
        '  if (',
        "      project.hasProperty('enableR8')",
        '  )',
        '      minifyEnabled true',
        '}',
      ),
    ),
    undefined,
  );
  assert.equal(
    androidGradleEnablesMinify(
      inBuildTypes(
        'release {',
        '  minifyEnabled false',
        '  for (int index = 0; index < flags.size(); index++)',
        '      minifyEnabled true',
        '}',
      ),
    ),
    undefined,
  );
  // Reading the setting, or naming it in a string, writes nothing.
  for (const reading of [
    "logger.lifecycle('minifyEnabled false')",
    'println "isMinifyEnabled = false"',
    "println('debug {')",
    'println("android.buildTypes.release.minifyEnabled = false")',
    'if (android.buildTypes.release.minifyEnabled) { println "minified" }',
    'def minified = android.buildTypes.release.minifyEnabled',
    'def label = android.buildTypes.release.minifyEnabled ? "r8" : "plain"',
    'if (android.buildTypes.release.minifyEnabled == false) { throw new GradleException("x") }',
    'val minified = android.buildTypes.getByName("release").isMinifyEnabled',
    'val minified = android.buildTypes.getByName("release").isMinifyEnabled()',
    'android.buildTypes.getByName("debug").isMinifyEnabled = false',
    'android.buildTypes.debug.minifyEnabled rootProject.ext.minifyDebug',
  ]) {
    assert.equal(androidGradleEnablesMinify(`${minifiedRelease}${reading}`), true, reading);
    assert.equal(androidGradleEnablesMinify(`${reading}\n${minifiedRelease}`), true, reading);
  }

  const appFile = (file: string): { path: string; base: 'app' | 'root' } => ({
    path: file,
    base: 'app',
  });
  const inRelease = (...lines: readonly string[]): string =>
    inBuildTypes('release {', ...lines, '}');
  assert.deepEqual(
    androidGradleKeepRuleFiles(
      inRelease(
        "proguardFiles getDefaultProguardFile('proguard-android-optimize.txt'), 'proguard-rules.pro'",
      ),
    ),
    [appFile('proguard-rules.pro')],
    "AGP's default file is not the game's",
  );
  assert.deepEqual(
    androidGradleKeepRuleFiles(
      inRelease(
        'proguardFiles(',
        '    getDefaultProguardFile("proguard-android-optimize.txt"),',
        '    "proguard-rules.pro",',
        '    file("proguard/ads.txt"),',
        '    project.file("../shared-rules.pro"),',
        '    rootProject.file("proguard-rules.pro"),',
        '    "proguard-rules.pro",',
        ')',
      ),
    ),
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
      inRelease("// proguardFiles 'unused.pro'", "/* 'old.pro' */", "file('google-services.json')"),
    ),
    [],
    'only proguardFiles statements name rules files',
  );
  assert.deepEqual(
    androidGradleKeepRuleFiles(
      inAndroid(
        "defaultConfig { consumerProguardFiles 'consumer.pro'\n testProguardFiles 'test.pro' }",
      ),
    ),
    [],
  );
  assert.deepEqual(
    androidGradleKeepRuleFiles(inRelease("proguardFile 'a.pro'; proguardFile 'b.pro'")),
    [appFile('a.pro'), appFile('b.pro')],
    'statements on one line',
  );
  assert.deepEqual(
    androidGradleKeepRuleFiles(
      inRelease(
        "proguardFiles getDefaultProguardFile('proguard-android.txt'),",
        "    'a.pro',",
        "    'b.pro'",
        'minifyEnabled true',
      ),
    ),
    [appFile('a.pro'), appFile('b.pro')],
    'a Groovy statement continued after a comma',
  );
  assert.deepEqual(
    androidGradleKeepRuleFiles(inRelease("proguardFiles = ['a.pro', file('b.pro')]")),
    [appFile('a.pro'), appFile('b.pro')],
  );
  assert.deepEqual(androidGradleKeepRuleFiles(inRelease("setProguardFiles(['a.pro'])")), [
    appFile('a.pro'),
  ]);
  assert.deepEqual(
    androidGradleKeepRuleFiles(
      [
        inAndroid(
          'defaultConfig { proguardFiles "shared.pro" }',
          'buildTypes {',
          "  debug { proguardFiles 'debug-rules.pro' }",
          "  release { proguardFiles 'proguard-rules.pro' }",
          "  benchmark { proguardFiles 'benchmark-rules.pro' }",
          '  create("staging") { proguardFiles("staging-rules.pro") }',
          "  debug { if (local) { proguardFiles fileTree('local') } }",
          '}',
        ),
        "android.buildTypes.debug.proguardFiles 'dotted-debug.pro'",
        'android.buildTypes.getByName("debug").proguardFile(\'dotted-debug-kts.pro\')',
        "android.buildTypes.release.proguardFile 'dotted-release.pro'",
      ].join('\n'),
    ),
    [appFile('shared.pro'), appFile('proguard-rules.pro'), appFile('dotted-release.pro')],
    'a rules file of another build type is not applied to the release',
  );
  assert.deepEqual(
    androidGradleKeepRuleFiles(
      `logger.lifecycle("proguardFiles 'logged.pro'")\n${inRelease("proguardFiles 'a.pro'")}`,
    ),
    [appFile('a.pro')],
    'a string that mentions the statement names nothing',
  );
  // A statement that replaces a list after an earlier one: which files remain is not read.
  for (const replaced of [
    inRelease("proguardFiles 'old.pro'", "proguardFiles = ['new.pro']"),
    inRelease("proguardFiles 'old.pro'", "setProguardFiles(['new.pro'])"),
    inAndroid(
      "defaultConfig { proguardFiles 'shared.pro' }",
      "buildTypes { release { proguardFiles = ['new.pro'] } }",
    ),
  ]) {
    assert.equal(androidGradleKeepRuleFiles(replaced), undefined, replaced);
  }
  // A file named another way, or a statement the reader cannot place, leaves
  // the list unread: it would not be complete.
  for (const unreadable of [
    inRelease("proguardFiles 'proguard-rules.pro', rulesFile"),
    inRelease('proguardFiles("proguard-rules.pro", "$rootDir/shared.pro")'),
    inRelease("proguardFiles fileTree('proguard')"),
    inRelease("proguardFiles 'proguard-rules.pro', other.file('ads.pro')"),
    inRelease('setProguardFiles(listOf("proguard-rules.pro"))'),
    inRelease("proguardFiles.add(file('ads.pro'))"),
    inRelease("if (ads) { proguardFiles 'ads.pro' }"),
    inRelease("if (ads) proguardFiles 'ads.pro'"),
    inRelease('if (ads)', "    proguardFiles 'ads.pro'"),
    inAndroid("productFlavors { free { proguardFiles 'free.pro' } }"),
    "release { proguardFiles 'a.pro' }",
    `${inRelease("proguardFiles 'a.pro'")}afterEvaluate { android.buildTypes.release.proguardFiles 'late.pro' }`,
  ]) {
    assert.equal(androidGradleKeepRuleFiles(unreadable), undefined, unreadable);
  }
  assert.deepEqual(
    androidGradleKeepRuleFiles(
      inBuildTypes("debug { proguardFiles fileTree('debug') }", "release { proguardFiles 'a.pro' }"),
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
  assert.deepEqual(androidKeepRulesIncludes('-keep class a.B\n# -basedirectory rules\n'), []);
  assert.deepEqual(
    androidKeepRulesIncludes([
      '@shared.pro',
      '-keep @com.example.Keep class a.B { @com.example.Keep <fields>; }',
      '-keep',
      '@com.example.Keep class a.C',
      '-keep @interface com.example.Keep',
      "@'rules/with space.pro'",
    ].join('\n')),
    ['shared.pro', 'rules/with space.pro'],
    'the @file shorthand is an include; an annotation is not',
  );
  assert.equal(androidKeepRulesIncludes('@<user.home>/ads.pro\n'), undefined);
  assert.deepEqual(
    androidKeepRulesIncludes(
      '@ shared.pro\n-keep @com.example.Keep class a.B\n@  "more rules.pro"\n',
    ),
    ['shared.pro', 'more rules.pro'],
    'whitespace after the @ marker',
  );
  assert.deepEqual(
    androidKeepRulesIncludes(
      '-include "ads -release.pro"\n-include \'ads @beta.pro\'\n-keep class a.B\n',
    ),
    ['ads -release.pro', 'ads @beta.pro'],
    'a quoted name may hold what would start a directive',
  );
  // A quote left open, or an include without a name, cannot be resolved.
  for (const unreadable of [
    '-include "rules.pro\n-keep class a.B\n',
    "-include 'rules.pro\n",
    '@"rules.pro\n-keep class a.B\n',
    '-include\n-keep class a.B\n',
    '-include "ads.pro" extra\n',
    '@',
    '@\n-keep class a.B\n',
    '-keep class a.B\n@  \n',
  ]) {
    assert.equal(androidKeepRulesIncludes(unreadable), undefined, unreadable);
  }
  assert.deepEqual(androidKeepRulesIncludes('@\nshared.pro\n'), ['shared.pro']);
  // A quote left open ends with its line: the rules below it are still read.
  assert.deepEqual(
    missingAndroidWorkManagerKeepRules(
      `-printmapping "out/mapping.txt\n${androidWorkManagerKeepRules.join('\n')}\n`,
    ),
    [],
  );
  assert.deepEqual(androidKeepRulesIncludes('-printmapping "out/mapping.txt\n-include ads.pro\n'), [
    'ads.pro',
  ]);
  assert.deepEqual(
    missingAndroidWorkManagerKeepRules(
      `-include "ads -release.pro"\n${androidWorkManagerKeepRules.join('\n')}\n`,
    ),
    [],
  );

  // CRLF line endings (a Windows checkout) read like LF ones.
  for (const write of [
    'minifyEnabled true',
    'minifyEnabled = true',
    'minifyEnabled(true)',
    'isMinifyEnabled = true',
    'setMinifyEnabled(true)',
  ]) {
    const script = inBuildTypes('release {', `  ${write}`, "  proguardFiles 'a.pro'", '}');
    assert.equal(androidGradleEnablesMinify(script), true, write);
    const windows = script.replaceAll('\n', '\r\n');
    assert.equal(androidGradleEnablesMinify(windows), true, `${write} with CRLF`);
    assert.deepEqual(androidGradleKeepRuleFiles(windows), [appFile('a.pro')]);
  }
  assert.equal(
    androidGradleEnablesMinify(
      inBuildTypes('release {', '  minifyEnabled true', '  minifyEnabled false', '}')
        .replaceAll('\n', '\r\n'),
    ),
    false,
  );
  // A string the reader cannot tell from code leaves everything unknown: a
  // triple-quoted one, or a quote left open by a slashy string.
  for (const unread of [
    "def note = '''it's a note'''",
    'def note = """a "quoted" note"""',
    "def pattern = ~/it's/",
  ]) {
    const script = `${unread}\n${minifiedRelease}`;
    assert.equal(androidGradleEnablesMinify(script), undefined, unread);
    assert.equal(androidGradleKeepRuleFiles(script), undefined, unread);
    assert.equal(androidGradleAppliedScripts(script), undefined, unread);
    assert.equal(androidGradleConfiguresShrinking(`${unread}\nprintln(note)`), true, unread);
  }
  assert.equal(
    androidGradleEnablesMinify(`def note = "it's a note"\n${minifiedRelease}`),
    true,
    'a quote of the other kind inside a string',
  );

  // `initWith` copies another build type's settings: minifyEnabled and the
  // rules files of the release are then what that build type had.
  assert.equal(
    androidGradleEnablesMinify(
      inBuildTypes('release {', '  minifyEnabled true', '  initWith debug', '}'),
    ),
    undefined,
    'initWith after a literal',
  );
  assert.equal(
    androidGradleEnablesMinify(
      `${minifiedRelease}\nandroid.buildTypes.release.initWith(android.buildTypes.debug)\n`,
    ),
    undefined,
  );
  assert.equal(
    androidGradleEnablesMinify(
      inBuildTypes('release {', '  initWith buildTypes.debug', '  minifyEnabled true', '}'),
    ),
    true,
    'a literal after initWith decides',
  );
  assert.equal(
    androidGradleEnablesMinify(
      inBuildTypes('release { minifyEnabled true }', 'staging { initWith release }'),
    ),
    true,
    'another build type that copies the release',
  );
  assert.equal(
    androidGradleEnablesMinify(
      `afterEvaluate { android.buildTypes.release.initWith(android.buildTypes.debug) }\n${minifiedRelease}`,
    ),
    undefined,
  );
  assert.equal(
    androidGradleKeepRuleFiles(
      inBuildTypes(
        'release {',
        '  initWith debug',
        '  minifyEnabled true',
        "  proguardFiles 'a.pro'",
        '}',
      ),
    ),
    undefined,
    'the rules files initWith copies are not read',
  );
  assert.deepEqual(
    androidGradleKeepRuleFiles(
      inBuildTypes("release { proguardFiles 'a.pro' }", 'staging { initWith release }'),
    ),
    [appFile('a.pro')],
  );
  // A rules file name spelled with an escape is not the name written.
  assert.equal(
    androidGradleKeepRuleFiles(inRelease("proguardFiles 'extra\\u002dads.pro'")),
    undefined,
  );
  assert.equal(
    androidGradleKeepRuleFiles(inRelease('proguardFiles(file("rules\\\\ads.pro"))')),
    undefined,
  );

  // Scripts applied with `apply from:`.
  assert.deepEqual(
    androidGradleAppliedScripts([
      "apply plugin: 'com.android.application'",
      'apply(plugin = "com.google.gms.google-services")',
      'apply<SomePlugin>()',
      "apply from: 'capacitor.build.gradle'",
      'apply from: "../capacitor-cordova-android-plugins/cordova.variables.gradle"',
      'apply(from = "shared.gradle.kts")',
      "apply from: file('extra.gradle')",
      "// apply from: 'commented.gradle'",
      'println("apply from: \'logged.gradle\'")',
      'android.defaultConfig.apply { versionCode = 1 }',
      "subprojects { it.apply plugin: 'com.example.plugin' }",
      "plugins { id 'com.android.application' version '9.4.1' apply false }",
      'plugins { id("com.google.gms.google-services") version "4.4.4" apply(false) }',
      "project.apply(from: 'groovy-call.gradle')",
      'project.apply from: "groovy-command.gradle"',
      'this.apply(from = "kotlin-call.gradle.kts")',
      "apply(from: 'bare-call.gradle')",
      `apply from: 'far-end.gradle'${' '.repeat(400)}`,
      "apply from: 'windows.gradle'\r",
      // A receiver may stand on another line than the call.
      "project.\n  apply from: 'dot-then-break.gradle'",
      "project\n  .apply(from: 'break-then-dot.gradle')",
      'android.defaultConfig.\n  apply { versionCode = 1 }',
      `apply${' '.repeat(500)}plugin: 'com.example.far-plugin'`,
      `apply${' '.repeat(500)}from: 'far-keyword.gradle'`,
    ].join('\n')),
    [
      'capacitor.build.gradle',
      '../capacitor-cordova-android-plugins/cordova.variables.gradle',
      'shared.gradle.kts',
      'extra.gradle',
      'groovy-call.gradle',
      'groovy-command.gradle',
      'kotlin-call.gradle.kts',
      'bare-call.gradle',
      'far-end.gradle',
      'windows.gradle',
      'dot-then-break.gradle',
      'break-then-dot.gradle',
      'far-keyword.gradle',
    ],
  );
  for (const unresolved of [
    'apply from: rulesScript',
    'apply from: "$rootDir/ad-rules.gradle"',
    "apply from: rootProject.file('ad-rules.gradle')",
    'apply { from("ad-rules.gradle") }',
    "apply from: 'release-' + 'config.gradle'",
    'apply(from = "release-" + flavor + ".gradle")',
    "apply from: file('release-' + name)",
    // The statement is read to its end, however far that is.
    `apply from: 'stub.gradle'${' '.repeat(400)}+ suffix`,
    // A script applied to another project, or through a receiver that is not read.
    "rootProject.apply from: 'ad-rules.gradle'",
    "gradle.apply(from: 'ad-rules.gradle')",
    "project(':app').apply from: 'ad-rules.gradle'",
    "rootProject.\n  apply from: 'ad-rules.gradle'",
    "rootProject\n  .apply(from: 'ad-rules.gradle')",
    "gradle\n  .\n\n  apply(from: 'ad-rules.gradle')",
    "rootProject.\n  project.apply from: 'ad-rules.gradle'",
    "rootProject.project\n  .apply from: 'ad-rules.gradle'",
    "if (isCi) project.apply from: 'ad-rules.gradle'",
    // Inside a block the script may go to another project, or be conditional.
    "subprojects { project.apply from: 'ad-rules.gradle' }",
    "subprojects {\n  apply from: 'ad-rules.gradle'\n}",
    'allprojects { apply(from = "ad-rules.gradle.kts") }',
    "if (file('ad-rules.gradle').exists()) {\n  apply from: 'ad-rules.gradle'\n}",
    // An escape spells another name than the one written.
    "apply from: 'extra\\u002dads.gradle'",
    "apply from: 'rules\\\\ads.gradle'",
    'apply(from = "extra\\u002dads.gradle.kts")',
    `rootProject.${' '.repeat(500)}apply from: 'ad-rules.gradle'`,
    `rootProject.apply${' '.repeat(500)}from: 'ad-rules.gradle'`,
    "apply from: 'ad-rules.gradle', to: android",
  ]) {
    assert.equal(androidGradleAppliedScripts(unresolved), undefined, unresolved);
  }
  assert.equal(
    androidGradleConfiguresShrinking("android.buildTypes.release.proguardFile('ad-rules.pro')"),
    true,
  );
  assert.equal(
    androidGradleConfiguresShrinking(
      'android.buildTypes.release.initWith(android.buildTypes.debug)',
    ),
    true,
  );
  assert.equal(
    androidGradleConfiguresShrinking(
      'android { buildTypes { release { isMinifyEnabled = false } } }',
    ),
    true,
  );
  assert.equal(
    androidGradleConfiguresShrinking(
      "// minifyEnabled true\nprintln('proguardFiles')\ndependencies { implementation 'a:b:1' }",
    ),
    false,
  );
  assert.equal(
    androidKeepRulesIncludes('-basedirectory rules\n-include ads.pro\n'),
    undefined,
    'the directory an include is relative to has moved',
  );
  assert.equal(androidKeepRulesIncludes('-include <user.home>/ads.pro\n'), undefined);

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
    androidR8KeepRulesAreStrict(
      'buildscript { dependencies { classpath("com.android.tools.build:gradle:9.4.1") } }',
      '',
    ),
    true,
    'Kotlin DSL',
  );
  // A message that quotes a declaration declares nothing.
  assert.equal(
    androidR8KeepRulesAreStrict(
      `println('com.android.tools.build:gradle:9.4.1')\n${agp('8.13.0')}`,
      '',
    ),
    false,
  );
  assert.equal(
    androidR8KeepRulesAreStrict(
      `println("classpath 'com.android.tools.build:gradle:9.4.1'")\n${agp('8.13.0')}`,
      '',
    ),
    false,
  );
  assert.equal(
    androidR8KeepRulesAreStrict("println('com.android.tools.build:gradle:9.4.1')", ''),
    undefined,
  );
  assert.equal(
    androidR8KeepRulesAreStrict(`${agp('9.4.1')}\n${agp('8.13.0')}`, ''),
    undefined,
    'declarations that disagree',
  );
  assert.equal(androidR8KeepRulesAreStrict(`${agp('9.4.1')}\n${agp('9.5.0')}`, ''), true);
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
  // A properties key also ends at whitespace or a colon.
  for (const optOut of [
    'android.r8.strictFullModeForKeepRules false',
    'android.r8.strictFullModeForKeepRules\tfalse',
    'android.r8.strictFullModeForKeepRules: false',
    '  android.r8.strictFullModeForKeepRules :false  ',
  ]) {
    assert.equal(androidR8KeepRulesAreStrict(agp('9.4.1'), `${optOut}\n`), false, optOut);
  }
  assert.equal(
    androidR8KeepRulesAreStrict(agp('9.4.1'), 'android.r8.strictFullModeForKeepRulesX=false\n'),
    true,
    'another key',
  );
  // R8's compatibility mode keeps the constructors whatever the strict option says.
  assert.equal(
    androidR8KeepRulesAreStrict(agp('9.4.1'), 'android.enableR8.fullMode=false\n'),
    false,
  );
  assert.equal(
    androidR8KeepRulesAreStrict(
      agp('9.4.1'),
      'android.enableR8.fullMode = FALSE\nandroid.r8.strictFullModeForKeepRules=true\n',
    ),
    false,
  );
  assert.equal(androidR8KeepRulesAreStrict(agp('9.4.1'), 'android.enableR8.fullMode=true\n'), true);
  assert.equal(
    androidR8KeepRulesAreStrict(
      agp('9.4.1'),
      'android.enableR8.fullMode=true\nandroid.r8.strictFullModeForKeepRules=false\n',
    ),
    false,
  );
  assert.equal(
    androidR8KeepRulesAreStrict(agp('9.4.1'), 'android.enableR8XfullMode=false\n'),
    true,
    'the dots of a key are literal',
  );
  // A line that ends with a backslash goes on with the next one.
  for (const continued of [
    'android.r8.strictFullModeForKeep\\\nRules=false\n',
    'android.r8.strictFullModeForKeepRules=\\\r\n    false\r\n',
    'android.r8.strictFullModeForKeepRules \\\n\t= \\\n\tfalse',
    // An even number of backslashes ends the line; a comment line does not go on.
    'org.gradle.jvmargs=-Dpath=C:\\\\\nandroid.r8.strictFullModeForKeepRules=false\n',
    '# see the release notes \\\nandroid.r8.strictFullModeForKeepRules=false\n',
  ]) {
    assert.equal(androidR8KeepRulesAreStrict(agp('9.4.1'), continued), false, continued);
  }
  assert.equal(
    androidR8KeepRulesAreStrict(
      agp('9.4.1'),
      'org.gradle.jvmargs=-Xmx2g \\\n  android.r8.strictFullModeForKeepRules=false\n',
    ),
    true,
    'the line is the rest of another value',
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
    ['warning'],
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
  // A release that names no rules file of its own carries no rules at all.
  const unnamed = inspectAndroidWorkManagerKeepRules({
    ...minified,
    proguardRules: '',
    rulesFile: null,
  });
  assert.deepEqual(
    unnamed.map((issue) => issue.level),
    ['warning'],
  );
  assert.match(
    unnamed[0]?.message ?? '',
    /names no rules file of its own in proguardFiles: name one \(the Capacitor template names proguard-rules\.pro\) and add to it: -keep class \* extends androidx\.room\.RoomDatabase/u,
  );
  const mergerMissing = inspectAndroidWorkManagerKeepRules({
    ...minified,
    proguardRules: `${androidWorkManagerKeepRules[0]}\n`,
  });
  assert.deepEqual(
    mergerMissing.map((issue) => issue.level),
    ['warning'],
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
      appGradle: 'android { buildTypes { release { minifyEnabled false } } }',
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
    assert.deepEqual(keepRuleIssues(), ['warning']);
    // A warning: it is printed, and the production build goes on.
    const printed: string[] = [];
    reportNativeStorePolicy(keepRuleMessages(), true, (message) => printed.push(message));
    assert.equal(printed.length, 1);
    assert.match(printed[0] ?? '', /^\[native-store-policy\] warning: [\s\S]*WorkDatabase/u);
    assert.deepEqual(
      inspectNativeStorePolicy({ platform: 'android', shellApp: adShell })
        .filter((issue) => issue.level === 'error'),
      [],
      'the missing rules do not fail a production build',
    );
    // R8 applies only the files proguardFiles names: a rules file left
    // beside them keeps nothing.
    const adRules = `${androidWorkManagerKeepRules.join('\n')}\n`;
    writeFileSync(path.join(adShell, 'android/app/proguard-ads.pro'), adRules);
    assert.deepEqual(keepRuleIssues(), ['warning'], 'an unreferenced rules file does not count');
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
    assert.deepEqual(keepRuleIssues(), ['warning']);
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
    assert.deepEqual(
      keepRuleIssues(),
      ['warning'],
      'a named file that does not exist keeps nothing',
    );
    // rootProject.file() names a file of the Android project, whatever the
    // app module has under the same name.
    const nameOnlyRulesFile = (argument: string): void => writeFileSync(
      appGradleFile,
      referenceGradle.appGradle.replace(proguardFiles, argument),
    );
    nameOnlyRulesFile("rootProject.file('proguard-rules.pro')");
    writeFileSync(path.join(adShell, 'android/app/proguard-rules.pro'), adRules);
    assert.deepEqual(keepRuleIssues(), ['warning'], 'the app module file is not the one named');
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
    assert.deepEqual(keepRuleIssues(), ['warning'], 'rules of another build type do not count');
    rmSync(path.join(adShell, 'android/app/benchmark-rules.pro'));
    // A file the script names another way cannot be read: nothing is reported.
    nameOnlyRulesFile("'proguard-rules.pro', fileTree('proguard')");
    assert.deepEqual(keepRuleIssues(), [], 'a file tree is left to the game');
    // Dotted rules of another build type do not reach the release build either.
    writeFileSync(path.join(adShell, 'android/app/debug-rules.pro'), adRules);
    writeFileSync(
      appGradleFile,
      `${referenceGradle.appGradle}\nandroid.buildTypes.debug.proguardFiles 'debug-rules.pro'\n`,
    );
    assert.deepEqual(keepRuleIssues(), ['warning'], 'dotted debug rules do not count');
    rmSync(path.join(adShell, 'android/app/debug-rules.pro'));
    writeFileSync(appGradleFile, referenceGradle.appGradle);
    // A rule under -if applies only when its condition matches.
    writeFileSync(
      path.join(adShell, 'android/app/proguard-rules.pro'),
      `${stockRules}${androidWorkManagerKeepRules
        .map((rule) => `-if class com.example.OptionalFeature\n${rule}\n`)
        .join('')}`,
    );
    assert.deepEqual(keepRuleIssues(), ['warning'], 'conditional rules do not count');
    // The @file shorthand includes a file as -include does.
    writeFileSync(
      path.join(adShell, 'android/app/proguard-rules.pro'),
      `${stockRules}@shared-rules.pro\n`,
    );
    assert.deepEqual(keepRuleIssues(), ['warning'], 'the included file does not exist');
    writeFileSync(path.join(adShell, 'android/app/shared-rules.pro'), adRules);
    assert.deepEqual(keepRuleIssues(), [], 'rules in a file included with @');
    rmSync(path.join(adShell, 'android/app/shared-rules.pro'));
    // An include whose quote is left open cannot be resolved: not read.
    writeFileSync(
      path.join(adShell, 'android/app/proguard-rules.pro'),
      `${stockRules}-include "shared-rules.pro\n`,
    );
    assert.deepEqual(keepRuleIssues(), [], 'an include that cannot be read from the text');
    // -basedirectory moves the directory includes are relative to: not read.
    writeFileSync(
      path.join(adShell, 'android/app/proguard-rules.pro'),
      `${stockRules}-basedirectory rules\n-include ads.pro\n`,
    );
    assert.deepEqual(keepRuleIssues(), [], 'includes that cannot be resolved are left to the game');
    writeFileSync(path.join(adShell, 'android/app/proguard-rules.pro'), stockRules);
    assert.deepEqual(keepRuleIssues(), ['warning']);
    // A script applied with `apply from:` may change the release build: the
    // app script alone no longer says which rules it gets.
    writeFileSync(path.join(adShell, 'android/app/ad-rules.pro'), adRules);
    writeFileSync(
      path.join(adShell, 'android/app/ad-rules.gradle'),
      "android.buildTypes.release.proguardFile('ad-rules.pro')\n",
    );
    writeFileSync(appGradleFile, `${referenceGradle.appGradle}\napply from: 'ad-rules.gradle'\n`);
    assert.deepEqual(keepRuleIssues(), [], 'an applied script that names rules files');
    writeFileSync(
      path.join(adShell, 'android/app/ad-rules.gradle'),
      "dependencies { implementation 'com.example:ads:1.0.0' }\n",
    );
    assert.deepEqual(
      keepRuleIssues(),
      ['warning'],
      'an applied script that leaves shrinking alone',
    );
    writeFileSync(
      path.join(adShell, 'android/app/ad-rules.gradle'),
      "apply from: 'nested.gradle'\n",
    );
    writeFileSync(
      path.join(adShell, 'android/app/nested.gradle'),
      "apply from: 'ad-rules.gradle'\nandroid.buildTypes.release.minifyEnabled = false\n",
    );
    assert.deepEqual(keepRuleIssues(), [], 'a script applied by an applied script');
    rmSync(path.join(adShell, 'android/app/nested.gradle'));
    assert.deepEqual(keepRuleIssues(), ['warning'], 'an applied script that does not exist');
    writeFileSync(appGradleFile, `${referenceGradle.appGradle}\napply from: rulesScript\n`);
    assert.deepEqual(keepRuleIssues(), [], 'an applied script named by a variable');
    rmSync(path.join(adShell, 'android/app/ad-rules.gradle'));
    rmSync(path.join(adShell, 'android/app/ad-rules.pro'));
    writeFileSync(appGradleFile, referenceGradle.appGradle);
    // The root project can configure the app module: a root script that sets
    // either, itself or through a script it applies, leaves the rules unread.
    const rootGradleFile = path.join(adShell, 'android/build.gradle');
    writeFileSync(
      rootGradleFile,
      `${referenceGradle.rootGradle}\nsubprojects { afterEvaluate { android.buildTypes.release.minifyEnabled = false } }\n`,
    );
    assert.deepEqual(keepRuleIssues(), [], 'the root project turns minification off');
    writeFileSync(rootGradleFile, `${referenceGradle.rootGradle}\napply from: 'release.gradle'\n`);
    assert.deepEqual(keepRuleIssues(), ['warning'], 'a root script that applies a missing script');
    writeFileSync(
      path.join(adShell, 'android/release.gradle'),
      "subprojects { afterEvaluate { android.buildTypes.release.proguardFile('shared.pro') } }\n",
    );
    assert.deepEqual(keepRuleIssues(), [], 'a script the root project applies');
    rmSync(path.join(adShell, 'android/release.gradle'));
    writeFileSync(rootGradleFile, referenceGradle.rootGradle);
    assert.deepEqual(keepRuleIssues(), ['warning']);
    // A release that names no rules file of its own has no place for the
    // rules: it is warned, and told to name one.
    for (const [statement, label] of [
      ["proguardFiles getDefaultProguardFile('proguard-android-optimize.txt')", 'AGP file only'],
      ['', 'no proguardFiles'],
    ] as const) {
      writeFileSync(
        appGradleFile,
        `android {\n  buildTypes {\n    release {\n      minifyEnabled true\n      ${statement}\n    }\n  }\n}\n`,
      );
      assert.deepEqual(keepRuleIssues(), ['warning'], label);
      assert.match(keepRuleMessages()[0]?.message ?? '', /names no rules file of its own/u, label);
    }
    // CRLF line endings in the shell's files read like LF ones.
    writeFileSync(appGradleFile, referenceGradle.appGradle.replaceAll('\n', '\r\n'));
    assert.deepEqual(keepRuleIssues(), ['warning'], 'a build script with CRLF');
    assert.match(
      keepRuleMessages()[0]?.message ?? '',
      /Add to android\/app\/proguard-rules\.pro: /u,
    );
    writeFileSync(
      path.join(adShell, 'android/app/proguard-rules.pro'),
      referenceRules.replaceAll('\n', '\r\n'),
    );
    assert.deepEqual(keepRuleIssues(), [], 'rules with CRLF');
    writeFileSync(path.join(adShell, 'android/app/proguard-rules.pro'), stockRules);
    writeFileSync(appGradleFile, referenceGradle.appGradle);
    assert.deepEqual(keepRuleIssues(), ['warning']);
    // A root script that applies a script inside `subprojects { }` applies it
    // to the app module: the root copy that does not exist proves nothing.
    writeFileSync(
      rootGradleFile,
      `${referenceGradle.rootGradle}\nsubprojects { project.apply from: 'ad-rules.gradle' }\n`,
    );
    assert.deepEqual(keepRuleIssues(), [], 'a script applied to subprojects');
    writeFileSync(rootGradleFile, referenceGradle.rootGradle);
    assert.deepEqual(keepRuleIssues(), ['warning']);
    // A script applied through `project.apply` counts like a bare `apply`.
    writeFileSync(path.join(adShell, 'android/app/ad-rules.pro'), adRules);
    writeFileSync(
      path.join(adShell, 'android/app/ad-rules.gradle'),
      "android.buildTypes.release.proguardFile('ad-rules.pro')\n",
    );
    writeFileSync(
      appGradleFile,
      `${referenceGradle.appGradle}\nproject.apply(from: 'ad-rules.gradle')\n`,
    );
    assert.deepEqual(keepRuleIssues(), [], 'a script applied through project.apply');
    rmSync(path.join(adShell, 'android/app/ad-rules.gradle'));
    rmSync(path.join(adShell, 'android/app/ad-rules.pro'));
    // initWith copies the rules files of another build type: not read.
    writeFileSync(
      appGradleFile,
      `${referenceGradle.appGradle}\nandroid.buildTypes.release.initWith(android.buildTypes.debug)\nandroid.buildTypes.release.minifyEnabled = true\n`,
    );
    assert.deepEqual(keepRuleIssues(), [], 'a release that copies another build type');
    writeFileSync(appGradleFile, referenceGradle.appGradle);
    assert.deepEqual(keepRuleIssues(), ['warning']);
    // A rules file that cannot be read leaves the rules unknown: nothing is
    // reported and nothing throws. (chmod does not deny root, nor on Windows.)
    if (process.platform !== 'win32' && process.getuid?.() !== 0) {
      const locked = path.join(adShell, 'android/app/locked-rules.pro');
      writeFileSync(locked, adRules);
      writeFileSync(
        path.join(adShell, 'android/app/proguard-rules.pro'),
        `${stockRules}-include locked-rules.pro\n`,
      );
      assert.deepEqual(keepRuleIssues(), [], 'readable include');
      writeFileSync(locked, '');
      assert.deepEqual(keepRuleIssues(), ['warning']);
      chmodSync(locked, 0o000);
      try {
        assert.deepEqual(keepRuleIssues(), [], 'an unreadable include is unknown, not empty');
      } finally {
        chmodSync(locked, 0o644);
        rmSync(locked);
      }
      // An include behind a directory that denies access is unknown too, not
      // a file that does not exist.
      const lockedDirectory = path.join(adShell, 'android/app/locked-rules');
      mkdirSync(lockedDirectory);
      writeFileSync(path.join(lockedDirectory, 'ads.pro'), adRules);
      writeFileSync(
        path.join(adShell, 'android/app/proguard-rules.pro'),
        `${stockRules}-include locked-rules/ads.pro\n`,
      );
      assert.deepEqual(keepRuleIssues(), []);
      chmodSync(lockedDirectory, 0o000);
      try {
        assert.deepEqual(keepRuleIssues(), [], 'an include that cannot be reached');
      } finally {
        chmodSync(lockedDirectory, 0o755);
        rmSync(lockedDirectory, { recursive: true });
      }
      assert.deepEqual(keepRuleIssues(), ['warning'], 'an include that does not exist');
      writeFileSync(path.join(adShell, 'android/app/proguard-rules.pro'), stockRules);
      // A Gradle file that cannot be read leaves the release build unknown:
      // its properties may turn the strict option off.
      const propertiesFile = path.join(adShell, 'android/gradle.properties');
      assert.deepEqual(keepRuleIssues(), ['warning']);
      chmodSync(propertiesFile, 0o000);
      try {
        assert.deepEqual(keepRuleIssues(), [], 'unreadable gradle.properties');
      } finally {
        chmodSync(propertiesFile, 0o644);
      }
      chmodSync(appGradleFile, 0o000);
      try {
        assert.deepEqual(keepRuleIssues(), [], 'unreadable app build script');
      } finally {
        chmodSync(appGradleFile, 0o644);
      }
      assert.deepEqual(keepRuleIssues(), ['warning']);
    }
    // Rules files are not opened for a shell the check does not apply to.
    writeFileSync(
      path.join(adShell, 'android/app/proguard-rules.pro'),
      `${stockRules}-include missing-dir/\n`,
    );
    mkdirSync(path.join(adShell, 'android/app/missing-dir'));
    shellPackage({ '@capacitor/android': '9.1.1' });
    assert.deepEqual(keepRuleIssues(), [], 'no AdMob: the rules are not read');
    shellPackage({ '@capacitor/android': '9.1.1', '@capacitor-community/admob': '9.0.0' });
    assert.deepEqual(
      keepRuleIssues(),
      ['warning'],
      'an include that is a directory holds no rules',
    );
    rmSync(path.join(adShell, 'android/app/missing-dir'), { recursive: true });
    writeFileSync(path.join(adShell, 'android/app/proguard-rules.pro'), stockRules);
    assert.deepEqual(keepRuleIssues(), ['warning']);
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
    assert.deepEqual(keepRuleIssues(), ['warning'], 'a logged message does not turn the check off');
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
    assert.deepEqual(keepRuleIssues(), ['warning']);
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
    assert.deepEqual(keepRuleIssues(), ['warning']);
    writeFileSync(kotlinGradleFile, kotlinGradle(false));
    assert.deepEqual(keepRuleIssues(), [], 'an unminified release');
    rmSync(kotlinGradleFile);
    writeFileSync(appGradleFile, referenceGradle.appGradle);
    assert.deepEqual(keepRuleIssues(), ['warning']);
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
        ['warning'],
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

// Capacitor releases with a known security flaw. Each line of the table is
// checked at its edges, and the fix named is one "or later" holds for: 8.4 to
// 8.6 come after 8.3.9 and are still affected.
{
  const bridgeFlaw = capacitorSecurityAdvisories.find(
    (entry) => entry.id === 'GHSA-7h4g-wwcm-g79w',
  );
  assert.ok(bridgeFlaw);
  for (const [version, fix] of [
    ['7.6.4', undefined],
    ['8.0.0-alpha.1', '8.7.0'],
    ['8.0.0', '8.7.0'],
    ['8.3.8', '8.7.0'],
    ['8.3.9', undefined],
    ['8.3.10', undefined],
    ['8.4.0-dev-20260319T162951.0', '8.7.0'],
    ['8.4.0', '8.7.0'],
    ['8.6.3', '8.7.0'],
    ['8.7.0-beta.0', '8.7.0'],
    ['8.7.0', undefined],
    ['8.7.2', undefined],
    ['9.0.0-alpha.0', '9.2.0'],
    ['9.0.0', '9.2.0'],
    ['9.1.1', '9.2.0'],
    ['9.2.0-rc.0', '9.2.0'],
    ['9.2.0', undefined],
    ['9.2.1', undefined],
    ['10.0.0', undefined],
  ] as const) {
    assert.equal(capacitorSecurityFix(bridgeFlaw, version), fix, version);
  }
  assert.equal(
    new Set(capacitorSecurityAdvisories.map((entry) => entry.id)).size,
    capacitorSecurityAdvisories.length,
  );
  // An entry whose own fix is affected would send the game round in a circle.
  for (const advisory of capacitorSecurityAdvisories) {
    for (const line of advisory.affected) {
      const fix = capacitorSecurityFix(advisory, line.from);
      assert.ok(fix !== undefined, `${advisory.id} covers ${line.from}`);
      assert.equal(
        capacitorSecurityFix(advisory, fix),
        undefined,
        `${advisory.id}: ${fix} is fixed`,
      );
    }
  }

  const game = mkdtempSync(path.join(tmpdir(), 'mpgd-capacitor-security-'));
  try {
    const shell = path.join(game, 'apps/mobile-capacitor');
    mkdirSync(shell, { recursive: true });
    const install = (directory: string, name: string, manifest: string): void => {
      const packageDirectory = path.join(directory, 'node_modules', name);
      mkdirSync(packageDirectory, { recursive: true });
      writeFileSync(path.join(packageDirectory, 'package.json'), manifest);
    };
    const inspect = (
      platform: 'android' | 'ios',
      specifier?: string,
    ): readonly NativeShellPolicyIssue[] => inspectCapacitorSecurity({
      platform,
      shellApp: shell,
      shellPackage: specifier === undefined
        ? undefined
        : { dependencies: { [`@capacitor/${platform}`]: specifier } },
    });

    // Before an install only an exact version names a release.
    assert.deepEqual(inspect('android'), [], 'no package.json');
    assert.deepEqual(inspect('android', '9.2.1'), []);
    assert.deepEqual(inspect('android', '^9.0.0'), [], 'a range');
    assert.deepEqual(inspect('android', 'catalog:'), [], 'a catalog reference');
    const listed = inspect('android', '8.6.3');
    assert.deepEqual(
      listed.map((issue) => issue.level),
      ['warning'],
    );
    assert.match(
      listed[0]?.message ?? '',
      /^The shell's listed @capacitor\/android 8\.6\.3 has .*8\.7\.0 fixes: .*Raise @capacitor\/core in the game, .* to 8\.7\.0 or later\..*GHSA-7h4g-wwcm-g79w\)\.$/u,
    );
    // Each platform is told what the flaw allows there.
    assert.doesNotMatch(listed[0]?.message ?? '', /call its native plugins/u);
    assert.match(inspect('ios', '9.1.1')[0]?.message ?? '', /call its native plugins/u);

    // The installed package is what the project is built from, wherever the
    // package manager put it, and each platform reads its own.
    install(game, '@capacitor/ios', '{"version":"9.1.1"}');
    assert.match(
      inspect('ios', 'catalog:')[0]?.message ?? '',
      /^The shell's installed @capacitor\/ios 9\.1\.1 has .*to 9\.2\.0 or later\./u,
    );
    assert.deepEqual(inspect('android', '9.2.1'), []);
    install(shell, '@capacitor/ios', '{"version":"9.2.1"}');
    assert.deepEqual(inspect('ios', 'catalog:'), [], 'the copy next to the shell comes first');
    // pnpm installs a listed version that differs before the build syncs.
    assert.match(
      inspect('ios', '9.1.1')[0]?.message ?? '',
      /^The shell's listed @capacitor\/ios 9\.1\.1 has .*Raise .* to 9\.2\.0 or later/u,
    );
    // Raised by hand and not installed yet: the message asks for the install only.
    install(shell, '@capacitor/ios', '{"version":"9.1.1"}');
    const raised = inspect('ios', '9.2.1')[0]?.message ?? '';
    assert.match(raised, /already lists 9\.2\.1, so install the shell's dependencies\./u);
    assert.doesNotMatch(raised, /Raise @capacitor\/core/u);
    // Raised, but not far enough, also from another major: the fix named is
    // the one for the version that will be installed.
    assert.match(inspect('ios', '9.2.0-rc.0')[0]?.message ?? '', /Raise .* to 9\.2\.0 or later/u);
    install(shell, '@capacitor/ios', '{"version":"8.6.3"}');
    assert.match(
      inspect('ios', '9.1.1')[0]?.message ?? '',
      /^The shell's listed @capacitor\/ios 9\.1\.1 has .*Raise .* to 9\.2\.0 or later/u,
    );
    // An installed copy that cannot be read leaves the listed version.
    for (const manifest of ['{', '[]', '{"version":9}', '{"version":"latest"}']) {
      install(shell, '@capacitor/ios', manifest);
      assert.deepEqual(inspect('ios', '9.2.1'), [], manifest);
      assert.match(inspect('ios', '9.1.1')[0]?.message ?? '', /^The shell's listed /u, manifest);
    }

    // A build works beside the real directory of a shell reached through a
    // link, so the packages above that directory are the ones that ship.
    const realShell = path.join(game, 'real/mobile');
    const linkedShell = path.join(game, 'linked/mobile');
    mkdirSync(realShell, { recursive: true });
    mkdirSync(path.dirname(linkedShell));
    symlinkSync(realShell, linkedShell, 'junction');
    install(path.dirname(realShell), '@capacitor/android', '{"version":"9.1.1"}');
    install(path.dirname(linkedShell), '@capacitor/android', '{"version":"9.2.1"}');
    assert.match(
      inspectCapacitorSecurity({
        platform: 'android',
        shellApp: linkedShell,
        shellPackage: undefined,
      })[0]?.message ?? '',
      /^The shell's installed @capacitor\/android 9\.1\.1 has /u,
    );

    // The store inspection both the doctor and a native build run reports it,
    // and a production build goes on.
    for (const platform of ['android', 'ios'] as const) {
      const securityIssues = (): readonly NativeShellPolicyIssue[] =>
        inspectNativeStorePolicy({ platform, shellApp: shell })
          .filter((issue) => issue.message.includes('GHSA-'));
      writeFileSync(
        path.join(shell, 'package.json'),
        JSON.stringify({ dependencies: { [`@capacitor/${platform}`]: '8.6.3' } }),
      );
      rmSync(path.join(shell, 'node_modules'), { recursive: true, force: true });
      rmSync(path.join(game, 'node_modules'), { recursive: true, force: true });
      // A build adds a missing project to its stage, so the release still ships.
      const withoutProject = securityIssues();
      const project = platform === 'android'
        ? 'android/app/src/main/AndroidManifest.xml'
        : 'ios/App/App.xcodeproj/project.pbxproj';
      mkdirSync(path.dirname(path.join(shell, project)), { recursive: true });
      writeFileSync(
        path.join(shell, project),
        readFileSync(path.join(referenceShell, project), 'utf8'),
      );
      const issue = securityIssues();
      assert.deepEqual(
        issue.map((entry) => entry.level),
        ['warning'],
      );
      assert.deepEqual(withoutProject, issue, `the ${platform} project is not there yet`);
      const printed: string[] = [];
      reportNativeStorePolicy(issue, true, (message) => printed.push(message));
      assert.match(
        printed.join('\n'),
        /^\[native-store-policy\] warning: The shell's listed @capacitor\//u,
      );
      assert.deepEqual(
        inspectNativeStorePolicy({ platform, shellApp: referenceShell })
          .filter((entry) => entry.message.includes('GHSA-')),
        [],
        'the reference shell is on a fixed release',
      );
    }
  } finally {
    rmSync(game, { recursive: true, force: true });
  }
}
