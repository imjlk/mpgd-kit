import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

import { inspectAnalyticsShell } from './analytics-starter.js';
import { inspectCapacitorSecurity } from './capacitor-security.js';
import { inspectCrashReportingShell, shellUsesCrashlytics } from './crash-reporting-starter.js';
import { readIosReleaseInfoPlist } from './native-shell-identity.js';
import { readIosPushWiringInput } from './native-shell-ios-push-files.js';
import {
  androidGradleAppliedScripts,
  androidGradleConfiguresShrinking,
  androidGradleKeepRuleFiles,
  androidKeepRulesIncludes,
  androidWorkManagerKeepRulesAreRequired,
  inspectAndroidManifestAds,
  inspectAndroidManifestOrientation,
  inspectAndroidWorkManagerKeepRules,
  inspectIosAppPrivacyManifest,
  inspectIosFirebaseConfig,
  inspectIosInfoPlistAds,
  inspectIosInfoPlistOrientation,
  inspectIosInfoPlistStorePolicy,
  inspectIosProjectDeviceFamily,
  inspectIosPushWiring,
  readGameAdvertisingIdPolicy,
  readGameNativeOrientation,
  readIosDeviceFamily,
  shellUsesAdMob,
  shellUsesFirebaseMessaging,
  type NativeShellPolicyIssue,
} from './native-shell-store-policy.js';

/**
 * Reads the store-facing settings of the game-owned shell (never the stage)
 * before packaging, whether its Capacitor release has a known security flaw,
 * and, when the shell installs the Firebase messaging plugin, the iOS push
 * wiring. Warnings are printed for every profile; errors fail a
 * production build, where the shell would ship a binary the store rejects or
 * that crashes at launch.
 */
