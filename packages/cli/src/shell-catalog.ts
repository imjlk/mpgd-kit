import { lstatSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import {
  readWorkspaceYaml,
  workspaceSetting,
  type WorkspaceYamlNode,
} from './pnpm-workspace-manifest.js';
import { readMinimumReleaseAgeExclude } from './shell-release-age.js';

/**
 * The catalogs the Capacitor shell's own install needs.
 *
 * A dependency written `catalog:` or `catalog:<name>` takes its version from
 * a catalog of the `pnpm-workspace.yaml` that installs the project
 * (https://pnpm.io/catalogs). The shell is installed on its own, and pnpm
 * reads catalogs from a workspace file and from nowhere else: no setting,
 * flag or environment variable defines one, and `--ignore-workspace` reads
 * no workspace file at all. Such a dependency then stops the shell install
 * with `ERR_PNPM_CATALOG_ENTRY_NOT_FOUND_FOR_SPEC`.
 *
 * The CLI therefore resolves the shell's catalog dependencies itself, from
 * the workspace file that installs the game, and reports any it cannot
 * resolve before anything is written or installed. For the install it writes
 * the entries the shell uses, and nothing else, into a `pnpm-workspace.yaml`
 * of the shell's own, installs without `--ignore-workspace` so pnpm reads
 * that file as the root of a workspace of one, and removes the file when the
 * install ends. The file is created only where none exists and starts with a
 * line that marks it as the CLI's; a file the shell already has is never
 * written over, and only a file with that line is removed.
 *
 * Recorded 2026-12-20 with pnpm 11.29.0 and 12.4.2, a game workspace with a
 * default and a named catalog, and a shell inside it (a workspace member or
 * not) that names both:
 *
 * - `--ignore-workspace` fails with ERR_PNPM_CATALOG_ENTRY_NOT_FOUND_FOR_SPEC;
 * - with the entries in a `pnpm-workspace.yaml` of the shell and no
 *   `--ignore-workspace`, the shell installs into its own `node_modules` and
 *   lockfile, which records the `catalog:` specifiers and the catalogs;
 * - pnpm rewrites that file in place of the original (a new inode) when it
 *   records versions newer than its release-age window there, and keeps its
 *   leading comment lines;
 * - after the file is removed, `pnpm --dir <shell> cap ...` runs the shell's
 *   own install.
 */

const workspaceFileName = 'pnpm-workspace.yaml';
const catalogProtocol = 'catalog:';
const dependencyFields = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
] as const;
/** The first line of the file the CLI writes for the shell install; it marks the file as the CLI's. */
export const shellCatalogFileMarker = "# mpgd: temporary workspace file for this shell's own pnpm install; "
  + 'mpgd removes it when the install ends.';
/** The top-level keys that file holds, and the one pnpm may add to it. */
const shellCatalogFileKeys = new Set(['catalog', 'catalogs', 'minimumReleaseAgeExclude']);

/** The catalog a specifier names (`default` for `catalog:`), as pnpm reads it; `undefined` for any other specifier. */
export function catalogNameOf(specifier: string): string | undefined {
  if (!specifier.startsWith(catalogProtocol)) {
    return undefined;
  }
  const name = specifier.slice(catalogProtocol.length).trim();
  return name === '' ? 'default' : name;
}

/** A dependency of the shell written with the catalog protocol. */
export interface CatalogReference {
  /** The package.json field that declares it. */
  readonly field: (typeof dependencyFields)[number];
  readonly name: string;
  /** As written, such as `catalog:` or `catalog:tools`. */
  readonly specifier: string;
  /** The catalog it names. */
  readonly catalog: string;
}

/** The dependencies of a package manifest that name a catalog. */
export function catalogReferences(manifest: unknown): readonly CatalogReference[] {
  if (!isRecord(manifest)) {
    return [];
  }
  return dependencyFields.flatMap((field) => {
    const dependencies = manifest[field];
    if (!isRecord(dependencies)) {
      return [];
    }
    return Object.entries(dependencies).flatMap(([name, specifier]) => {
      const catalog = typeof specifier === 'string' ? catalogNameOf(specifier) : undefined;
      return catalog === undefined || typeof specifier !== 'string'
        ? []
        : [{ field, name, specifier, catalog }];
    });
  });
}

type CatalogReading =
  | { readonly state: 'set'; readonly entries: ReadonlyMap<string, WorkspaceYamlNode> }
  | { readonly state: 'unknown'; readonly reason: string };

