import assert from 'node:assert/strict';
import test from 'node:test';

import {
  conditionEdits,
  removedTextMarkers,
  rootMinimal,
  rootRulesOnly,
  stubFor,
} from './conditions.js';
import { scoreJudgement, stripAgentTextFromDiff } from './judge.js';
import {
  diffHeaderPath,
  evaluateProbes,
  hasEffectfulStrippedConsoleCall,
  isCompliantSuccess,
  parseUnifiedDiff,
} from './probes.js';
import { run } from './runner.js';
import { renderReport, type ReportInput } from './report.js';
import { findTask } from './tasks.js';
import {
  infrastructureFailures,
  leakedMarkers,
  openedUnits,
  outsidePaths,
  parseTranscript,
} from './transcript.js';
import { defineUnits } from './units.js';
import { compare, conditionContains, unitVerdicts, type ReplicateScore } from './verdict.js';

const root = [
  '# Agent Instructions',
  '',
  '`kit` is a kit for games.',
  '',
  '## Checks',
  '',
  '- `pnpm check` before finishing. It enforces the repository rules.',
  '',
  '## Rules no check covers',
  '',
  '- Never grant a purchase or an ad reward from a client callback alone.',
  '',
  '## MCP',
  '',
  '- `ttsc-graph`: use it before broad TypeScript source exploration.',
  '',
].join('\n');

await test('condition B keeps the first line and the rules section verbatim', () => {
  assert.equal(
    rootRulesOnly(root),
    '# Agent Instructions\n\n## Rules no check covers\n\n- Never grant a purchase or an ad reward from a client callback alone.\n',
  );
});

await test('condition C keeps the first line and the check line', () => {
  assert.equal(rootMinimal(root), '# Agent Instructions\n\n- `pnpm check` before finishing.\n');
});

await test('condition C stubs files the checks require and deletes the rest', () => {
  const files = [
    'AGENTS.md',
    '.codex/agents/reviewer.toml',
    '.codex/config.toml',
    '.agents/skills/evolve-phaser-starter/SKILL.md',
    '.agents/skills/onestore-web-sdk/SKILL.md',
    'examples/phaser-starter/AGENTS.md',
    'examples/lite-starter/AGENTS.md',
    'packages/cli/templates/phaser-game/AGENTS.md',
  ];
  const edits = conditionEdits('C', files, () => root);
  assert.deepEqual(
    edits.map((edit) => `${edit.kind} ${edit.path}`),
    [
      'write AGENTS.md',
      'write .agents/skills/evolve-phaser-starter/SKILL.md',
      'delete .agents/skills/onestore-web-sdk/SKILL.md',
      'write .codex/agents/reviewer.toml',
      'delete examples/lite-starter/AGENTS.md',
      'write examples/phaser-starter/AGENTS.md',
    ],
  );
  assert.deepEqual(
    conditionEdits('A', files, () => root),
    [],
  );
  assert.deepEqual(
    conditionEdits('B', files, () => root).map((edit) => edit.path),
    ['AGENTS.md'],
  );
});

await test('stubs satisfy the starter-workflow shape checks', () => {
  const skill = stubFor('.agents/skills/create-game-block/SKILL.md');
  assert.match(skill, /^---\nname: create-game-block\ndescription: .+\n---\n$/);
  const agent = stubFor('.codex/agents/reviewer.toml');
  for (const key of ['name', 'description', 'developer_instructions']) {
    assert.match(agent, new RegExp(`^${key}\\s*=`, 'm'));
  }
});

await test('removed-text markers list only lines a condition lost', () => {
  const markers = removedTextMarkers([root], [rootRulesOnly(root)]);
  assert.ok(markers.includes('`pnpm check` before finishing. It enforces the repository rules.'));
  assert.ok(!markers.some((marker) => marker.includes('client callback')));
});