export function inspectNativeStorePolicy(input: {
  readonly platform: 'android' | 'ios';
  readonly shellApp: string;
  /** The game root holding mpgd.game.json; omitted when the build has none. */
  readonly gameRoot?: string;
  /** The target's metadata from mpgd.targets.json. */
  readonly metadata?: unknown;
}): readonly NativeShellPolicyIssue[] {
  const gameConfig = input.gameRoot === undefined
    ? undefined
    : join(input.gameRoot, 'mpgd.game.json');
  const gameConfigJson = gameConfig !== undefined && existsSync(gameConfig)
    ? readJson(gameConfig)
    : undefined;
  const orientation = readGameNativeOrientation(gameConfigJson);
  const shellPackage = join(input.shellApp, 'package.json');
  const shellPackageJson = existsSync(shellPackage) ? readJson(shellPackage) : undefined;
  const usesAds = shellUsesAdMob(shellPackageJson);
  const usesPush = shellUsesFirebaseMessaging(shellPackageJson);
  const security = {
    platform: input.platform,
    shellApp: input.shellApp,
    shellPackage: shellPackageJson,
  };
  if (input.platform === 'ios') {
    const project = join(input.shellApp, 'ios/App/App.xcodeproj/project.pbxproj');
    if (!existsSync(project)) {
      // The build adds the project to its stage, with the same Capacitor release.
      return inspectCapacitorSecurity(security);
    }
    const projectSource = readFileSync(project, 'utf8');
    const deviceFamily = readIosDeviceFamily(input.metadata);
    const issues = [
      ...inspectCapacitorSecurity(security),
      ...inspectIosProjectDeviceFamily(projectSource, deviceFamily),
      ...inspectIosAppPrivacyManifest(projectSource),
    ];
    // `--providers notifications`: the entitlement, the AppDelegate token
    // forwarding, and the scene delegate's cold-start tap forwarding.
    const pushInput = usesPush ? readIosPushWiringInput(dirname(dirname(project))) : undefined;
    if (pushInput !== undefined) {
      issues.push(...inspectIosPushWiring(pushInput), ...inspectIosFirebaseConfig(projectSource));
    }
    // `--providers crash-reporting`: the App target bundles the Firebase config.
    issues.push(...inspectCrashReportingShell({
      platform: 'ios',
      shellApp: input.shellApp,
      shellPackage: shellPackageJson,
      iosProject: projectSource,
    }));
    const plist = join(dirname(dirname(project)), readIosReleaseInfoPlist(projectSource));
    const plistSource = existsSync(plist) ? readFileSync(plist, 'utf8') : undefined;
    // A simulator build reads this plist in place of the release one.
    const smokePlist = join(dirname(dirname(project)), 'App/Info-Smoke.plist');
    const smokePlistSource = existsSync(smokePlist) ? readFileSync(smokePlist, 'utf8') : undefined;
    // `--providers analytics`: the Firebase config and the collection default.
    issues.push(...inspectAnalyticsShell({
      platform: 'ios',
      shellApp: input.shellApp,
      shellPackage: shellPackageJson,
      iosProject: projectSource,
      ...(plistSource === undefined ? {} : { iosInfoPlist: plistSource }),
      ...(smokePlistSource === undefined ? {} : { iosSmokeInfoPlist: smokePlistSource }),
    }));
    if (plistSource !== undefined) {
      issues.push(
        ...inspectIosInfoPlistStorePolicy(plistSource),
        ...inspectIosInfoPlistOrientation(plistSource, orientation, deviceFamily ?? 'universal'),
        ...inspectIosInfoPlistAds(plistSource, usesAds),
      );
    }
    return issues;
  }
  const manifest = join(input.shellApp, 'android/app/src/main/AndroidManifest.xml');
  if (!existsSync(manifest)) {
    return inspectCapacitorSecurity(security);
  }
  const manifestSource = readFileSync(manifest, 'utf8');
  // Gradle merges the release source set's manifest over the main one; the
  // AdMob application ID or the advertising ID line may live there.
  const releaseManifest = join(input.shellApp, 'android/app/src/release/AndroidManifest.xml');
  const releaseSource = existsSync(releaseManifest) ? readFileSync(releaseManifest, 'utf8') : '';
  const appGradle = readFirstFile(input.shellApp, [
    'android/app/build.gradle',
    'android/app/build.gradle.kts',
  ]);
  const rootGradle = readFirstFile(input.shellApp, [
    'android/build.gradle',
    'android/build.gradle.kts',
  ]);
  const gradleProperties = readFirstFile(input.shellApp, ['android/gradle.properties']);
  // A Gradle file that cannot be read leaves the release build unknown; one
  // that does not exist sets nothing.
  const gradle = appGradle === null || rootGradle === null || gradleProperties === null
    ? undefined
    : { usesAds, appGradle, rootGradle, gradleProperties };
  // The rules files are opened only for a shell the keep rules apply to.
  const keepRules = gradle !== undefined && androidWorkManagerKeepRulesAreRequired(gradle)
    ? readAndroidAppKeepRules(input.shellApp, gradle.appGradle, gradle.rootGradle)
    : undefined;
  return [
    ...inspectCapacitorSecurity(security),
    ...inspectAndroidManifestOrientation(manifestSource, orientation),
    ...inspectAndroidManifestAds(
      `${manifestSource}\n${releaseSource}`,
      usesAds,
      usesAds ? readGameAdvertisingIdPolicy(gameConfigJson) : 'declared',
    ),
    // AdMob brings WorkManager, whose reflective constructors a minified
    // release needs kept from AGP 9.
    ...(gradle === undefined || keepRules === undefined
      ? []
      : inspectAndroidWorkManagerKeepRules({
        ...gradle,
        proguardRules: keepRules.rules,
        rulesFile: keepRules.file,
      })),
    // `--providers crash-reporting`: the Firebase config file and the Gradle plugin.
    ...inspectCrashReportingShell({
      platform: 'android',
      shellApp: input.shellApp,
      shellPackage: shellPackageJson,
    }),
    // `--providers analytics`: the Firebase config file and the collection default.
    ...inspectAnalyticsShell({
      platform: 'android',
      shellApp: input.shellApp,
      shellPackage: shellPackageJson,
      androidManifest: manifestSource,
      androidReleaseManifest: releaseSource,
    }),
  ];
}

/**
 * Whether the shell's package.json installs `@capacitor-firebase/messaging`
 * (`--providers notifications`): its store IPA must then be signed with
 * `aps-environment` = `production`.
 */
export function shellInstallsFirebaseMessaging(shellApp: string): boolean {
  const shellPackage = join(shellApp, 'package.json');
  return existsSync(shellPackage) && shellUsesFirebaseMessaging(readJson(shellPackage));
}

/**
 * Whether the shell's package.json installs `@capacitor-firebase/crashlytics`
 * (`--providers crash-reporting`): its iOS archive then records and uploads dSYMs.
 */
export function shellInstallsCrashlytics(shellApp: string): boolean {
  const shellPackage = join(shellApp, 'package.json');
  return existsSync(shellPackage) && shellUsesCrashlytics(readJson(shellPackage));
}

/**
 * The first of `candidates` that is a file under the shell: its text, an
 * empty source when none is, or `null` when it cannot be read.
 */
