import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { manifest, object, parseObject } from './validation/json.js';

const shellVersion = '8.6.3';
const pluginMinimum = '8.5.1';
// Published plugins and the adapter accept Capacitor 8 from pluginMinimum and
// Capacitor 9, while the reference shell and game template stay on shellVersion.
const pluginPeer = `^${pluginMinimum} || ^9.0.0`;
const pluginSwiftRange = `"${pluginMinimum}"..<"10.0.0"`;
const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const readJson = (path: string) => manifest(read(path), path);

const shell = readJson('apps/mobile-capacitor/package.json');
for (const name of ['@capacitor/android', '@capacitor/core', '@capacitor/ios']) {
  assert.equal(
    shell.dependencies[name],
    shellVersion,
    `${name} must match the native shell version`,
  );
}
assert.equal(
  shell.devDependencies['@capacitor/cli'],
  shellVersion,
  '@capacitor/cli must match the native shell version',
);

const plugin = readJson('native-plugins/capacitor-game-services/package.json');
assert.equal(
  plugin.dependencies['@capacitor/core'],
  undefined,
  'The host must supply Capacitor core',
);
assert.equal(plugin.peerDependencies['@capacitor/core'], pluginPeer);
assert.equal(plugin.devDependencies['@capacitor/core'], shellVersion);
const adapter = readJson('adapters/capacitor/package.json');
assert.equal(
  adapter.peerDependencies['@capacitor/core'],
  plugin.peerDependencies['@capacitor/core'],
);
assert.equal(adapter.devDependencies['@capacitor/core'], shellVersion);
const gameTemplate = readJson('packages/cli/templates/phaser-game/package.json');
assert.equal(gameTemplate.dependencies['@capacitor/core'], shellVersion);

// The store plugins `--providers` installs share the shell's Capacitor line,
// and the template pins them so the wired gateways resolve.
for (const name of ['capacitor-play-billing', 'capacitor-storekit']) {
  const storePlugin = readJson(`native-plugins/${name}/package.json`);
  assert.equal(
    storePlugin.dependencies?.['@capacitor/core'],
    undefined,
    `${name}: the host must supply Capacitor core`,
  );
  assert.equal(
    storePlugin.peerDependencies['@capacitor/core'],
    pluginPeer,
    `${name}: Capacitor peer range`,
  );
  assert.equal(
    storePlugin.devDependencies['@capacitor/core'],
    shellVersion,
    `${name}: Capacitor dev version`,
  );
  assert.ok(
    gameTemplate.dependencies[`@mpgd/${name}`] !== undefined,
    `The game template must depend on @mpgd/${name}`,
  );
}

const swiftPackageUrl = 'https://github.com/ionic-team/capacitor-swift-pm.git';
const shellSwift = read('apps/mobile-capacitor/ios/App/CapApp-SPM/Package.swift');
assert.ok(
  shellSwift.includes(`.package(url: "${swiftPackageUrl}", exact: "${shellVersion}")`),
  'The generated iOS shell must pin the same Capacitor version',
);
for (const name of ['capacitor-game-services', 'capacitor-storekit']) {
  const pluginSwift = read(`native-plugins/${name}/Package.swift`);
  assert.ok(
    pluginSwift.includes(`.package(url: "${swiftPackageUrl}", ${pluginSwiftRange})`),
    `${name}: the Swift package must accept the same Capacitor 8 and 9 range as its npm peer`,
  );
  // From Capacitor 9, `cap sync` raises only the first `.iOS(...)` in a
  // plugin manifest to its iOS 16 floor; a second declaration stays lower and
  // fails the app build.
  assert.equal(
    pluginSwift.match(/\.iOS\(\s*(?:\.v\d+|"[\d.]+")\s*\)/g)?.length,
    1,
    `${name}: declare the iOS platform exactly once in Package.swift`,
  );
}

const resolved = parseObject(
  read(
    'apps/mobile-capacitor/ios/App/App.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved',
  ),
  'SPM Package.resolved',
);
assert.ok(Array.isArray(resolved.pins), 'SPM pins must be an array');
const capacitorPin = resolved.pins.map((pin: unknown) => object(pin, 'SPM pin')).find(
  (pin) => pin.identity === 'capacitor-swift-pm',
);
assert.ok(capacitorPin, 'Missing Capacitor SPM pin');
const pinState = object(capacitorPin.state, 'SPM state');
assert.equal(typeof pinState.revision, 'string');
assert.equal(pinState.version, shellVersion, 'Xcode SPM resolution is stale');
assert.match(
  typeof pinState.revision === 'string' ? pinState.revision : '',
  /^[0-9a-f]{40}$/,
  'The capacitor-swift-pm pin must record a full-length commit revision',
);

const gradleSettings = read('apps/mobile-capacitor/android/capacitor.settings.gradle');
const androidResolution = gradleSettings.match(
  /@capacitor\+android@([0-9.]+)_@capacitor\+core@([0-9.]+)/,
);
assert.equal(androidResolution?.[1], shellVersion, 'Android generated path is stale');
assert.equal(androidResolution?.[2], shellVersion, 'Android generated core path is stale');