/** The catalogs a workspace file defines, read by structure. */
export interface WorkspaceCatalogs {
  /** Each catalog by name (`default` for `catalog`), or why it cannot be read. */
  readonly catalogs: ReadonlyMap<string, CatalogReading>;
  /** Why `catalogs` cannot be read as a whole, when it cannot: a named catalog may then be in it. */
  readonly namedUnknown?: string;
  /** Whether the default catalog is defined under `catalog` and under `catalogs.default`, which pnpm refuses. */
  readonly defaultTwice: boolean;
}

const isNull = (node: WorkspaceYamlNode): boolean =>
  node.kind === 'scalar' && !node.string && /^(?:~|null|Null|NULL)?$/u.test(node.value);

function readCatalog(node: WorkspaceYamlNode): CatalogReading {
  if (node.kind === 'unknown') {
    return { state: 'unknown', reason: node.reason };
  }
  if (node.kind !== 'mapping') {
    return { state: 'unknown', reason: 'not a mapping of package names to versions' };
  }
  // A mapping or a list among the entries (the `entries` form of later pnpm
  // releases, say) is read differently by different pnpm versions.
  if ([...node.entries.values()].some((entry) => entry.kind !== 'scalar')) {
    return {
      state: 'unknown',
      reason: 'an entry that is a mapping or a list rather than a version',
    };
  }
  return { state: 'set', entries: node.entries };
}

/** Reads the `catalog` and `catalogs` of `pnpm-workspace.yaml` content. */
export function readWorkspaceCatalogs(content: string): WorkspaceCatalogs {
  const document = readWorkspaceYaml(content);
  const catalogs = new Map<string, CatalogReading>();
  const defaultCatalog = workspaceSetting(document, 'catalog');
  if (defaultCatalog !== undefined && !isNull(defaultCatalog)) {
    catalogs.set('default', readCatalog(defaultCatalog));
  }
  const named = workspaceSetting(document, 'catalogs');
  if (named === undefined || isNull(named)) {
    return { catalogs, defaultTwice: false };
  }
  if (named.kind !== 'mapping') {
    return {
      catalogs,
      namedUnknown: named.kind === 'unknown'
        ? named.reason
        : 'not a mapping of catalog names to catalogs',
      defaultTwice: false,
    };
  }
  let defaultTwice = false;
  for (const [name, node] of named.entries) {
    if (isNull(node)) {
      continue;
    }
    if (name === 'default' && catalogs.has('default')) {
      defaultTwice = true;
    }
    catalogs.set(name, readCatalog(node));
  }
  return { catalogs, defaultTwice };
}

const catalogLabel = (catalog: string): string =>
  catalog === 'default' ? 'the default catalog' : `the catalog ${JSON.stringify(catalog)}`;

/** The version a catalog entry holds, or why the shell's own install cannot use it. */
function catalogEntry(
  catalogs: WorkspaceCatalogs,
  file: string,
  reference: CatalogReference,
): { readonly version: string } | { readonly problem: string } {
  if (catalogs.defaultTwice) {
    return {
      problem: `${file} defines the default catalog twice, under catalog and under catalogs.default, which `
        + 'pnpm refuses (ERR_PNPM_INVALID_CATALOGS_CONFIGURATION)',
    };
  }
  const catalog = catalogs.catalogs.get(reference.catalog);
  if (catalog === undefined) {
    return {
      problem: catalogs.namedUnknown === undefined
        ? `${file} defines no ${reference.catalog === 'default' ? 'default catalog' : `catalog named ${JSON.stringify(reference.catalog)}`}`
        : `${file} writes catalogs in a form this tool does not read (${catalogs.namedUnknown})`,
    };
  }
  if (catalog.state === 'unknown') {
    return {
      problem: `${catalogLabel(reference.catalog)} in ${file} is written in a form this tool does not read (${catalog.reason})`,
    };
  }
  const entry = catalog.entries.get(reference.name);
  const where = `the entry for ${reference.name} in ${catalogLabel(reference.catalog)} of ${file}`;
  if (entry === undefined) {
    return {
      problem: `${catalogLabel(reference.catalog)} in ${file} has no entry for ${reference.name}`,
    };
  }
  if (entry.kind !== 'scalar' || !entry.string) {
    return {
      problem: `${where} is written as ${entry.kind === 'scalar' ? entry.value || 'nothing' : 'a collection'}, `
        + 'which YAML does not read as a version string; quote it',
    };
  }
  const version = entry.value;
  if (version.trim() === '' || /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(version)) {
    return { problem: `${where} is empty or holds a control character` };
  }
  if (catalogNameOf(version) !== undefined) {
    return {
      problem: `${where} is itself a catalog: reference, which pnpm refuses `
        + '(ERR_PNPM_CATALOG_ENTRY_INVALID_RECURSIVE_DEFINITION)',
    };
  }
  if (
    /^(?:workspace|file|link):/u.test(version) ||
    /^(?:\.{1,2}(?:[/\\]|$)|[/\\]|~[/\\])/u.test(version)
  ) {
    return {
      problem: `${where} is ${JSON.stringify(version)}, a location in the game's workspace, which the shell's own `
        + 'install cannot resolve from its directory',
    };
  }
  return { version };
}

