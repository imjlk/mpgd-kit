import { existsSync, lstatSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { satisfies, valid, validRange } from 'semver';

import {
  readAndroidApplicationMetaData,
  readAndroidManifestApplication,
  readPlistRootEntry,
  type NativeConfigReading,
} from './native-config-xml.js';
import {
  insertPlistTopLevelEntry,
  iosAppBundlesResource,
  type NativeShellPolicyIssue,
} from './native-shell-store-policy.js';

// `mpgd target init capacitor --providers analytics`: Google Analytics for
// Firebase in the game-owned Capacitor shell. The shell gets the native plugin
// `@capacitor-firebase/analytics`, and a freshly generated native project
// starts with Firebase's collection off. The game itself is unchanged:
// `@mpgd/adapter-capacitor` reaches the native plugin by its registered name
// and exposes it as `gateway.analytics`, which stays off until the game calls
// `setCollectionEnabled(true)` (docs/PLATFORM_ANALYTICS.md).

export const analyticsProviderId = 'analytics';
/** The native plugin installed into the shell. */
export const analyticsPlugin = '@capacitor-firebase/analytics';
/** The plugin version this CLI installs when the shell does not list one yet. */
export const analyticsPluginVersion = '8.7.0';

/** The Android manifest meta-data that sets Firebase's collection default. */
export const androidAnalyticsCollectionMetaData = 'firebase_analytics_collection_enabled';
/** The Info.plist key that sets Firebase's collection default. */
export const iosAnalyticsCollectionKey = 'FIREBASE_ANALYTICS_COLLECTION_ENABLED';

const androidManifestFile = 'android/app/src/main/AndroidManifest.xml';
/** Gradle merges the release source set's manifest over the main one. */
const androidReleaseManifestFile = 'android/app/src/release/AndroidManifest.xml';
const iosInfoPlistFile = 'ios/App/App/Info.plist';
/** The Info.plist a simulator build of the shell reads in place of the release one. */
const iosSmokeInfoPlistFile = 'ios/App/App/Info-Smoke.plist';
const androidCollectionOffEntry =
  `<meta-data android:name="${androidAnalyticsCollectionMetaData}" android:value="false" />`;

/**
 * The manual steps for a native project the CLI does not rewrite. Without
 * them Firebase collects from the first launch until the game's code starts
 * and the gateway turns it off.
 */
export const analyticsNativeSteps: Readonly<Record<'android' | 'ios', string>> = Object.freeze({
  android: `In ${androidManifestFile}, add ${androidCollectionOffEntry} inside <application>; `
    + `an entry in ${androidReleaseManifestFile} overrides it.`,
  ios: `In ${iosInfoPlistFile}, and in ${iosSmokeInfoPlistFile} for simulator builds, add `
    + `<key>${iosAnalyticsCollectionKey}</key><false/>.`,
});

/**
 * The collection default the manifest's `<application>` sets. Firebase reads
 * it from the application's meta-data, so an entry of the same name on an
 * activity or any other component does not count, and neither does a
 * commented-out one. `unknown` when the manifest cannot be read.
 */
export function inspectAndroidManifestAnalyticsCollection(
  manifest: string,
): NativeConfigReading<string> {
  return readAndroidApplicationMetaData(manifest, androidAnalyticsCollectionMetaData);
}

/** The manifest's collection default, or `undefined` when it sets none or cannot be read. */
export function readAndroidManifestAnalyticsCollection(manifest: string): string | undefined {
  const reading = inspectAndroidManifestAnalyticsCollection(manifest);
  return reading.state === 'set' ? reading.value : undefined;
}

/**
 * The collection default a release build ends up with. Gradle merges the
 * release source set's manifest over the main one, so an entry there wins,
 * including one that removes the main entry (read as an empty value). A
 * release manifest that cannot be read leaves the answer `unknown`: it may
 * override the main one. An empty source stands for a missing file, as the
 * build preflight passes it.
 */
export function inspectAndroidReleaseAnalyticsCollection(
  manifest: string,
  releaseManifest: string | undefined,
): NativeConfigReading<string> {
  const release: NativeConfigReading<string> = releaseManifest === undefined || releaseManifest.trim() === ''
    ? { state: 'unset' }
    : inspectAndroidManifestAnalyticsCollection(releaseManifest);
  return release.state === 'unset' ? inspectAndroidManifestAnalyticsCollection(manifest) : release;
}

/** As `inspectAndroidReleaseAnalyticsCollection`, with `undefined` for no default and for an unreadable file. */
export function readAndroidReleaseAnalyticsCollection(
  manifest: string,
  releaseManifest: string | undefined,
): string | undefined {
  const reading = inspectAndroidReleaseAnalyticsCollection(manifest, releaseManifest);
  return reading.state === 'set' ? reading.value : undefined;
}

/**
 * Sets Firebase's collection default to off inside `<application>`. A
 * manifest that already sets the default, to either value, is returned
 * unchanged, as is one this cannot place the entry in.
 */
export function applyAndroidManifestAnalyticsCollectionOff(manifest: string): string {
  const application = readAndroidManifestApplication(manifest);
  if (application === undefined || application === 'unknown' || application.selfClosing
    || inspectAndroidManifestAnalyticsCollection(manifest).state !== 'unset') {
    return manifest;
  }
  const close = application.contentEnd;
  const newline = manifest.includes('\r\n') ? '\r\n' : '\n';
  return `${manifest.slice(0, close).trimEnd()}${newline}        ${androidCollectionOffEntry}${newline}    ${
    manifest.slice(close)}`;
}

/**
 * Whether the Info.plist's root dictionary sets Firebase's collection default
 * to off: `true` for `<false/>`, `false` for any other value. A key of the
 * same name inside a nested value does not count. `unknown` when the file is
 * not a property list this tool can read.
 */
export function inspectIosInfoPlistAnalyticsCollectionOff(
  plist: string,
): NativeConfigReading<boolean> {
  const entry = readPlistRootEntry(plist, iosAnalyticsCollectionKey);
  return entry.state === 'set'
    ? { state: 'set', value: entry.value.name === 'false' && entry.value.selfClosing }
    : entry;
}

/** Whether the Info.plist sets Firebase's collection default to off; `false` also for an unreadable file. */
export function iosInfoPlistKeepsAnalyticsOff(plist: string): boolean {
  const reading = inspectIosInfoPlistAnalyticsCollectionOff(plist);
  return reading.state === 'set' && reading.value;
}

/**
 * Sets Firebase's collection default to off; a plist that already has the
 * key is returned unchanged. Throws for a file that is not a property list
 * this tool can read.
 */
export function applyIosInfoPlistAnalyticsCollectionOff(plist: string): string {
  const reading = inspectIosInfoPlistAnalyticsCollectionOff(plist);
  if (reading.state === 'unknown') {
    throw new Error('Info.plist is not a property list with a root dictionary.');
  }
  return reading.state === 'unset'
    ? insertPlistTopLevelEntry(plist, iosAnalyticsCollectionKey, '<false/>')
    : plist;
}

function readFile(file: string): string | undefined {
  return existsSync(file) && lstatSync(file).isFile() ? readFileSync(file, 'utf8') : undefined;
}

/** Whether the Android sources start with Firebase's collection off; `'unknown'` when a manifest cannot be read. */
export function androidManifestsKeepAnalyticsOff(
  manifest: string,
  releaseManifest: string | undefined,
): boolean | 'unknown' {
  const reading = inspectAndroidReleaseAnalyticsCollection(manifest, releaseManifest);
  return reading.state === 'unknown'
    ? 'unknown'
    : reading.state === 'set' && reading.value === 'false';
}

/**
 * Whether every Info.plist given starts with Firebase's collection off. One
 * that leaves it on answers `false`; otherwise one that cannot be read
 * answers `'unknown'`.
 */
export function iosInfoPlistsKeepAnalyticsOff(plists: readonly string[]): boolean | 'unknown' {
  const readings = plists.map((plist) => inspectIosInfoPlistAnalyticsCollectionOff(plist));
  if (readings.some(
    (reading) => reading.state === 'unset' || (reading.state === 'set' && !reading.value),
  )) {
    return false;
  }
  return readings.some((reading) => reading.state === 'unknown') ? 'unknown' : true;
}

/**
 * Whether the platform's native project starts with Firebase's collection
 * off; `undefined` without the file, `'unknown'` when a file is there but
 * cannot be read. Android answers for the release build, iOS for the release
 * Info.plist and the simulator one when it exists.
 */
export function nativeShellKeepsAnalyticsOff(
  shellRoot: string,
  platform: 'android' | 'ios',
): boolean | 'unknown' | undefined {
  if (platform === 'android') {
    const manifest = readFile(path.join(shellRoot, androidManifestFile));
    return manifest === undefined
      ? undefined
      : androidManifestsKeepAnalyticsOff(
          manifest,
          readFile(path.join(shellRoot, androidReleaseManifestFile)),
        );
  }
  const plist = readFile(path.join(shellRoot, iosInfoPlistFile));
  if (plist === undefined) {
    return undefined;
  }
  const smoke = readFile(path.join(shellRoot, iosSmokeInfoPlistFile));
  return iosInfoPlistsKeepAnalyticsOff(smoke === undefined ? [plist] : [plist, smoke]);
}

/** The line for a native project whose collection default this tool could not read. */
function unreadableCollectionDefault(platform: 'android' | 'ios'): string {
  return `the ${platform === 'android' ? 'Android manifest' : 'iOS Info.plist'} could not be read, so `
    + "whether Firebase's collection starts off is unknown; confirm it yourself. "
    + analyticsNativeSteps[platform];
}

/**
 * Turn Firebase's collection default off in a freshly generated native
 * project. Throws with the manual step when the project does not end up with
 * the default off: the file is missing, has an unexpected layout, or already
 * turns collection on.
 */
export function materializeNativeAnalyticsCollectionOff(
  shellRoot: string,
  platform: 'android' | 'ios',
): void {
  const [files, apply] = platform === 'android'
    ? [[androidManifestFile], applyAndroidManifestAnalyticsCollectionOff] as const
    : [[iosInfoPlistFile, iosSmokeInfoPlistFile], applyIosInfoPlistAnalyticsCollectionOff] as const;
  let off = false;
  let cause: unknown;
  try {
    for (const relative of files) {
      const file = path.join(shellRoot, relative);
      const source = readFile(file);
      const next = source === undefined ? undefined : apply(source);
      if (next !== undefined && next !== source) {
        writeFileSync(file, next);
      }
    }
    off = nativeShellKeepsAnalyticsOff(shellRoot, platform) === true;
  } catch (error) {
    // A file the edit cannot read ends in the same error, so the line to add is never lost.
    cause = error;
  }
  if (!off) {
    throw new Error(
      `The generated ${platform === 'android' ? 'Android' : 'iOS'} project has an unexpected layout; `
        + `turn Firebase's collection default off yourself. ${analyticsNativeSteps[platform]}`,
      cause === undefined ? undefined : { cause },
    );
  }
}

export interface PlannedAnalytics {
  /** The plugin the plan installs into the shell, at the shell's version or this CLI's. */
  readonly shellPlugins: readonly { readonly packageName: string; readonly version: string }[];
  /** `mpgd.native-shell.json` `providers.analytics`. */
  readonly manifestEntry: Readonly<Record<string, unknown>>;
}

/**
 * Plan the analytics provider before anything is written. Refused when the
 * game's adapter has no Firebase sink or when the plugin version is outside
 * the adapter's peer range. An existing native project is game-owned and is
 * not rewritten: a missing Firebase file or a project that leaves Firebase's
 * collection on by default is reported as a warning.
 */
export function planAnalyticsProvider(input: {
  readonly gameRoot: string;
  readonly shellPath: string;
  readonly existingShellDependencies: Readonly<Record<string, unknown>> | undefined;
  readonly warnings: string[];
}): PlannedAnalytics {
  const adapter = JSON.parse(
    readFileSync(
      path.join(input.gameRoot, 'node_modules/@mpgd/adapter-capacitor/package.json'),
      'utf8',
    ),
  ) as Readonly<Record<string, unknown>>;
  const adapterExports = adapter.exports;
  if (typeof adapterExports !== 'object' || adapterExports === null
    || (adapterExports as Readonly<Record<string, unknown>>)['./analytics'] === undefined) {
    throw new Error(
      `--providers ${analyticsProviderId} needs the Firebase analytics of @mpgd/adapter-capacitor, `
        + `which the game's ${String(adapter.version)} does not have; upgrade the game's kit `
        + 'packages (mpgd kit upgrade) first.',
    );
  }
  const listed = input.existingShellDependencies?.[analyticsPlugin];
  if (listed !== undefined && (typeof listed !== 'string' || valid(listed) === null)) {
    throw new Error(
      `The shell lists ${analyticsPlugin} as ${String(listed)}; pin an exact version before rerunning.`,
    );
  }
  const version = typeof listed === 'string' ? listed : analyticsPluginVersion;
  const peers = typeof adapter.peerDependencies === 'object' && adapter.peerDependencies !== null
    ? adapter.peerDependencies as Readonly<Record<string, unknown>>
    : {};
  const range = peers[analyticsPlugin];
  if (typeof range === 'string' && validRange(range) !== null
    && !satisfies(version, range, { includePrerelease: true })) {
    throw new Error(
      `@mpgd/adapter-capacitor ${String(adapter.version)} needs ${analyticsPlugin} ${range}, `
        + `but the shell would get ${version}; align the shell's version before rerunning.`,
    );
  }
  const shellRoot = path.join(input.gameRoot, input.shellPath);
  for (const [file, platform] of [
    ['android/app/google-services.json', 'Android'],
    ['ios/App/App/GoogleService-Info.plist', 'iOS'],
  ] as const) {
    if (!existsSync(path.join(shellRoot, file))) {
      input.warnings.push(
        `${analyticsProviderId}: ${platform} analytics need ${input.shellPath}/${file} from the `
          + 'Firebase console (the same file notifications use); add it before a release build.',
      );
    }
  }
  for (const platform of ['android', 'ios'] as const) {
    const off = nativeShellKeepsAnalyticsOff(shellRoot, platform);
    if (off === false) {
      input.warnings.push(
        `${analyticsProviderId}: the existing ${platform === 'android' ? 'Android' : 'iOS'} project `
          + 'leaves Firebase collecting from the first launch until the game starts and the gateway '
          + `turns it off. ${analyticsNativeSteps[platform]}`,
      );
    } else if (off === 'unknown') {
      input.warnings.push(`${analyticsProviderId}: ${unreadableCollectionDefault(platform)}`);
    }
  }
  return {
    shellPlugins: [{ packageName: analyticsPlugin, version }],
    manifestEntry: {
      packages: { [analyticsPlugin]: version },
      platforms: ['android', 'ios'],
    },
  };
}

/** A warning for a shell that still lists the plugin although analytics is not requested. */
export function analyticsRemovalWarning(
  existingShellDependencies: Readonly<Record<string, unknown>>,
): string | undefined {
  return existingShellDependencies[analyticsPlugin] === undefined
    ? undefined
    : `The shell still lists ${analyticsPlugin} although ${analyticsProviderId} is no longer `
      + 'requested; the initializer never removes a plugin, so remove it from the shell package and '
      + 'resync if the game stopped sending analytics.';
}

/** Whether the shell's package.json installs the analytics plugin (`--providers analytics`). */
export function shellUsesFirebaseAnalytics(shellPackage: unknown): boolean {
  if (typeof shellPackage !== 'object' || shellPackage === null) {
    return false;
  }
  const { dependencies, devDependencies } = shellPackage as Readonly<Record<string, unknown>>;
  return [dependencies, devDependencies].some((entries) =>
    typeof entries === 'object' && entries !== null
    && (entries as Readonly<Record<string, unknown>>)[analyticsPlugin] !== undefined);
}

/**
 * Store-policy preflight for a shell that installs the analytics plugin.
 * Errors fail a production build (`reportNativeStorePolicy`); other profiles
 * print them.
 *
 * - The platform's Firebase file must ship (`android/app/google-services.json`,
 *   or `GoogleService-Info.plist` in the iOS App target): without it Firebase
 *   does not start and the release measures nothing.
 * - A project that leaves Firebase's collection on by default is a warning:
 *   Firebase then collects before the game's code can turn it off.
 */
export function inspectAnalyticsShell(input: {
  readonly platform: 'android' | 'ios';
  readonly shellApp: string;
  readonly shellPackage: unknown;
  /** The main Android manifest source. */
  readonly androidManifest?: string;
  /** The release source set's manifest source, which Gradle merges over the main one. */
  readonly androidReleaseManifest?: string;
  /** The App target's `project.pbxproj` source, for iOS. */
  readonly iosProject?: string;
  /** The release Info.plist source, for iOS. */
  readonly iosInfoPlist?: string;
  /** The simulator build's Info.plist source, for iOS. */
  readonly iosSmokeInfoPlist?: string;
}): readonly NativeShellPolicyIssue[] {
  if (!shellUsesFirebaseAnalytics(input.shellPackage)) {
    return [];
  }
  const issues: NativeShellPolicyIssue[] = [];
  const collectsByDefault = (platform: 'android' | 'ios'): NativeShellPolicyIssue => ({
    level: 'warning',
    message: `The shell installs ${analyticsPlugin}, but the ${platform === 'android' ? 'Android' : 'iOS'} `
      + 'project leaves Firebase collecting from the first launch until the game starts and the gateway '
      + `turns it off. ${analyticsNativeSteps[platform]}`,
  });
  const unreadable = (platform: 'android' | 'ios'): NativeShellPolicyIssue => ({
    level: 'warning',
    message: `The shell installs ${analyticsPlugin}, but ${unreadableCollectionDefault(platform)}`,
  });
  if (input.platform === 'android') {
    const config = readFile(path.join(input.shellApp, 'android/app/google-services.json'));
    if (config === undefined || config.trim() === '') {
      issues.push({
        level: 'error',
        message: `The shell installs ${analyticsPlugin}, but android/app/google-services.json is `
          + 'missing; Firebase does not start and the release measures nothing. Download it from the '
          + 'Firebase console (the same file notifications use).',
      });
    }
    const off = input.androidManifest === undefined
      ? true
      : androidManifestsKeepAnalyticsOff(input.androidManifest, input.androidReleaseManifest);
    if (off !== true) {
      issues.push(off === false ? collectsByDefault('android') : unreadable('android'));
    }
    return issues;
  }
  if (
    input.iosProject !== undefined &&
    !iosAppBundlesResource(input.iosProject, 'GoogleService-Info.plist')
  ) {
    issues.push({
      level: 'error',
      message: `The shell installs ${analyticsPlugin}, but the iOS App target does not bundle `
        + 'GoogleService-Info.plist; Firebase does not start and the release measures nothing. '
        + 'Download it from the Firebase console and add it to the App target in Xcode.',
    });
  }
  const off = iosInfoPlistsKeepAnalyticsOff(
    [input.iosInfoPlist, input.iosSmokeInfoPlist].filter((plist) => plist !== undefined),
  );
  if (off !== true) {
    issues.push(off === false ? collectsByDefault('ios') : unreadable('ios'));
  }
  return issues;
}
