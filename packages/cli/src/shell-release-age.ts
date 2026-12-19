import { existsSync, lstatSync, readFileSync, unlinkSync } from 'node:fs';
import path from 'node:path';

/**
 * Release-age exclusions for the Capacitor shell's standalone install.
 *
 * pnpm holds back a version younger than `minimumReleaseAge` (one day by
 * default) and checks an existing lockfile against the same window: an entry
 * inside it stops the install with `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION`.
 * A workspace names what it accepts sooner under `minimumReleaseAgeExclude`
 * in `pnpm-workspace.yaml`, and pnpm adds an entry there itself when a fresh
 * resolution has no older version to take
 * (https://pnpm.io/settings#minimumreleaseageexclude).
 *
 * The shell installs with `--ignore-workspace`, which reads no
 * `pnpm-workspace.yaml`. On the day of a kit release the shell pins `@mpgd`
 * versions that are hours old, so its lockfile fails that check although the
 * game's own install accepts the same versions. The initializer therefore
 * passes the `@mpgd` entries of the game's list to the shell install as
 * flags. Entries for any other package stay behind: for those the shell
 * keeps pnpm's default window.
 *
 * Recorded 2026-12-19 with pnpm 11.29.0 and 12.4.2, a shell lockfile naming
 * `@mpgd` versions published that day, and an empty pnpm cache (pnpm reuses
 * a lockfile verdict it reached earlier):
 *
 * - the lockfile fails with no exclusion, and with the entries in a
 *   `pnpm-workspace.yaml` inside the shell, which the flag keeps pnpm from
 *   reading;
 * - it passes with one `--config.minimum-release-age-exclude=<entry>` flag
 *   per entry, for a package name, an `@mpgd/*` pattern, and `name@version`
 *   given once per version;
 * - with no lockfile, pnpm resolves the new versions anyway and writes the
 *   entries it added to a new `pnpm-workspace.yaml` in the shell.
 */

const workspaceFileName = 'pnpm-workspace.yaml';
const excludeKey = /^(?:minimumReleaseAgeExclude|'minimumReleaseAgeExclude'|"minimumReleaseAgeExclude")[ \t]*:(.*)$/u;
const sequenceItem = /^[ \t]*-[ \t]+(.*)$/u;
/** A kit package name, or a pattern that stays inside the kit's scope. */
const kitPackage = /^@mpgd\/[a-z0-9*][a-z0-9._*-]*$/u;
const exactVersion = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u;

function readScalar(text: string): string | undefined {
  const value = text.trim();
  if (value.startsWith("'")) {
    const quoted = /^'((?:[^']|'')*)'[ \t]*(?:#.*)?$/u.exec(value);
    return quoted?.[1]?.replaceAll("''", "'");
  }
  if (value.startsWith('"')) {
    // An escape sequence is not decoded; no entry the caller keeps needs one.
    return /^"([^"\\]*)"[ \t]*(?:#.*)?$/u.exec(value)?.[1];
  }
  const plain = value.replace(/[ \t]+#.*$/u, '').trim();
  return plain === '' || plain.startsWith('#') ? undefined : plain;
}

/** What a `pnpm-workspace.yaml` lists under `minimumReleaseAgeExclude`. */
export type ReleaseAgeExcludeReading =
  /** The list, and how many of its items this reader could not read as a plain or quoted scalar. */
  | { readonly state: 'set'; readonly entries: readonly string[]; readonly unread: number }
  /** The file has no such key. */
  | { readonly state: 'unset' }
  /** The key is there in a form this reader does not follow (an alias, a tag, an unclosed list). */
  | { readonly state: 'unknown' };

/** Whether `#` at `index` starts a YAML comment: at the start of a line or after white space. */
function startsComment(text: string, index: number): boolean {
  return text[index] === '#' && (index === 0 || /\s/u.test(text[index - 1] ?? ''));
}

