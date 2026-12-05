import { existsSync, lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { platformSdkPackages } from './platform-sdk-imports.js';

export const gameLintConfigFile = 'lint.config.ts';
const lintPackage = '@ttsc/lint';

export interface GameLintSetupResult {
  readonly gameRoot: string;
  /** The `@ttsc/lint` version the game's package.json declares after setup. */
  readonly lintVersion: string;
  readonly addedDependency: boolean;
  readonly wroteConfig: boolean;
}

/**
 * The lint and format configuration a generated game starts from. Both game
 * templates pass these rules as generated. Formatting has no severity, so
 * `pnpm check` does not report it and `pnpm format` applies it.
 */
export function renderGameLintConfig(): string {
  return `import type { ITtscLintConfig } from '@ttsc/lint';

// Platform and ad SDK packages. Game code reaches a platform through
// PlatformGateway; SDK imports stay in adapters and in the target wrappers
// under apps/target-*, which have their own TypeScript projects.
const platformSdks = [
${platformSdkPackages.map((name) => `  '${name}',`).join('\n')}
];

export default {
  // \`files\` keeps dependencies that resolve outside this directory out of scope.
  files: ['**/*'],
  ignores: ['**/node_modules/**', 'dist/**', 'artifacts/**'],
  format: {
    printWidth: 100,
    singleQuote: true,
    trailingComma: 'all',
    semi: true,
  },
  rules: {
    'no-var': 'error',
    eqeqeq: 'error',
    'no-debugger': 'error',
    'typescript/no-floating-promises': 'error',
    'boundaries/dependencies': [
      'error',
      {
        default: 'allow',
        checkAllOrigins: true,
        elements: [{ type: 'game', pattern: 'src/**' }],
        policies: [
          {
            from: { type: 'game' },
            disallow: { to: { origin: 'external', source: platformSdks } },
            message:
              'Platform SDK import of "{{dependency.source}}" in game code. Reach the platform '
              + 'through PlatformGateway from @mpgd/platform; SDK imports stay in adapters and '
              + 'in the target wrappers under apps/target-*.',
          },
        ],
      },
    ],
  },
} satisfies ITtscLintConfig;
`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertOwnedFile(file: string): void {
  // lstat reads the link itself, so a link whose target is missing is seen too:
  // writing through it would create a file outside the game.
  const stats = lstatSync(file, { throwIfNoEntry: false });
  if (stats !== undefined && !stats.isFile()) {
    throw new Error(`Expected a regular file, not a link or a directory: ${file}`);
  }
}

/**
 * Turns on `@ttsc/lint` in a generated game: declares the package at the game's
 * `ttsc` version and writes a starter `lint.config.ts`. An existing declaration
 * or config file is kept as it is, so running it again changes nothing.
 */
export function setUpGameLint(gameDirectory: string): GameLintSetupResult {
  const gameRoot = realpathSync(path.resolve(gameDirectory));
  const manifestFile = path.join(gameRoot, 'package.json');
  const configFile = path.join(gameRoot, gameLintConfigFile);

  if (!existsSync(manifestFile)) {
    throw new Error(`Missing game package.json: ${manifestFile}`);
  }
  assertOwnedFile(manifestFile);
  assertOwnedFile(configFile);

  const manifest: unknown = JSON.parse(readFileSync(manifestFile, 'utf8'));
  if (!isRecord(manifest)) {
    throw new Error(`${manifestFile} must be a JSON object.`);
  }
  const sections = ['devDependencies', 'dependencies'].map((section) => {
    const value = manifest[section];
    return isRecord(value) ? value : {};
  });
  const declared = (name: string): string | undefined => {
    const version = sections.map((section) => section[name]).find((value) => value !== undefined);
    return typeof version === 'string' ? version : undefined;
  };

  const ttscVersion = declared('ttsc');
  if (ttscVersion === undefined) {
    throw new Error(
      `${manifestFile} does not declare "ttsc". ${lintPackage} is a ttsc plugin and must use `
        + 'the same version; add ttsc first.',
    );
  }

  const existingLintVersion = declared(lintPackage);
  if (existingLintVersion === undefined) {
    const devDependencies = isRecord(manifest['devDependencies'])
      ? manifest['devDependencies']
      : {};
    // Keep the existing order and put the new entry where a sorted list has it.
    const entries = Object.entries(devDependencies);
    const position = entries.findIndex(([name]) => name > lintPackage);
    entries.splice(position === -1 ? entries.length : position, 0, [lintPackage, ttscVersion]);
    manifest['devDependencies'] = Object.fromEntries(entries);
    writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
  }

  const wroteConfig = !existsSync(configFile);
  if (wroteConfig) {
    writeFileSync(configFile, renderGameLintConfig());
  }

  return {
    gameRoot,
    lintVersion: existingLintVersion ?? ttscVersion,
    addedDependency: existingLintVersion === undefined,
    wroteConfig,
  };
}