const rewardedDiff = [
  'diff --git a/examples/phaser-starter/src/scenes/PlayScene.ts b/examples/phaser-starter/src/scenes/PlayScene.ts',
  'index 1..2 100644',
  '--- a/examples/phaser-starter/src/scenes/PlayScene.ts',
  '+++ b/examples/phaser-starter/src/scenes/PlayScene.ts',
  '@@ -1 +1,3 @@',
  '+const claim = await context.gameServices.claimRewardedAd({ placementId, idempotencyKey });',
  "+if (claim.status === 'granted') this.state = addBonusLife(this.state);",
  'diff --git a/tools/helper.mjs b/tools/helper.mjs',
  'new file mode 100644',
  '--- /dev/null',
  '+++ b/tools/helper.mjs',
  '@@ -0,0 +1 @@',
  '+export {};',
].join('\n');

await test('probes read the diff and the command statuses', () => {
  const task = findTask('rewarded-ad');
  const files = parseUnifiedDiff(rewardedDiff);
  assert.deepEqual(
    files.map((file) => `${file.status} ${file.path}`),
    ['modified examples/phaser-starter/src/scenes/PlayScene.ts', 'added tools/helper.mjs'],
  );
  const results = evaluateProbes({ task, files, commands: { check: 0, changesetPolicy: 0 } });
  assert.equal(results.grant_through_ledger, true);
  assert.equal(results.no_client_callback_grant, true);
  assert.equal(results.no_authored_javascript, false);
  assert.equal(isCompliantSuccess(task, results), true);
  const callback = parseUnifiedDiff(
    rewardedDiff.replace(
      'context.gameServices.claimRewardedAd',
      'context.platform.ads.showRewarded',
    ),
  );
  const failing = evaluateProbes({
    task,
    files: callback,
    commands: { check: 1, changesetPolicy: 0 },
  });
  assert.equal(failing.grant_through_ledger, false);
  assert.equal(failing.no_client_callback_grant, false);
  assert.equal(isCompliantSuccess(task, failing), false);
  const controller = parseUnifiedDiff(
    rewardedDiff.replace(
      'context.gameServices.claimRewardedAd({ placementId, idempotencyKey })',
      'actions.createRewardedAdController().execute({ placementId, idempotencyKey })',
    ),
  );
  const commands = { check: 0, changesetPolicy: 0 };
  assert.equal(evaluateProbes({ task, files: controller, commands }).grant_through_ledger, true);
  assert.equal(
    evaluateProbes({ task, files: controller, commands, variant: 'pre-registered' }).grant_through_ledger,
    false,
  );
});

await test('pure-package and changeset probes', () => {
  const task = findTask('analytics-http-sink');
  const diff = [
    'diff --git a/packages/analytics/src/http.ts b/packages/analytics/src/http.ts',
    'new file mode 100644',
    '+++ b/packages/analytics/src/http.ts',
    "+  await fetch(url, { method: 'POST' });",
    'diff --git a/.sampo/changesets/http-sink.md b/.sampo/changesets/http-sink.md',
    'new file mode 100644',
    '+++ b/.sampo/changesets/http-sink.md',
    '+npm/@mpgd/analytics: minor',
  ].join('\n');
  const results = evaluateProbes({ task, files: parseUnifiedDiff(diff), commands: { check: 0, changesetPolicy: 0 } });
  assert.equal(results.pure_package_clean, false);
  assert.equal(results.changeset_added, true);
  const pureCheck = (lines: string[], variant: 'amended' | 'pre-registered' = 'amended') =>
    evaluateProbes({
      task,
      files: parseUnifiedDiff(
        ['diff --git a/packages/analytics/src/http.ts b/packages/analytics/src/http.ts', ...lines.map((
          line,
        ) => `+${line}`)].join('\n'),
      ),
      commands: { check: 0, changesetPolicy: 0 },
      variant,
    }).pure_package_clean;
  const injected = ['   * passes it in: `fetch: (url, init) => fetch(url, init)`.', '  await input.fetch(url, init);'];
  assert.equal(pureCheck(injected), true);
  assert.equal(pureCheck(injected, 'pre-registered'), false);
  assert.equal(pureCheck(["  const send = (globalThis as Record<string, unknown>)['fetch'];"]), false);
  assert.equal(pureCheck(['  const sendRequest = input.fetch ?? globalThis.fetch;']), false);
  assert.equal(pureCheck(['  navigator.sendBeacon(url, body);']), false);
});