/**
 * The items of a flow sequence whose `[` is at `open`, which may run over
 * several lines. Commas and brackets inside a quoted scalar belong to it, and
 * a comment ends at its line. `undefined` for anything else: a nested
 * collection, an escape sequence, two items without a comma, no closing
 * bracket, or text after it.
 */
function readFlowSequence(text: string, open: number): readonly string[] | undefined {
  const entries: string[] = [];
  let itemAllowed = true;
  let index = open + 1;
  for (;;) {
    while (index < text.length && (/\s/u.test(text[index] ?? '') || startsComment(text, index))) {
      index = startsComment(text, index) ? lineEnd(text, index) : index + 1;
    }
    const character = text[index];
    if (character === undefined) {
      return undefined;
    }
    if (character === ']') {
      const rest = text.slice(index + 1, lineEnd(text, index));
      return /^[ \t\r]*(?:#.*)?$/u.test(rest) ? entries : undefined;
    }
    if (character === ',') {
      if (itemAllowed) {
        return undefined;
      }
      itemAllowed = true;
      index += 1;
      continue;
    }
    if (!itemAllowed) {
      return undefined;
    }
    let entry: string;
    if (character === "'") {
      const quoted = /'((?:[^'\n]|'')*)'/uy;
      quoted.lastIndex = index;
      const match = quoted.exec(text);
      if (match === null) {
        return undefined;
      }
      entry = (match[1] ?? '').replaceAll("''", "'");
      index += match[0].length;
    } else if (character === '"') {
      // An escape sequence is not decoded; no entry the caller keeps needs one.
      const quoted = /"([^"\\\n]*)"/uy;
      quoted.lastIndex = index;
      const match = quoted.exec(text);
      if (match === null) {
        return undefined;
      }
      entry = match[1] ?? '';
      index += match[0].length;
    } else {
      let end = index;
      while (end < text.length && !',]\n'.includes(text[end] ?? '') && !startsComment(text, end)) {
        end += 1;
      }
      entry = text.slice(index, end).trim();
      if (entry === '' || /[[\]{}"']|^[&*!|>%@`]|:(?:\s|$)/u.test(entry)) {
        return undefined;
      }
      index = end;
    }
    entries.push(entry);
    itemAllowed = false;
  }
}

function lineEnd(text: string, index: number): number {
  const end = text.indexOf('\n', index);
  return end === -1 ? text.length : end;
}

/**
 * The `minimumReleaseAgeExclude` list of a `pnpm-workspace.yaml`: the block
 * sequence pnpm writes, or a flow sequence that starts on the key's line. Any
 * other form is `unknown`, which carries nothing to the shell and is named
 * in the hint of a failed install.
 */
export function inspectMinimumReleaseAgeExclude(content: string): ReleaseAgeExcludeReading {
  const text = content.replace(/^\uFEFF/u, '');
  const lines = text.split(/\r?\n/u);
  const header = lines.findIndex((line) => excludeKey.test(line));
  if (header === -1) {
    return { state: 'unset' };
  }
  const inline = (excludeKey.exec(lines[header] ?? '')?.[1] ?? '').trim();
  if (inline !== '' && !inline.startsWith('#')) {
    if (!inline.startsWith('[')) {
      return { state: 'unknown' };
    }
    // The offset of the key's line in the text, then of the bracket in that line.
    let offset = 0;
    for (let line = 0; line < header; line += 1) {
      offset = text.indexOf('\n', offset) + 1;
    }
    const entries = readFlowSequence(text, text.indexOf('[', offset));
    return entries === undefined ? { state: 'unknown' } : { state: 'set', entries, unread: 0 };
  }
  const entries: string[] = [];
  let unread = 0;
  for (const line of lines.slice(header + 1)) {
    if (line.trim() === '' || /^[ \t]*#/u.test(line)) {
      continue;
    }
    const item = sequenceItem.exec(line);
    if (item === null) {
      break;
    }
    const entry = readScalar(item[1] ?? '');
    if (entry === undefined) {
      unread += 1;
    } else {
      entries.push(entry);
    }
  }
  return { state: 'set', entries, unread };
}

