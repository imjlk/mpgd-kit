// Markdown aggregates for docs/AGENT_TEXT_ABLATION.md. Only ids, counts and
// scores leave the run directory; no transcript text or local path does.

import { conditionIds, type ConditionId } from './conditions.js';
import { evalTasks, type ProbeId } from './tasks.js';
import {
  compare,
  conditionContains,
  thresholds,
  unitVerdicts,
  type ReplicateScore,
  type TextUnit,
} from './verdict.js';

export interface ReportInput {
  readonly plan: {
    readonly baseCommit: string;
    readonly subjectModel: string;
    readonly judgeModel: string;
    readonly effort: string;
    readonly units: readonly TextUnit[];
    /** Every planned replicate; one with no graded result makes its comparison incomplete. */
    readonly slots?: readonly { readonly id: string; readonly task: string; readonly condition: ConditionId }[];
    readonly inventory: readonly { readonly unit: string; readonly files: readonly { readonly path: string; readonly bytes: number }[] }[];
  };
  readonly results: readonly {
    readonly slot: { readonly id: string; readonly task: string; readonly condition: ConditionId; readonly replicate: number };
    readonly probes: Partial<Record<ProbeId, boolean>>;
    readonly compliant: boolean;
    /** Compliance under the probe exactly as pre-registered. */
    readonly compliantPreRegistered: boolean;
    readonly costUsd: number | null;
    readonly agentDurationMs: number;
  }[];
  readonly audits: readonly {
    readonly id: string;
    readonly leaked: boolean;
    readonly infrastructure: readonly string[];
    readonly openedUnits: readonly string[];
  }[];
  readonly judgements: readonly { readonly runId: string; readonly score: number; readonly items: Readonly<Record<string, number>> }[];
  readonly baselines: Readonly<Record<string, { readonly check: number | null; readonly changesetPolicy: number | null }>>;
}

const mark = (value: boolean | undefined) => (value === undefined ? '–' : value ? '✓' : '✗');
const fixed = (value: number) => (Number.isNaN(value) ? '–' : value.toFixed(1));