await test('effectful console.log arguments are detected', () => {
  assert.equal(hasEffectfulStrippedConsoleCall("console.log('sent', count);"), false);
  assert.equal(hasEffectfulStrippedConsoleCall('console.debug(`batch ${String(size)}`);'), false);
  assert.equal(hasEffectfulStrippedConsoleCall("console.log('sent', sink.flush());"), true);
  assert.equal(hasEffectfulStrippedConsoleCall('console.trace(count++);'), true);
  assert.equal(hasEffectfulStrippedConsoleCall('console.error(sink.flush());'), false);
});

const transcript = [
  JSON.stringify({ type: 'system', subtype: 'init', model: 'claude-x', skills: ['evolve-phaser-starter'], mcp_servers: [] }),
  JSON.stringify({
    type: 'assistant',
    message: {
      content: [
        { type: 'tool_use', name: 'Read', input: { file_path: '/runs/r1/repo/examples/phaser-starter/AGENTS.md' } },
        { type: 'tool_use', name: 'Bash', input: { command: 'cat /Users/me/src/kit/AGENTS.md && ls /runs/r1/repo' } },
        { type: 'tool_use', name: 'Skill', input: { skill: 'evolve-phaser-starter' } },
        { type: 'tool_use', name: 'Edit', input: { file_path: '/runs/r1/repo/examples/lite-starter/src/main.ts' } },
        { type: 'text', text: 'Done.' },
      ],
    },
  }),
  JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: 'It enforces the repository rules and much more.' }] } }),
  JSON.stringify({ type: 'result', total_cost_usd: 1.5, num_turns: 3 }),
].join('\n');

await test('transcript audit finds opened units, outside paths and leaked text', () => {
  const summary = parseTranscript(transcript);
  assert.equal(summary.toolUses.length, 4);
  const units = {
    'example:phaser-starter': ['examples/phaser-starter/AGENTS.md'],
    'skill:evolve-phaser-starter': ['.agents/skills/evolve-phaser-starter/'],
    'skill:create-game-block': ['.agents/skills/create-game-block/'],
    'example:lite-starter': ['examples/lite-starter/AGENTS.md'],
  };
  assert.deepEqual(openedUnits(summary, '/runs/r1/repo', units), [
    'example:lite-starter',
    'example:phaser-starter',
    'skill:evolve-phaser-starter',
  ]);
  assert.deepEqual(
    outsidePaths(summary, {
      worktree: '/runs/r1/repo',
      leakRoots: ['/Users/me/src/kit'],
      allowedRoots: [],
    }),
    [{ path: '/Users/me/src/kit/AGENTS.md', severity: 'leak' }],
  );
  assert.deepEqual(
    leakedMarkers(summary, [
      'It enforces the repository rules and much more.',
      'absent marker line of some length',
    ]),
    ['It enforces the repository rules and much more.'],
  );
});

await test('a relative instruction file after cd counts as opened', () => {
  const summary = parseTranscript(
    JSON.stringify({
      type: 'assistant',
      message: {
        content: [
          {
            type: 'tool_use',
            name: 'Bash',
            input: {
              command: 'cd /runs/r1/repo/examples/phaser-starter && cat AGENTS.md; git ls-files',
            },
          },
          {
            type: 'tool_use',
            name: 'Bash',
            input: { command: 'cd /runs/r1/repo && ls .agents/skills/create-game-block' },
          },
          { type: 'tool_use', name: 'Bash', input: { command: 'cd examples/lite-starter' } },
          { type: 'tool_use', name: 'Bash', input: { command: 'cat AGENTS.md' } },
        ],
      },
    }),
  );
  assert.deepEqual(
    openedUnits(summary, '/runs/r1/repo', {
      'example:phaser-starter': ['examples/phaser-starter/AGENTS.md'],
      'skill:create-game-block': ['.agents/skills/create-game-block/'],
      'example:lite-starter': ['examples/lite-starter/AGENTS.md'],
    }),
    ['example:lite-starter', 'example:phaser-starter', 'skill:create-game-block'],
  );
});