/** The entries `inspectMinimumReleaseAgeExclude` could read; none for a missing or unreadable list. */
export function readMinimumReleaseAgeExclude(content: string): readonly string[] {
  const reading = inspectMinimumReleaseAgeExclude(content);
  return reading.state === 'set' ? reading.entries : [];
}

/**
 * The entries that name only kit packages, one package or exact version each
 * (`name@1.0.0 || 1.0.1` becomes two entries, which pnpm reads the same way).
 * Each result is a single shell word: it is passed as a command-line flag,
 * also through `cmd.exe` on Windows.
 */
export function kitReleaseAgeExclusions(entries: readonly string[]): readonly string[] {
  const carried = new Set<string>();
  for (const entry of entries) {
    const text = entry.trim();
    const versionAt = text.indexOf('@', 1);
    const name = versionAt === -1 ? text : text.slice(0, versionAt);
    if (!kitPackage.test(name)) {
      continue;
    }
    if (versionAt === -1) {
      carried.add(name);
      continue;
    }
    const versions = text.slice(versionAt + 1).split('||').map((version) => version.trim());
    if (name.includes('*') || !versions.every((version) => exactVersion.test(version))) {
      continue;
    }
    for (const version of versions) {
      carried.add(`${name}@${version}`);
    }
  }
  return [...carried];
}

/** The `pnpm-workspace.yaml` pnpm applies to an install in `directory`: the nearest at or above it. */
export function findPnpmWorkspaceFile(directory: string): string | undefined {
  for (let current = path.resolve(directory); ; current = path.dirname(current)) {
    const candidate = path.join(current, workspaceFileName);
    if (existsSync(candidate)) {
      return candidate;
    }
    if (path.dirname(current) === current) {
      return undefined;
    }
  }
}

export interface ShellReleaseAgeExclusions {
  /** The workspace file that governs the game's own install, when there is one. */
  readonly workspaceFile: string | undefined;
  /** The `@mpgd` entries of its `minimumReleaseAgeExclude`. */
  readonly entries: readonly string[];
  /** The pnpm flags that apply those entries to an install that ignores the workspace. */
  readonly flags: readonly string[];
  /**
   * Whether the list, or some of its items, is written in a form this tool
   * does not read, so an entry the game declares may not have been carried.
   */
  readonly unread: boolean;
  /** Why the workspace file could not be read, when it could not; it then carries nothing. */
  readonly readFailure?: string;
}

/** Reads the kit exclusions the game's workspace declares, for its shell's standalone install. */
export function readShellReleaseAgeExclusions(gameRoot: string): ShellReleaseAgeExclusions {
  const workspaceFile = findPnpmWorkspaceFile(gameRoot);
  let entries: readonly string[] = [];
  let unread = false;
  let readFailure: string | undefined;
  if (workspaceFile !== undefined) {
    try {
      const reading = inspectMinimumReleaseAgeExclude(readFileSync(workspaceFile, 'utf8'));
      unread = reading.state === 'unknown' || (reading.state === 'set' && reading.unread > 0);
      entries = kitReleaseAgeExclusions(reading.state === 'set' ? reading.entries : []);
    } catch (error) {
      // An unreadable file carries nothing; the install then applies pnpm's default.
      readFailure = error instanceof Error ? error.message : String(error);
    }
  }
  return {
    workspaceFile,
    entries,
    flags: entries.map((entry) => `--config.minimum-release-age-exclude=${entry}`),
    unread,
    ...(readFailure === undefined ? {} : { readFailure }),
  };
}

