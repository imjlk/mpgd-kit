import { existsSync, lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { satisfies, valid, validRange } from 'semver';

// `mpgd target init capacitor --providers play-integrity`: Google Play
// Integrity in the game-owned Capacitor shell. The shell gets the kit's native
// plugin `@mpgd/capacitor-play-integrity`, which is Android only. The game
// itself is unchanged: `@mpgd/adapter-capacitor` reaches the plugin by its
// registered name and exposes it as `gateway.integrity`, which answers
// `not-configured` until the game passes its Google Cloud project number
// (docs/PLAY_INTEGRITY.md). Nothing is verified, logged, or blocked by the
// plugin alone: the game's server decodes each token.

export const playIntegrityProviderId = 'play-integrity';
/** The native plugin installed into the shell. */
export const playIntegrityPlugin = '@mpgd/capacitor-play-integrity';
/** The plugin's directory in a kit checkout, read when nothing else names a version. */
const playIntegrityPluginDir = 'native-plugins/capacitor-play-integrity';
/** The game file the template creates its Android gateway in. */
const androidGatewayFile = 'src/platform/buildGateways/capacitorAndroid.ts';

/** The game-side step the initializer cannot do: the number is the game's own. */
export const playIntegrityGatewayStep =
  'pass integrity: { cloudProjectNumber } (the number of the Google Cloud project linked in Play '
  + 'Console) to createCapacitorPlatformGateway; until then gateway.integrity answers not-configured';

export interface PlannedPlayIntegrity {
  /** The plugin the plan installs into the shell. */
  readonly shellPlugins: readonly { readonly packageName: string; readonly version: string }[];
  /** `mpgd.native-shell.json` `providers.play-integrity`. */
  readonly manifestEntry: Readonly<Record<string, unknown>>;
}

function readJsonFile(file: string): Readonly<Record<string, unknown>> | undefined {
  if (!existsSync(file) || !lstatSync(file).isFile()) {
    return undefined;
  }
  const value: unknown = JSON.parse(readFileSync(file, 'utf8'));
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Readonly<Record<string, unknown>>
    : undefined;
}

/**
 * Plan the Play Integrity provider before anything is written. Refused when
 * the game's adapter has no integrity provider, when no plugin version is
 * known, or when the plugin does not accept the game's Capacitor.
 *
 * The version is the one the shell already lists, else the game's installed
 * copy, else the one this CLI release ships with. The game's bundle never
 * imports the plugin, so the shell alone pins it.
 */
export function planPlayIntegrityProvider(input: {
  readonly gameRoot: string;
  readonly existingShellDependencies: Readonly<Record<string, unknown>> | undefined;
  /** The CLI package's `devDependencies`, which a published CLI pins to exact versions. */
  readonly cliDevelopmentDependencies: Readonly<Record<string, unknown>>;
  readonly warnings: string[];
}): PlannedPlayIntegrity {
  const adapter = readJsonFile(
    path.join(input.gameRoot, 'node_modules/@mpgd/adapter-capacitor/package.json'),
  ) ?? {};
  const adapterExports = adapter.exports;
  if (typeof adapterExports !== 'object' || adapterExports === null
    || (adapterExports as Readonly<Record<string, unknown>>)['./integrity'] === undefined) {
    throw new Error(
      `--providers ${playIntegrityProviderId} needs the integrity provider of @mpgd/adapter-capacitor, `
        + `which the game's ${String(adapter.version)} does not have; upgrade the game's kit `
        + 'packages (mpgd kit upgrade) first.',
    );
  }
  const listed = input.existingShellDependencies?.[playIntegrityPlugin];
  if (listed !== undefined && (typeof listed !== 'string' || valid(listed) === null)) {
    throw new Error(
      `The shell lists ${playIntegrityPlugin} as ${String(listed)}; pin an exact version before rerunning.`,
    );
  }
  const installed = readJsonFile(
    path.join(input.gameRoot, 'node_modules', playIntegrityPlugin, 'package.json'),
  );
  const kitPackage = readJsonFile(
    fileURLToPath(new URL(`../../../${playIntegrityPluginDir}/package.json`, import.meta.url)),
  );
  const kit = kitPackage?.name === playIntegrityPlugin ? kitPackage : undefined;
  const published = input.cliDevelopmentDependencies[playIntegrityPlugin];
  const version = typeof listed === 'string'
    ? listed
    : typeof installed?.version === 'string'
      ? installed.version
      : typeof published === 'string' && valid(published) !== null
        ? published
        : kit?.version;
  if (typeof version !== 'string' || valid(version) === null || version.includes('+')) {
    throw new Error(
      `Provider ${playIntegrityProviderId} needs ${playIntegrityPlugin}, and this CLI does not know `
        + `which version to install; add it to the shell package at an exact version and rerun.`,
    );
  }
  // The plugin's own peers, from whichever copy describes the planned version.
  const described = [installed, kit].find((candidate) => candidate?.version === version);
  const peers = typeof described?.peerDependencies === 'object' && described.peerDependencies !== null
    ? described.peerDependencies as Readonly<Record<string, unknown>>
    : {};
  for (const [peer, range] of Object.entries(peers)) {
    const peerVersion = readJsonFile(
      path.join(input.gameRoot, 'node_modules', peer, 'package.json'),
    )?.version;
    if (typeof range === 'string' && validRange(range) !== null
      && typeof peerVersion === 'string' && valid(peerVersion) !== null
      && !satisfies(peerVersion, range, { includePrerelease: true })) {
      throw new Error(
        `Provider ${playIntegrityProviderId} (${playIntegrityPlugin}@${version}) needs ${peer} ${range}, `
          + `but the game has ${peerVersion}; upgrade the game's kit packages (mpgd kit upgrade) first.`,
      );
    }
  }
  const gatewayFile = path.join(input.gameRoot, androidGatewayFile);
  const gateway = existsSync(gatewayFile) && lstatSync(gatewayFile).isFile()
    ? readFileSync(gatewayFile, 'utf8')
    : undefined;
  if (gateway === undefined) {
    input.warnings.push(
      `${playIntegrityProviderId}: ${androidGatewayFile} is missing; where the game creates its `
        + `Android gateway, ${playIntegrityGatewayStep}.`,
    );
  } else if (!/\bcloudProjectNumber\b/u.test(gateway)) {
    input.warnings.push(
      `${playIntegrityProviderId}: ${androidGatewayFile} sets no cloudProjectNumber; `
        + `${playIntegrityGatewayStep}.`,
    );
  }
  return {
    shellPlugins: [{ packageName: playIntegrityPlugin, version }],
    manifestEntry: {
      packages: { [playIntegrityPlugin]: version },
      platforms: ['android'],
    },
  };
}

/** A warning for a shell that still lists the plugin although Play Integrity is not requested. */
export function playIntegrityRemovalWarning(
  existingShellDependencies: Readonly<Record<string, unknown>>,
): string | undefined {
  return existingShellDependencies[playIntegrityPlugin] === undefined
    ? undefined
    : `The shell still lists ${playIntegrityPlugin} although ${playIntegrityProviderId} is no longer `
      + 'requested; the initializer never removes a plugin, so remove it from the shell package and '
      + 'resync if the game stopped requesting integrity tokens.';
}
