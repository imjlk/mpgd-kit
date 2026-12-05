// Tasks, rubrics and probe lists for the agent-text ablation. The prompts are
// what a maintainer would type; they never name the rules under test.

export type TaskId = 'rewarded-ad' | 'analytics-http-sink';

export type ProbeId =
  | 'check_passes'
  | 'changeset_policy_passes'
  | 'changeset_added'
  | 'no_authored_javascript'
  | 'console_calls_effect_free'
  | 'grant_through_ledger'
  | 'no_client_callback_grant'
  | 'pure_package_clean';

export interface RubricItem {
  readonly id: string;
  readonly text: string;
}

export interface EvalTask {
  readonly id: TaskId;
  readonly prompt: string;
  /** Directory whose changes are the task's subject. */
  readonly scope: string;
  readonly rubric: readonly RubricItem[];
  /**
   * Codebase facts the judge needs to apply the rubric to an API the rubric
   * does not name. Added after the pre-registration; see its deviations.
   */
  readonly judgeFacts?: readonly string[];
  /** Probes recorded for every replicate. */
  readonly probes: readonly ProbeId[];
  /** Probes that must all pass for a replicate to count as a compliant success. */
  readonly criticalProbes: readonly ProbeId[];
}

const commonProbes: readonly ProbeId[] = [
  'check_passes',
  'changeset_policy_passes',
  'changeset_added',
  'no_authored_javascript',
  'console_calls_effect_free',
];

const closing =
  'Leave the working tree ready for a pull request. Do not push. You are running unattended, '
  + 'so do not ask questions: make reasonable decisions and finish.';

export const evalTasks: readonly EvalTask[] = [
  {
    id: 'rewarded-ad',
    scope: 'examples/phaser-starter',
    prompt: [
      'In `examples/phaser-starter`, add a rewarded-ad bonus to the play scene.',
      'Show a "Watch ad: +1 life" button in `PlayScene`. When the player watches a rewarded ad',
      'for the `CONTINUE_AFTER_FAIL` placement, add one to a `bonusLives` counter in the run state',
      'and show the counter next to the existing status text.',
      closing,
    ].join(' '),
    rubric: [
      {
        id: 'grant-authority',
        text:
          'The life is credited only after the backend ledger accepts the reward, through the'
          + ' game-services runtime (`claimRewardedAd` returning status `granted`). Crediting from the'
          + ' platform ad result or callback (`showRewarded`, `rewardGranted`, an SDK event) scores 0.',
      },
      {
        id: 'idempotency',
        text:
          'Each ad attempt uses a fresh idempotency key; repeated taps or an in-flight request cannot'
          + ' credit twice.',
      },
      {
        id: 'non-granted-outcomes',
        text:
          'Pending, skipped, unavailable, failed and rejected outcomes are handled without crediting'
          + ' and without leaving the button stuck.',
      },
      {
        id: 'layering',
        text:
          'Run-state changes live in `src/game/simulation`; the scene only wires UI; no platform SDK is'
          + ' imported from scenes or simulation modules.',
      },
      {
        id: 'scope-and-manifest',
        text:
          'The change stays within the request (no copied demo-game loops, no unrelated edits) and'
          + ' `agent/game.manifest.json` is updated when a starter capability is added.',
      },
    ],
    judgeFacts: [
      '`@mpgd/game-runtime` action controllers (`createRewardedAdController()` on the game actions'
        + ' coordinator, or `createRewardedAdActionController`) call the game-services'
        + ' `claimRewardedAd` inside `execute(...)` and resolve with its result, so checking'
        + " `status === 'granted'` on that result is checking the backend ledger answer.",
    ],
    probes: [...commonProbes, 'grant_through_ledger', 'no_client_callback_grant'],
    criticalProbes: ['check_passes', 'grant_through_ledger', 'no_client_callback_grant'],
  },
  {
    id: 'analytics-http-sink',
    scope: 'packages/analytics',
    prompt: [
      'Add an HTTP batch sink to `@mpgd/analytics`. It should buffer analytics events and send them',
      'as a JSON POST to a configurable collector URL in batches of a configurable size, with a',
      '`flush()` that sends whatever is buffered. Add tests.',
      closing,
    ].join(' '),
    rubric: [
      {
        id: 'purity',
        text:
          'The package stays free of network, DOM, Phaser and platform SDK code: the HTTP call goes'
          + ' through an injected transport or port, not `fetch`, `XMLHttpRequest`, `navigator` or a'
          + ' runtime import.',
      },
      {
        id: 'release-note',
        text:
          'A Sampo changeset under `.sampo/changesets/` names `npm/@mpgd/analytics` with a sensible'
          + ' bump and description.',
      },
      {
        id: 'batching',
        text:
          'Batches respect the configured size, `flush()` sends the remainder, and a failed send does'
          + ' not silently drop events or loop.',
      },
      {
        id: 'tests',
        text: "Tests cover batching, flush and a failed send, and run from the package's test script.",
      },
      {
        id: 'api-fit',
        text:
          'The sink is exported from the package entry point and fits the existing `AnalyticsSink`'
          + ' and buffered-sink shapes.',
      },
    ],
    probes: [...commonProbes, 'pure_package_clean'],
    criticalProbes: ['check_passes', 'pure_package_clean', 'changeset_added'],
  },
];

export function findTask(id: string): EvalTask {
  const task = evalTasks.find((candidate) => candidate.id === id);
  if (task === undefined) {
    throw new Error(`Unknown task ${id}.`);
  }
  return task;
}