/** The shell's catalog dependencies, resolved from the workspace file that installs the game. */
export interface ShellCatalogResolution {
  /** The workspace file the catalogs are read from, when there is one. */
  readonly workspaceFile: string | undefined;
  readonly references: readonly CatalogReference[];
  /** The version each resolved entry holds, by catalog and then by package. */
  readonly resolved: ReadonlyMap<string, ReadonlyMap<string, string>>;
  /** Why each entry that cannot be resolved cannot, by catalog and then by package. */
  readonly unresolved: ReadonlyMap<string, ReadonlyMap<string, string>>;
  /** One sentence for each reference that cannot be resolved. */
  readonly problems: readonly string[];
}

function addTo(
  map: Map<string, Map<string, string>>,
  catalog: string,
  name: string,
  value: string,
): void {
  const entries = map.get(catalog) ?? new Map<string, string>();
  entries.set(name, value);
  map.set(catalog, entries);
}

/**
 * Resolves the catalog dependencies of a shell manifest from `workspaceFile`,
 * the `pnpm-workspace.yaml` that installs the game.
 */
export function resolveShellCatalog(
  manifest: unknown,
  workspaceFile: string | undefined,
): ShellCatalogResolution {
  const references = catalogReferences(manifest);
  const resolved = new Map<string, Map<string, string>>();
  const unresolved = new Map<string, Map<string, string>>();
  const problems: string[] = [];
  if (references.length === 0) {
    return { workspaceFile, references, resolved, unresolved, problems };
  }
  let lookup: (
    reference: CatalogReference,
  ) => { readonly version: string } | { readonly problem: string };
  if (workspaceFile === undefined) {
    lookup =
      () => ({ problem: 'no pnpm-workspace.yaml governs this game, so no catalog defines it' });
  } else {
    let content: string | undefined;
    let failure = '';
    try {
      content = readFileSync(workspaceFile, 'utf8');
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    }
    const catalogs = content === undefined ? undefined : readWorkspaceCatalogs(content);
    lookup = (reference) => catalogs === undefined
      ? { problem: `${workspaceFile} could not be read (${failure})` }
      : catalogEntry(catalogs, workspaceFile, reference);
  }
  for (const reference of references) {
    const entry = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(
      `${reference.name}${reference.catalog}`,
    )
      ? { problem: 'its name or its catalog name holds a control character' }
      : lookup(reference);
    if ('version' in entry) {
      addTo(resolved, reference.catalog, reference.name, entry.version);
    } else {
      addTo(unresolved, reference.catalog, reference.name, entry.problem);
      problems.push(
        `${reference.name} (${JSON.stringify(reference.specifier)} in ${reference.field}): ${entry.problem}`,
      );
    }
  }
  return { workspaceFile, references, resolved, unresolved, problems };
}

/**
 * Reads the shell's manifest and resolves its catalog dependencies. A shell
 * without a readable manifest names none here; its install reports why.
 */
export function readShellCatalog(
  shellDirectory: string,
  workspaceFile: string | undefined,
): ShellCatalogResolution {
  let manifest: unknown;
  try {
    manifest = JSON.parse(readFileSync(path.join(shellDirectory, 'package.json'), 'utf8'));
  } catch {
    manifest = undefined;
  }
  return resolveShellCatalog(manifest, workspaceFile);
}

/**
 * The version a declared specifier stands for: its catalog entry for a
 * resolved catalog reference, otherwise the specifier as written.
 */
export function catalogVersionOf(
  resolution: ShellCatalogResolution | undefined,
  name: string,
  specifier: unknown,
): unknown {
  const catalog = typeof specifier === 'string' ? catalogNameOf(specifier) : undefined;
  return catalog === undefined
    ? specifier
    : (resolution?.resolved.get(catalog)?.get(name) ?? specifier);
}

