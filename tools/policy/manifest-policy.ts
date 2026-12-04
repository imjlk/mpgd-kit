import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { platformSdkHosts, platformSdks, purePackages } from '../../lint.source.config.js';

// pnpm links only declared dependencies, so an undeclared import fails to
// compile. Policing the manifests therefore covers the workspaces the root
// lint project does not reach (examples, apps, shipped templates), and it
// catches the dependency before any source imports it. Script rules live here
// too, since a package.json script is the only way a target is uploaded.

export interface PackageManifest {
  /** Repository-relative path of the package.json. */
  readonly file: string;
  /** Names from every dependency section. */
  readonly dependencies: readonly string[];
  readonly scripts?: Readonly<Record<string, string>>;
}

interface BannedDependency {
  readonly patterns: readonly string[];
  readonly reason: string;
}

/** Tools and frameworks no manifest in the repository may declare. */
export const bannedDependencies: readonly BannedDependency[] = [
  {
    patterns: ['tsx'],
    reason: 'Run TypeScript with ttsx (root scripts use node tools/run-ttsx.mjs).',
  },
  {
    patterns: [
      'eslint',
      'eslint-*',
      '@eslint/*',
      '@typescript-eslint/*',
      'typescript-eslint',
      'prettier',
      'prettier-*',
      '@prettier/*',
    ],
    reason: 'Lint and format TypeScript with @ttsc/lint (ttsc --noEmit, pnpm format).',
  },
  {
    patterns: ['react-native', 'react-native-*', '@react-native/*', '@react-native-community/*'],
    reason: 'The mobile baseline is Capacitor, not React Native.',
  },
  {
    patterns: ['cocos', 'cocos-*', 'cocos2d*', '@cocos/*'],
    reason: 'Games are built on Phaser, not Cocos Creator.',
  },
];

/** Everything a pure package may declare, in any dependency section. */
export const purePackageDependencies: readonly string[] = [
  'typia',
  '@mpgd/platform',
  ...purePackages.map((name) => `@mpgd/${name}`),
  // Compiler and test tools; none of them reaches the published runtime.
  'ttsc',
  'typescript',
  'vitest',
];

/**
 * Single-package game projects whose manifest also serves the target wrappers
 * under their own apps/target-* directories.
 */
export const gameProjectsDeclaringPlatformSdks: readonly string[] = [
  'examples/lite-starter',
  'packages/cli/templates/phaser-game',
];

function patternExpression(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  // Split on `**` first so its replacement is not rewritten as a single `*`.
  const expression = escaped
    .split('**')
    .map((part) => part.replaceAll('*', '[^/]*'))
    .join('.*');
  return new RegExp(`^${expression}$`);
}

function matchesAny(patterns: readonly string[], candidate: string): boolean {
  return patterns.some((pattern) => patternExpression(pattern).test(candidate));
}

/** Mirrors the lint boundary elements: a host pattern matches any path suffix. */
export function isPlatformSdkHost(directory: string): boolean {
  const segments = directory.split('/');
  return segments.some((_, index) =>
    matchesAny(platformSdkHosts, `${segments.slice(index).join('/')}/package.json`),
  );
}

const devvitUploadPattern = /\bdevvit (?:upload|publish)\b/;
const devvitCheckPrefix = 'pnpm run check:sdk && ';

/**
 * A Devvit upload must first prove its SDK and CLI pins are the current stable
 * release, so every script that uploads or publishes starts with the check.
 */
function validateDevvitUploadScripts(manifest: PackageManifest): string[] {
  const scripts = manifest.scripts ?? {};
  const uploads = Object.entries(scripts).filter(([, command]) =>
    devvitUploadPattern.test(command),
  );
  if (uploads.length === 0) {
    return [];
  }
  const errors = uploads
    .filter(([, command]) => !command.startsWith(devvitCheckPrefix))
    .map(
      ([name]) =>
        `${manifest.file}: scripts.${name} uploads to Devvit and must start with `
        + `"${devvitCheckPrefix.trim()}" so stale SDK or CLI pins stop the upload.`,
    );
  if (!/\bmpgd kit devvit-check\b/.test(scripts['check:sdk'] ?? '')) {
    errors.push(`${manifest.file}: scripts.check:sdk must run "mpgd kit devvit-check".`);
  }
  return errors;
}

export function validateManifestPolicy(manifests: readonly PackageManifest[]): string[] {
  const errors: string[] = [];
  const pureDirectories = new Set(purePackages.map((name) => `packages/${name}`));
  for (const manifest of manifests) {
    errors.push(...validateDevvitUploadScripts(manifest));
    const directory = manifest.file === 'package.json'
      ? ''
      : manifest.file.slice(0, -'/package.json'.length);
    for (const name of manifest.dependencies) {
      const banned = bannedDependencies.find((entry) => matchesAny(entry.patterns, name));
      if (banned !== undefined) {
        errors.push(`${manifest.file}: "${name}" is not allowed. ${banned.reason}`);
      }
      if (pureDirectories.has(directory) && !purePackageDependencies.includes(name)) {
        errors.push(
          `${manifest.file}: "${name}" is not allowed in a pure package. `
            + 'It stays independent of Phaser, DOM, network calls and platform SDKs; '
            + `it may declare only ${purePackageDependencies.join(', ')}.`,
        );
      }
      if (
        matchesAny(platformSdks, name)
        && !isPlatformSdkHost(directory)
        && !gameProjectsDeclaringPlatformSdks.includes(directory)
      ) {
        errors.push(
          `${manifest.file}: platform SDK "${name}" may be declared only under `
            + `${platformSdkHosts.join(', ')}. Reach the platform through PlatformGateway `
            + 'and keep the SDK call in an adapter.',
        );
      }
    }
  }
  return errors;
}

const dependencySections = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
] as const;

function readManifest(root: string, file: string): PackageManifest {
  const parsed: unknown = JSON.parse(readFileSync(resolve(root, file), 'utf8'));
  const names = new Set<string>();
  if (typeof parsed === 'object' && parsed !== null) {
    const sections = parsed as Readonly<Record<string, unknown>>;
    for (const section of dependencySections) {
      const entries = sections[section];
      if (typeof entries === 'object' && entries !== null) {
        for (const name of Object.keys(entries)) {
          names.add(name);
        }
      }
    }
  }
  const scripts: Record<string, string> = {};
  if (typeof parsed === 'object' && parsed !== null) {
    const entries = (parsed as Readonly<Record<string, unknown>>)['scripts'];
    if (typeof entries === 'object' && entries !== null) {
      for (const [name, command] of Object.entries(entries)) {
        if (typeof command === 'string') {
          scripts[name] = command;
        }
      }
    }
  }
  return { file, dependencies: [...names].sort(), scripts };
}

export function checkManifestPolicy(root: string): void {
  const files = execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '*package.json'],
    { cwd: root, encoding: 'utf8' },
  )
    .split('\0')
    .filter((file) => file === 'package.json' || file.endsWith('/package.json'));
  const errors = validateManifestPolicy(files.map((file) => readManifest(root, file)));
  assert.deepEqual(errors, [], errors.join('\n'));
  console.info(`Manifest policy checked: ${files.length} package manifests.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  checkManifestPolicy(resolve(fileURLToPath(new URL('../../', import.meta.url))));
}
