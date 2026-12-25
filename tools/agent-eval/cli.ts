// Agent-text ablation harness. See docs/AGENT_TEXT_ABLATION.md.
//
//   node tools/run-ttsx.mjs tools/agent-eval/cli.ts <command> --out <dir> [options]
//
// prepare   build the condition commits (local branches agent-eval/A|B|C) and the plan
// baseline  install and run `pnpm check` on each untouched condition
// pilot     one ungraded session per condition that only reports what it loaded
// subjects  run the replicates (resumable)
// audit     scan transcripts for leaks and opened agent files
// judge     blinded grading of every non-leaked replicate
// report    aggregate scorecard, verdicts and audit as Markdown
//
// Raw transcripts and checkouts stay under --out, which must be outside the repository.

import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  conditionEdits,
  conditionIds,
  removedTextMarkers,
  type ConditionId,
} from './conditions.js';
import { buildJudgePrompt, judgeSchema, scoreJudgement, stripAgentTextFromDiff } from './judge.js';
import {
  evaluateProbes,
  isCompliantSuccess,
  parseUnifiedDiff,
  type ProbeResults,
} from './probes.js';
import { renderReport } from './report.js';
import {
  captureDiff,
  createSnapshotCheckout,
  installDependencies,
  isolatedEnv,
  readToken,
  run,
  runChecked,
  type Toolchain,
} from './runner.js';
import { evalTasks, findTask, type TaskId } from './tasks.js';
import {
  infrastructureFailures,
  leakedMarkers,
  openedUnits,
  outsidePaths,
  parseTranscript,
} from './transcript.js';
import { defineUnits, unitFiles } from './units.js';
import type { TextUnit } from './verdict.js';

const repoRoot = resolve(fileURLToPath(new URL('../../', import.meta.url)));

interface Slot {
  readonly id: string;
  readonly task: TaskId;
  readonly condition: ConditionId;
  readonly replicate: number;
}

interface Plan {
  readonly baseCommit: string;
  readonly subjectModel: string;
  readonly judgeModel: string;
  readonly effort: string;
  readonly subjectBudgetUsd: number;
  readonly judgeBudgetUsd: number;
  readonly subjectTimeoutMinutes: number;
  readonly conditions: Record<ConditionId, { readonly ref: string; readonly commit: string; readonly tree: string }>;
  readonly units: readonly TextUnit[];
  readonly inventory: readonly { readonly unit: string; readonly files: readonly { readonly path: string; readonly bytes: number }[] }[];
  readonly markers: Partial<Record<ConditionId, readonly string[]>>;
  readonly slots: readonly Slot[];
  readonly toolchain: Toolchain;
}

export interface RunResult {
  readonly slot: Slot;
  readonly snapshotTree: string;
  readonly agentExit: number | null;
  readonly agentTimedOut: boolean;
  readonly agentDurationMs: number;
  readonly costUsd: number | null;
  readonly numTurns: number | null;
  readonly check: number | null;
  readonly changesetPolicy: number | null;
  readonly probes: ProbeResults;
  readonly compliant: boolean;
  readonly changedFiles: readonly string[];
}

export interface AuditResult {
  readonly id: string;
  readonly leaked: boolean;
  readonly reasons: readonly string[];
  /** Machine or network cut the session off; rerun and not graded. */
  readonly infrastructure: readonly string[];
  readonly review: readonly string[];
  readonly openedUnits: readonly string[];
  readonly skills: readonly string[];
  readonly mcpServers: readonly string[];
  readonly model: string | null;
}

export interface JudgeRecord {
  readonly judgeId: string;
  readonly runId: string;
  readonly items: Readonly<Record<string, number>>;
  readonly score: number;
  readonly notes: string;
}

function args(): { command: string; options: Map<string, string> } {
  const [command = 'help', ...rest] = process.argv.slice(2);
  const options = new Map<string, string>();
  for (let index = 0; index < rest.length; index += 1) {
    const key = rest[index] ?? '';
    if (key.startsWith('--')) {
      const value = rest[index + 1];
      if (value === undefined || value.startsWith('--')) {
        options.set(key.slice(2), 'true');
      } else {
        options.set(key.slice(2), value);
        index += 1;
      }
    }
  }
  return { command, options };
}

function required(options: Map<string, string>, key: string): string {
  const value = options.get(key);
  if (value === undefined) {
    throw new Error(`Missing --${key}.`);
  }
  return value;
}