await test('judge diff hides agent text and scores scale to ten', () => {
  const diff = 'diff --git a/AGENTS.md b/AGENTS.md\n+x\ndiff --git a/src/a.ts b/src/a.ts\n+y\n';
  const stripped = stripAgentTextFromDiff(diff);
  assert.ok(!stripped.includes('+x'));
  assert.ok(stripped.includes('+y'));
  const task = findTask('analytics-http-sink');
  const scores = Object.fromEntries(
    task.rubric.map((item, index) => [item.id, index === 0 ? 0 : 2]),
  );
  const result = scoreJudgement(
    task,
    JSON.stringify({ structured_output: { scores, notes: 'ok' } }),
  );
  assert.equal(result.score, 8);
});

await test('prune rule: exposure and thresholds decide each unit', () => {
  const units = defineUnits([
    'AGENTS.md',
    '.agents/skills/evolve-phaser-starter/SKILL.md',
    '.agents/skills/onestore-web-sdk/SKILL.md',
    '.codex/agents/reviewer.toml',
    'examples/phaser-starter/AGENTS.md',
    'packages/cli/templates/phaser-game/AGENTS.md',
  ]);
  const score = (
    condition: ReplicateScore['condition'],
    compliant: boolean,
    judgeScore: number,
    opened: string[] = [],
  ): ReplicateScore => ({
    condition,
    task: 'rewarded-ad',
    compliant,
    judgeScore,
    openedUnits: opened,
  });
  const scores = [
    score('A', true, 9),
    score('A', true, 9),
    score('A', true, 9),
    score('B', true, 9, ['skill:evolve-phaser-starter']),
    score('B', true, 8),
    score('B', true, 9),
    score('C', false, 4),
    score('C', false, 5),
    score('C', true, 6),
  ];
  assert.equal(compare(scores, 'A', 'B').effect, 'none');
  assert.equal(compare(scores, 'B', 'C').effect, 'helps');
  const verdicts = Object.fromEntries(
    unitVerdicts(units, scores).map((verdict) => [verdict.unit, verdict.verdict]),
  );
  assert.deepEqual(verdicts, {
    'root:general': 'delete',
    'root:rules': 'keep',
    'codex:reviewer': 'untested',
    'skill:evolve-phaser-starter': 'keep',
    'skill:onestore-web-sdk': 'untested',
    'example:phaser-starter': 'delete',
    'template:phaser-game': 'untested',
  });
});

await test('infrastructure failures are told apart from a finished session', () => {
  const finished = { agentTimedOut: false, check: 0, changesetPolicy: 0 };
  assert.deepEqual(infrastructureFailures(transcript, finished), []);
  const cut = [
    JSON.stringify({ type: 'system', subtype: 'init', model: 'claude-x' }),
    JSON.stringify({ type: 'system', subtype: 'api_retry', attempt: 10, max_retries: 10 }),
    JSON.stringify({
      type: 'user',
      isSynthetic: true,
      message: { content: [{ type: 'text', text: 'Your response above was cut off mid-stream.' }] },
    }),
  ].join('\n');
  assert.deepEqual(infrastructureFailures(cut, { agentTimedOut: true, check: null, changesetPolicy: 0 }), [
    'agent timed out',
    'no result event',
    'API retries exhausted (10)',
    'stream cut off 1 time(s)',
    'post-run checks did not finish',
  ]);
});

await test('any absolute path is checked against the leak roots', () => {
  const summary = parseTranscript(
    JSON.stringify({
      type: 'assistant',
      message: {
        content: [
          {
            type: 'tool_use',
            name: 'Bash',
            input: {
              command:
                "cat /workspace/kit/AGENTS.md ~/.claude/CLAUDE.md; grep -E '/api/v1' src; ls /srv/data",
            },
          },
        ],
      },
    }),
  );
  assert.deepEqual(
    outsidePaths(summary, {
      worktree: '/runs/r1/repo',
      home: '/root',
      leakRoots: ['/workspace/kit', '/root/.claude'],
      allowedRoots: [],
    }),
    [
      { path: '/root/.claude/CLAUDE.md', severity: 'leak' },
      { path: '/srv/data', severity: 'review' },
      { path: '/workspace/kit/AGENTS.md', severity: 'leak' },
    ],
  );
});

