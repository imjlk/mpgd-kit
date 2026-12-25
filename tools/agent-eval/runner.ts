// Process plumbing for the ablation: isolated environments, replicate
// checkouts and the headless Claude CLI. Raw output stays under the run
// directory outside the repository; only aggregates are committed.

import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export interface CommandResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
  readonly durationMs: number;
}

export function run(
  command: string,
  args: readonly string[],
  options: {
    readonly cwd: string;
    readonly env: Readonly<Record<string, string>>;
    readonly timeoutMs?: number;
    readonly input?: string;
    readonly stdoutFile?: string;
  },
): Promise<CommandResult> {
  const started = Date.now();
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, [...args], {
      cwd: options.cwd,
      env: { ...options.env },
      stdio: ['pipe', 'pipe', 'pipe'],
      // Its own process group, so a timeout also ends the shells, checks and
      // servers it started, which would otherwise keep its pipes open.
      detached: process.platform !== 'win32',
    });
    const signalGroup = (signal: NodeJS.Signals) => {
      if (process.platform === 'win32') {
        // No POSIX process groups: end the process tree instead.
        if (child.pid !== undefined) {
          spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' }).on('error', () => child.kill(signal));
        }
        return;
      }
      try {
        if (child.pid !== undefined) {
          process.kill(-child.pid, signal);
          return;
        }
      } catch {
        // The group is already gone; fall back to the child itself.
      }
      child.kill(signal);
    };
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let timedOut = false;
    const timer = options.timeoutMs === undefined
      ? undefined
      : setTimeout(() => {
          timedOut = true;
          signalGroup('SIGTERM');
          setTimeout(() => signalGroup('SIGKILL'), 10_000).unref();
        }, options.timeoutMs);
    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk));
    child.on('error', reject);
    child.on('close', (status) => {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      const out = Buffer.concat(stdout).toString('utf8');
      if (options.stdoutFile !== undefined) {
        writeFileSync(options.stdoutFile, out);
      }
      resolvePromise({
        status,
        stdout: out,
        stderr: Buffer.concat(stderr).toString('utf8'),
        timedOut,
        durationMs: Date.now() - started,
      });
    });
    child.stdin.end(options.input ?? '');
  });
}

export async function runChecked(
  command: string,
  args: readonly string[],
  options: Parameters<typeof run>[2],
): Promise<string> {
  const result = await run(command, args, options);
  if (result.status !== 0) {
    throw new Error(
      `${command} ${args.join(' ')} exited ${String(result.status)}: ${result.stderr.slice(-2000)}\n${result.stdout.slice(-4000)}`,
    );
  }
  return result.stdout;
}

export interface Toolchain {
  /** Directories with node, pnpm, go and git, in PATH order. */
  readonly pathDirs: readonly string[];
  readonly goBinary: string;
  readonly pnpmStore: string;
  /** Shared Go module and build caches (no text reaches the agent through them). */
  readonly goCache: string;
  readonly claudeBinary: string;
}

/**
 * An environment built from nothing: a private HOME and Claude config
 * directory, so no user-level instructions, skills, settings, hooks or
 * memory reach the session, and no variable of the calling session leaks in.
 */
