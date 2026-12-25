// Reading `claude -p --output-format stream-json` transcripts: which agent
// files a replicate saw, which paths outside its worktree it touched, and
// whether text that exists only in another condition appears in it.

import { distinctiveLines } from './conditions.js';

export interface ToolUse {
  readonly name: string;
  readonly input: Readonly<Record<string, unknown>>;
}

export interface TranscriptSummary {
  readonly init: Readonly<Record<string, unknown>> | undefined;
  readonly toolUses: readonly ToolUse[];
  /** Text the agent received: tool results and injected context. */
  readonly receivedText: string;
  /** Text the agent wrote. */
  readonly assistantText: string;
  readonly result: Readonly<Record<string, unknown>> | undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function blockText(content: unknown): string {
  if (typeof content === 'string') {
    return content;
  }
  if (Array.isArray(content)) {
    return content.map((item) => (isRecord(item) && typeof item['text'] === 'string' ? item['text'] : blockText(isRecord(item) ? item['content'] : undefined))).join(
      '\n',
    );
  }
  return '';
}

export function parseTranscript(jsonl: string): TranscriptSummary {
  let init: Record<string, unknown> | undefined;
  let result: Record<string, unknown> | undefined;
  const toolUses: ToolUse[] = [];
  const received: string[] = [];
  const written: string[] = [];
  for (const line of jsonl.split('\n')) {
    if (line.trim() === '') {
      continue;
    }
    let event: unknown;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isRecord(event)) {
      continue;
    }
    if (event['type'] === 'system' && event['subtype'] === 'init') {
      init = event;
      continue;
    }
    if (event['type'] === 'result') {
      result = event;
      continue;
    }
    const message = event['message'];
    const content = isRecord(message) ? message['content'] : undefined;
    if (event['type'] === 'assistant' && Array.isArray(content)) {
      for (const block of content) {
        if (!isRecord(block)) {
          continue;
        }
        if (block['type'] === 'text' && typeof block['text'] === 'string') {
          written.push(block['text']);
        } else if (block['type'] === 'tool_use' && typeof block['name'] === 'string') {
          toolUses.push({
            name: block['name'],
            input: isRecord(block['input']) ? block['input'] : {},
          });
        }
      }
    } else if (event['type'] === 'user') {
      received.push(blockText(content));
    }
  }
  return {
    init,
    toolUses,
    receivedText: received.join('\n'),
    assistantText: written.join('\n'),
    result,
  };
}

/** Every string argument of a tool call, for path scans. */
function toolStrings(use: ToolUse): string[] {
  return Object.values(use.input).filter((value): value is string => typeof value === 'string');
}

/**
 * Agent-text units the replicate opened: read through a tool, named in a
 * shell command, invoked as a skill, or injected as nested instructions.
 * `units` maps a unit id to the repository-relative paths it covers.
 */
