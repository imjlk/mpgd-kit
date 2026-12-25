import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { compare, gte, lt, major, valid } from 'semver';

import { isRecord, type NativeShellPolicyIssue } from './native-shell-store-policy.js';

/**
 * Known vulnerabilities in the native code of Capacitor. The native shell
 * doctor and every native build report a shell that would ship one; a new
 * advisory is one more entry in `capacitorSecurityAdvisories`.
 *
 * `pnpm audit` does not cover this: an advisory published only in Capacitor's
 * own repository, as the first one was, is not in the database it reads.
 */

type NativePlatform = 'android' | 'ios';

export interface CapacitorSecurityAdvisory {
  /** The GitHub advisory ID, which also names its page. */
  readonly id: string;
  /** What the flaw allows on each affected platform, as the rest of a sentence. */
  readonly impact: Readonly<Partial<Record<NativePlatform, string>>>;
  /** Each affected line, from its first release up to the one that fixes it. */
  readonly affected: readonly { readonly from: string; readonly fixedIn: string }[];
}

export const capacitorSecurityAdvisories: readonly CapacitorSecurityAdvisory[] = Object.freeze([
  {
    id: 'GHSA-7h4g-wwcm-g79w',
    impact: {
      android: 'a page embedded in the app can write its cookies and be granted the camera and microphone',
      ios: 'a page embedded in the app can call its native plugins, run script at its origin, read its '
        + 'cookies and be granted the camera and microphone',
    },
    // `-0` takes in the prereleases of the line, which are older than the fix.
    affected: [
      { from: '8.0.0-0', fixedIn: '8.3.9' },
      { from: '8.4.0-0', fixedIn: '8.7.0' },
      { from: '9.0.0-0', fixedIn: '9.2.0' },
    ],
  },
]);

/**
 * The release that fixes `version` without a new major, or `undefined` when
 * the advisory does not cover it. Of several fixed lines it is the newest: a
 * release later than an older line's fix can still be affected.
 */
export function capacitorSecurityFix(
  advisory: CapacitorSecurityAdvisory,
  version: string,
): string | undefined {
  if (!advisory.affected.some((line) => gte(version, line.from) && lt(version, line.fixedIn))) {
    return undefined;
  }
  return advisory.affected
    .map((line) => line.fixedIn)
    .filter((fixedIn) => major(fixedIn) === major(version))
    .sort(compare)
    .at(-1);
}

/**
 * Warns about each advisory that covers the Capacitor release the shell ships
 * on `platform`. That is the installed `@capacitor/<platform>`, which
 * `cap sync` points the native project at, or the exact version the shell's
 * package.json lists: when the two differ, pnpm installs the listed one before
 * the build runs `cap sync`. A range or a catalog reference that is not
 * installed yet names no release, so nothing is reported for it.
 */
export function inspectCapacitorSecurity(input: {
  readonly platform: NativePlatform;
  readonly shellApp: string;
  /** The shell's parsed package.json. */
  readonly shellPackage: unknown;
}): readonly NativeShellPolicyIssue[] {
  const packageName = `@capacitor/${input.platform}`;
  const installed = readInstalledVersion(input.shellApp, packageName);
  const listed = readListedVersion(input.shellPackage, packageName);
  return capacitorSecurityAdvisories.flatMap((advisory): NativeShellPolicyIssue[] => {
    const impact = advisory.impact[input.platform];
    const installedFix = installed === undefined
      ? undefined
      : capacitorSecurityFix(advisory, installed);
    const listedFix = listed === undefined ? undefined : capacitorSecurityFix(advisory, listed);
    // The listed version replaces an installed one that differs, so it comes first.
    const fixedIn = listedFix ?? installedFix;
    if (impact === undefined || fixedIn === undefined) {
      return [];
    }
    const release = listedFix === undefined
      ? `installed ${packageName} ${installed}`
      : `listed ${packageName} ${listed}`;
    // The version was raised by hand and only the install is missing.
    const raised = listed !== undefined && listedFix === undefined;
    return [{
      level: 'warning',
      message: [
        `The shell's ${release} has a security flaw that ${fixedIn} fixes: ${impact}.`,
        raised
          ? `Its package.json already lists ${listed}, so install the shell's dependencies.`
          : 'Raise @capacitor/core in the game, and @capacitor/core, @capacitor/android, @capacitor/ios and '
            + `@capacitor/cli in the shell, to ${fixedIn} or later.`,
        'The fix is native code, so it reaches players in a new store build and not in a web update '
          + `(https://github.com/ionic-team/capacitor/security/advisories/${advisory.id}).`,
      ].join(' '),
    }];
  });
}

/**
 * The version of the `packageName` that resolves from the shell, as Node and
 * `cap sync` look it up. A build works beside the shell's real directory, so
 * the search starts there when the shell is reached through a link.
 */
function readInstalledVersion(shellApp: string, packageName: string): string | undefined {
  for (let directory = realpathSync(shellApp); ; directory = dirname(directory)) {
    const manifest = join(directory, 'node_modules', packageName, 'package.json');
    if (existsSync(manifest)) {
      try {
        const parsed: unknown = JSON.parse(readFileSync(manifest, 'utf8'));
        return exactVersion(isRecord(parsed) ? parsed.version : undefined);
      } catch {
        // A copy that cannot be read says nothing; the listed version is used.
        return undefined;
      }
    }
    if (dirname(directory) === directory) {
      return undefined;
    }
  }
}

function readListedVersion(shellPackage: unknown, packageName: string): string | undefined {
  if (!isRecord(shellPackage)) {
    return undefined;
  }
  const specifier = [shellPackage.dependencies, shellPackage.devDependencies]
    .map((dependencies) => isRecord(dependencies) ? dependencies[packageName] : undefined)
    .find((value) => value !== undefined);
  return exactVersion(specifier);
}

function exactVersion(value: unknown): string | undefined {
  return typeof value === 'string' ? (valid(value) ?? undefined) : undefined;
}