/** What to add to a failed shell install's message: pnpm's own output names the packages. */
export function shellReleaseAgeFailureHint(exclusions: ShellReleaseAgeExclusions): string {
  const applied = exclusions.workspaceFile === undefined
    ? 'no pnpm-workspace.yaml governs this game, so none applied'
    : exclusions.readFailure !== undefined
      ? `${exclusions.workspaceFile} could not be read, so none applied`
      : `${exclusions.entries.length === 0
      ? `${exclusions.workspaceFile} lists none`
      : `${String(exclusions.entries.length)} from ${exclusions.workspaceFile} applied`}${
      exclusions.unread
        ? '; part of that list is written in a form this tool does not read, so write it as one '
          + 'quoted entry per line'
        : ''}`;
  return 'If pnpm reported ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION (or, for a version it would newly '
    + 'resolve, ERR_PNPM_NO_MATURE_MATCHING_VERSION), the shell needs a version published inside '
    + "pnpm's release-age window. The shell install ignores the workspace, so only the @mpgd "
    + `entries of minimumReleaseAgeExclude reach it (${applied}). For an @mpgd package `
    + 'pnpm named, add it to minimumReleaseAgeExclude in the pnpm-workspace.yaml that installs the '
    + 'game and rerun; for any other package, rerun once that version is older than the window.';
}

/** Whether the shell has a `pnpm-workspace.yaml` (of any file type) before its install. */
export function hasShellWorkspaceFile(shellDirectory: string): boolean {
  try {
    lstatSync(path.join(shellDirectory, workspaceFileName));
    return true;
  } catch {
    return false;
  }
}

/** Whether a workspace file holds a `minimumReleaseAgeExclude` list and nothing else. */
function holdsOnlyReleaseAgeExclude(content: string): boolean {
  const [key, ...rest] = content.replace(/^\uFEFF/u, '').split(/\r?\n/u)
    .filter((line) => line.trim() !== '' && !/^[ \t]*#/u.test(line));
  return key !== undefined && excludeKey.test(key) && rest.every((line) => sequenceItem.test(line));
}

/** What became of a `pnpm-workspace.yaml` that appeared in the shell during its install. */
export type WrittenShellWorkspaceFile =
  | { readonly kind: 'removed'; readonly recorded: readonly string[] }
  | { readonly kind: 'kept' };

/**
 * Removes the `pnpm-workspace.yaml` pnpm wrote into the shell during its
 * standalone install and returns the exclusions it recorded there. Call it
 * only when the shell had no such file before the install: the next shell
 * install would not read it, and an untracked workspace file inside the shell
 * is easy to commit by accident. A file that holds anything besides the
 * release-age list is kept and reported, since the initializer does not know
 * what wrote the rest. Returns `undefined` when there is no such regular file
 * or it cannot be read or removed; it never throws, so it cannot replace the
 * error of a failed install.
 */
export function removeWrittenShellWorkspaceFile(
  shellDirectory: string,
): WrittenShellWorkspaceFile | undefined {
  const file = path.join(shellDirectory, workspaceFileName);
  try {
    if (!lstatSync(file).isFile()) {
      return undefined;
    }
    const content = readFileSync(file, 'utf8');
    if (!holdsOnlyReleaseAgeExclude(content)) {
      return { kind: 'kept' };
    }
    unlinkSync(file);
    return { kind: 'removed', recorded: readMinimumReleaseAgeExclude(content) };
  } catch {
    return undefined;
  }
}

/** The notice for such a file: which versions pnpm took early, and what that means next. */
export function writtenShellWorkspaceFileNotice(
  shellPath: string,
  written: WrittenShellWorkspaceFile,
): string {
  const file = `${shellPath}/${workspaceFileName}`;
  if (written.kind === 'kept') {
    return `The shell install left ${file}, which holds more than pnpm's release-age list, so it `
      + 'was not removed. The shell install never reads that file; review it and delete it unless '
      + 'the game needs it.';
  }
  const listed = written.recorded.length === 0 ? '' : ` (${written.recorded.join(', ')})`;
  return `Removed ${file}, which pnpm wrote during the shell install to record versions newer `
    + `than its release-age window${listed}. The shell install never reads that file. Until those `
    + 'versions are old enough, another shell install from this lockfile can stop at '
    + 'ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION; list the @mpgd ones under minimumReleaseAgeExclude '
    + 'in the pnpm-workspace.yaml that installs the game.';
}
