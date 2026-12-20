import { lstatSync, readdirSync, readFileSync, type Dirent } from 'node:fs';
import path from 'node:path';

/** A game source file that creates a Capacitor gateway, where the game keeps it. */
export interface CapacitorGatewaySource {
  /** Relative to the game root, with forward slashes. */
  readonly path: string;
  readonly content: string;
}

export type CapacitorGatewayPlatform = 'android' | 'ios';

/**
 * The gateways a generated game has. The initializer reads these by name;
 * {@link findCapacitorGatewaySources} finds a game's own elsewhere.
 */
export const templateCapacitorGatewayFiles: Readonly<Record<CapacitorGatewayPlatform, string>> = Object.freeze(
  {
    android: 'src/platform/buildGateways/capacitorAndroid.ts',
    ios: 'src/platform/buildGateways/capacitorIos.ts',
  },
);

const platformNames: Readonly<Record<CapacitorGatewayPlatform, string>> = Object.freeze({
  android: 'Android',
  ios: 'iOS',
});

const sourceExtensions: ReadonlySet<string> = new Set([
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
]);
const skippedDirectories: ReadonlySet<string> = new Set([
  '__mocks__',
  '__tests__',
  'build',
  'coverage',
  'dist',
  'node_modules',
]);
/** The walk reads at most this many files, each at most {@link sourceByteLimit} bytes. */
const sourceFileLimit = 4000;
const sourceByteLimit = 1024 * 1024;

/**
 * Source text without strings and comments, so that neither counts as a call.
 * Regular expression literals are not tokenized, as in the notifications
 * check: a quote inside one can hide a call, which errs toward a warning.
 */
function codeOf(source: string): string {
  return source.replace(
    /'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`|\/\/[^\n]*|\/\*[\s\S]*?\*\//gu,
    (token) => (token.startsWith('/') ? ' ' : '""'),
  );
}

function isTestOrDeclaration(name: string): boolean {
  return /\.(?:test|spec)\.[cm]?[jt]sx?$/u.test(name) || /\.d\.[cm]?ts$/u.test(name);
}

/** Whether `source` calls the function `name` outside its strings and comments. */
export function capacitorGatewayCalls(source: string, name: string): boolean {
  return new RegExp(`\\b${name}\\s*\\(`, 'u').test(codeOf(source));
}

/**
 * The game's own files under `src/` that call `createCapacitorPlatformGateway`,
 * for a game that keeps its gateways somewhere other than the template paths
 * ({@link templateCapacitorGatewayFiles}, which are left out: they are read by
 * name). The walk skips dot directories, installed and built output, tests and
 * declaration files, never follows a symbolic link, passes over a file it
 * cannot read, and stops after a few thousand files. Sorted by path.
 */
export function findCapacitorGatewaySources(gameRoot: string): readonly CapacitorGatewaySource[] {
  const found: CapacitorGatewaySource[] = [];
  const templates: ReadonlySet<string> = new Set(Object.values(templateCapacitorGatewayFiles));
  let read = 0;
  const visit = (relative: string): void => {
    let entries: Dirent[];
    try {
      entries = readdirSync(path.join(gameRoot, relative), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
      if (read >= sourceFileLimit) {
        return;
      }
      const child = `${relative}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.') && !skippedDirectories.has(entry.name)) {
          visit(child);
        }
        continue;
      }
      if (!entry.isFile() || !sourceExtensions.has(path.extname(entry.name))
        || isTestOrDeclaration(entry.name) || templates.has(child)) {
        continue;
      }
      read += 1;
      try {
        const file = path.join(gameRoot, child);
        if (lstatSync(file).size > sourceByteLimit) {
          continue;
        }
        const content = readFileSync(file, 'utf8');
        if (capacitorGatewayCalls(content, 'createCapacitorPlatformGateway')) {
          found.push({ path: child, content });
        }
      } catch {
        // A file that cannot be read is no gateway the plan can check.
      }
    }
  };
  visit('src');
  return found.sort((left, right) => left.path.localeCompare(right.path));
}

/**
 * The sources that may create the platform's gateway: those that name it as a
 * string (`target: 'android'`), and those that name neither platform, whose
 * target may come from a variable. One that names only the other platform is
 * that platform's.
 */
export function capacitorGatewaySourcesFor(
  sources: readonly CapacitorGatewaySource[],
  platform: CapacitorGatewayPlatform,
): readonly CapacitorGatewaySource[] {
  const names = (source: CapacitorGatewaySource, candidate: CapacitorGatewayPlatform): boolean =>
    new RegExp(`['"\`]${candidate}['"\`]`, 'u').test(source.content);
  const other: CapacitorGatewayPlatform = platform === 'android' ? 'ios' : 'android';
  return sources.filter((source) => names(source, platform) || !names(source, other));
}

/** `Android` or `iOS`, as a warning names the platform. */
export function capacitorGatewayPlatformName(platform: CapacitorGatewayPlatform): string {
  return platformNames[platform];
}

/**
 * Where a warning says the game creates its gateway: `the game creates its
 * gateway in a.ts`, `… in a.ts and b.ts`, or `… in a.ts, b.ts and 2 more`.
 */
export function capacitorGatewayLocation(sources: readonly CapacitorGatewaySource[]): string {
  const paths = sources.map((source) => source.path);
  const listed = paths.length <= 2
    ? paths.join(' and ')
    : `${paths.slice(0, 2).join(', ')} and ${paths.length - 2} more`;
  return `the game creates its gateway in ${listed}`;
}
