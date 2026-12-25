import { existsSync, lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';

/** The dependency fields of a package and of a lockfile importer. */
const dependencyFields = ['dependencies', 'devDependencies', 'optionalDependencies'] as const;
export type ShellDependencyField = typeof dependencyFields[number];

/** A dependency as the shell package lists it or the lockfile records it. */
export interface ShellLockfileDependency {
  readonly field: ShellDependencyField;
  readonly specifier: string;
}

/** One dependency whose lockfile entry does not match the shell package. */
export interface ShellLockfileDrift {
  readonly name: string;
  /** As the shell package lists it; `undefined` when it does not. */
  readonly listed: ShellLockfileDependency | undefined;
  /** As the lockfile records it; `undefined` when it does not. */
  readonly locked: ShellLockfileDependency | undefined;
}

/**
 * A YAML scalar as pnpm writes one in a lockfile: plain, single-quoted
 * (`''` is a quote) or double-quoted (JSON escapes). `undefined` for any other
 * form, which this reader does not take apart.
 */
function readScalar(raw: string): string | undefined {
  const value = raw.trim();
  if (value.startsWith("'")) {
    return value.length >= 2 && value.endsWith("'")
      ? value.slice(1, -1).replaceAll("''", "'")
      : undefined;
  }
  if (value.startsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(value);
      return typeof parsed === 'string' ? parsed : undefined;
    } catch {
      return undefined;
    }
  }
  return value === '' || /^[[{|>&*!%@`]/u.test(value) ? undefined : value;
}

/**
 * The root importer's specifiers in a pnpm 9 lockfile (`importers: .:`), by
 * field and name. A minimal line reader for the layout pnpm writes, so the CLI
 * needs no YAML parser: `undefined` when the file is laid out otherwise (an
 * older lockfile without importers, or a form this reader does not take
 * apart), and nothing is compared then.
 */
export function readLockfileRootSpecifiers(
  content: string,
): ReadonlyMap<string, ShellLockfileDependency> | undefined {
  const lines = content.replace(/\r\n/gu, '\n').split('\n');
  const importers = lines.indexOf('importers:');
  if (importers < 0) {
    return undefined;
  }
  let index = importers + 1;
  while (index < lines.length && (lines[index] ?? '').trim() === '') {
    index += 1;
  }
  if (!/^ {2}(?:\.|'\.'|"\."):\s*(?:\{\})?$/u.test(lines[index] ?? '')) {
    return undefined;
  }
  if ((lines[index] ?? '').trimEnd().endsWith('{}')) {
    return new Map();
  }
  const specifiers = new Map<string, ShellLockfileDependency>();
  let field: ShellDependencyField | undefined;
  let name: string | undefined;
  for (index += 1; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    if (line.trim() === '') {
      continue;
    }
    const indent = line.length - line.trimStart().length;
    if (indent <= 2) {
      break;
    }
    if (indent === 4) {
      const key = /^ {4}([A-Za-z]+):\s*(?:\{\})?$/u.exec(line)?.[1];
      field = dependencyFields.find((candidate) => candidate === key);
      name = undefined;
      continue;
    }
    if (field === undefined) {
      continue;
    }
    if (indent === 6) {
      const key = /^ {6}(.+):$/u.exec(line)?.[1];
      name = key === undefined ? undefined : readScalar(key);
      if (name === undefined) {
        return undefined;
      }
      continue;
    }
    const specifier = /^ {8}specifier:(.*)$/u.exec(line)?.[1];
    if (indent === 8 && name !== undefined && specifier !== undefined) {
      const value = readScalar(specifier);
      if (value === undefined) {
        return undefined;
      }
      specifiers.set(name, { field, specifier: value });
    }
  }
  return specifiers;
}

/** Whether `value` is an object with at least one entry. */
function hasEntries(value: unknown): boolean {
  return typeof value === 'object' && value !== null && Object.keys(value).length > 0;
}

/**
 * Where the shell's own `pnpm-lock.yaml` differs from its `package.json`: a
 * dependency listed in one and not the other, under another field, or with
 * another specifier. pnpm refuses such a lockfile with `--frozen-lockfile`,
 * and the shell's standalone install (`--no-frozen-lockfile`) rewrites it.
 *
 * `undefined` when there is nothing to compare: no lockfile, no readable
 * package, or a lockfile laid out in a form {@link readLockfileRootSpecifiers}
 * does not read. Also `undefined` for a package pnpm records differently from
 * its plain fields, since a false report sends the game to reinstall for
 * nothing: a name in two dependency fields (pnpm merges them by precedence),
 * peer dependencies of the shell's own (which pnpm may install and record),
 * and overrides or resolutions.
 */
export function readShellLockfileDrift(
  shellDirectory: string,
): readonly ShellLockfileDrift[] | undefined {
  const lockfile = path.join(shellDirectory, 'pnpm-lock.yaml');
  const manifest = path.join(shellDirectory, 'package.json');
  if (!existsSync(lockfile) || !lstatSync(lockfile).isFile()
    || !existsSync(manifest) || !lstatSync(manifest).isFile()) {
    return undefined;
  }
  let locked: ReturnType<typeof readLockfileRootSpecifiers>;
  let parsed: unknown;
  try {
    locked = readLockfileRootSpecifiers(readFileSync(lockfile, 'utf8'));
    parsed = JSON.parse(readFileSync(manifest, 'utf8'));
  } catch {
    return undefined;
  }
  if (
    locked === undefined ||
    typeof parsed !== 'object' ||
    parsed === null ||
    Array.isArray(parsed)
  ) {
    return undefined;
  }
  const shellPackage = parsed as Readonly<Record<string, unknown>>;
  const pnpmSettings = shellPackage.pnpm;
  if (hasEntries(shellPackage.peerDependencies) || hasEntries(shellPackage.overrides)
    || hasEntries(shellPackage.resolutions)
    || (typeof pnpmSettings === 'object' && pnpmSettings !== null
      && hasEntries((pnpmSettings as Readonly<Record<string, unknown>>).overrides))) {
    return undefined;
  }
  const listed = new Map<string, ShellLockfileDependency>();
  for (const field of dependencyFields) {
    const dependencies = shellPackage[field];
    if (typeof dependencies !== 'object' || dependencies === null || Array.isArray(dependencies)) {
      continue;
    }
    for (const [name, specifier] of Object.entries(dependencies)) {
      if (listed.has(name) || typeof specifier !== 'string') {
        return undefined;
      }
      listed.set(name, { field, specifier });
    }
  }
  const drift: ShellLockfileDrift[] = [];
  const names = [...new Set([...listed.keys(), ...locked.keys()])].sort();
  for (const name of names) {
    const own = listed.get(name);
    const recorded = locked.get(name);
    if (own?.field !== recorded?.field || own?.specifier !== recorded?.specifier) {
      drift.push({ name, listed: own, locked: recorded });
    }
  }
  return drift;
}