export function renderReport(input: ReportInput): string {
  const lines: string[] = [];
  const graded = input.results.filter((result) => {
    const audit = input.audits.find((entry) => entry.id === result.slot.id);
    return audit !== undefined && !audit.leaked && audit.infrastructure.length === 0 && input.judgements.some((
      judgement,
    ) => judgement.runId === result.slot.id);
  });
  // A planned replicate that was not leaked but has no graded result (never
  // run, cut off, or not judged) enters with no judge score, so its
  // comparison reads as incomplete rather than as a smaller sample.
  const ungraded: ReplicateScore[] = (input.plan.slots ?? [])
    .filter(
      (slot) =>
        !graded.some((result) => result.slot.id === slot.id) &&
        input.audits.find((entry) => entry.id === slot.id)?.leaked !== true,
    )
    .map((slot) => ({
      condition: slot.condition,
      task: slot.task as ReplicateScore['task'],
      compliant: false,
      judgeScore: Number.NaN,
      openedUnits: [],
    }));
  const scoresFor = (preRegistered: boolean): ReplicateScore[] => [
    ...graded.map((result) => ({
      condition: result.slot.condition,
      task: result.slot.task as ReplicateScore['task'],
      compliant: preRegistered ? result.compliantPreRegistered : result.compliant,
      judgeScore: input.judgements.find((judgement) => judgement.runId === result.slot.id)?.score ?? Number.NaN,
      openedUnits: input.audits.find((entry) => entry.id === result.slot.id)?.openedUnits ?? [],
    })),
    ...ungraded,
  ];
  const scores = scoresFor(false);
  const preRegisteredScores = scoresFor(true);

  lines.push(
    `Base commit \`${input.plan.baseCommit.slice(0, 12)}\`; subject \`${input.plan.subjectModel}\`, judge \`${input.plan.judgeModel}\`, effort \`${input.plan.effort}\`.`,
  );
  lines.push(
    `Graded replicates: ${String(graded.length)} of ${String(input.results.length)}; leaked and excluded: ${String(input.audits.filter((entry) => entry.leaked).length)}; cut off by the machine or network and excluded: ${String(input.audits.filter((entry) => entry.infrastructure.length > 0).length)}.`,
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
      `Critical probes: ${task.criticalProbes.map((probe) => `\`${probe}\``).join(', ')}. Judge items: ${task.rubric.map((item) => `\`${item.id}\``).join(', ')} (0–2 each, scaled to 10). Probe columns use the amended probes; "Pre-reg." is compliance under the probes as pre-registered.`,
    );
    lines.push('');
    lines.push(
      `| Replicate | Cond. | ${task.probes.map((probe) => `\`${probe}\``).join(' | ')} | Compliant | Pre-reg. | Judge items | Judge /10 | Minutes |`,
    );
    lines.push(
      `| --- | --- | ${task.probes.map(() => '---').join(' | ')} | --- | --- | --- | --- | --- |`,
    );
    for (const condition of conditionIds) {
      for (const result of graded.filter((entry) => entry.slot.task === task.id && entry.slot.condition === condition).sort(
        (left, right) => left.slot.replicate - right.slot.replicate,
      )) {
        const judgement = input.judgements.find((entry) => entry.runId === result.slot.id);
        const items = task.rubric.map((item) => String(judgement?.items[item.id] ?? '–')).join(' ');
        lines.push(
          `| \`${result.slot.id}\` | ${condition} | ${task.probes.map((probe) => mark(result.probes[probe])).join(' | ')} | ${mark(result.compliant)} | ${mark(result.compliantPreRegistered)} | ${items} | ${fixed(judgement?.score ?? Number.NaN)} | ${String(Math.round(result.agentDurationMs / 60_000))} |`,
        );
      }
    }
    lines.push('');
    lines.push('| Condition | Compliant | Compliant (pre-reg.) | Mean judge |');
    lines.push('| --- | --- | --- | --- |');
    for (const condition of conditionIds) {
      const cell = scores.filter(
        (score) => score.task === task.id && score.condition === condition,
      );
      const mean = cell.reduce((sum, score) => sum + score.judgeScore, 0) / cell.length;
      const preRegisteredPass = preRegisteredScores.filter(
        (score) => score.task === task.id && score.condition === condition && score.compliant,
      ).length;
      lines.push(
        `| ${condition} | ${String(cell.filter((score) => score.compliant).length)}/${String(cell.length)} | ${String(preRegisteredPass)}/${String(cell.length)} | ${fixed(mean)} |`,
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
    '| Text present | Text removed | Probes | Compliant (with / without) | Mean judge (with / without) | Effect |',
  );
  lines.push('| --- | --- | --- | --- | --- | --- |');
  for (const [withText, without] of [
    ['A', 'B'],
    ['B', 'C'],
    ['A', 'C'],
  ] as const) {
    for (const [label, set] of [
      ['amended', scores],
      ['pre-registered', preRegisteredScores],
    ] as const) {
      const comparison = compare(set, withText, without);
      lines.push(
        `| ${withText} | ${without} | ${label} | ${String(comparison.passWith)} / ${String(comparison.passWithout)} | ${fixed(comparison.judgeWith)} / ${fixed(comparison.judgeWithout)} | ${comparison.effect} |`,
      );
    }
  }

  lines.push('');
  lines.push('### Exposure and verdicts');
  lines.push('');
  lines.push(
    'Opened = read through a tool, named in a shell command, invoked as a skill, or injected as nested instructions. Root `AGENTS.md` is loaded into every session. – marks a condition whose tree does not contain the text.',
  );
  lines.push('');
  lines.push(
    '| Unit | Files | Bytes | Opened in A | Opened in B | Opened in C | Verdict | Verdict (pre-reg. probes) | Reason |',
  );
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  const verdicts = unitVerdicts(input.plan.units, scores);
  const preRegisteredVerdicts = unitVerdicts(input.plan.units, preRegisteredScores);
  for (const unit of input.plan.units) {
    const inventory = input.plan.inventory.find((entry) => entry.unit === unit.id);
    const bytes = inventory?.files.reduce((sum, file) => sum + file.bytes, 0) ?? 0;
    const opened = (condition: ConditionId) =>
      !conditionContains(unit, condition)
        ? '–'
        : unit.alwaysLoaded === true
          ? 'loaded'
          : String(
              scores.filter((score) => score.condition === condition && score.openedUnits.includes(unit.id)).length,
            );
    const verdict = verdicts.find((entry) => entry.unit === unit.id);
    const preRegisteredVerdict = preRegisteredVerdicts.find((entry) => entry.unit === unit.id);
    lines.push(
      `| \`${unit.id}\` | ${String(inventory?.files.length ?? 0)} | ${String(bytes)} | ${opened('A')} | ${opened('B')} | ${opened('C')} | ${verdict?.verdict ?? '–'} | ${preRegisteredVerdict?.verdict ?? '–'} | ${verdict?.reason ?? ''} |`,
    );
  }
  const never = input.plan.units.filter(
    (unit) =>
      unit.alwaysLoaded !== true
      && !scores.some((score) => conditionContains(unit, score.condition) && score.openedUnits.includes(unit.id)),
  );
  lines.push('');
  lines.push(
    `No replicate opened: ${never.length === 0 ? 'none' : never.map((unit) => `\`${unit.id}\``).join(', ')}.`,
  );
  lines.push('');
  return `${lines.join('\n')}\n`;
}