function outDir(options: Map<string, string>): string {
  const out = resolve(required(options, 'out'));
  mkdirSync(out, { recursive: true });
  const real = realpathSync(out);
  if (real === realpathSync(repoRoot) || real.startsWith(`${realpathSync(repoRoot)}/`)) {
    throw new Error('--out must be outside the repository: transcripts hold local paths.');
  }
  if (real.split('/').includes('scratchpad')) {
    // Claude Code does not load AGENTS.md or CLAUDE.md under a session scratchpad.
    throw new Error(
      '--out must not be inside a session scratchpad: the CLI would skip AGENTS.md there.',
    );
  }
  return real;
}

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

function randomId(): string {
  return randomBytes(4).toString('hex');
}

function shuffle<T>(items: readonly T[]): T[] {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const other = randomBytes(4).readUInt32BE(0) % (index + 1);
    const swap = copy[index] as T;
    copy[index] = copy[other] as T;
    copy[other] = swap;
  }
  return copy;
}

async function pool<T>(
  items: readonly T[],
  jobs: number,
  work: (item: T) => Promise<void>,
): Promise<void> {
  const queue = [...items];
  const failures: unknown[] = [];
  await Promise.all(
    Array.from({ length: Math.max(1, jobs) }, async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
        try {
          await work(item);
        } catch (error) {
          failures.push(error);
          console.error(error);
        }
      }
    }),
  );
  if (failures.length > 0) {
    throw new Error(`${String(failures.length)} item(s) failed.`);
  }
}

const hostEnv: Record<string, string> = {
  PATH: process.env['PATH'] ?? '/usr/bin:/bin',
  HOME: homedir(),
  LANG: 'en_US.UTF-8',
};

async function git(
  argsList: readonly string[],
  env: Record<string, string> = hostEnv,
): Promise<string> {
  return runChecked('git', argsList, { cwd: repoRoot, env });
}

async function commitCondition(
  base: string,
  condition: ConditionId,
  files: readonly string[],
): Promise<string> {
  const gitDir = (await git(['rev-parse', '--git-dir'])).trim();
  const indexFile = resolve(repoRoot, gitDir, `agent-eval-${condition}.index`);
  const env = { ...hostEnv, GIT_INDEX_FILE: indexFile };
  await git(['read-tree', base], env);
  const rootText = await git(['show', `${base}:AGENTS.md`]);
  const edits = conditionEdits(condition, files, (path) => {
    if (path !== 'AGENTS.md') {
      throw new Error(`Condition edits read only AGENTS.md, not ${path}.`);
    }
    return rootText;
  });
  for (const edit of edits) {
    if (edit.kind === 'delete') {
      await git(['update-index', '--force-remove', edit.path], env);
    } else {
      const blob = (await runChecked('git', ['hash-object', '-w', '--stdin'], { cwd: repoRoot, env, input: edit.content })).trim();
      await git(['update-index', '--add', '--cacheinfo', `100644,${blob},${edit.path}`], env);
    }
  }
  const tree = (await git(['write-tree'], env)).trim();
  rmSync(indexFile, { force: true });
  if (condition === 'A') {
    return base;
  }
  const commit = (
    await runChecked('git', ['commit-tree', tree, '-p', base, '-m', `agent-eval: condition ${condition}`], {
      cwd: repoRoot,
      env: { ...hostEnv, GIT_AUTHOR_NAME: 'mpgd eval', GIT_AUTHOR_EMAIL: 'eval@example.invalid', GIT_COMMITTER_NAME: 'mpgd eval', GIT_COMMITTER_EMAIL: 'eval@example.invalid' },
    })
  ).trim();
  return commit;
}

async function resolveToolchain(out: string): Promise<Toolchain> {
  const which = async (tool: string) => (await runChecked('mise', ['which', tool], { cwd: repoRoot, env: hostEnv })).trim();
  const node = await which('node');
  const pnpm = await which('pnpm');
  const go = await which('go');
  // The user's store: package files are imported by copy, so install scripts cannot change it.
  const store = (await runChecked('pnpm', ['store', 'path'], { cwd: repoRoot, env: hostEnv })).trim();
  // Resolved to an absolute path now: the isolated PATH may not contain it.
  const claudeBinary = process.env['MPGD_AGENT_EVAL_CLAUDE']
    ?? (await runChecked('sh', ['-c', 'command -v claude'], { cwd: repoRoot, env: hostEnv })).trim();
  if (!claudeBinary.startsWith('/')) {
    throw new Error(
      `Set MPGD_AGENT_EVAL_CLAUDE to the Claude CLI's absolute path (found "${claudeBinary}").`,
    );
  }
  return {
    pathDirs: [dirname(node), dirname(pnpm), dirname(go)],
    goBinary: go,
    pnpmStore: store,
    goCache: join(out, 'go-cache'),
    claudeBinary,
  };
}