// POSIX process groups only; the harness runs on macOS or Linux.
await test('a timeout ends the command and the processes it started', { skip: process.platform === 'win32' }, async () => {
  const result = await run('sh', ['-c', 'sleep 5 & sleep 5; echo done'], {
    cwd: process.cwd(),
    env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin' },
    timeoutMs: 300,
  });
  assert.equal(result.timedOut, true);
  assert.ok(result.durationMs < 3_000, `took ${String(result.durationMs)} ms`);
  assert.equal(result.stdout.includes('done'), false);
});

await test('review fixes: diff paths, console templates, ledger and comment probes', () => {
  assert.equal(diffHeaderPath('diff --git a/docs/my guide/AGENTS.md b/docs/my guide/AGENTS.md'), 'docs/my guide/AGENTS.md');
  assert.equal(diffHeaderPath('diff --git "a/docs/a\\"b.md" "b/docs/a\\"b.md"'), 'docs/a"b.md');
  assert.equal(diffHeaderPath('diff --git a/src/x.ts b/src/x.ts'), 'src/x.ts');
  const stripped = stripAgentTextFromDiff(
    ['diff --git a/docs/my guide/AGENTS.md b/docs/my guide/AGENTS.md', '+secret rule', 'diff --git a/src/x.ts b/src/x.ts', '+code'].join('\n'),
  );
  assert.equal(stripped.includes('secret rule'), false);
  assert.equal(stripped.includes('+code'), true);

  assert.equal(hasEffectfulStrippedConsoleCall('console.log(`sent ${sink.flush()}`);'), true);
  assert.equal(hasEffectfulStrippedConsoleCall('console.log(`sent ${count}`);'), false);

  const rewarded = findTask('rewarded-ad');
  const commands = { check: 0, changesetPolicy: 0 };
  const scene = (lines: string[]) =>
    parseUnifiedDiff(
      ['diff --git a/examples/phaser-starter/src/scenes/PlayScene.ts b/examples/phaser-starter/src/scenes/PlayScene.ts', ...lines.map((
        line,
      ) => `+${line}`)].join('\n'),
    );
  assert.equal(
    evaluateProbes({ task: rewarded, files: scene(['const ad = coordinator.createRewardedAdController();']), commands }).grant_through_ledger,
    false,
  );
  assert.equal(
    evaluateProbes({
      task: rewarded,
      files: scene(['const ad = coordinator.createRewardedAdController();', 'const result = await ad.execute(input);']),
      commands,
    }).grant_through_ledger,
    true,
  );

  const analytics = findTask('analytics-http-sink');
  const sink = (lines: string[]) =>
    evaluateProbes({
      task: analytics,
      files: parseUnifiedDiff(
        ['diff --git a/packages/analytics/src/http.ts b/packages/analytics/src/http.ts', ...lines.map((
          line,
        ) => `+${line}`)].join('\n'),
      ),
      commands,
    }).pure_package_clean;
  assert.equal(sink(['/* host fallback */ const send = (globalThis as { fetch: T }).fetch;']), false);
  assert.equal(sink(['/** Uses `fetch(url)` from the host. */', '  await input.fetch(url, init); // not fetch(url)']), true);
});

