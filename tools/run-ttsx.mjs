import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { assertEntryInProject, resolveTsgoBinary } from './ttsx-project-entry.mjs';

const toolsDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = dirname(toolsDir);
const rootRequire = createRequire(join(repoRoot, 'package.json'));
const tsgoBinary = resolveTsgoBinary(repoRoot);
const ttscPackageJson = rootRequire.resolve('ttsc/package.json');
const ttscLauncher = join(dirname(ttscPackageJson), 'lib', 'launcher', 'ttsc.js');
const ttsxLauncher = join(dirname(ttscPackageJson), 'lib', 'launcher', 'ttsx.js');
// ttsc 0.39.4 and later (pinned: 0.41.2) emit with --noCheck once lint has
// checked the program. @ttsc/paths then rewrites aliases the checker has not
// resolved, and typia writes validators that accept everything for the types
// behind them. An explicit value wins; see docs/TTSC_TOOLCHAIN.md.
const checkedEmitArgs = ['--noCheck', 'false'];
const userArgs = process.argv.slice(2);
const { project, passthroughArgs, cliArgv, compileOnce } = parseRunnerArgs(userArgs);
const entry = passthroughArgs[0];
const sourceEntry = entry === undefined ? undefined : resolve(process.cwd(), entry);
const relativeEntry = sourceEntry === undefined ? undefined : relative(repoRoot, sourceEntry);
const toolsEntry = resolve(process.cwd(), project) === join(repoRoot, 'tsconfig.tools.json')
  && relativeEntry !== undefined
  && !relativeEntry.startsWith('..')
  && !isAbsolute(relativeEntry)
  && relativeEntry.endsWith('.ts');
const forceTtsx = process.env.MPGD_FORCE_TTSX === '1';
if (!existsSync(tsgoBinary)) {
  throw new Error(`TypeScript-Go binary not found: ${tsgoBinary}`);
}
const startedAt = process.hrtime.bigint();
const runsCompiled = toolsEntry && !forceTtsx;
const useInheritedEmit = runsCompiled && hasEmittedEntry(readInheritedEmitRoot(compileOnce));

// Require the entry in its check project so ordinary checks also cover it.
// ttsx 0.32.1 and later (pinned: 0.41.2) fix the old same-name emit substitution, but this repository
// deliberately keeps the narrower inclusion policy (tools/ttsx-project-entry.mjs).
// The compiled lane already selects the entry's exact mirrored output.
if (!useInheritedEmit && sourceEntry !== undefined && /\.[cm]?tsx?$/i.test(sourceEntry)) {
  try {
    assertEntryInProject({ tsgoBinary, project, entry: sourceEntry });
  } catch (error) {
    console.error(error.message);
    recordTiming('refused', entry, startedAt, 1);
    process.exit(1);
  }
}

// The default project runs from one compile of the tools program, which points
// every @mpgd/* import at its source. ttsx 0.40 and later builds each other
// workspace package on its own and leaves that package's imports to Node, which
// finds built packages: none in a fresh checkout, and old ones after an edit.
// Nested runners inherit the emit through the env, so a command tree (for
// example build:target and the validators it spawns) compiles a single time.
const ownedEmitRoot = runsCompiled && !useInheritedEmit ? emitToolsProgram() : undefined;

// ttsx owns its emitted files under its execution cache. Authored .js/.d.ts
// siblings are valid inputs and must not be deleted by a repository-wide scan.
const result = spawnSync(process.execPath, runsCompiled
  ? [join(toolsDir, 'ci', 'run-compiled.mjs'), sourceEntry, ...passthroughArgs.slice(1)]
  : [ttsxLauncher, '--cwd', process.cwd(), '--project', project, ...checkedEmitArgs, ...passthroughArgs], {
  stdio: 'inherit',
  env: {
    ...process.env,
    TTSC_TSGO_BINARY: tsgoBinary,
    ...(ownedEmitRoot === undefined
      ? {}
      : { MPGD_CI_EMIT_ROOT: ownedEmitRoot, MPGD_TOOLS_EMIT_SOURCE_ROOT: repoRoot }),
    ...(cliArgv === undefined ? {} : { MPGD_CLI_ARGV: JSON.stringify(cliArgv) }),
  },
});

const exitCode = result.status ?? 1;
recordTiming(runsCompiled ? 'compiled' : 'ttsx', passthroughArgs[0] ?? '<none>', startedAt, exitCode);
if (result.error !== undefined) {
  throw result.error;
}

process.exit(exitCode);

// An emit mirrors the repository, so an entry keeps its path inside it.
function hasEmittedEntry(emitRoot) {
  return emitRoot !== undefined && existsSync(join(emitRoot, relativeEntry.replace(/\.ts$/, '.js')));
}