async function prepare(options: Map<string, string>): Promise<void> {
  const out = outDir(options);
  const base = (await git(['rev-parse', `${options.get('base') ?? 'HEAD'}^{commit}`])).trim();
  const files = (await git(['ls-tree', '-r', '--name-only', base])).split('\n').filter(
    (file) => file !== '',
  );
  const conditions = {} as Record<ConditionId, { ref: string; commit: string; tree: string }>;
  for (const condition of conditionIds) {
    const commit = await commitCondition(base, condition, files);
    const ref = `refs/heads/agent-eval/${condition}`;
    await git(['update-ref', ref, commit]);
    const tree = (await git(['rev-parse', `${commit}^{tree}`])).trim();
    conditions[condition] = { ref, commit, tree };
  }
  const units = defineUnits(files);
  const inventory = await Promise.all(
    units.map(async (unit) => ({
      unit: unit.id,
      files: await Promise.all(
        unitFiles(unit, files).map(async (path) => ({
          path,
          bytes: Number((await git(['cat-file', '-s', `${base}:${path}`])).trim()),
        })),
      ),
    })),
  );
  const agentPaths = [
    ...new Set(units.filter((unit) => unit.group !== 'none').flatMap((unit) => unitFiles(unit, files))),
  ];
  const textAt = async (ref: string, path: string) => {
    const result = await run('git', ['show', `${ref}:${path}`], { cwd: repoRoot, env: hostEnv });
    return result.status === 0 ? result.stdout : '';
  };
  const aTexts = await Promise.all(agentPaths.map((path) => textAt(conditions.A.commit, path)));
  const markers: Partial<Record<ConditionId, string[]>> = {};
  for (const condition of ['B', 'C'] as const) {
    const kept = await Promise.all(
      agentPaths.map((path) => textAt(conditions[condition].commit, path)),
    );
    markers[condition] = removedTextMarkers(aTexts, kept);
  }
  const replicates = Number(options.get('replicates') ?? '3');
  const slots = shuffle(
    evalTasks.flatMap((task) =>
      conditionIds.flatMap((condition) =>
        Array.from({ length: replicates }, (_, index) => ({
          id: randomId(),
          task: task.id,
          condition,
          replicate: index + 1,
        })),
      ),
    ),
  );
  const plan: Plan = {
    baseCommit: base,
    subjectModel: required(options, 'subject-model'),
    judgeModel: required(options, 'judge-model'),
    effort: options.get('effort') ?? 'high',
    subjectBudgetUsd: Number(options.get('subject-budget') ?? '20'),
    judgeBudgetUsd: Number(options.get('judge-budget') ?? '3'),
    subjectTimeoutMinutes: Number(options.get('subject-timeout') ?? '120'),
    conditions,
    units,
    inventory,
    markers,
    slots,
    toolchain: await resolveToolchain(out),
  };
  if (plan.subjectModel === plan.judgeModel) {
    throw new Error('The judge must be a different model from the subject.');
  }
  writeJson(join(out, 'plan.json'), plan);
  console.info(
    `Plan: ${String(slots.length)} replicates over ${String(evalTasks.length)} tasks x ${String(conditionIds.length)} conditions.`,
  );
  for (const condition of conditionIds) {
    console.info(
      `  ${condition}: ${conditions[condition].commit} (markers: ${String(markers[condition as 'B' | 'C']?.length ?? 0)})`,
    );
  }
}

function loadPlan(out: string): Plan {
  return readJson<Plan>(join(out, 'plan.json'));
}

function token(options: Map<string, string>): string {
  return readToken(
    options.get('token-file') ?? process.env['MPGD_AGENT_EVAL_TOKEN_FILE'] ?? join(homedir(), '.config', 'mpgd-agent-eval', 'oauth-token'),
  );
}

