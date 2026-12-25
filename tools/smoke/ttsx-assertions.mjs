import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const authoredSibling = new URL('../fixtures/ttsx-assertion-canary.js', import.meta.url);
const authoredContent = readFileSync(authoredSibling, 'utf8');
const externalOutputs = ['packages/platform/src/index', 'adapters/browser/src/index']
  .flatMap((stem) => ['.js', '.js.map', '.d.ts'].map((extension) => new URL(`../../${stem}${extension}`, import.meta.url)));
const snapshotExternalOutputs = () => externalOutputs.map((path) => existsSync(path)
  ? createHash('sha256').update(readFileSync(path)).digest('hex')
  : undefined);
const previousExternalOutputs = snapshotExternalOutputs();
// The default project runs compiled unless it is told to keep ttsx.
const ttsxEnv = { ...process.env, MPGD_FORCE_TTSX: '1' };
for (const shouldFail of [false, true]) {
  const result = spawnSync(process.execPath, [
    'tools/run-ttsx.mjs', 'tools/fixtures/ttsx-assertion-canary.ts',
    ...(shouldFail ? ['--expect-failure'] : []),
  ], { cwd: root, encoding: 'utf8', env: ttsxEnv, timeout: 180_000 });
  assert.ifError(result.error);
  assert.equal(readFileSync(authoredSibling, 'utf8'), authoredContent, 'authored source siblings must survive ttsx');
  assert.equal(result.signal, null, result.stderr);
  if (shouldFail) {
    assert.notEqual(result.status, 0, 'ttsx must preserve failing assertions');
    assert.match(result.stderr, /MPGD_ASSERTION_CANARY/);
    assert.doesNotMatch(result.stdout, /MPGD_ASSERTION_CANARY_PASSED/);
  } else {
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /MPGD_ALIAS_VALIDATOR_CANARY_PASSED/);
    assert.match(result.stdout, /MPGD_ASSERTION_CANARY_PASSED/);
  }
}
const boundary = spawnSync(process.execPath, [
  'tools/run-ttsx.mjs', 'tools/fixtures/ttsx-project-boundary-canary.ts',
], { cwd: root, encoding: 'utf8', env: ttsxEnv, timeout: 180_000 });
assert.ifError(boundary.error);
assert.equal(boundary.status, 0, boundary.stderr);
assert.match(boundary.stdout, /MPGD_PROJECT_BOUNDARY_CANARY_PASSED/);
assert.deepEqual(
  snapshotExternalOutputs(),
  previousExternalOutputs,
  'cross-project ttsx imports must not emit beside workspace sources',
);
// By default the tools program is compiled once and run from that emit, with
// every workspace package read from its sources. Nested runners from this
// checkout share the emit, and it is removed afterwards.
const compileOnceRoot = mkdtempSync(join(tmpdir(), 'mpgd-compile-once-smoke-'));
try {
  // Every case must emit its own program. "removed" inherits an emit that is
  // gone. "unmarked" inherits one without a source marker, for example a
  // prepared emit from another checkout, which --compile-once must not run.
  const unmarkedEmitRoot = join(compileOnceRoot, 'unmarked-emit');
  const unmarkedEntry = join(unmarkedEmitRoot, 'tools', 'fixtures', 'compile-once-canary.js');
  mkdirSync(dirname(unmarkedEntry), { recursive: true });
  writeFileSync(unmarkedEntry, "throw new Error('ran an emit that does not name this checkout');\n");
  const inheritedEnv = {
    none: {},
    removed: {
      MPGD_CI_EMIT_ROOT: join(compileOnceRoot, 'removed-emit'),
      MPGD_TOOLS_EMIT_SOURCE_ROOT: root,
    },
    unmarked: { MPGD_CI_EMIT_ROOT: unmarkedEmitRoot },
  };
  for (const [shouldFail, inherits] of [[false, 'none'], [true, 'removed'], [false, 'unmarked']]) {
    const summary = join(compileOnceRoot, `${inherits}.md`);
    const env = { ...process.env, GITHUB_STEP_SUMMARY: summary };
    // The prepared suite provides the CI emit; these cases replace it.
    delete env.MPGD_FORCE_TTSX;
    delete env.MPGD_CI_EMIT_ROOT;
    delete env.MPGD_TOOLS_EMIT_SOURCE_ROOT;
    Object.assign(env, inheritedEnv[inherits]);
    const result = spawnSync(process.execPath, [
      'tools/run-ttsx.mjs', ...(inherits === 'unmarked' ? ['--compile-once'] : []),
      'tools/fixtures/compile-once-canary.ts',
      ...(shouldFail ? ['--expect-failure'] : []),
    ], { cwd: root, encoding: 'utf8', env, timeout: 180_000 });
    assert.ifError(result.error);
    assert.equal(result.signal, null, result.stderr);
    if (shouldFail) {
      assert.notEqual(result.status, 0, 'compiled tools must preserve failing assertions');
      assert.match(result.stderr, /MPGD_ASSERTION_CANARY/);
      assert.doesNotMatch(result.stdout, /MPGD_ASSERTION_CANARY_PASSED/);
    } else {
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /MPGD_WORKSPACE_SOURCE_CANARY_PASSED/);
      assert.match(result.stdout, /MPGD_ALIAS_VALIDATOR_CANARY_PASSED/);
      assert.match(result.stdout, /MPGD_ASSERTION_CANARY_PASSED/);
    }
    const emitRoot = /^MPGD_COMPILE_ONCE_EMIT_ROOT=(.+)$/m.exec(result.stdout)?.[1];
    assert.ok(emitRoot, 'the entry must run from the shared emit');
    assert.notEqual(emitRoot, inheritedEnv[inherits].MPGD_CI_EMIT_ROOT, 'the runner must emit its own program');
    assert.equal(existsSync(emitRoot), false, 'the command-scoped emit must be removed');
    const modes = readFileSync(summary, 'utf8').split('\n')
      .filter((line) => line.startsWith('| ') && !line.startsWith('| Mode') && !line.startsWith('| ---'))
      .map((line) => line.split('|')[1].trim());
    assert.deepEqual(modes, ['emit', 'compiled', 'compiled'], 'the nested runner must reuse the emit');
  }
} finally {
  rmSync(compileOnceRoot, { recursive: true, force: true });
}
console.log('ttsx assertion preservation smoke passed');
