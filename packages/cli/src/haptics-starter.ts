import { readFileSync } from 'node:fs';
import path from 'node:path';
import { valid } from 'semver';

// `mpgd target init capacitor --providers haptics`: haptic feedback in the
// game-owned Capacitor shell. The shell gets the official plugin
// `@capacitor/haptics`. The game itself is unchanged: `@mpgd/adapter-capacitor`
// reaches the plugin by its registered name and exposes it as
// `gateway.haptics` (docs/HAPTICS.md). The plugin needs no setup; on Android it
// adds the VIBRATE permission, which is granted without asking the player.

export const hapticsProviderId = 'haptics';
/** The native plugin installed into the shell. */
export const hapticsPlugin = '@capacitor/haptics';
/**
 * The plugin version this CLI installs for each Capacitor major when the shell
 * does not list one yet. The official plugins follow Capacitor's own major.
 */
export const hapticsPluginVersions: Readonly<Record<string, string>> = Object.freeze({
  8: '8.0.3',
  9: '9.0.0',
});

export interface PlannedHaptics {
  /** The plugin the plan installs into the shell, at the shell's version or this CLI's. */
  readonly shellPlugins: readonly { readonly packageName: string; readonly version: string }[];
  /** `mpgd.native-shell.json` `providers.haptics`. */
  readonly manifestEntry: Readonly<Record<string, unknown>>;
}

/**
 * Plan the haptics provider before anything is written. Refused when the
 * game's adapter has no haptics, and when the shell lists the plugin as a
 * range or for another Capacitor major.
 */
export function planHapticsProvider(input: {
  readonly gameRoot: string;
  /** The exact `@capacitor/core` the game lists, which the shell pins too. */
  readonly capacitorVersion: string;
  readonly existingShellDependencies: Readonly<Record<string, unknown>> | undefined;
}): PlannedHaptics {
  const adapter = JSON.parse(
    readFileSync(
      path.join(input.gameRoot, 'node_modules/@mpgd/adapter-capacitor/package.json'),
      'utf8',
    ),
  ) as Readonly<Record<string, unknown>>;
  const adapterExports = adapter.exports;
  if (typeof adapterExports !== 'object' || adapterExports === null
    || (adapterExports as Readonly<Record<string, unknown>>)['./haptics'] === undefined) {
    throw new Error(
      `--providers ${hapticsProviderId} needs the haptics of @mpgd/adapter-capacitor, which the `
        + `game's ${String(adapter.version)} does not have; upgrade the game's kit packages `
        + '(mpgd kit upgrade) first.',
    );
  }
  const capacitorMajor = input.capacitorVersion.split('.')[0] ?? '';
  const shipped = hapticsPluginVersions[capacitorMajor];
  if (shipped === undefined) {
    throw new Error(
      `--providers ${hapticsProviderId} knows no ${hapticsPlugin} for Capacitor ${input.capacitorVersion}.`,
    );
  }
  const listed = input.existingShellDependencies?.[hapticsPlugin];
  if (listed !== undefined && (typeof listed !== 'string' || valid(listed) === null)) {
    throw new Error(
      `The shell lists ${hapticsPlugin} as ${String(listed)}; pin an exact version before rerunning.`,
    );
  }
  if (typeof listed === 'string' && listed.split('.')[0] !== capacitorMajor) {
    throw new Error(
      `The shell lists ${hapticsPlugin} ${listed}, but its Capacitor is ${input.capacitorVersion}, and `
        + `the plugin follows Capacitor's major version. Pin ${hapticsPlugin} ${shipped} in the shell `
        + 'before rerunning.',
    );
  }
  const version = typeof listed === 'string' ? listed : shipped;
  return {
    shellPlugins: [{ packageName: hapticsPlugin, version }],
    manifestEntry: { packages: { [hapticsPlugin]: version }, platforms: ['android', 'ios'] },
  };
}

/** A warning for a shell that still lists the plugin although haptics is not requested. */
export function hapticsRemovalWarning(
  existingShellDependencies: Readonly<Record<string, unknown>>,
): string | undefined {
  return existingShellDependencies[hapticsPlugin] === undefined
    ? undefined
    : `The shell still lists ${hapticsPlugin} although ${hapticsProviderId} is no longer requested; `
      + 'the initializer never removes a plugin, so remove it from the shell package and resync if '
      + 'the game stopped using vibration.';
}