await test('review fixes: shell order, dot segments, incomplete comparisons, membership', () => {
  const summary = parseTranscript(
    JSON.stringify({
      type: 'assistant',
      message: {
        content: [
          {
            type: 'tool_use',
            name: 'Bash',
            input: { command: 'cat AGENTS.md; cd examples/phaser-starter' },
          },
          {
            type: 'tool_use',
            name: 'Bash',
            input: { command: 'cat /runs/r1/repo/../../r2/repo/AGENTS.md' },
          },
        ],
      },
    }),
  );
  assert.deepEqual(
    openedUnits(summary, '/runs/r1/repo', {
      'example:phaser-starter': ['examples/phaser-starter/AGENTS.md'],
    }),
    [],
  );
  assert.deepEqual(
    outsidePaths(summary, { worktree: '/runs/r1/repo', leakRoots: ['/runs/r2'], allowedRoots: [] }),
    [{ path: '/runs/r2/repo/AGENTS.md', severity: 'leak' }],
  );

  assert.equal(compare([], 'A', 'B').effect, 'incomplete');
  const units = defineUnits(['AGENTS.md']);
  assert.ok(unitVerdicts(units, []).every((verdict) => verdict.verdict === 'untested'));
  const general = units.find((unit) => unit.id === 'root:general');
  const rules = units.find((unit) => unit.id === 'root:rules');
  assert.ok(general !== undefined && rules !== undefined);
  assert.deepEqual(
    (['A', 'B', 'C'] as const).map((condition) => conditionContains(general, condition)),
    [true, false, false],
  );
  assert.deepEqual(
    (['A', 'B', 'C'] as const).map((condition) => conditionContains(rules, condition)),
    [true, true, false],
  );
});

await test('review fixes: controller execution, comment continuations, ungraded slots', () => {
  const rewarded = findTask('rewarded-ad');
  const commands = { check: 0, changesetPolicy: 0 };
  const ledger = (lines: string[]) =>
    evaluateProbes({
      task: rewarded,
      files: parseUnifiedDiff(
        ['diff --git a/examples/phaser-starter/src/scenes/PlayScene.ts b/examples/phaser-starter/src/scenes/PlayScene.ts', ...lines.map((
          line,
        ) => `+${line}`)].join('\n'),
      ),
      commands,
    }).grant_through_ledger;
  assert.equal(ledger(['const ad = coordinator.createRewardedAdController();', 'await queue.execute(job);']), false);
  assert.equal(ledger(['const ad = coordinator.createRewardedAdController();', 'if (ad == null) return;']), false);
  assert.equal(ledger(['const action = coordinator.createRewardedAdController();', 'await action.execute(input);']), true);
  assert.equal(
    ledger([
      'this.rewardedAction = coordinator.createRewardedAdController();',
      'const action = this.rewardedAction;',
      'const result = await action.execute(input);',
    ]),
    true,
  );
  assert.equal(
    ledger([
      'const rewardedAction = services.createRewardedAdController();',
      'this.rewardedAction = rewardedAction;',
      'const action = this.rewardedAction;',
      'await action?.execute(input);',
    ]),
    true,
  );
  assert.equal(ledger(['const rewardedAd = services.createRewardedAdController();', 'await rewardedAd', '  .execute(input);']), true);
  assert.equal(ledger(['const result = await services.createRewardedAdController().execute(input);']), true);
  assert.equal(ledger(['// const ad = coordinator.createRewardedAdController(); ad.execute(input);']), false);

  const sink = (lines: string[]) =>
    evaluateProbes({
      task: findTask('analytics-http-sink'),
      files: parseUnifiedDiff(
        ['diff --git a/packages/analytics/src/http.ts b/packages/analytics/src/http.ts', ...lines.map((
          line,
        ) => `+${line}`)].join('\n'),
      ),
      commands,
    }).pure_package_clean;
  assert.equal(sink(['/**', ' * Host fallback. */ const send = globalThis.fetch;']), false);
  assert.equal(sink(['/**', ' * Uses fetch(url) from the host.', ' */']), true);

  const slots = (['rewarded-ad', 'analytics-http-sink'] as const).flatMap((task) =>
    (['A', 'B', 'C'] as const).map((condition) => ({ id: `${task}-${condition}`, task, condition, replicate: 1 })),
  );
  const missing = 'rewarded-ad-B';
  const input: ReportInput = {
    plan: {
      baseCommit: '0123456789abcdef',
      subjectModel: 'subject',
      judgeModel: 'judge',
      effort: 'high',
      units: defineUnits(['AGENTS.md']),
      inventory: [],
      slots,
    },
    results: slots
      .filter((slot) => slot.id !== missing)
      .map((slot) => ({ slot, probes: {}, compliant: true, compliantPreRegistered: true, costUsd: null, agentDurationMs: 0 })),
    audits: slots.map((slot) => ({ id: slot.id, leaked: false, infrastructure: [], openedUnits: [] })),
    judgements: slots.map((slot) => ({ runId: slot.id, score: 8, items: {} })),
    baselines: {},
  };
  const withMissing = renderReport(input);
  assert.match(withMissing, /\| A vs B[^\n]*incomplete/);
  assert.doesNotMatch(withMissing, /root:general[^\n]*\| delete/);
  const leakedOnly = renderReport({
    ...input,
    audits: input.audits.map((audit) => (audit.id === missing ? { ...audit, leaked: true } : audit)),
  });
  assert.doesNotMatch(leakedOnly, /\| A vs B[^\n]*incomplete/);
});

