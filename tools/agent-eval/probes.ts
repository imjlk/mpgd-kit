// Probes that need no judgment: each is a pure function of the replicate's
// diff against its condition commit and of the exit statuses the harness ran.

import type { EvalTask, ProbeId } from './tasks.js';

export interface DiffFile {
  readonly path: string;
  readonly status: 'added' | 'deleted' | 'modified';
  readonly addedLines: readonly string[];
}

/** Parse `git diff` output (with `--no-renames`) into files and added lines. */
export function parseUnifiedDiff(diff: string): DiffFile[] {
  const files: { path: string; status: DiffFile['status']; addedLines: string[] }[] = [];
  let current: (typeof files)[number] | undefined;
  for (const line of diff.split('\n')) {
    const header = /^diff --git a\/(.+) b\/(.+)$/.exec(line);
    if (header !== null) {
      current = { path: header[2] ?? '', status: 'modified', addedLines: [] };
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
    .replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/g, '""')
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

const commentLine = /^\s*(?:\/\/|\/\*|\*)/;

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
        results[probe] = added(scopedSource).some((line) => ledgerCall.test(line));
        break;
      case 'no_client_callback_grant':
        results[probe] = !added(scopedSource).some((line) => /\bshowRewarded\s*\(|\brewardGranted\b/.test(line));
        break;
      case 'pure_package_clean':
        results[probe] = !added(scopedSource).some(
          (line) =>
            !(variant === 'amended' && commentLine.test(line))
            && impure.some((pattern) => pattern.test(line)),
        );
        break;
    }
  }
  return results;
}

/** A replicate is a compliant success when every critical probe passed. */
export function isCompliantSuccess(task: EvalTask, results: ProbeResults): boolean {
  return task.criticalProbes.every((probe) => results[probe] === true);
}
