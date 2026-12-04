import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// A change to a publishable package ships in its next release, so the pull
// request either adds a Sampo changeset for it or says why none is needed.
// Whether a change deserves a changeset is a judgment; this check only makes
// sure the judgment was made and written down.

export interface ChangedFile {
  /** Git status letter: A, M, D, ... */
  readonly status: string;
  readonly path: string;
}

export interface PublishablePackage {
  readonly name: string;
  readonly directory: string;
}

export interface AddedChangeset {
  readonly path: string;
  /** Package names from the frontmatter, without the `npm/` prefix. */
  readonly packages: readonly string[];
}

export interface ChangesetPolicyInput {
  readonly changedFiles: readonly ChangedFile[];
  readonly publishablePackages: readonly PublishablePackage[];
  readonly addedChangesets: readonly AddedChangeset[];
  /** The pull request description and the commit messages under review. */
  readonly statements: readonly string[];
}

export interface ChangesetPolicyResult {
  readonly ok: boolean;
  readonly summary: string;
  readonly affectedPackages: readonly string[];
}

const changesetPattern = /^\.sampo\/changesets\/[^/]+\.md$/;
const waiverPattern = /^[ \t>*-]*changeset:\s*(?:none|not needed)\b(.*)$/imu;

/** Files in a package that do not reach its published behavior. */
export function isReleaseRelevant(pathInPackage: string): boolean {
  const segments = pathInPackage.split('/');
  const file = segments.at(-1) ?? '';
  if (file === 'CHANGELOG.md' || /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file)) {
    return false;
  }
  if (segments[0] === 'test' || segments[0] === 'tests') {
    return false;
  }
  // Markdown inside a shipped template is copied into generated games.
  return !file.endsWith('.md') || segments.includes('templates');
}

/** Reads `npm/<name>: <level>` entries from a Sampo changeset's frontmatter. */
export function parseChangesetPackages(source: string): string[] {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/u.exec(source)?.[1] ?? '';
  const names: string[] = [];
  for (const line of frontmatter.split(/\r?\n/)) {
    const name = /^\s*["']?npm\/([^"':\s]+)["']?\s*:/u.exec(line)?.[1];
    if (name !== undefined) {
      names.push(name);
    }
  }
  return names;
}

/** The reason from a `Changeset: none — <reason>` line, if a statement has one. */
export function findChangesetWaiver(statements: readonly string[]): string | undefined {
  for (const statement of statements) {
    // Drop the separator after "none"; what is left must say something.
    const reason = waiverPattern
      .exec(statement)?.[1]
      ?.replace(/^[\s:,.()—–-]+/u, '')
      .trim();
    if (reason !== undefined && /[\p{L}\p{N}]/u.test(reason)) {
      return reason;
    }
  }
  return undefined;
}

export function evaluateChangesetPolicy(input: ChangesetPolicyInput): ChangesetPolicyResult {
  // Longest directory first, so a nested package owns its own files.
  const packages = [...input.publishablePackages].sort(
    (left, right) => right.directory.length - left.directory.length,
  );
  const affected = new Set<string>();
  for (const { path } of input.changedFiles) {
    const owner = packages.find((entry) => path.startsWith(`${entry.directory}/`));
    if (owner !== undefined && isReleaseRelevant(path.slice(owner.directory.length + 1))) {
      affected.add(owner.name);
    }
  }
  const affectedPackages = [...affected].sort();
  if (affectedPackages.length === 0) {
    return { ok: true, summary: 'No publishable package changed.', affectedPackages };
  }

  const consumed = input.changedFiles.some(
    ({ status, path }) => status === 'D' && changesetPattern.test(path),
  );
  if (consumed && input.addedChangesets.length === 0) {
    return {
      ok: true,
      summary: 'Release pull request: it consumes changesets instead of adding one.',
      affectedPackages,
    };
  }

  const named = new Set(input.addedChangesets.flatMap((changeset) => changeset.packages));
  const covered = affectedPackages.filter((name) => named.has(name));
  if (covered.length > 0) {
    return {
      ok: true,
      summary: `Changeset covers ${covered.join(', ')}.`,
      affectedPackages,
    };
  }

  const waiver = findChangesetWaiver(input.statements);
  if (waiver !== undefined) {
    return { ok: true, summary: `No changeset, as stated: ${waiver}`, affectedPackages };
  }

  const stray = input.addedChangesets.length > 0
    ? ` The added changeset names ${[...named].sort().join(', ') || 'no package'}, none of which changed.`
    : '';
  return {
    ok: false,
    summary:
      `Publishable packages changed without a changeset: ${affectedPackages.join(', ')}.${stray} `
      + 'Add one with `pnpm sampo:add` (it must name a changed package), or, if the change does '
      + 'not alter a published API, runtime behavior, package metadata or integration contract, '
      + 'write `Changeset: none — <reason>` on its own line in the pull request description or '
      + 'a commit message.',
    affectedPackages,
  };
}