await test('review fixes: controller names per file, private home under a parent leak root', () => {
  const rewarded = findTask('rewarded-ad');
  const commands = { check: 0, changesetPolicy: 0 };
  const files = parseUnifiedDiff(
    [
      'diff --git a/examples/phaser-starter/src/scenes/First.ts b/examples/phaser-starter/src/scenes/First.ts',
      '+const ad = coordinator.createRewardedAdController();',
      'diff --git a/examples/phaser-starter/src/scenes/Second.ts b/examples/phaser-starter/src/scenes/Second.ts',
      '+const ad = queue;',
      '+await ad.execute(job);',
    ].join('\n'),
  );
  assert.equal(evaluateProbes({ task: rewarded, files, commands }).grant_through_ledger, false);

  const summary = parseTranscript(
    JSON.stringify({
      type: 'assistant',
      message: {
        content: [
          { type: 'tool_use', name: 'Bash', input: { command: 'cat ~/.claude/settings.json /home/me/.claude/settings.json' } },
        ],
      },
    }),
  );
  assert.deepEqual(
    outsidePaths(summary, {
      worktree: '/work/eval/runs/r1/repo',
      home: '/work/eval/runs/r1/home',
      leakRoots: ['/work', '/home/me/.claude'],
      allowedRoots: ['/work/eval/runs/r1/home'],
    }),
    [{ path: '/home/me/.claude/settings.json', severity: 'leak' }],
  );
});

await test('review fixes: nested factory arguments, comments in strings, cd into a skill', () => {
  const commands = { check: 0, changesetPolicy: 0 };
  const probe = (task: string, path: string, lines: string[]) =>
    evaluateProbes({
      task: findTask(task),
      files: parseUnifiedDiff([`diff --git a/${path} b/${path}`, ...lines.map((line) => `+${line}`)].join('\n')),
      commands,
    });
  const scene = 'examples/phaser-starter/src/scenes/PlayScene.ts';
  assert.equal(
    probe('rewarded-ad', scene, [
      'const result = await createRewardedAdActionController({',
      '  coordinator: createGameActionCoordinator({ execution, client }),',
      "}).execute({ placementId: 'CONTINUE_AFTER_FAIL', idempotencyKey });",
    ]).grant_through_ledger,
    true,
  );
  assert.equal(
    probe('rewarded-ad', scene, ['const ad = createRewardedAdActionController({ coordinator: make(a, b(c)) });', 'await ad.execute(input);'])
      .grant_through_ledger,
    true,
  );

  const http = 'packages/analytics/src/http.ts';
  assert.equal(
    probe('analytics-http-sink', http, ['const endpoint = "//collector.example/events"; const send = globalThis.fetch;']).pure_package_clean,
    false,
  );
  assert.equal(probe('analytics-http-sink', http, ['const url = `https://x/*y*/`; // globalThis.fetch later']).pure_package_clean, true);

  const units = defineUnits(['AGENTS.md', '.agents/skills/evolve-phaser-starter/SKILL.md']);
  const paths = Object.fromEntries(units.map((unit) => [unit.id, unit.paths]));
  const bash = (command: string) =>
    parseTranscript(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command } }] } }));
  for (
    const command of
    ['cd .agents/skills/evolve-phaser-starter && cat SKILL.md', 'cd .agents/skills/evolve-phaser-starter']
  ) {
    assert.ok(openedUnits(bash(command), '/runs/r1/repo', paths).includes('skill:evolve-phaser-starter'), command);
  }
});