export function isolatedEnv(input: {
  readonly home: string;
  readonly toolchain: Toolchain;
  readonly oauthToken?: string;
}): Record<string, string> {
  mkdirSync(join(input.home, '.claude'), { recursive: true });
  mkdirSync(join(input.home, 'tmp'), { recursive: true });
  const gitconfig = join(input.home, '.gitconfig');
  if (!existsSync(gitconfig)) {
    writeFileSync(
      gitconfig,
      '[user]\n\tname = mpgd eval\n\temail = eval@example.invalid\n[init]\n\tdefaultBranch = main\n',
    );
  }
  return {
    HOME: input.home,
    PATH: [...input.toolchain.pathDirs, '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':'),
    TMPDIR: join(input.home, 'tmp'),
    LANG: 'en_US.UTF-8',
    TERM: 'dumb',
    CI: '1',
    GIT_CONFIG_GLOBAL: gitconfig,
    GIT_CONFIG_NOSYSTEM: '1',
    TTSC_GO_BINARY: input.toolchain.goBinary,
    GOPATH: join(input.toolchain.goCache, 'path'),
    GOCACHE: join(input.toolchain.goCache, 'build'),
    GOFLAGS: '-modcacherw',
    // pnpm 11 reads pnpm_config_*, not npm_config_*.
    pnpm_config_store_dir: input.toolchain.pnpmStore,
    // Copies, not hard links: an install script that rewrites a package file
    // (workerd replaces its binary) must not reach the shared store.
    pnpm_config_package_import_method: 'clone-or-copy',
    CLAUDE_CONFIG_DIR: join(input.home, '.claude'),
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
    DISABLE_AUTOUPDATER: '1',
    ...(input.oauthToken === undefined ? {} : { CLAUDE_CODE_OAUTH_TOKEN: input.oauthToken }),
  };
}

export function readToken(path: string): string {
  const token = readFileSync(path, 'utf8').trim();
  if (token === '') {
    throw new Error(`Token file ${path} is empty.`);
  }
  return token;
}

const snapshotIdentity = {
  GIT_AUTHOR_NAME: 'mpgd eval',
  GIT_AUTHOR_EMAIL: 'eval@example.invalid',
  GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z',
  GIT_COMMITTER_NAME: 'mpgd eval',
  GIT_COMMITTER_EMAIL: 'eval@example.invalid',
  GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z',
};

/**
 * A fresh repository whose only commit holds the condition tree, so no
 * other condition is reachable through history, refs or a remote.
 * `origin/main` points at that commit for the changeset check.
 */
export async function createSnapshotCheckout(input: {
  readonly sourceRepo: string;
  readonly conditionRef: string;
  readonly target: string;
  readonly env: Readonly<Record<string, string>>;
}): Promise<{ readonly commit: string; readonly tree: string }> {
  mkdirSync(input.target, { recursive: true });
  const archive = join(dirname(input.target), 'condition.tar');
  await runChecked(
    'git',
    ['-C', input.sourceRepo, 'archive', '--format=tar', `--output=${archive}`, input.conditionRef],
    {
      cwd: input.sourceRepo,
      env: input.env,
    },
  );
  await runChecked('tar', ['-xf', archive, '-C', input.target], {
    cwd: input.target,
    env: input.env,
  });
  const env = { ...input.env, ...snapshotIdentity };
  await runChecked('git', ['init', '-q', '-b', 'main'], { cwd: input.target, env });
  await runChecked('git', ['add', '-A'], { cwd: input.target, env });
  await runChecked('git', ['commit', '-q', '--no-verify', '-m', 'Snapshot'], {
    cwd: input.target,
    env,
  });
  await runChecked('git', ['update-ref', 'refs/remotes/origin/main', 'HEAD'], {
    cwd: input.target,
    env,
  });
  const commit = (await runChecked('git', ['rev-parse', 'HEAD'], { cwd: input.target, env })).trim();
  const tree = (await runChecked('git', ['rev-parse', 'HEAD^{tree}'], { cwd: input.target, env })).trim();
  return { commit, tree };
}

export async function installDependencies(input: {
  readonly checkout: string;
  readonly env: Readonly<Record<string, string>>;
  readonly ttscCache?: string;
}): Promise<void> {
  // workerd's install script sometimes resolves another workerd version's
  // binary while pnpm is still linking; a repeated install completes it.
  for (let attempt = 1;; attempt += 1) {
    const install = await run('pnpm', ['install', '--frozen-lockfile', '--prefer-offline'], {
      cwd: input.checkout,
      env: input.env,
      timeoutMs: 30 * 60_000,
    });
    if (install.status === 0) {
      break;
    }
    if (attempt >= 3) {
      throw new Error(
        `pnpm install failed ${String(attempt)} times: ${install.stdout.slice(-3000)}`,
      );
    }
  }
  if (input.ttscCache !== undefined && existsSync(input.ttscCache)) {
    // The compiled-plugin cache holds no instructions; cloning it only spares a Go rebuild.
    const target = join(input.checkout, 'node_modules', '.cache', 'ttsc');
    if (!existsSync(target)) {
      mkdirSync(dirname(target), { recursive: true });
      const clone = await run('cp', ['-cR', input.ttscCache, target], {
        cwd: input.checkout,
        env: input.env,
      });
      if (clone.status !== 0) {
        cpSync(input.ttscCache, target, { recursive: true });
      }
    }
  }
}

/** The replicate's change against its snapshot commit, untracked files included. */
export async function captureDiff(
  checkout: string,
  base: string,
  env: Readonly<Record<string, string>>,
): Promise<string> {
  const indexEnv = { ...env, GIT_INDEX_FILE: join(checkout, '.git', 'eval-index') };
  await runChecked('git', ['read-tree', base], { cwd: checkout, env: indexEnv });
  await runChecked('git', ['add', '-A'], { cwd: checkout, env: indexEnv });
  return runChecked('git', ['diff', '--cached', '--no-renames', '--no-color', base], {
    cwd: checkout,
    env: indexEnv,
  });
}