function git(root: string, args: readonly string[]): string {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

function readChangedFiles(root: string, mergeBase: string): ChangedFile[] {
  // Compare the working tree, so the check gives the same answer before commit.
  const fields = git(root, ['diff', '--name-status', '--no-renames', '-z', mergeBase])
    .split('\0')
    .filter((field) => field !== '');
  const changed: ChangedFile[] = [];
  for (let index = 0; index + 1 < fields.length; index += 2) {
    changed.push({ status: String(fields[index]), path: String(fields[index + 1]) });
  }
  const untracked = git(root, ['ls-files', '-z', '--others', '--exclude-standard'])
    .split('\0')
    .filter((path) => path !== '');
  return [...changed, ...untracked.map((path) => ({ status: 'A', path }))];
}

function readPublishablePackages(root: string): PublishablePackage[] {
  const packages: PublishablePackage[] = [];
  for (const file of git(root, ['ls-files', '-z', '--', '*package.json']).split('\0')) {
    if (!file.endsWith('/package.json')) {
      continue;
    }
    const manifest: unknown = JSON.parse(readFileSync(resolve(root, file), 'utf8'));
    if (typeof manifest !== 'object' || manifest === null) {
      continue;
    }
    const { name, private: isPrivate } = manifest as { name?: unknown; private?: unknown };
    if (typeof name === 'string' && isPrivate !== true) {
      packages.push({ name, directory: file.slice(0, -'/package.json'.length) });
    }
  }
  return packages;
}

export function checkChangesetPolicy(
  root: string,
  env: Readonly<Record<string, string | undefined>>,
): ChangesetPolicyResult {
  const baseRef = env['CHANGESET_BASE_REF'] ?? 'origin/main';
  const mergeBase = git(root, ['merge-base', baseRef, 'HEAD']).trim();
  const changedFiles = readChangedFiles(root, mergeBase);
  const addedChangesets = changedFiles
    .filter(({ status, path }) => status !== 'D' && changesetPattern.test(path))
    .map(({ path }) => ({
      path,
      packages: parseChangesetPackages(readFileSync(resolve(root, path), 'utf8')),
    }));
  return evaluateChangesetPolicy({
    changedFiles,
    publishablePackages: readPublishablePackages(root),
    addedChangesets,
    statements: [
      env['CHANGESET_PR_BODY'] ?? '',
      git(root, ['log', '--format=%B', `${mergeBase}..HEAD`]),
    ],
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = checkChangesetPolicy(
    resolve(fileURLToPath(new URL('../../', import.meta.url))),
    process.env,
  );
  if (result.ok) {
    console.info(`Changeset policy: ${result.summary}`);
  } else {
    console.error(
      process.env['GITHUB_ACTIONS'] === 'true' ? `::error::${result.summary}` : result.summary,
    );
    process.exitCode = 1;
  }
}