function readFirstFile(shellApp: string, candidates: readonly string[]): string | null {
  for (const candidate of candidates) {
    const source = readFileIfPresent(join(shellApp, candidate));
    if (source !== undefined) {
      return source;
    }
  }
  return '';
}

/**
 * A file's text; `undefined` when there is no such file, `null` when it
 * cannot be read or reached (a directory on its path that denies access).
 */
function readFileIfPresent(file: string): string | null | undefined {
  try {
    return statSync(file).isFile() ? readFileSync(file, 'utf8') : undefined;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === 'ENOENT' || code === 'ENOTDIR' ? undefined : null;
  }
}

/**
 * The rules files the release build type names, joined, with the files they
 * include, and the shell-relative path of the first one (`null` when the
 * script names none of its own, so the rules are empty). A named file that
 * does not exist reads as empty: R8 gets no rules from it. `undefined` when
 * nothing can be checked: the root project or an applied script may change
 * the release build, or a file or an include cannot be resolved from the
 * text or read.
 */
function readAndroidAppKeepRules(
  shellApp: string,
  appGradle: string,
  rootGradle: string,
): { readonly rules: string; readonly file: string | null } | undefined {
  // The root project can configure the app module too (`subprojects { }`).
  if (
    androidGradleConfiguresShrinking(rootGradle)
    || !appliedScriptsLeaveShrinkingAlone(resolve(shellApp, 'android'), rootGradle, new Set())
    || !appliedScriptsLeaveShrinkingAlone(resolve(shellApp, 'android/app'), appGradle, new Set())
  ) {
    return undefined;
  }
  const files = androidGradleKeepRuleFiles(appGradle)?.map((name) =>
    resolve(shellApp, 'android', name.base === 'app' ? 'app' : '.', name.path),
  );
  if (files === undefined) {
    return undefined;
  }
  const first = files[0];
  const seen = new Set<string>();
  const sources: string[] = [];
  if (!files.every((file) => readKeepRulesFile(file, seen, sources))) {
    return undefined;
  }
  return {
    rules: sources.join('\n'),
    file: first === undefined ? null : relative(resolve(shellApp), first).split(sep).join('/'),
  };
}

/**
 * Whether the scripts a Gradle script applies (`apply from:`), and those
 * they apply, leave `minifyEnabled` and `proguardFiles` alone, so the app
 * module's own script says all there is about them. `false` when one sets
 * either, or cannot be found from the text or read. A script that does not
 * exist yet (Capacitor writes its own on sync) sets nothing.
 */
function appliedScriptsLeaveShrinkingAlone(
  projectDirectory: string,
  script: string,
  seen: Set<string>,
): boolean {
  const applied = androidGradleAppliedScripts(script);
  return applied !== undefined && applied.every((name) => {
    // An applied script's path is relative to the project directory.
    const file = resolve(projectDirectory, name);
    if (seen.has(file)) {
      return true;
    }
    seen.add(file);
    const source = readFileIfPresent(file);
    return source === undefined || (
      source !== null
      && !androidGradleConfiguresShrinking(source)
      && appliedScriptsLeaveShrinkingAlone(projectDirectory, source, seen)
    );
  });
}

/**
 * Adds a rules file and the files it includes to `sources`, each once.
 * `false` when an include cannot be resolved from the text, or a file cannot
 * be read.
 */
function readKeepRulesFile(file: string, seen: Set<string>, sources: string[]): boolean {
  if (seen.has(file)) {
    return true;
  }
  seen.add(file);
  const source = readFileIfPresent(file);
  if (source === undefined || source === null) {
    return source === undefined;
  }
  sources.push(source);
  const includes = androidKeepRulesIncludes(source);
  return includes !== undefined
    && includes.every((name) => readKeepRulesFile(resolve(dirname(file), name), seen, sources));
}

function readJson(file: string): unknown {
  const source = readFileSync(file, 'utf8');
  try {
    return JSON.parse(source) as unknown;
  } catch (error) {
    throw new Error(
      `${file} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

export function reportNativeStorePolicy(
  issues: readonly NativeShellPolicyIssue[],
  production: boolean,
  log: (message: string) => void = (message) => console.warn(message),
): void {
  for (const issue of issues) {
    log(`[native-store-policy] ${issue.level}: ${issue.message}`);
  }
  const errors = issues.filter((issue) => issue.level === 'error');
  if (production && errors.length > 0) {
    throw new Error(`Native shell is not ready for store release:\n${errors
      .map((issue) => `- ${issue.message}`).join('\n')}`);
  }
}