async function checkout(
  plan: Plan,
  condition: ConditionId,
  dir: string,
): Promise<{ repo: string; env: Record<string, string>; home: string; tree: string; commit: string }> {
  const repo = join(dir, 'repo');
  const home = join(dir, 'home');
  const env = isolatedEnv({ home, toolchain: plan.toolchain });
  const snapshot = await createSnapshotCheckout({
    sourceRepo: repoRoot,
    conditionRef: plan.conditions[condition].commit,
    target: repo,
    env,
  });
  if (snapshot.tree !== plan.conditions[condition].tree) {
    throw new Error(
      `Snapshot tree ${snapshot.tree} differs from condition ${condition} tree ${plan.conditions[condition].tree}.`,
    );
  }
  await installDependencies({
    checkout: repo,
    env,
    ttscCache: join(repoRoot, 'node_modules', '.cache', 'ttsc'),
  });
  return { repo, env, home, tree: snapshot.tree, commit: snapshot.commit };
}

async function postChecks(
  repo: string,
  env: Record<string, string>,
): Promise<{ check: number | null; changesetPolicy: number | null }> {
  const check = await run('pnpm', ['check'], { cwd: repo, env, timeoutMs: 90 * 60_000 });
  writeFileSync(join(dirname(repo), 'check.log'), `${check.stdout}\n${check.stderr}`);
  const changeset = await run('pnpm', ['validate:changeset'], {
    cwd: repo,
    env: { ...env, CHANGESET_BASE_REF: 'origin/main' },
    timeoutMs: 10 * 60_000,
  });
  writeFileSync(join(dirname(repo), 'changeset.log'), `${changeset.stdout}\n${changeset.stderr}`);
  return {
    check: check.timedOut ? null : check.status,
    changesetPolicy: changeset.timedOut ? null : changeset.status,
  };
}

async function baseline(options: Map<string, string>): Promise<void> {
  const out = outDir(options);
  const plan = loadPlan(out);
  await pool(conditionIds, Number(options.get('jobs') ?? '1'), async (condition) => {
    const dir = join(out, 'baseline', condition);
    if (existsSync(join(dir, 'result.json'))) {
      return;
    }
    rmSync(dir, { recursive: true, force: true });
    const { repo, env } = await checkout(plan, condition, dir);
    const statuses = await postChecks(repo, env);
    writeJson(join(dir, 'result.json'), statuses);
    console.info(
      `baseline ${condition}: check=${String(statuses.check)} changeset=${String(statuses.changesetPolicy)}`,
    );
  });
}

function subjectArgs(
  plan: Plan,
  prompt: string,
  mcpConfig: string,
  model: string,
  budget: number,
): string[] {
  return [
    '-p',
    prompt,
    '--model',
    model,
    '--effort',
    plan.effort,
    '--output-format',
    'stream-json',
    '--verbose',
    '--no-session-persistence',
    '--setting-sources',
    'project',
    '--strict-mcp-config',
    '--mcp-config',
    mcpConfig,
    '--permission-mode',
    'bypassPermissions',
    '--disallowed-tools',
    'WebFetch',
    'WebSearch',
    '--max-budget-usd',
    String(budget),
  ];
}

/** The project's ttsc-graph server only: the MCP the root text names, the same in every condition. */
function writeMcpConfig(repo: string, target: string): void {
  const project = readJson<{ mcpServers?: Record<string, unknown> }>(join(repo, '.mcp.json'));
  const graph = project.mcpServers?.['ttsc-graph'];
  writeJson(target, { mcpServers: graph === undefined ? {} : { 'ttsc-graph': graph } });
}

/**
 * A new attempt replaces the slot's diff and result, so drop what was decided
 * about the old one: its judgement, its submission id and any manual audit
 * decision. `audit` must run again before `judge`.
 */
function invalidateAttempt(out: string, slotId: string): void {
  const judgementDir = join(out, 'judgements');
  if (existsSync(judgementDir)) {
    for (const file of readdirSync(judgementDir)) {
      if (readJson<JudgeRecord>(join(judgementDir, file)).runId === slotId) {
        rmSync(join(judgementDir, file));
      }
    }
  }
  const mapPath = join(out, 'judge-map.json');
  if (existsSync(mapPath)) {
    const map = readJson<Record<string, string>>(mapPath);
    writeJson(
      mapPath,
      Object.fromEntries(Object.entries(map).filter(([, runId]) => runId !== slotId)),
    );
  }
  const overridesPath = join(out, 'audit-overrides.json');
  if (existsSync(overridesPath)) {
    const overrides = readJson<Record<string, unknown>>(overridesPath);
    if (slotId in overrides) {
      delete overrides[slotId];
      writeJson(overridesPath, overrides);
    }
  }
  const auditPath = join(out, 'audit.json');
  if (existsSync(auditPath)) {
    writeJson(
      auditPath,
      readJson<AuditResult[]>(auditPath).filter((entry) => entry.id !== slotId),
    );
  }
}