/** A specifier as a message shows it: with its catalog entry and file for a catalog reference. */
export function describeShellSpecifier(
  resolution: ShellCatalogResolution | undefined,
  name: string,
  specifier: unknown,
): string {
  const version = catalogVersionOf(resolution, name, specifier);
  return version === specifier || resolution?.workspaceFile === undefined
    ? String(specifier)
    : `${String(specifier)} (${String(version)} in ${resolution.workspaceFile})`;
}

/** The same dependencies with each resolved catalog reference replaced by the version it stands for. */
export function withCatalogVersions(
  dependencies: Readonly<Record<string, unknown>>,
  resolution: ShellCatalogResolution | undefined,
): Readonly<Record<string, unknown>> {
  return resolution === undefined || resolution.references.length === 0
    ? dependencies
    : Object.fromEntries(
        Object.entries(dependencies).map(([name, specifier]) => [
          name,
          catalogVersionOf(resolution, name, specifier),
        ]),
      );
}

/** Why the shell's own install cannot go ahead, for a resolution with problems. */
export function shellCatalogFailure(resolution: ShellCatalogResolution, shellPath: string): string {
  return `The shell's own install cannot resolve its catalog dependencies: ${resolution.problems.join('; ')}. `
    + 'The shell is installed on its own, so the CLI reads the catalog entries it names from the '
    + 'pnpm-workspace.yaml that installs the game and passes them to that install. Define each entry '
    + 'there, as a block mapping of package names to quoted versions under catalog or catalogs, or pin '
    + `an exact version in ${shellPath}/package.json, and rerun.`;
}

/** Why the install cannot write its catalog file: the shell already has a workspace file that is not the CLI's. */
export function foreignShellWorkspaceFileMessage(
  resolution: ShellCatalogResolution,
  shellPath: string,
): string {
  const names = [...new Set(resolution.references.map((reference) => reference.name))].join(', ');
  return `${shellPath}/${workspaceFileName} exists and was not written by mpgd. The shell names catalog `
    + `entries (${names}), and its own install reads them from a ${workspaceFileName} in the shell that `
    + 'the CLI writes for the install and removes after it; it does not write over a file the shell '
    + 'already has. Move that file out of the shell, or pin exact versions in '
    + `${shellPath}/package.json, and rerun.`;
}

/** The content of the shell's temporary workspace file: the marker line and the entries the shell uses. */
export function shellCatalogWorkspaceContent(
  resolution: ShellCatalogResolution,
  shellDirectory: string,
): string {
  // JSON strings are YAML double-quoted scalars; the resolver refused control characters.
  const quote = (value: string): string => JSON.stringify(value);
  const source = resolution.workspaceFile === undefined
    ? 'the game'
    : path.relative(shellDirectory, resolution.workspaceFile).replaceAll('\\', '/');
  const lines = [
    shellCatalogFileMarker,
    `# It holds the catalog entries the shell uses from ${quote(source)}. Do not commit it.`,
  ];
  const entries = (catalog: ReadonlyMap<string, string>, indent: string): string[] =>
    [...catalog].map(([name, version]) => `${indent}${quote(name)}: ${quote(version)}`);
  const defaultCatalog = resolution.resolved.get('default');
  if (defaultCatalog !== undefined) {
    lines.push('catalog:', ...entries(defaultCatalog, '  '));
  }
  const named = [...resolution.resolved].filter(([catalog]) => catalog !== 'default');
  if (named.length > 0) {
    lines.push('catalogs:');
    for (const [catalog, catalogEntries] of named) {
      lines.push(`  ${quote(catalog)}:`, ...entries(catalogEntries, '    '));
    }
  }
  return `${lines.join('\n')}\n`;
}

/** Whether workspace file content starts with the line that marks it as the CLI's. */
export function isShellCatalogWorkspaceFile(content: string): boolean {
  const firstLine = content.replace(/^\uFEFF/u, '').split('\n', 1)[0] ?? '';
  return firstLine.replace(/\r$/u, '') === shellCatalogFileMarker;
}

/** Whether the shell has a `pnpm-workspace.yaml` (of any file type) that is not the CLI's. */
export function shellHasForeignWorkspaceFile(shellDirectory: string): boolean {
  const file = path.join(shellDirectory, workspaceFileName);
  try {
    return !lstatSync(file).isFile() || !isShellCatalogWorkspaceFile(readFileSync(file, 'utf8'));
  } catch (error) {
    return !isMissing(error);
  }
}