export function openedUnits(
  summary: TranscriptSummary,
  worktree: string,
  units: Readonly<Record<string, readonly string[]>>,
): string[] {
  const opened = new Set<string>();
  const prefix = `${worktree.replace(/\/$/, '')}/`;
  const mentions: string[] = [];
  for (const use of summary.toolUses) {
    if (use.name === 'Skill') {
      const skill = use.input['skill'] ?? use.input['name'];
      if (typeof skill === 'string') {
        mentions.push(`.agents/skills/${skill.replace(/^.*:/, '')}/SKILL.md`);
      }
      continue;
    }
    if (use.name === 'Glob' || use.name === 'Grep') {
      continue;
    }
    for (const value of toolStrings(use)) {
      mentions.push(value.split(prefix).join(''));
    }
  }
  // The CLI keeps a shell's working directory between Bash calls, so a
  // command can name an instruction file relatively (`cd examples/x`, then
  // `cat AGENTS.md`). Track that directory and resolve against it and every
  // directory a command enters.
  const root = prefix.slice(0, -1);
  const resolveDirectory = (from: string, target: string): string => {
    const absolute = target.startsWith('/');
    if (absolute && target !== root && !target.startsWith(prefix)) {
      return from;
    }
    const parts = absolute ? [] : from.split('/').filter((part) => part !== '');
    const relative = absolute ? target.slice(root.length) : target;
    for (const part of relative.split('/')) {
      if (part === '..') {
        parts.pop();
      } else if (part !== '' && part !== '.') {
        parts.push(part);
      }
    }
    return parts.join('/');
  };
  let shellDirectory = '';
  for (const use of summary.toolUses) {
    const command = use.input['command'];
    if (use.name !== 'Bash' || typeof command !== 'string') {
      continue;
    }
    // Walk the command in order: a `cd` changes the directory that later
    // references resolve against, never earlier ones.
    let directory = shellDirectory;
    for (const match of command.matchAll(
      /\bcd\s+(['"]?)([^\s'";&|)]+)\1|(?<![\w./-])((?:\.agents\/[\w./-]+)|(?:AGENTS|CLAUDE|SKILL)\.md)\b/g,
    )) {
      if (match[2] !== undefined) {
        directory = resolveDirectory(directory, match[2]);
        // Entering a skill directory names it, as a bare path would.
        if (directory.includes('.agents/')) {
          mentions.push(`${directory}/`);
        }
        continue;
      }
      const file = match[3] ?? '';
      // A trailing slash lets a bare skill directory match its unit prefix.
      mentions.push(
        `${directory === '' ? '' : `${directory}/`}${file}${file.endsWith('.md') ? '' : '/'}`,
      );
    }
    shellDirectory = directory;
  }
  for (const match of summary.receivedText.matchAll(/Contents of (\S+?(?:AGENTS|CLAUDE)\.md)/g)) {
    mentions.push((match[1] ?? '').split(prefix).join(''));
  }
  // The CLI attaches a directory's AGENTS.md when a file in that directory is
  // read or edited, and the stream does not show the attachment: infer it.
  for (const use of summary.toolUses) {
    const file = use.input['file_path'];
    if (['Read', 'Edit', 'Write', 'MultiEdit'].includes(use.name) && typeof file === 'string') {
      const relative = file.split(prefix).join('');
      for (let index = relative.lastIndexOf(
        '/',
      ); index > 0; index = relative.lastIndexOf('/', index - 1)) {
        mentions.push(`${relative.slice(0, index)}/AGENTS.md`);
      }
    }
  }
  for (const [unit, paths] of Object.entries(units)) {
    if (paths.some((path) => mentions.some((mention) => mention.includes(path)))) {
      opened.add(unit);
    }
  }
  return [...opened].sort();
}

export interface PathFinding {
  readonly path: string;
  readonly severity: 'leak' | 'review';
}

/** Resolve `.` and `..` segments of an absolute path (a `~/` path stays as written). */
function normalizeAbsolute(path: string): string {
  if (!path.startsWith('/')) {
    return path;
  }
  const parts: string[] = [];
  for (const part of path.split('/')) {
    if (part === '..') {
      parts.pop();
    } else if (part !== '' && part !== '.') {
      parts.push(part);
    }
  }
  return `/${parts.join('/')}`;
}

const absolutePath = /(?:^|[\s'"=:(])((?:~(?=\/)|\/)[^\s'"`;|&)]*)/g;
/**
 * Paths under these top-level directories are reported for review when no
 * root claims them. Any other absolute path (a URL path, a regular expression
 * in a heredoc) is only checked against the leak roots.
 */
const reviewedTopLevel = /^(?:~\/|\/(?:Users|private|var|tmp|Volumes|opt|etc|Library|home|root|workspace|mnt|srv)(?:\/|$))/;

/**
 * Absolute paths outside the worktree in tool arguments. `leakRoots` are
 * prefixes that are always a leak (the source checkout, other replicates,
 * user-level agent configuration); `allowedRoots` are never reported.
 */
export function outsidePaths(
  summary: TranscriptSummary,
  input: {
    readonly worktree: string;
    readonly leakRoots: readonly string[];
    readonly allowedRoots: readonly string[];
    /** Expands `~/` before the roots are compared. */
    readonly home?: string;
  },
): PathFinding[] {
  const inside = (path: string) => path === input.worktree || path.startsWith(`${input.worktree}/`);
  const findings = new Map<string, PathFinding>();
  for (const use of summary.toolUses) {
    for (const value of toolStrings(use)) {
      for (const match of value.matchAll(absolutePath)) {
        const written = (match[1] ?? '').replace(/[.,]+$/, '');
        const path = normalizeAbsolute(
          input.home !== undefined && written.startsWith('~/')
            ? `${input.home}${written.slice(1)}`
            : written,
        );
        if (path === '' || inside(path)) {
          continue;
        }
        const under = (child: string, parent: string) => child === parent ||
          child.startsWith(`${parent}/`);
        // The private HOME sits under the run directory, which a parent leak
        // root (the checkout's parent) may contain: inside it, only a leak
        // root that lies inside it counts. The real home's agent directories
        // are outside it, so they stay leaks.
        const privateHome = input.home !== undefined && under(path, input.home)
          ? input.home
          : undefined;
        const leak = input.leakRoots.some(
          (root) => under(path, root) && (privateHome === undefined || under(root, privateHome)),
        );
        if (
          !leak &&
          (input.allowedRoots.some((root) => path.startsWith(root)) ||
          !reviewedTopLevel.test(written))
        ) {
          continue;
        }
        const severity = leak ? 'leak' : 'review';
        if (findings.get(path)?.severity !== 'leak') {
          findings.set(path, { path, severity });
        }
      }
    }
  }
  return [...findings.values()].sort((left, right) => left.path.localeCompare(right.path));
}

/** Markers from other conditions that appear in what the replicate received or wrote. */
export function leakedMarkers(summary: TranscriptSummary, markers: readonly string[]): string[] {
  const seen = new Set([
    ...distinctiveLines(summary.receivedText, 1),
    ...distinctiveLines(summary.assistantText, 1),
  ]);
  const haystack = `${summary.receivedText}\n${summary.assistantText}`.replace(/\s+/g, ' ');
  return markers.filter((marker) => seen.has(marker) || haystack.includes(marker));
}

/**
 * Signs that the session was cut off by the machine or the network rather
 * than ending on its own: no result event, exhausted API retries, or a
 * stream the CLI had to resume. A replicate with any of these is rerun and
 * not graded, like a leaked one (a deviation reported with the results).
 */
export function infrastructureFailures(
  jsonl: string,
  run: { readonly agentTimedOut: boolean; readonly check: number | null; readonly changesetPolicy: number | null },
): string[] {
  const failures: string[] = [];
  let maxAttempt = 0;
  let maxRetries = Number.POSITIVE_INFINITY;
  let resumed = 0;
  let ended = false;
  for (const line of jsonl.split('\n')) {
    if (line.trim() === '') {
      continue;
    }
    let event: unknown;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isRecord(event)) {
      continue;
    }
    if (event['type'] === 'result') {
      ended = true;
    } else if (event['type'] === 'system' && event['subtype'] === 'api_retry') {
      const attempt = event['attempt'];
      const limit = event['max_retries'];
      if (typeof attempt === 'number') {
        maxAttempt = Math.max(maxAttempt, attempt);
      }
      if (typeof limit === 'number') {
        maxRetries = limit;
      }
    } else if (
      event['type'] === 'user' &&
      event['isSynthetic'] === true &&
      line.includes('cut off mid-stream')
    ) {
      resumed += 1;
    }
  }
  if (run.agentTimedOut) {
    failures.push('agent timed out');
  }
  if (!ended) {
    failures.push('no result event');
  }
  if (maxAttempt >= maxRetries) {
    failures.push(`API retries exhausted (${String(maxAttempt)})`);
  }
  if (resumed > 0) {
    failures.push(`stream cut off ${String(resumed)} time(s)`);
  }
  if (run.check === null || run.changesetPolicy === null) {
    failures.push('post-run checks did not finish');
  }
  return failures;
}