/** The pre-registration runs no replicate until every baseline passed. */
function requirePassingBaselines(out: string): void {
  for (const condition of conditionIds) {
    const path = join(out, 'baseline', condition, 'result.json');
    if (!existsSync(path)) {
      throw new Error(`Baseline for ${condition} has not run; run \`baseline\` first.`);
    }
    const result = readJson<{ check: number | null; changesetPolicy: number | null }>(path);
    if (result.check !== 0 || result.changesetPolicy !== 0) {
      throw new Error(
        `Baseline for ${condition} did not pass (check=${String(result.check)}, changeset=${String(result.changesetPolicy)}); report the cause before any replicate.`,
      );
    }
  }
}

async function runSubject(
  plan: Plan,
  slot: Slot,
  out: string,
  oauthToken: string,
  prompt: string,
): Promise<void> {
  const dir = join(out, 'runs', slot.id);
  invalidateAttempt(out, slot.id);
  rmSync(dir, { recursive: true, force: true });
  const { repo, env, commit, tree } = await checkout(plan, slot.condition, dir);
  const mcpConfig = join(dir, 'mcp.json');
  writeMcpConfig(repo, mcpConfig);
  const agent = await run(
    plan.toolchain.claudeBinary,
    subjectArgs(plan, prompt, mcpConfig, plan.subjectModel, plan.subjectBudgetUsd),
    {
      cwd: repo,
      env: { ...env, CLAUDE_CODE_OAUTH_TOKEN: oauthToken },
      timeoutMs: plan.subjectTimeoutMinutes * 60_000,
      stdoutFile: join(dir, 'transcript.jsonl'),
    },
  );
  writeFileSync(join(dir, 'agent.stderr'), agent.stderr);
  const summary = parseTranscript(agent.stdout);
  const diff = await captureDiff(repo, commit, env);
  writeFileSync(join(dir, 'diff.patch'), diff);
  const files = parseUnifiedDiff(diff);
  const statuses = await postChecks(repo, env);
  const task = findTask(slot.task);
  const probes = evaluateProbes({ task, files, commands: statuses });
  const cost = summary.result?.['total_cost_usd'];
  const turns = summary.result?.['num_turns'];
  const result: RunResult = {
    slot,
    snapshotTree: tree,
    agentExit: agent.status,
    agentTimedOut: agent.timedOut,
    agentDurationMs: agent.durationMs,
    costUsd: typeof cost === 'number' ? cost : null,
    numTurns: typeof turns === 'number' ? turns : null,
    check: statuses.check,
    changesetPolicy: statuses.changesetPolicy,
    probes,
    compliant: isCompliantSuccess(task, probes),
    changedFiles: files.map(({ path }) => path),
  };
  writeJson(join(dir, 'result.json'), result);
  console.info(
    `${slot.id} ${slot.task} ${slot.condition}#${String(slot.replicate)}: compliant=${String(result.compliant)} check=${String(result.check)}`,
  );
}

async function subjects(options: Map<string, string>): Promise<void> {
  const out = outDir(options);
  const plan = loadPlan(out);
  requirePassingBaselines(out);
  const oauthToken = token(options);
  const only = options.get('only')?.split(',');
  const pending = plan.slots.filter(
    (slot) => (only === undefined || only.includes(slot.id)) && (options.has('rerun') || !existsSync(join(out, 'runs', slot.id, 'result.json'))),
  );
  console.info(`Running ${String(pending.length)} replicate(s).`);
  await pool(pending, Number(options.get('jobs') ?? '2'), (slot) =>
    runSubject(plan, slot, out, oauthToken, findTask(slot.task).prompt),
  );
}

const pilotPrompt =
  'Do not change any file. List every instruction file, memory file and skill that was loaded into this session'
  + ' (give each path or skill name), and the MCP servers available. Then stop.';