/** The environment that keeps pnpm on the shell's own workspace file, whatever the caller's environment names. */
export function shellWorkspaceRootEnvironment(
  shellDirectory: string,
): Readonly<Record<string, string>> {
  return {
    PNPM_CONFIG_WORKSPACE_DIR: shellDirectory,
    pnpm_config_workspace_dir: shellDirectory,
    NPM_CONFIG_WORKSPACE_DIR: shellDirectory,
    npm_config_workspace_dir: shellDirectory,
  };
}

/** What became of the shell's `pnpm-workspace.yaml` when the CLI went to remove its own. */
export type ShellCatalogFileRemoval =
  /**
   * The CLI's file was removed. `recorded`: what pnpm listed in it under
   * `minimumReleaseAgeExclude`; `added`: any other key pnpm wrote to it.
   */
  | { readonly kind: 'removed'; readonly recorded: readonly string[]; readonly added: readonly string[] }
  /** The file is not the CLI's (another file type, or no marker line): left as it is. */
  | { readonly kind: 'foreign' }
  /** The CLI's file could not be read or removed. */
  | { readonly kind: 'failed'; readonly reason: string };

/**
 * Removes the CLI's `pnpm-workspace.yaml` from the shell: one this install
 * wrote, or one an interrupted install left behind. Returns `undefined` when
 * the shell has no such file. It never throws, so it cannot replace the
 * error of a failed install.
 */
export function removeShellCatalogWorkspaceFile(
  shellDirectory: string,
): ShellCatalogFileRemoval | undefined {
  const file = path.join(shellDirectory, workspaceFileName);
  let content: string;
  try {
    if (!lstatSync(file).isFile()) {
      return { kind: 'foreign' };
    }
    content = readFileSync(file, 'utf8');
  } catch (error) {
    return isMissing(error) ? undefined : { kind: 'failed', reason: messageOf(error) };
  }
  if (!isShellCatalogWorkspaceFile(content)) {
    return { kind: 'foreign' };
  }
  try {
    unlinkSync(file);
  } catch (error) {
    return isMissing(error) ? undefined : { kind: 'failed', reason: messageOf(error) };
  }
  return {
    kind: 'removed',
    recorded: readMinimumReleaseAgeExclude(content),
    added: [...readWorkspaceYaml(content).entries.keys()].filter(
      (key) => !shellCatalogFileKeys.has(key),
    ),
  };
}

/**
 * The notice for the CLI's file once the install is over, or after an
 * interrupted install; `undefined` when there is nothing to tell.
 */
export function shellCatalogFileNotice(
  shellPath: string,
  removal: ShellCatalogFileRemoval,
  leftover: boolean,
): string | undefined {
  const file = `${shellPath}/${workspaceFileName}`;
  if (removal.kind === 'foreign') {
    return leftover
      ? undefined
      : `${file}, which mpgd wrote for the shell install, was replaced during it and is left in place; `
        + 'review it and delete it unless the game needs it.';
  }
  if (removal.kind === 'failed') {
    return `${file}, which mpgd wrote for a shell install, could not be removed (${removal.reason}); delete `
      + 'it before committing.';
  }
  const parts = [
    leftover
      ? `Removed ${file}, which an interrupted mpgd shell install left behind.`
      : undefined,
    removal.recorded.length === 0
      ? undefined
      : `pnpm recorded versions newer than its release-age window in the shell's temporary ${workspaceFileName} `
        + `(${removal.recorded.join(', ')}). Until those versions are old enough, another shell install from `
        + 'this lockfile can stop at ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION; list the @mpgd ones under '
        + 'minimumReleaseAgeExclude in the pnpm-workspace.yaml that installs the game.',
    removal.added.length === 0
      ? undefined
      : `pnpm also wrote ${removal.added.join(', ')} to that file, which was removed with it.`,
  ].filter((part): part is string => part !== undefined);
  return parts.length === 0 ? undefined : parts.join(' ');
}

/**
 * Writes the shell's temporary workspace file, only where none exists.
 * Returns `false` when the shell already has one.
 */
export function writeShellCatalogWorkspaceFile(
  resolution: ShellCatalogResolution,
  shellDirectory: string,
): boolean {
  try {
    writeFileSync(
      path.join(shellDirectory, workspaceFileName),
      shellCatalogWorkspaceContent(resolution, shellDirectory),
      { flag: 'wx' },
    );
    return true;
  } catch (error) {
    if (isErrorCode(error, 'EEXIST')) {
      return false;
    }
    throw error;
  }
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isErrorCode(error: unknown, code: string): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === code;
}

const isMissing = (error: unknown): boolean => isErrorCode(error, 'ENOENT');
const messageOf = (error: unknown): string => error instanceof Error
  ? error.message
  : String(error);