function readInheritedEmitRoot(requireSourceRoot) {
  const emitRoot = process.env.MPGD_CI_EMIT_ROOT;

  if (emitRoot === undefined || emitRoot.length === 0) {
    return undefined;
  }

  // A --compile-once emit belongs to the checkout that produced it. A nested
  // command from another kit checkout must compile its own sources.
  const sourceRoot = process.env.MPGD_TOOLS_EMIT_SOURCE_ROOT;
  const hasSourceRoot = sourceRoot !== undefined && sourceRoot.length !== 0;
  if (hasSourceRoot && !sameRealPath(sourceRoot, repoRoot)) {
    return undefined;
  }

  // CI's prepared emit (no source marker) stays reusable by plain runners, but a
  // --compile-once command only trusts an emit that names this checkout.
  if (requireSourceRoot && !hasSourceRoot) {
    return undefined;
  }

  return resolve(process.cwd(), emitRoot);
}

// Command-scoped emits live under this checkout's cache, named by the owning
// runner's pid. Normal exits remove their own; a runner killed by a signal
// leaves one behind, which the next run prunes.
function createEmitDirectory() {
  const parent = join(repoRoot, 'node_modules', '.cache', 'mpgd-tools-emit');
  mkdirSync(parent, { recursive: true });
  for (const entry of readdirSync(parent)) {
    const ownerPid = Number.parseInt(entry, 10);
    if (Number.isSafeInteger(ownerPid) && ownerPid !== process.pid && !isProcessAlive(ownerPid)) {
      rmSync(join(parent, entry), { recursive: true, force: true });
    }
  }
  const dir = mkdtempSync(join(parent, `${process.pid}-`));
  process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function isProcessAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

function emitToolsProgram() {
  const emitStartedAt = process.hrtime.bigint();
  const outDir = createEmitDirectory();
  // Same program and plugins as CI's ci:emit-tools:prepared. The maps let stack
  // traces name the authored files: this directory is gone when they are read.
  const emit = spawnSync(process.execPath, [
    ttscLauncher,
    '-p',
    join(repoRoot, 'tsconfig.ci-tools.json'),
    '--outDir',
    outDir,
    '--inlineSourceMap',
    ...checkedEmitArgs,
  ], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, TTSC_TSGO_BINARY: tsgoBinary },
  });
  const exitCode = emit.status ?? 1;
  recordTiming('emit', 'tsconfig.ci-tools.json', emitStartedAt, exitCode);
  if (emit.error !== undefined) {
    throw emit.error;
  }
  if (exitCode !== 0) {
    // Warnings of a successful compile stay quiet; a failed one ends the run.
    process.stderr.write(`${emit.stdout}${emit.stderr}`);
    process.exit(exitCode);
  }
  return outDir;
}

function sameRealPath(left, right) {
  try {
    return realpathSync(left) === realpathSync(right);
  } catch {
    return false;
  }
}

function recordTiming(mode, label, since, exitCode) {
  if (!process.env.GITHUB_STEP_SUMMARY) {
    return;
  }

  try {
    const seconds = Number(process.hrtime.bigint() - since) / 1e9;
    const summaryPath = process.env.GITHUB_STEP_SUMMARY;
    const title = '### TypeScript invocation timings';
    const previous = existsSync(summaryPath) ? readFileSync(summaryPath, 'utf8') : '';
    if (!previous.includes(title)) {
      appendFileSync(summaryPath, `${title}\n\n| Mode | Project | Entry | Seconds | Exit |\n| --- | --- | --- | ---: | ---: |\n`);
    }
    const safeProject = project.replaceAll('|', '\\|').replaceAll('`', "'");
    const safeEntry = label.replaceAll('|', '\\|').replaceAll('`', "'");
    appendFileSync(summaryPath, `| ${mode} | \`${safeProject}\` | \`${safeEntry}\` | ${seconds.toFixed(1)} | ${exitCode} |\n`);
  } catch (error) {
    // Reporting must never turn a passing test into a CI failure.
    console.warn(`Could not write ttsx timing summary: ${error.message}`);
  }
}

function parseRunnerArgs(args) {
  let project = process.env.TTSC_PROJECT ?? 'tsconfig.tools.json';
  let compileOnce = false;
  const passthroughArgs = [];

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];

    if (arg === '--project' || arg === '-p') {
      const value = args[index + 1];

      if (value === undefined) {
        throw new Error(`${arg} requires a project path.`);
      }

      project = value;
      index += 1;
      continue;
    }

    if (arg.startsWith('--project=')) {
      project = arg.slice('--project='.length);
      continue;
    }

    // Runner options precede the entry; later arguments belong to the program.
    if (arg === '--compile-once' && passthroughArgs.length === 0) {
      compileOnce = true;
      continue;
    }

    if (arg === '--mpgd-cli') {
      const entry = args[index + 1];

      if (entry === undefined) {
        throw new Error('--mpgd-cli requires a CLI entry path.');
      }

      return {
        project,
        passthroughArgs: [...passthroughArgs, entry],
        cliArgv: stripPnpmArgumentSeparator(args.slice(index + 2)),
        compileOnce,
      };
    }

    passthroughArgs.push(arg);
  }

  return {
    project,
    passthroughArgs,
    cliArgv: undefined,
    compileOnce,
  };
}

function stripPnpmArgumentSeparator(args) {
  const separatorIndex = args.indexOf('--');

  if (separatorIndex === -1) {
    return args;
  }

  return [...args.slice(0, separatorIndex), ...args.slice(separatorIndex + 1)];
}