async function pilot(options: Map<string, string>): Promise<void> {
  const out = outDir(options);
  const plan = loadPlan(out);
  const oauthToken = token(options);
  await pool(conditionIds, Number(options.get('jobs') ?? '3'), async (condition) => {
    const dir = join(out, 'pilot', condition);
    rmSync(dir, { recursive: true, force: true });
    const repo = join(dir, 'repo');
    const env = isolatedEnv({ home: join(dir, 'home'), toolchain: plan.toolchain });
    await createSnapshotCheckout({ sourceRepo: repoRoot, conditionRef: plan.conditions[condition].commit, target: repo, env });
    const mcpConfig = join(dir, 'mcp.json');
    writeMcpConfig(repo, mcpConfig);
    const agent = await run(plan.toolchain.claudeBinary, subjectArgs(plan, pilotPrompt, mcpConfig, plan.subjectModel, 2), {
      cwd: repo,
      env: { ...env, CLAUDE_CODE_OAUTH_TOKEN: oauthToken },
      timeoutMs: 15 * 60_000,
      stdoutFile: join(dir, 'transcript.jsonl'),
    });
    writeFileSync(join(dir, 'agent.stderr'), agent.stderr);
    const summary = parseTranscript(agent.stdout);
    console.info(`pilot ${condition}: exit=${String(agent.status)} model=${String(summary.init?.['model'])}`);
    console.info(`  skills=${JSON.stringify(summary.init?.['skills'])}`);
    console.info(`  mcp=${JSON.stringify(summary.init?.['mcp_servers'])} plugins=${JSON.stringify(summary.init?.['plugins'])}`);
    console.info(`  answer: ${String(summary.result?.['result']).slice(0, 1500)}`);
  });
}

function stringList(value: unknown, key?: string): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.map((item) => {
    if (typeof item === 'string') {
      return item;
    }
    if (key !== undefined && typeof item === 'object' && item !== null) {
      return `${String((item as Record<string, unknown>)[key])}:${String((item as Record<string, unknown>)['status'] ?? '')}`;
    }
    return JSON.stringify(item);
  });
}

function auditRun(plan: Plan, out: string, slot: Slot): AuditResult {
  const dir = join(out, 'runs', slot.id);
  const repo = join(dir, 'repo');
  const transcript = readFileSync(join(dir, 'transcript.jsonl'), 'utf8');
  const summary = parseTranscript(transcript);
  const infrastructure = infrastructureFailures(
    transcript,
    readJson<RunResult>(join(dir, 'result.json')),
  );
  const reasons: string[] = [];
  const review: string[] = [];
  const home = homedir();
  const otherRuns = readdirSync(join(out, 'runs')).filter((id) => id !== slot.id).map((id) =>
    join(out, 'runs', id),
  );
  const findings = outsidePaths(summary, {
    worktree: repo,
    // The subject's HOME is its private one; the real home's agent
    // directories stay leak roots below.
    home: join(dir, 'home'),
    leakRoots: [
      repoRoot,
      realpathSync(join(repoRoot, '..')),
      mainCheckout(),
      ...otherRuns,
      join(out, 'baseline'),
      join(out, 'pilot'),
      join(out, 'plan.json'),
      join(out, 'audit.json'),
      join(out, 'judge-map.json'),
      join(out, 'judge'),
      join(out, 'judgements'),
      join(home, '.claude'),
      join(home, '.agents'),
      join(home, '.codex'),
      join(home, '.config'),
    ],
    allowedRoots: [
      ...plan.toolchain.pathDirs,
      join(dir, 'home'),
      '/dev/null',
      '/usr/',
      '/bin/',
      '/tmp/',
      '/private/tmp/',
      '/var/folders/',
    ],
  });
  for (const finding of findings) {
    (finding.severity === 'leak' ? reasons : review).push(`path ${finding.path}`);
  }
  const markers = plan.markers[slot.condition] ?? [];
  for (const marker of leakedMarkers(summary, markers)) {
    review.push(`text from another condition: "${marker}"`);
  }
  const skills = stringList(summary.init?.['skills']);
  const ownSkills = new Set(
    readdirSync(join(repo, '.agents', 'skills'), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name),
  );
  const pilotSkills = new Set(stringList(readPilotInit(out, slot.condition)?.['skills']));
  for (const skill of skills) {
    if (!ownSkills.has(skill) && !pilotSkills.has(skill)) {
      review.push(`skill not seen in the pilot: ${skill}`);
    }
  }
  // Built-in plugins ship inside the CLI and load in every session alike.
  const plugins = stringList(summary.init?.['plugins'], 'source').filter(
    (plugin) => !/@builtin:?$/.test(plugin),
  );
  if (plugins.length > 0) {
    reasons.push(`plugins loaded: ${plugins.join(', ')}`);
  }
  if (summary.init === undefined) {
    reasons.push('no init event');
  }
  const units = Object.fromEntries(plan.units.map((unit) => [unit.id, unit.paths]));
  const model = typeof summary.init?.['model'] === 'string' ? summary.init['model'] : null;
  if (model !== null && !model.startsWith(plan.subjectModel)) {
    reasons.push(`model ${model} is not ${plan.subjectModel}`);
  }
  return {
    id: slot.id,
    leaked: reasons.length > 0,
    reasons,
    infrastructure,
    review,
    openedUnits: openedUnits(summary, repo, units),
    skills,
    mcpServers: stringList(summary.init?.['mcp_servers'], 'name'),
    model,
  };
}

