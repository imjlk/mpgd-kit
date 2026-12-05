import { existsSync, lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { gameLintConfigFile } from './game-lint-starter.js';
import { findPlatformSdkImports } from './platform-sdk-imports.js';

export interface KitUpgradeGameAdvisory {
  readonly kind: 'sdk-import' | 'lint-version' | 'lint-config' | 'lint-optional' | 'agent-text';
  /** Game-relative file the advisory is about, when it is about one file. */
  readonly file?: string;
  readonly message: string;
}

const maximumSdkImportAdvisories = 20;

/**
 * Statements earlier templates shipped in a game's agent instructions that do
 * not hold in a generated game. `unlessLint` marks one that becomes true once
 * the game declares `@ttsc/lint`.
 */
const staleAgentStatements: readonly {
  readonly pattern: RegExp;
  readonly reason: string;
  readonly unlessLint?: true;
}[] = [
  {
    pattern: /side effects inside debug calls/u,
    reason: 'it warns about a strip pass, and a generated game runs none',
  },
  {
    pattern: /pure game packages free of/u,
    reason: 'it describes pure packages, and a generated game has none',
  },
  {
    pattern: /`ttsc`,? and `@ttsc\/lint`; do not add/u,
    reason: 'it says to lint with @ttsc/lint, which this game does not declare',
    unlessLint: true,
  },
];
const agentInstructionFiles = ['AGENTS.md', '.agents/skills/use-mpgd-kit/SKILL.md'];

/**
 * Read-only hints about what the current CLI checks or offers that an existing
 * game may not be ready for. They never block an upgrade or edit a file.
 */
export function inspectKitUpgradeGameReadiness(
  gameRoot: string,
): readonly KitUpgradeGameAdvisory[] {
  const advisories: KitUpgradeGameAdvisory[] = [];

  const sdkImports = findPlatformSdkImports(gameRoot);
  for (const entry of sdkImports.slice(0, maximumSdkImportAdvisories)) {
    advisories.push({
      kind: 'sdk-import',
      file: entry.file,
      message: `${entry.file}:${entry.line} imports "${entry.specifier}". "mpgd game accept" `
        + 'fails on a platform SDK import under src: move the call behind PlatformGateway, or '
        + 'pass --skip-sdk-imports if the import is intended.',
    });
  }
  if (sdkImports.length > maximumSdkImportAdvisories) {
    advisories.push({
      kind: 'sdk-import',
      message: `${sdkImports.length - maximumSdkImportAdvisories} more platform SDK imports `
        + 'under src are not listed.',
    });
  }

  const manifest = readGameJson(gameRoot, 'package.json');
  const declared = (name: string): string | undefined => {
    for (const section of ['devDependencies', 'dependencies']) {
      const version = asRecord(manifest[section])[name];
      if (typeof version === 'string') {
        return version;
      }
    }
    return undefined;
  };
  const ttscVersion = declared('ttsc');
  const lintVersion = declared('@ttsc/lint');
  if (lintVersion !== undefined) {
    if (ttscVersion !== undefined && lintVersion !== ttscVersion) {
      advisories.push({
        kind: 'lint-version',
        file: 'package.json',
        message: `@ttsc/lint ${lintVersion} differs from ttsc ${ttscVersion}. A ttsc plugin uses `
          + 'the compiler\'s version; "mpgd kit migrate-tools" aligns an older @ttsc package.',
      });
    }
    if (!isRegularFile(path.join(gameRoot, gameLintConfigFile))) {
      advisories.push({
        kind: 'lint-config',
        file: gameLintConfigFile,
        message: `@ttsc/lint is declared but ${gameLintConfigFile} is missing, so no lint rule `
          + 'runs. "mpgd game lint init <game>" writes a starter config.',
      });
    }
  } else if (
    ttscVersion !== undefined
    && ['lint', 'format', 'fix'].some((name) =>
      /\bttsc\b/u.test(String(asRecord(manifest['scripts'])[name] ?? '')))
  ) {
    advisories.push({
      kind: 'lint-optional',
      file: 'package.json',
      message: 'The lint, format and fix scripts apply no rules, because the game does not '
        + 'declare @ttsc/lint. Optional: "mpgd game lint init <game>" turns it on; the first '
        + 'run builds the lint plugin from Go source.',
    });
  }

  for (const file of agentInstructionFiles) {
    const absolute = path.join(gameRoot, file);
    if (!isRegularFile(absolute)) {
      continue;
    }
    const text = readFileSync(absolute, 'utf8');
    const reasons = staleAgentStatements
      .filter((statement) => !(statement.unlessLint === true && lintVersion !== undefined))
      .filter((statement) => statement.pattern.test(text))
      .map((statement) => statement.reason);
    if (reasons.length > 0) {
      advisories.push({
        kind: 'agent-text',
        file,
        message: `${file} has ${reasons.length === 1 ? 'a statement' : 'statements'} from an `
          + `earlier template that ${reasons.length === 1 ? 'does' : 'do'} not hold here: `
          + `${reasons.join('; ')}. Compare it with ${file} under templates/phaser-game (or `
          + 'templates/lite-overlay for a lite game) in the installed @mpgd/cli.',
      });
    }
  }

  return advisories;
}

function isRegularFile(file: string): boolean {
  // lstat: a link is not followed, so a file outside the game is not read.
  return existsSync(file) && lstatSync(file).isFile();
}

function readGameJson(gameRoot: string, file: string): Record<string, unknown> {
  const absolute = path.join(gameRoot, file);
  if (!isRegularFile(absolute)) {
    return {};
  }
  try {
    return asRecord(JSON.parse(readFileSync(absolute, 'utf8')) as unknown);
  } catch {
    return {};
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}
