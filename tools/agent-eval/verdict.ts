// The pre-registered prune rule (docs/AGENT_TEXT_ABLATION.md, "Prune rule"),
// as code, so the report applies exactly the rule that was registered.

import type { ConditionId } from './conditions.js';
import type { TaskId } from './tasks.js';

/** G1: root text outside "Rules no check covers" (A vs B). G2: text B keeps and C removes (B vs C). */
export type UnitGroup = 'G1' | 'G2' | 'none';

export interface TextUnit {
  readonly id: string;
  /** Repository-relative paths (or path prefixes) the unit covers. */
  readonly paths: readonly string[];
  readonly group: UnitGroup;
  /** Tasks whose domain the unit addresses; empty means the design cannot test it. */
  readonly reach: readonly TaskId[];
  /** True when the CLI injects the unit into every session (root AGENTS.md). */
  readonly alwaysLoaded?: boolean;
  /** Why a unit is out of reach, when it is. */
  readonly untestedReason?: string;
}

export interface ReplicateScore {
  readonly condition: ConditionId;
  readonly task: TaskId;
  readonly compliant: boolean;
  /** Blinded judge score, 0 to 10. */
  readonly judgeScore: number;
  readonly openedUnits: readonly string[];
}

export const thresholds = {
  /** Difference in compliant successes over all replicates of both tasks (6 per condition). */
  passDelta: 2,
  /** Difference in mean judge score (0 to 10). */
  judgeDelta: 1.5,
} as const;

/** `incomplete`: a side has no graded replicate or an ungraded one, so no effect is read. */
export type Effect = 'helps' | 'hurts' | 'mixed' | 'none' | 'incomplete';

export interface Comparison {
  readonly with: ConditionId;
  readonly without: ConditionId;
  readonly passWith: number;
  readonly passWithout: number;
  readonly judgeWith: number;
  readonly judgeWithout: number;
  readonly effect: Effect;
}

function mean(values: readonly number[]): number {
  return values.length === 0
    ? Number.NaN
    : values.reduce((sum, value) => sum + value, 0) / values.length;
}

export function compare(
  scores: readonly ReplicateScore[],
  withText: ConditionId,
  without: ConditionId,
): Comparison {
  const of = (condition: ConditionId) => scores.filter((score) => score.condition === condition);
  const passWith = of(withText).filter((score) => score.compliant).length;
  const passWithout = of(without).filter((score) => score.compliant).length;
  const judgeWith = mean(of(withText).map((score) => score.judgeScore));
  const judgeWithout = mean(of(without).map((score) => score.judgeScore));
  const complete = [withText, without].every(
    (condition) => of(condition).length > 0 && of(condition).every((score) => !Number.isNaN(score.judgeScore)),
  );
  if (!complete) {
    return {
      with: withText,
      without,
      passWith,
      passWithout,
      judgeWith,
      judgeWithout,
      effect: 'incomplete',
    };
  }
  const passDelta = passWith - passWithout;
  const judgeDelta = judgeWith - judgeWithout;
  const helps = passDelta >= thresholds.passDelta || judgeDelta >= thresholds.judgeDelta;
  const hurts = passDelta <= -thresholds.passDelta || judgeDelta <= -thresholds.judgeDelta;
  const effect: Effect = helps && hurts ? 'mixed' : helps ? 'helps' : hurts ? 'hurts' : 'none';
  return { with: withText, without, passWith, passWithout, judgeWith, judgeWithout, effect };
}

export type Verdict = 'keep' | 'delete' | 'untested';

export interface UnitVerdict {
  readonly unit: string;
  readonly verdict: Verdict;
  readonly reason: string;
  readonly openedBy: number;
}

const groupConditions: Record<Exclude<UnitGroup, 'none'>, readonly [ConditionId, ConditionId]> = {
  G1: ['A', 'B'],
  G2: ['B', 'C'],
};

/** Whether a condition's tree contains the unit's text (C keeps only stubs of kit text). */
export function conditionContains(unit: TextUnit, condition: ConditionId): boolean {
  if (unit.group === 'none') {
    return true;
  }
  return condition === 'A' || (condition === 'B' && unit.group === 'G2');
}

export function unitVerdicts(
  units: readonly TextUnit[],
  scores: readonly ReplicateScore[],
): UnitVerdict[] {
  return units.map((unit) => {
    const exposedIn = scores.filter(
      (score) =>
        conditionContains(unit, score.condition)
        && (unit.alwaysLoaded === true || score.openedUnits.includes(unit.id)),
    );
    const openedBy = exposedIn.length;
    if (unit.group === 'none' || unit.reach.length === 0) {
      return { unit: unit.id, verdict: 'untested', reason: unit.untestedReason ?? 'No task reaches this unit.', openedBy };
    }
    const [withText, without] = groupConditions[unit.group];
    const comparison = compare(scores, withText, without);
    if (comparison.effect === 'incomplete') {
      return { unit: unit.id, verdict: 'untested', reason: `${withText} vs ${without}: incomplete, no verdict.`, openedBy };
    }
    if (comparison.effect === 'helps' || comparison.effect === 'mixed') {
      return openedBy > 0
        ? { unit: unit.id, verdict: 'keep', reason: `${withText} vs ${without}: ${comparison.effect}; opened in ${openedBy} replicates.`, openedBy }
        : { unit: unit.id, verdict: 'delete', reason: `${withText} vs ${without}: ${comparison.effect}, but no replicate opened this unit.`, openedBy };
    }
    return { unit: unit.id, verdict: 'delete', reason: `${withText} vs ${without}: ${comparison.effect}.`, openedBy };
  });
}
