import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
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
  /**
   * Names from every dependency section, plus the package each `npm:` alias
   * resolves to, since that is the package pnpm installs.
   */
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
const devvitCheckCommand = /^(?:pnpm (?:exec |--dir \S+ ))?mpgd kit devvit-check(?:\s|$)/;
// The script is read as plain commands joined by `&&`: a step may hold only
// word characters, spaces and `. / : @ = , + -`. Quotes, comments, newlines,
// `;`, `|`, `&`, substitutions and redirects are refused rather than
// interpreted, since each can end, skip or neutralize a command.
const plainStep = /^[\w ./:@=,+-]+$/;

/**
 * The checker is the first `&&` step: nothing before it can end the script
 * early, and nothing after it runs unless the check passed.
 */
function runsDevvitCheck(command: string): boolean {
  const steps = command.split('&&').map((step) => step.trim());
  return steps.every((step) => plainStep.test(step)) && devvitCheckCommand.test(steps[0] ?? '');
}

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
  if (!runsDevvitCheck(scripts['check:sdk'] ?? '')) {
    errors.push(
      `${manifest.file}: scripts.check:sdk must run "mpgd kit devvit-check" as its first step, `
        + 'for example "pnpm exec mpgd kit devvit-check --project .". Later steps join with '
        + '"&&"; quotes, comments and other shell syntax are not accepted, since they could '
        + 'let the script succeed without the check.',
    );
  }
  return errors;
}

// A command name at the start of a script or after white space or a shell
// separator; `tools/run-ttsx.mjs` and `@ttsc/...` do not match.
const runsTsx = /(?:^|[\s;&|(])tsx(?:\s|$)/;
const runsTtsx = /(?:^|[\s;&|(])ttsx(?:\s|$)/;

/** TypeScript runs through ttsx, and at the root through its pinned runner. */
function validateTypeScriptRunners(manifest: PackageManifest): string[] {
  const errors: string[] = [];
  for (const [name, command] of Object.entries(manifest.scripts ?? {})) {
    if (runsTsx.test(command)) {
      errors.push(`${manifest.file}: scripts.${name} runs tsx. Run TypeScript with ttsx.`);
    }
    if (manifest.file === 'package.json' && runsTtsx.test(command)) {
      errors.push(
        `${manifest.file}: scripts.${name} runs ttsx directly. Root scripts use `
          + '"node tools/run-ttsx.mjs", which resolves the TypeScript-Go binary the same way '
          + 'on every pnpm layout.',
      );
    }
  }
  return errors;
}

/**
 * Generated games keep lint, format and fix scripts that stay inert until
 * `mpgd game lint init` adds the plugin.
 */
export const generatedGameRoots: readonly string[] = [
  'examples/lite-starter',
  'packages/cli/templates',
];

/**
 * ttsc loads @ttsc/lint, which supplies the lint rules, `ttsc format` and
 * `ttsc fix`, only for a project whose own manifest declares it. Without it
 * these scripts pass code that `pnpm check` rejects and rewrite nothing.
 */
function validateLintScripts(manifest: PackageManifest, directory: string): string[] {
  if (
    manifest.dependencies.includes('@ttsc/lint')
    || generatedGameRoots.some((root) => directory === root || directory.startsWith(`${root}/`))
  ) {
    return [];
  }
  return ['lint', 'format', 'fix']
    .filter((name) => manifest.scripts?.[name] !== undefined)
    .map(
      (name) =>
        `${manifest.file}: scripts.${name} cannot apply a lint or format rule, because this `
          + 'package does not declare @ttsc/lint. Remove it: the root pnpm lint, pnpm format '
          + 'and pnpm fix cover the workspace.',
    );
}

export function validateManifestPolicy(manifests: readonly PackageManifest[]): string[] {
  const errors: string[] = [];
  const pureDirectories = new Set(purePackages.map((name) => `packages/${name}`));
  for (const manifest of manifests) {
    errors.push(...validateDevvitUploadScripts(manifest));
    errors.push(...validateTypeScriptRunners(manifest));
    const directory = manifest.file === 'package.json'
      ? ''
      : manifest.file.slice(0, -'/package.json'.length);
    errors.push(...validateLintScripts(manifest, directory));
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

/** `npm:eslint@9` and `npm:@eslint/js@9` name the package an alias installs. */
function aliasTarget(specification: unknown): string | undefined {
  if (typeof specification !== 'string' || !specification.startsWith('npm:')) {
    return undefined;
  }
  const target = specification.slice('npm:'.length);
  const versionAt = target.indexOf('@', 1);
  return versionAt === -1 ? target : target.slice(0, versionAt);
}

/** Reduces a parsed package.json to what the policy reads. */
export function parseManifest(file: string, parsed: unknown): PackageManifest {
  const names = new Set<string>();
  const scripts: Record<string, string> = {};
  if (typeof parsed === 'object' && parsed !== null) {
    const sections = parsed as Readonly<Record<string, unknown>>;
    for (const section of dependencySections) {
      const entries = sections[section];
      if (typeof entries === 'object' && entries !== null) {
        for (const [name, specification] of Object.entries(entries)) {
          names.add(name);
          const target = aliasTarget(specification);
          if (target !== undefined) {
            names.add(target);
          }
        }
      }
    }
    const entries = sections['scripts'];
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
    .filter((file) => file === 'package.json' || file.endsWith('/package.json'))
    // The index still lists a manifest that was deleted and not yet staged.
    .filter((file) => existsSync(resolve(root, file)));
  const errors = validateManifestPolicy(
    files.map((file) =>
      parseManifest(file, JSON.parse(readFileSync(resolve(root, file), 'utf8')) as unknown),
    ),
  );
  assert.deepEqual(errors, [], errors.join('\n'));
  console.info(`Manifest policy checked: ${files.length} package manifests.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  checkManifestPolicy(resolve(fileURLToPath(new URL('../../', import.meta.url))));
}