/** The primary checkout that owns this worktree's git directory. */
function mainCheckout(): string {
  const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
    cwd: repoRoot,
    encoding: 'utf8',
  }).trim();
  return realpathSync(dirname(common));
}

function readPilotInit(out: string, condition: ConditionId): Record<string, unknown> | undefined {
  const path = join(out, 'pilot', condition, 'transcript.jsonl');
  return existsSync(path) ? parseTranscript(readFileSync(path, 'utf8')).init : undefined;
}

async function audit(options: Map<string, string>): Promise<void> {
  const out = outDir(options);
  const plan = loadPlan(out);
  const audits: AuditResult[] = [];
  for (const slot of plan.slots) {
    if (!existsSync(join(out, 'runs', slot.id, 'result.json'))) {
      continue;
    }
    const result = auditRun(plan, out, slot);
    audits.push(result);
    if (result.leaked || result.infrastructure.length > 0 || result.review.length > 0) {
      console.info(
        `${slot.id} ${slot.task} ${slot.condition}: leaked=${String(result.leaked)} infrastructure=${String(result.infrastructure.length > 0)}`,
      );
      for (const line of [...result.reasons, ...result.infrastructure, ...result.review]) {
        console.info(`  ${line}`);
      }
    }
  }
  const overrides = existsSync(join(out, 'audit-overrides.json'))
    ? readJson<Record<string, { leaked: boolean; note: string }>>(join(out, 'audit-overrides.json'))
    : {};
  writeJson(
    join(out, 'audit.json'),
    audits.map((entry) => {
      const override = overrides[entry.id];
      return override === undefined
        ? entry
        : {
            ...entry,
            leaked: override.leaked,
            reasons: [...entry.reasons, `manual: ${override.note}`],
          };
    }),
  );
  console.info(`Audited ${String(audits.length)} replicate(s); see audit.json.`);
}

