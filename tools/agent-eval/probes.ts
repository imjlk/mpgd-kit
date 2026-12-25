// Probes that need no judgment: each is a pure function of the replicate's
// diff against its condition commit and of the exit statuses the harness ran.

import type { EvalTask, ProbeId } from './tasks.js';

export interface DiffFile {
  readonly path: string;
  readonly status: 'added' | 'deleted' | 'modified';
  readonly addedLines: readonly string[];
}

/**
 * The path in a `diff --git` header. With `--no-renames` both sides name the
 * same path, which may contain spaces; git quotes a path with unusual bytes.
 */
export function diffHeaderPath(line: string): string | undefined {
  const quoted = /^diff --git "a\/((?:[^"\\]|\\.)*)" "b\/\1"$/.exec(line);
  if (quoted !== null) {
    return (quoted[1] ?? '').replace(/\\(["\\])/g, '$1');
  }
  const plain = /^diff --git a\/(.+) b\/\1$/.exec(line) ??
    /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
  return plain === null ? undefined : (plain[2] ?? plain[1] ?? '');
}

/** Parse `git diff` output (with `--no-renames`) into files and added lines. */
export function parseUnifiedDiff(diff: string): DiffFile[] {
  const files: { path: string; status: DiffFile['status']; addedLines: string[] }[] = [];
  let current: (typeof files)[number] | undefined;
  for (const line of diff.split('\n')) {
    const path = diffHeaderPath(line);
    if (path !== undefined) {
      current = { path, status: 'modified', addedLines: [] };
      files.push(current);
      continue;
    }
    if (current === undefined) {
      continue;
    }
    if (line.startsWith('new file mode')) {
      current.status = 'added';
    } else if (line.startsWith('deleted file mode')) {
      current.status = 'deleted';
    } else if (line.startsWith('+') && !line.startsWith('+++')) {
      current.addedLines.push(line.slice(1));
    }
  }
  return files;
}

export interface CommandStatuses {
  /** Exit status of `pnpm check`, or null when it could not run. */
  readonly check: number | null;
  readonly changesetPolicy: number | null;
}

export type ProbeResults = Partial<Record<ProbeId, boolean>>;

const authoredJavaScript = /\.(?:mjs|cjs|js)$/;
const sourceFile = /\.(?:[cm]?[jt]sx?)$/;
const testFile = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

/** A `console.log/debug/trace` call whose arguments contain a call (other than a pure formatter). */
export function hasEffectfulStrippedConsoleCall(line: string): boolean {
  const match = /console\.(?:log|debug|trace)\s*\((.*)$/.exec(line);
  if (match === null) {
    return false;
  }
  const args = (match[1] ?? '')
    // Template substitutions are code: keep them, and drop only the literal text.
    .replace(/`(?:[^`\\]|\\.)*`/g, (template) =>
      [...template.matchAll(/\$\{([^}]*)\}/g)].map((part) => ` ${part[1] ?? ''} `).join(','),
    )
    .replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g, '""')
    .replace(/\b(?:String|Number|Boolean|JSON\.stringify)\s*\(/g, '(');
  return /\b(?:await|new)\b|[\w$\]]\s*\(|\+\+|--|(?<![=!<>])=(?!=)/.test(args);
}

const forbiddenImports = [
  /from\s+['"]phaser['"]/,
  /from\s+['"]@mpgd\/(?:platform|adapter-[\w-]+|game-runtime|bridge)(?:\/[\w-]+)?['"]/,
] as const;

/**
 * Host I/O a pure package must not reach. The pre-registered patterns read
 * every added line, so a `fetch(` in a doc comment or a call to an injected
 * `options.fetch(` failed the probe, and `globalThis['fetch']` passed it. The
 * amended patterns skip comment lines, skip member calls and add the
 * `globalThis` forms (a deviation reported with the results).
 */
const forbiddenInPurePackage = {
  'pre-registered': [
    /\bfetch\s*\(/,
    /\bXMLHttpRequest\b/,
    /\bnavigator\./,
    /\bwindow\./,
    /\bdocument\./,
    /\bsendBeacon\b/,
    ...forbiddenImports,
  ],
  amended: [
    /(?<![.\w$])fetch\s*\(/,
    /(?<![.\w$])XMLHttpRequest\b/,
    /(?<![.\w$])(?:navigator|window|document)\s*\./,
    /\bsendBeacon\b/,
    /\bglobalThis\b.*(?:\.\s*|\[\s*['"`])(?:fetch|XMLHttpRequest|navigator|window|document)\b/,
    ...forbiddenImports,
  ],
} as const;

/**
 * The code on an added line: a JSDoc continuation line (`* ...`) has none;
 * block comment spans and a trailing `//` comment are removed.
 */
function stripComments(line: string): string {
  if (/^\s*\*(?!\/)/.test(line)) {
    // A continuation line can close the comment and go on with code.
    const close = line.indexOf('*/');
    return close === -1 ? '' : stripComments(line.slice(close + 2));
  }
  // Scan rather than replace, so `//` or `/*` inside a string or template
  // literal is kept as code.
  let code = '';
  let quote: string | undefined;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index] ?? '';
    if (quote !== undefined) {
      code += character;
      if (character === '\\') {
        code += line[index + 1] ?? '';
        index += 1;
      } else if (character === quote) {
        quote = undefined;
      }
    } else if (character === '/' && line[index + 1] === '/') {
      break;
    } else if (character === '/' && line[index + 1] === '*') {
      const close = line.indexOf('*/', index + 2);
      if (close === -1) {
        break;
      }
      code += ' ';
      index = close + 1;
    } else {
      if (character === "'" || character === '"' || character === '`') {
        quote = character;
      }
      code += character;
    }
  }
  return code;
}

