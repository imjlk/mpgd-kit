// Agent-text conditions for the ablation in docs/AGENT_TEXT_ABLATION.md.
// Everything here is a pure function of file paths and file contents, so the
// condition trees can be rebuilt from any base commit and tested offline.

export type ConditionId = 'A' | 'B' | 'C';

export const conditionIds: readonly ConditionId[] = ['A', 'B', 'C'];

/** A file edit that turns the base tree into a condition tree. */
export type ConditionEdit =
  | { readonly kind: 'write'; readonly path: string; readonly content: string }
  | { readonly kind: 'delete'; readonly path: string };

/** Files that `pnpm validate:starter-workflow` requires to exist; condition C stubs them. */
export const checkRequiredAgentFiles: readonly string[] = [
  '.codex/agents/codebase-explorer.toml',
  '.codex/agents/phaser-scene-builder.toml',
  '.codex/agents/game-block-author.toml',
  '.codex/agents/platform-adapter-author.toml',
  '.codex/agents/apps-in-toss-integrator.toml',
  '.codex/agents/monetization-guard.toml',
  '.codex/agents/reviewer.toml',
  '.agents/skills/create-game-block/SKILL.md',
  '.agents/skills/evolve-phaser-starter/SKILL.md',
  '.agents/skills/add-platform-adapter/SKILL.md',
  'examples/phaser-starter/AGENTS.md',
];

export const rulesHeading = '## Rules no check covers';
export const minimalCheckLine = '- `pnpm check` before finishing.';

interface MarkdownSections {
  /** Text before the first `## ` heading, without trailing blank lines. */
  readonly preamble: string;
  readonly sections: readonly { readonly heading: string; readonly body: string }[];
}

export function splitMarkdownSections(text: string): MarkdownSections {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const preamble: string[] = [];
  const sections: { heading: string; body: string[] }[] = [];
  for (const line of lines) {
    if (line.startsWith('## ')) {
      sections.push({ heading: line.trimEnd(), body: [] });
    } else if (sections.length === 0) {
      preamble.push(line);
    } else {
      sections[sections.length - 1]?.body.push(line);
    }
  }
  return {
    preamble: trimBlankEdges(preamble).join('\n'),
    sections: sections.map(({ heading, body }) => ({
      heading,
      body: trimBlankEdges(body).join('\n'),
    })),
  };
}

function trimBlankEdges(lines: readonly string[]): string[] {
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start]?.trim() === '') {
    start += 1;
  }
  while (end > start && lines[end - 1]?.trim() === '') {
    end -= 1;
  }
  return lines.slice(start, end);
}

function firstLine(text: string): string {
  const line = text.split('\n').find((candidate) => candidate.trim() !== '');
  if (line === undefined) {
    throw new Error('Root AGENTS.md is empty.');
  }
  return line;
}

/** Condition B root: the first line and the "Rules no check covers" section, verbatim. */
export function rootRulesOnly(text: string): string {
  const { preamble, sections } = splitMarkdownSections(text);
  const rules = sections.find(({ heading }) => heading === rulesHeading);
  if (rules === undefined) {
    throw new Error(`Root AGENTS.md has no "${rulesHeading}" section.`);
  }
  return `${firstLine(preamble)}\n\n${rules.heading}\n\n${rules.body}\n`;
}

/** Condition C root: the first line and the one check line. */
export function rootMinimal(text: string): string {
  const { preamble } = splitMarkdownSections(text);
  return `${firstLine(preamble)}\n\n${minimalCheckLine}\n`;
}

/** Content-free stand-in that keeps the repository checks passing. */
export function stubFor(path: string): string {
  if (path.endsWith('.toml')) {
    const name = /([^/]+)\.toml$/.exec(path)?.[1] ?? 'agent';
    return `name = "${name}"\ndescription = "No content."\ndeveloper_instructions = ""\n`;
  }
  if (path.endsWith('/SKILL.md')) {
    const name = /([^/]+)\/SKILL\.md$/.exec(path)?.[1] ?? 'skill';
    return `---\nname: ${name}\ndescription: No content.\n---\n`;
  }
  if (path.endsWith('AGENTS.md')) {
    return '# Agent Instructions\n';
  }
  throw new Error(`No stub form for ${path}.`);
}

/** Kit-owned agent text outside the root file: what condition C removes. */
export function isKitDomainAgentText(path: string): boolean {
  return (
    /^\.codex\/agents\/[^/]+\.toml$/.test(path)
    || path.startsWith('.agents/skills/')
    || /^examples\/[^/]+\/AGENTS\.md$/.test(path)
    || /^examples\/[^/]+\/\.agents\//.test(path)
  );
}

/** Generated-game text shipped by @mpgd/cli: kept unchanged in every condition. */
export function isTemplateAgentText(path: string): boolean {
  return /^packages\/cli\/templates\/[^/]+\/(?:AGENTS\.md|\.agents\/)/.test(path);
}

/**
 * Edits from the base tree to a condition tree. `files` lists the base tree's
 * paths; `read` returns a base file's content.
 */
export function conditionEdits(
  condition: ConditionId,
  files: readonly string[],
  read: (path: string) => string,
): ConditionEdit[] {
  if (condition === 'A') {
    return [];
  }
  const root = read('AGENTS.md');
  if (condition === 'B') {
    return [{ kind: 'write', path: 'AGENTS.md', content: rootRulesOnly(root) }];
  }
  const edits: ConditionEdit[] = [{ kind: 'write', path: 'AGENTS.md', content: rootMinimal(root) }];
  const required = new Set(checkRequiredAgentFiles);
  for (const path of files.filter(isKitDomainAgentText).sort()) {
    edits.push(
      required.has(path)
        ? { kind: 'write', path, content: stubFor(path) }
        : { kind: 'delete', path },
    );
  }
  return edits;
}

/** Normalized lines of at least `minLength` characters, for leak detection. */
export function distinctiveLines(text: string, minLength = 32): string[] {
  return text
    .split('\n')
    .map((line) => line.replace(/^[\s>*#-]+/, '').replace(/\s+/g, ' ').trim())
    .filter((line) => line.length >= minLength);
}

/**
 * Lines of agent text present in condition A and absent from the given
 * condition: seeing any of them in a replicate's transcript is a leak.
 */
export function removedTextMarkers(
  aTexts: readonly string[],
  conditionTexts: readonly string[],
): string[] {
  const kept = new Set(conditionTexts.flatMap((text) => distinctiveLines(text)));
  const markers = new Set<string>();
  for (const line of aTexts.flatMap((text) => distinctiveLines(text))) {
    if (!kept.has(line)) {
      markers.add(line);
    }
  }
  return [...markers].sort();
}