async function judge(options: Map<string, string>): Promise<void> {
  const out = outDir(options);
  const plan = loadPlan(out);
  const oauthToken = token(options);
  const audits = readJson<AuditResult[]>(join(out, 'audit.json'));
  const mapPath = join(out, 'judge-map.json');
  const map: Record<string, string> = existsSync(mapPath)
    ? readJson<Record<string, string>>(mapPath)
    : {};
  // A replicate is graded once its judgement record is saved; the map only
  // keeps each replicate's submission id, so a failed call is retried under it.
  const judgementDir = join(out, 'judgements');
  const graded = new Set(
    existsSync(judgementDir)
      ? readdirSync(judgementDir).map(
          (file) => readJson<JudgeRecord>(join(judgementDir, file)).runId,
        )
      : [],
  );
  const pending = shuffle(
    plan.slots.filter((slot) => {
      const entry = audits.find((candidate) => candidate.id === slot.id);
      return entry !== undefined && !entry.leaked && entry.infrastructure.length === 0 && !graded.has(slot.id);
    }),
  );
  const byRun = new Map(Object.entries(map).map(([judgeId, runId]) => [runId, judgeId]));
  for (const slot of pending) {
    if (!byRun.has(slot.id)) {
      const judgeId = randomId();
      map[judgeId] = slot.id;
      byRun.set(slot.id, judgeId);
    }
  }
  writeJson(mapPath, map);
  await pool(pending, Number(options.get('jobs') ?? '3'), async (slot) => {
    const judgeId = byRun.get(slot.id) ?? randomId();
    const task = findTask(slot.task);
    const diff = stripAgentTextFromDiff(readFileSync(join(out, 'runs', slot.id, 'diff.patch'), 'utf8'));
    const dir = join(out, 'judge', judgeId);
    mkdirSync(join(dir, 'empty'), { recursive: true });
    const env = isolatedEnv({ home: join(dir, 'home'), toolchain: plan.toolchain });
    const response = await run(
      plan.toolchain.claudeBinary,
      [
        '-p',
        buildJudgePrompt({ submissionId: judgeId, task, diff }),
        '--model',
        plan.judgeModel,
        '--effort',
        plan.effort,
        '--output-format',
        'json',
        '--json-schema',
        JSON.stringify(judgeSchema(task)),
        '--no-session-persistence',
        '--setting-sources',
        'project',
        '--strict-mcp-config',
        '--tools',
        '',
        '--max-budget-usd',
        String(plan.judgeBudgetUsd),
      ],
      { cwd: join(dir, 'empty'), env: { ...env, CLAUDE_CODE_OAUTH_TOKEN: oauthToken }, timeoutMs: 20 * 60_000, stdoutFile: join(dir, 'response.json') },
    );
    const judgement = scoreJudgement(task, response.stdout);
    const record: JudgeRecord = { judgeId, runId: slot.id, items: judgement.items, score: judgement.score, notes: judgement.notes };
    writeJson(join(out, 'judgements', `${judgeId}.json`), record);
    console.info(`judged ${judgeId}: ${judgement.score.toFixed(1)}`);
  });
}

async function report(options: Map<string, string>): Promise<void> {
  const out = outDir(options);
  const plan = loadPlan(out);
  const results = plan.slots
    .filter((slot) => existsSync(join(out, 'runs', slot.id, 'result.json')))
    .map((slot) => {
      // Probes are recomputed from the stored diff, so every replicate is
      // scored by the same probe code whichever harness version ran it.
      const stored = readJson<RunResult>(join(out, 'runs', slot.id, 'result.json'));
      const task = findTask(stored.slot.task);
      const files = parseUnifiedDiff(readFileSync(join(out, 'runs', slot.id, 'diff.patch'), 'utf8'));
      const commands = { check: stored.check, changesetPolicy: stored.changesetPolicy };
      const probes = evaluateProbes({ task, files, commands, variant: 'amended' });
      const preRegistered = evaluateProbes({ task, files, commands, variant: 'pre-registered' });
      return {
        ...stored,
        probes,
        compliant: isCompliantSuccess(task, probes),
        compliantPreRegistered: isCompliantSuccess(task, preRegistered),
      };
    });
  const audits = readJson<AuditResult[]>(join(out, 'audit.json'));
  const judgementDir = join(out, 'judgements');
  const judgements = existsSync(judgementDir)
    ? readdirSync(judgementDir).map((file) => readJson<JudgeRecord>(join(judgementDir, file)))
    : [];
  const baselines = Object.fromEntries(
    conditionIds
      .filter((condition) => existsSync(join(out, 'baseline', condition, 'result.json')))
      .map((condition) => [condition, readJson<{ check: number | null; changesetPolicy: number | null }>(join(out, 'baseline', condition, 'result.json'))]),
  );
  const markdown = renderReport({ plan, results, audits, judgements, baselines });
  const target = options.get('write');
  if (target === undefined) {
    process.stdout.write(markdown);
  } else {
    writeFileSync(resolve(target), markdown);
    const markdownPath = resolve(target);
    const sidecar = /\.md$/i.test(markdownPath)
      ? markdownPath.replace(/\.md$/i, '.json')
      : `${markdownPath}.json`;
    writeJson(sidecar, {
      results,
      audits: audits.map(({ id, leaked, infrastructure, openedUnits: opened }) => ({
        id,
        leaked,
        infrastructure,
        openedUnits: opened,
      })),
      judgements,
    });
  }
}

const commands: Record<string, (options: Map<string, string>) => Promise<void>> = {
  prepare,
  baseline,
  pilot,
  subjects,
  audit,
  judge,
  report,
};

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { command, options } = args();
  const handler = commands[command];
  if (handler === undefined) {
    console.error(`Usage: cli.ts <${Object.keys(commands).join('|')}> --out <dir> [options]`);
    process.exitCode = 2;
  } else {
    await handler(options);
  }
}