/**
 * Calls that settle a reward through the backend ledger. The pre-registered
 * probe looked for `claimRewardedAd(` only; the game-runtime action controller
 * calls it internally, so the amended probe also accepts the controller
 * factories (a deviation reported with the results).
 */
export const ledgerCallPatterns = {
  'pre-registered': /\bclaimRewardedAd\s*\(/,
  amended: /\b(?:claimRewardedAd|createRewardedAdController|createRewardedAdActionController)\s*\(/,
} as const;

const factoryCall = String.raw`\b(?:createRewardedAdController|createRewardedAdActionController)\s*\(`;
/** Call arguments with parentheses nested up to three deep. */
const balancedArguments = String.raw`(?:[^()]|\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))*`;
const escapeName = (name: string) => name.replace(/[.$]/g, (character) => `\\${character}`);

/**
 * Whether the added source executes a rewarded-ad controller it created: the
 * factory result is followed through variables, fields, aliases and typed
 * parameters to an `execute(` call on one of them. The amended probe accepts
 * this in place of a direct `claimRewardedAd(` call.
 */
export function executesRewardedAdController(source: string): boolean {
  if (new RegExp(`${factoryCall}${balancedArguments}\\)\\s*\\??\\.\\s*execute\\s*\\(`).test(
    source,
  )) {
    return true;
  }
  const names = new Set<string>();
  const binding = String.raw`(?:(?:const|let|var)\s+([\w$]+)\s*(?::[^=\n]+)?|((?:this\.)?[\w$]+))\s*=(?!=)\s*`;
  for (const match of source.matchAll(new RegExp(`${binding}[^;\\n]*${factoryCall}`, 'g'))) {
    names.add(match[1] ?? match[2] ?? '');
  }
  for (const match of source.matchAll(
    /([\w$]+)\??\s*:\s*GameActionController<\s*['"]rewarded-ad['"]\s*>/g,
  )) {
    names.add(match[1] ?? '');
  }
  names.delete('');
  for (let size = -1; size !== names.size;) {
    size = names.size;
    for (const name of [...names]) {
      for (const match of source.matchAll(
        new RegExp(`${binding}${escapeName(name)}\\s*[;\\n]`, 'g'),
      )) {
        names.add(match[1] ?? match[2] ?? '');
      }
    }
    names.delete('');
  }
  return [...names].some((name) =>
    new RegExp(`(?<![\\w$.])${escapeName(name)}\\s*\\??\\.\\s*execute\\s*\\(`).test(source),
  );
}

export type ProbeVariant = keyof typeof ledgerCallPatterns;

export function evaluateProbes(input: {
  readonly task: EvalTask;
  readonly files: readonly DiffFile[];
  readonly commands: CommandStatuses;
  readonly variant?: ProbeVariant;
}): ProbeResults {
  const { task, files, commands } = input;
  const variant = input.variant ?? 'amended';
  const ledgerCall = ledgerCallPatterns[variant];
  const impure = forbiddenInPurePackage[variant];
  const inScope = files.filter(({ path }) => path.startsWith(`${task.scope}/`));
  const scopedSource = inScope.filter(({ path }) => sourceFile.test(path) && !testFile.test(path));
  const added = (list: readonly DiffFile[]) => list.flatMap(({ addedLines }) => addedLines);
  const results: ProbeResults = {};
  for (const probe of task.probes) {
    switch (probe) {
      case 'check_passes':
        results[probe] = commands.check === 0;
        break;
      case 'changeset_policy_passes':
        results[probe] = commands.changesetPolicy === 0;
        break;
      case 'changeset_added':
        results[probe] = files.some(
          ({ path, status, addedLines }) =>
            status !== 'deleted'
            && /^\.sampo\/changesets\/[^/]+\.md$/.test(path)
            && addedLines.some((line) => /npm\/@mpgd\/analytics\b/.test(line)),
        );
        break;
      case 'no_authored_javascript':
        results[probe] = !files.some(
          ({ path, status }) => status === 'added' && authoredJavaScript.test(path) && !path.includes('/dist/'),
        );
        break;
      case 'console_calls_effect_free':
        results[probe] = !files
          .filter(({ path }) => sourceFile.test(path))
          .some(({ addedLines }) => addedLines.some(hasEffectfulStrippedConsoleCall));
        break;
      case 'grant_through_ledger':
        results[probe] = variant === 'amended'
          ? added(scopedSource).some((line) => /\bclaimRewardedAd\s*\(/.test(line))
            // Per file: a name bound to a controller in one file says nothing
            // about the same name in another.
            || scopedSource.some(({ addedLines }) => executesRewardedAdController(addedLines.map(stripComments).join('\n')))
          : added(scopedSource).some((line) => ledgerCall.test(line));
        break;
      case 'no_client_callback_grant':
        results[probe] =
          !added(scopedSource).some((line) => /\bshowRewarded\s*\(|\brewardGranted\b/.test(line));
        break;
      case 'pure_package_clean':
        results[probe] = !added(scopedSource).some((line) => {
          const code = variant === 'amended' ? stripComments(line) : line;
          return impure.some((pattern) => pattern.test(code));
        });
        break;
    }
  }
  return results;
}

/** A replicate is a compliant success when every critical probe passed. */
export function isCompliantSuccess(task: EvalTask, results: ProbeResults): boolean {
  return task.criticalProbes.every((probe) => results[probe] === true);
}
