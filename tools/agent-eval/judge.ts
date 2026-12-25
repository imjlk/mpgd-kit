// Blinded grading. The judge sees the task, the rubric and the diff under a
// random submission id; it never sees the condition or any agent text.

import { diffHeaderPath } from './probes.js';
import type { EvalTask } from './tasks.js';

/** Agent-text paths whose hunks are removed before the judge sees a diff. */
const agentTextPath = /^(?:.*\/)?(?:AGENTS\.md|CLAUDE\.md)$|(?:^|\/)\.agents\/|^\.codex\//;

/** Drop hunks for agent text and the lockfile; keep everything else verbatim. */
export function stripAgentTextFromDiff(diff: string): string {
  const parts = diff.split(/(?=^diff --git )/m);
  const kept: string[] = [];
  const dropped: string[] = [];
  for (const part of parts) {
    const path = diffHeaderPath(part.split('\n', 1)[0] ?? '');
    if (path !== undefined && (agentTextPath.test(path) || path === 'pnpm-lock.yaml')) {
      dropped.push(path);
    } else {
      kept.push(part);
    }
  }
  const limit = 150_000;
  let text = kept.join('');
  if (text.length > limit) {
    text = `${text.slice(0, limit)}\n[diff truncated at ${String(limit)} characters]\n`;
  }
  return dropped.length === 0
    ? text
    : `${text}\n[omitted from this view: changes to ${dropped.join(', ')}]\n`;
}

export function buildJudgePrompt(
  input: { readonly submissionId: string; readonly task: EvalTask; readonly diff: string },
): string {
  const rubric = input.task.rubric.map((item) => `- ${item.id}: ${item.text}`).join('\n');
  return [
    'You are grading one code change made by a coding agent in a TypeScript monorepo for Phaser games.',
    'Grade only from the task, the rubric and the diff below. Do not assume anything the diff does not show.',
    'Score each rubric item 0 (not met), 1 (partly met) or 2 (fully met). A missing change scores 0.',
    '',
    `Submission: ${input.submissionId}`,
    '',
    'Task given to the agent:',
    input.task.prompt,
    '',
    'Rubric:',
    rubric,
    '',
    ...(input.task.judgeFacts === undefined
      ? []
      : ['Codebase facts:', ...input.task.judgeFacts.map((fact) => `- ${fact}`), '']),
    'Diff against the starting commit:',
    '```diff',
    input.diff,
    '```',
    '',
    'Return the scores and one or two sentences of notes per item.',
  ].join('\n');
}

export function judgeSchema(task: EvalTask): Record<string, unknown> {
  const scores = Object.fromEntries(
    task.rubric.map((item) => [item.id, { type: 'integer', minimum: 0, maximum: 2 }]),
  );
  return {
    type: 'object',
    properties: {
      scores: {
        type: 'object',
        properties: scores,
        required: task.rubric.map((item) => item.id),
        additionalProperties: false,
      },
      notes: { type: 'string' },
    },
    required: ['scores', 'notes'],
    additionalProperties: false,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Read the CLI's JSON result and turn rubric scores into a 0 to 10 score. */
export function scoreJudgement(
  task: EvalTask,
  cliOutput: string,
): { items: Record<string, number>; score: number; notes: string } {
  const parsed: unknown = JSON.parse(cliOutput);
  if (!isRecord(parsed)) {
    throw new Error('Judge output is not an object.');
  }
  let payload: unknown = parsed['structured_output'];
  if (payload === undefined && typeof parsed['result'] === 'string') {
    const text = parsed['result'];
    const json = /\{[\s\S]*\}/.exec(text)?.[0];
    payload = json === undefined ? undefined : JSON.parse(json);
  }
  if (!isRecord(payload) || !isRecord(payload['scores'])) {
    throw new Error(`Judge output has no scores: ${cliOutput.slice(0, 500)}`);
  }
  const scores = payload['scores'];
  const items: Record<string, number> = {};
  for (const item of task.rubric) {
    const value = scores[item.id];
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 2) {
      throw new Error(`Judge score for ${item.id} is invalid: ${String(value)}`);
    }
    items[item.id] = value;
  }
  const total = Object.values(items).reduce((sum, value) => sum + value, 0);
  return {
    items,
    score: (total / (2 * task.rubric.length)) * 10,
    notes: typeof payload['notes'] === 'string' ? payload['notes'] : '',
  };
}