const sceneDelegate = read('apps/mobile-capacitor/ios/App/App/SceneDelegate.swift');
const appDelegate = read('apps/mobile-capacitor/ios/App/App/AppDelegate.swift');
const xcodeProject = read('apps/mobile-capacitor/ios/App/App.xcodeproj/project.pbxproj');
assert.match(
  sceneDelegate,
  /SceneDelegateProxy\.shared\.scene\(scene, openURLContexts: URLContexts\)/,
);
assert.match(sceneDelegate, /SceneDelegateProxy\.shared\.scene\(scene, continue: userActivity\)/);
assert.match(
  sceneDelegate,
  /connectionOptions\.notificationResponse/,
  'A killed-app notification tap is only in connectionOptions.notificationResponse',
);
assert.match(
  sceneDelegate,
  /capacitorViewDidAppear/,
  'Cold-start notification taps must be forwarded once the bridge has loaded plugins',
);
assert.match(
  sceneDelegate,
  /userNotificationCenter/,
  'Cold-start notification taps must reach the UNUserNotificationCenter delegate',
);
assert.match(appDelegate, /configurationForConnecting connectingSceneSession/);
assert.match(xcodeProject, /SceneDelegate\.swift in Sources/);
for (const name of ['Info.plist', 'Info-Smoke.plist']) {
  assert.match(read(`apps/mobile-capacitor/ios/App/App/${name}`), /UISceneDelegateClassName/);
}

const androidManifest = read('apps/mobile-capacitor/android/app/src/main/AndroidManifest.xml');
const androidApplication = androidManifest.match(/<application\b[^>]*>/u)?.[0] ?? '';
assert.match(
  androidManifest,
  /<manifest\b[^>]*\sxmlns:tools="http:\/\/schemas\.android\.com\/tools"/u,
  'The Android shell manifest must bind the tools namespace for tools:targetApi',
);
for (const attribute of [
  'android:allowBackup="false"',
  'android:fullBackupContent="@xml/backup_rules"',
  'android:dataExtractionRules="@xml/data_extraction_rules"',
  'tools:targetApi="s"',
]) {
  assert.ok(
    androidApplication.includes(` ${attribute}`),
    `The Android shell must opt out of backups and Android 12+ device transfers with ${attribute}: WebView storage and game-services SharedPreferences hold save data`,
  );
}
// The Play Billing plugin observes the purchase sheet from the activity
// lifecycle; a BridgeActivity recreated by a configuration change while the
// sheet is up would lose the web view and those observations.
const bridgeActivity = androidManifest.match(/<activity\b[^>]*>/u)?.[0] ?? '';
const configChanges = bridgeActivity.match(/android:configChanges="([^"]*)"/u)?.[1]?.split('|') ?? [];
for (const change of [
  'orientation',
  'keyboardHidden',
  'keyboard',
  'screenSize',
  'smallestScreenSize',
  'screenLayout',
  'uiMode',
  'density',
]) {
  assert.ok(
    configChanges.includes(change),
    `The Android shell's BridgeActivity must handle ${change} itself (android:configChanges): recreating it while a store sheet is up loses the sheet facts`,
  );
}
assert.ok(
  androidApplication.includes(' android:appCategory="game"'),
  'The Android shell is a game: Android 16 keeps orientation locks on large screens only for games',
);
for (const [key, value] of [
  ['ITSAppUsesNonExemptEncryption', '<false/>'],
  ['UIRequiredDeviceCapabilities', '<string>arm64</string>'],
] as const) {
  assert.match(
    read('apps/mobile-capacitor/ios/App/App/Info.plist'),
    new RegExp(
      `<key>${key}</key>\\s*(?:<array>(?:\\s*<string>[^<]*</string>)*\\s*)?${value.replaceAll('/', '\\/')}`,
      'u',
    ),
    `The iOS shell Info.plist must declare ${key} for App Store submission`,
  );
}
assert.match(
  xcodeProject,
  /PrivacyInfo\.xcprivacy in Resources \*\/ = \{isa = PBXBuildFile;/u,
  'The iOS shell must bundle its app-level privacy manifest',
);
assert.match(
  read('apps/mobile-capacitor/ios/App/App/PrivacyInfo.xcprivacy'),
  /<key>NSPrivacyTracking<\/key>\s*<false\/>/u,
  'The kit shell does no tracking',
);
const backupDomains = ['root', 'file', 'database', 'sharedpref', 'external'];
const backupRules = read('apps/mobile-capacitor/android/app/src/main/res/xml/backup_rules.xml');
const extractionRules = read(
  'apps/mobile-capacitor/android/app/src/main/res/xml/data_extraction_rules.xml',
);
for (const rules of [backupRules, extractionRules]) {
  assert.doesNotMatch(rules, /<include\b/u, 'Backup rules must not opt any path back in');
}
assert.match(backupRules, /<full-backup-content>[\s\S]*<\/full-backup-content>/u);
for (const section of ['cloud-backup', 'device-transfer']) {
  const body = extractionRules.match(new RegExp(`<${section}>([\\s\\S]*?)</${section}>`, 'u'))?.[1];
  assert.ok(body !== undefined, `data_extraction_rules.xml must declare <${section}>`);
  for (const domain of backupDomains) {
    const exclude = `<exclude domain="${domain}" path="." />`;
    assert.ok(body.includes(exclude), `${section} must exclude the ${domain} domain`);
    assert.ok(backupRules.includes(exclude), `backup_rules.xml must exclude the ${domain} domain`);
  }
}

console.info(`Capacitor ${shellVersion} npm, Android, iOS, scene, and backup alignment verified.`);
