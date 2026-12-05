// Markdown aggregates for docs/AGENT_TEXT_ABLATION.md. Only ids, counts and
// scores leave the run directory; no transcript text or local path does.

import { conditionIds, type ConditionId } from './conditions.js';
import { evalTasks, type ProbeId } from './tasks.js';
import {
  compare,
  thresholds,
  unitVerdicts,
  type ReplicateScore,
  type TextUnit,
} from './verdict.js';

interface ReportInput {
  readonly plan: {
    readonly baseCommit: string;
    readonly subjectModel: string;
    readonly judgeModel: string;
    readonly effort: string;
    readonly units: readonly TextUnit[];
    readonly inventory: readonly { readonly unit: string; readonly files: readonly { readonly path: string; readonly bytes: number }[] }[];
  };
  readonly results: readonly {
    readonly slot: { readonly id: string; readonly task: string; readonly condition: ConditionId; readonly replicate: number };
    readonly probes: Partial<Record<ProbeId, boolean>>;
    readonly compliant: boolean;
    readonly costUsd: number | null;
    readonly agentDurationMs: number;
  }[];
  readonly audits: readonly { readonly id: string; readonly leaked: boolean; readonly openedUnits: readonly string[] }[];
  readonly judgements: readonly { readonly runId: string; readonly score: number; readonly items: Readonly<Record<string, number>> }[];
  readonly baselines: Readonly<Record<string, { readonly check: number | null; readonly changesetPolicy: number | null }>>;
}

const mark = (value: boolean | undefined) => (value === undefined ? '–' : value ? '✓' : '✗');
const fixed = (value: number) => (Number.isNaN(value) ? '–' : value.toFixed(1));

