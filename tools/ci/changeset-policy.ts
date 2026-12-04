import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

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
  /** Changed package.json paths that pass {@link isReleaseManifestEdit}. */
  readonly releaseManifests: readonly string[];
  /** The pull request description and the commit messages under review. */
  readonly statements: readonly string[];
}

export interface ChangesetPolicyResult {
  readonly ok: boolean;
  readonly summary: string;
  readonly affectedPackages: readonly string[];
}

const changesetPattern = /^\.sampo\/changesets\/[^/]+\.md$/;
const waiverPattern = /^[ \t>*-]*changeset:\s*(?:none|not needed)\b(.*)$/gimu;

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
    // A bare "Changeset: none" may precede the line that gives the reason.
    for (const match of statement.matchAll(waiverPattern)) {
      // Drop the separator after "none"; what is left must say something.
      const reason = (match[1] ?? '').replace(/^[\s:,.()—–-]+/u, '').trim();
      if (/[\p{L}\p{N}]/u.test(reason)) {
        return reason;
      }
    }
  }
  return undefined;
}

export function evaluateChangesetPolicy(input: ChangesetPolicyInput): ChangesetPolicyResult {
  // Longest directory first, so a nested package owns its own files.
  const packages = [...input.publishablePackages].sort(
    (left, right) => right.directory.length - left.directory.length,
  );
  // Release-relevant paths per package.
  const affected = new Map<string, string[]>();
  for (const { path } of input.changedFiles) {
    const owner = packages.find((entry) => path.startsWith(`${entry.directory}/`));
    if (owner === undefined) {
      continue;
    }
    const pathInPackage = path.slice(owner.directory.length + 1);
    if (isReleaseRelevant(pathInPackage)) {
      affected.set(owner.name, [...(affected.get(owner.name) ?? []), path]);
    }
  }
  const affectedPackages = [...affected.keys()].sort();
  if (affectedPackages.length === 0) {
    return { ok: true, summary: 'No publishable package changed.', affectedPackages };
  }

  // A Sampo release deletes the changesets it consumed and, in each package,
  // rewrites only the changelog and the versions in package.json. Deleting a
  // changeset next to any other package change is an ordinary pull request.
  const consumed = input.changedFiles.some(
    ({ status, path }) => status === 'D' && changesetPattern.test(path),
  );
  const releaseManifests = new Set(input.releaseManifests);
  const versionsOnly = [...affected.values()].every((paths) =>
    paths.every((path) => releaseManifests.has(path)),
  );
  if (consumed && versionsOnly && input.addedChangesets.length === 0) {
    return {
      ok: true,
      summary: 'Release pull request: it consumes changesets instead of adding one.',
      affectedPackages,
    };
  }

  // Packages release independently, so each changed one needs its own entry.
  const named = new Set(input.addedChangesets.flatMap((changeset) => changeset.packages));
  const covered = affectedPackages.filter((name) => named.has(name));
  const uncovered = affectedPackages.filter((name) => !named.has(name));
  if (uncovered.length === 0) {
    return {
      ok: true,
      summary: `Changeset covers ${covered.join(', ')}.`,
      affectedPackages,
    };
  }

  const waiver = findChangesetWaiver(input.statements);
  if (waiver !== undefined) {
    const summary = covered.length > 0
      ? `Changeset covers ${covered.join(', ')}; none for ${uncovered.join(', ')}, as stated: ${waiver}`
      : `No changeset, as stated: ${waiver}`;
    return { ok: true, summary, affectedPackages };
  }

  const stray = covered.length === 0 && input.addedChangesets.length > 0
    ? ` The added changeset names ${[...named].sort().join(', ') || 'no package'}, none of which changed.`
    : '';
  return {
    ok: false,
    summary:
      `Publishable packages changed without a changeset: ${uncovered.join(', ')}.${stray} `
      + 'Add one with `pnpm sampo:add` (it must name each changed package), or, if the change '
      + 'does not alter a published API, runtime behavior, package metadata or integration '
      + 'contract, write `Changeset: none — <reason>` on its own line in the pull request '
      + 'description or a commit message.',
    affectedPackages,
  };
}

const dependencySections = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
] as const;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Whether a package.json changed only the way a release writes it: a new
 * version of its own, and with it the ranges of the workspace packages it
 * already depends on. A range change without a version change is an edit.
 */
export function isReleaseManifestEdit(
  before: unknown,
  after: unknown,
  workspacePackages: ReadonlySet<string>,
): boolean {
  const withoutVersions = (manifest: unknown): unknown => {
    if (!isRecord(manifest)) {
      return manifest;
    }
    return Object.fromEntries(
      Object.entries(manifest)
        .filter(([field]) => field !== 'version')
        .map(([field, value]) => {
          const isSection = dependencySections.some((section) => section === field);
          if (!isSection || !isRecord(value)) {
            return [field, value];
          }
          const ranges = Object.entries(value).map(([name, range]) => [
            name,
            workspacePackages.has(name) ? '' : range,
          ]);
          return [field, Object.fromEntries(ranges)];
        }),
    );
  };
  if (!isRecord(before) || !isRecord(after)) {
    return false;
  }
  const released =
    typeof before['version'] === 'string'
    && typeof after['version'] === 'string'
    && before['version'] !== after['version'];
  return released && isDeepStrictEqual(withoutVersions(before), withoutVersions(after));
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
  // Untracked manifests count, so a new package is seen before its first commit.
  const listed = git(root, [
    'ls-files',
    '-z',
    '--cached',
    '--others',
    '--exclude-standard',
    '--',
    '*package.json',
  ]);
  for (const file of listed.split('\0')) {
    // The index still lists a manifest that was deleted and not yet staged.
    if (!file.endsWith('/package.json') || !existsSync(resolve(root, file))) {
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
  const publishablePackages = readPublishablePackages(root);
  const workspacePackages = new Set(publishablePackages.map(({ name }) => name));
  const manifests = new Set(
    publishablePackages.map(({ directory }) => `${directory}/package.json`),
  );
  const releaseManifests = changedFiles
    .filter(({ status, path }) => status === 'M' && manifests.has(path))
    .filter(({ path }) =>
      isReleaseManifestEdit(
        JSON.parse(git(root, ['show', `${mergeBase}:${path}`])) as unknown,
        JSON.parse(readFileSync(resolve(root, path), 'utf8')) as unknown,
        workspacePackages,
      ),
    )
    .map(({ path }) => path);
  return evaluateChangesetPolicy({
    changedFiles,
    publishablePackages,
    addedChangesets,
    releaseManifests,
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