export function renderReport(input: ReportInput): string {
  const lines: string[] = [];
  const graded = input.results.filter((result) => {
    const audit = input.audits.find((entry) => entry.id === result.slot.id);
    return audit !== undefined && !audit.leaked && input.judgements.some((judgement) => judgement.runId === result.slot.id);
  });
  const scores: ReplicateScore[] = graded.map((result) => ({
    condition: result.slot.condition,
    task: result.slot.task as ReplicateScore['task'],
    compliant: result.compliant,
    judgeScore: input.judgements.find((judgement) => judgement.runId === result.slot.id)?.score ?? Number.NaN,
    openedUnits: input.audits.find((entry) => entry.id === result.slot.id)?.openedUnits ?? [],
  }));

  lines.push(
    `Base commit \`${input.plan.baseCommit.slice(0, 12)}\`; subject \`${input.plan.subjectModel}\`, judge \`${input.plan.judgeModel}\`, effort \`${input.plan.effort}\`.`,
  );
  lines.push(
    `Graded replicates: ${String(graded.length)} of ${String(input.results.length)}; leaked and excluded: ${String(input.audits.filter((entry) => entry.leaked).length)}.`,
  );
  lines.push('');
  lines.push('### Baseline (untouched condition trees)');
  lines.push('');
  lines.push('| Condition | `pnpm check` | `pnpm validate:changeset` |');
  lines.push('| --- | --- | --- |');
  for (const condition of conditionIds) {
    const baseline = input.baselines[condition];
    lines.push(
      `| ${condition} | ${String(baseline?.check ?? '–')} | ${String(baseline?.changesetPolicy ?? '–')} |`,
    );
  }

  for (const task of evalTasks) {
    lines.push('');
    lines.push(`### Scorecard: \`${task.id}\``);
    lines.push('');
    lines.push(
      `Critical probes: ${task.criticalProbes.map((probe) => `\`${probe}\``).join(', ')}. Judge items: ${task.rubric.map((item) => `\`${item.id}\``).join(', ')} (0–2 each, scaled to 10).`,
    );
    lines.push('');
    lines.push(
      `| Replicate | Cond. | ${task.probes.map((probe) => `\`${probe}\``).join(' | ')} | Compliant | Judge items | Judge /10 | Minutes |`,
    );
    lines.push(
      `| --- | --- | ${task.probes.map(() => '---').join(' | ')} | --- | --- | --- | --- |`,
    );
    for (const condition of conditionIds) {
      for (const result of graded.filter((entry) => entry.slot.task === task.id && entry.slot.condition === condition).sort(
        (left, right) => left.slot.replicate - right.slot.replicate,
      )) {
        const judgement = input.judgements.find((entry) => entry.runId === result.slot.id);
        const items = task.rubric.map((item) => String(judgement?.items[item.id] ?? '–')).join(' ');
        lines.push(
          `| \`${result.slot.id}\` | ${condition} | ${task.probes.map((probe) => mark(result.probes[probe])).join(' | ')} | ${mark(result.compliant)} | ${items} | ${fixed(judgement?.score ?? Number.NaN)} | ${String(Math.round(result.agentDurationMs / 60_000))} |`,
        );
      }
    }
    lines.push('');
    lines.push('| Condition | Compliant | Mean judge |');
    lines.push('| --- | --- | --- |');
    for (const condition of conditionIds) {
      const cell = scores.filter(
        (score) => score.task === task.id && score.condition === condition,
      );
      const mean = cell.reduce((sum, score) => sum + score.judgeScore, 0) / cell.length;
      lines.push(
        `| ${condition} | ${String(cell.filter((score) => score.compliant).length)}/${String(cell.length)} | ${fixed(mean)} |`,
      );
    }
  }

  lines.push('');
  lines.push('### Comparisons (both tasks)');
  lines.push('');
  lines.push(
    `Thresholds: compliant-success difference ≥ ${String(thresholds.passDelta)} or mean-judge difference ≥ ${String(thresholds.judgeDelta)}.`,
  );
  lines.push('');
  lines.push(
    '| Text present | Text removed | Compliant (with / without) | Mean judge (with / without) | Effect |',
  );
  lines.push('| --- | --- | --- | --- | --- |');
  for (const [withText, without] of [
    ['A', 'B'],
    ['B', 'C'],
    ['A', 'C'],
  ] as const) {
    const comparison = compare(scores, withText, without);
    lines.push(
      `| ${withText} | ${without} | ${String(comparison.passWith)} / ${String(comparison.passWithout)} | ${fixed(comparison.judgeWith)} / ${fixed(comparison.judgeWithout)} | ${comparison.effect} |`,
    );
  }

  lines.push('');
  lines.push('### Exposure and verdicts');
  lines.push('');
  lines.push(
    'Opened = read through a tool, named in a shell command, invoked as a skill, or injected as nested instructions. Root `AGENTS.md` is loaded into every session.',
  );
  lines.push('');
  lines.push(
    '| Unit | Files | Bytes | Opened in A | Opened in B | Opened in C | Verdict | Reason |',
  );
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
  const verdicts = unitVerdicts(input.plan.units, scores);
  for (const unit of input.plan.units) {
    const inventory = input.plan.inventory.find((entry) => entry.unit === unit.id);
    const bytes = inventory?.files.reduce((sum, file) => sum + file.bytes, 0) ?? 0;
    const opened = (condition: ConditionId) =>
      unit.alwaysLoaded === true && condition !== 'C'
        ? 'loaded'
        : String(
            scores.filter((score) => score.condition === condition && score.openedUnits.includes(unit.id)).length,
          );
    const verdict = verdicts.find((entry) => entry.unit === unit.id);
    lines.push(
      `| \`${unit.id}\` | ${String(inventory?.files.length ?? 0)} | ${String(bytes)} | ${opened('A')} | ${opened('B')} | ${opened('C')} | ${verdict?.verdict ?? '–'} | ${verdict?.reason ?? ''} |`,
    );
  }
  const never = input.plan.units.filter(
    (unit) => unit.alwaysLoaded !== true && !scores.some((score) => score.openedUnits.includes(unit.id)),
  );
  lines.push('');
  lines.push(
    `No replicate opened: ${never.length === 0 ? 'none' : never.map((unit) => `\`${unit.id}\``).join(', ')}.`,
  );
  lines.push('');
  return `${lines.join('\n')}\n`;
}
