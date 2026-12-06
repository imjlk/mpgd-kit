import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { platformSdks, purePackages, strippedCalls } from '../../lint.source.config.js';
import { platformSdkPackages } from '../../packages/cli/src/platform-sdk-imports.js';
import stripConfig from '../../strip.config.js';

// These tests run the real compiler and lint host over small projects under
// tools/policy/isolated, so a rule that stops matching (a renamed directory, a
// changed glob or selector) fails here instead of silently allowing the code.
const repoRoot = resolve(fileURLToPath(new URL('../../', import.meta.url)));

interface Diagnostic {
  readonly file: string;
  readonly line: number;
  readonly code: string;
  readonly rule: string | undefined;
  readonly message: string;
}

const diagnosticPattern =
  /^(?<file>[^\s:]+\.ts):(?<line>\d+):\d+ - error (?<code>TS\d+): (?:\[(?<rule>[^\]]+)\] )?(?<message>.*)$/;

function check(project: string): { readonly diagnostics: Diagnostic[]; readonly output: string } {
  const result = spawnSync(
    process.execPath,
    [resolve(repoRoot, 'node_modules/ttsc/lib/launcher/ttsc.js'), '--noEmit', '-p', project],
    {
      cwd: repoRoot,
      encoding: 'utf8',
      // A cache miss compiles the native Go plugins before checking.
      timeout: process.platform === 'win32' ? 600_000 : 240_000,
      env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' },
    },
  );
  assert.ifError(result.error);
  const output = `${result.stdout}${result.stderr}`.replace(/\u001b\[[0-9;]*m/g, '');
  assert.notEqual(result.status, 0, `${project} must fail the check.\n${output}`);
  const diagnostics: Diagnostic[] = [];
  for (const line of output.split(/\r?\n/)) {
    const groups = diagnosticPattern.exec(line)?.groups;
    if (groups === undefined) {
      assert.doesNotMatch(line, / - error TS\d+: /, `Unparsed diagnostic: ${line}`);
      continue;
    }
    diagnostics.push({
      file: String(groups['file']).replaceAll('\\', '/'),
      line: Number(groups['line']),
      code: String(groups['code']),
      rule: groups['rule'],
      message: String(groups['message']),
    });
  }
  return { diagnostics, output };
}

/** Every diagnostic must be expected, and every expectation met, exactly once. */
function assertDiagnostics(
  project: string,
  expected: readonly (readonly [file: string, line: number, message: RegExp])[],
  select: (diagnostic: Diagnostic) => boolean,
): void {
  const { diagnostics, output } = check(project);
  const others = diagnostics.filter((diagnostic) => !select(diagnostic));
  assert.deepEqual(others, [], `Unexpected diagnostics:\n${output}`);
  assert.deepEqual(
    diagnostics.map(({ file, line }) => `${file}:${line}`).sort(),
    expected.map(([file, line]) => `${file}:${line}`).sort(),
    output,
  );
  for (const [file, line, message] of expected) {
    const found = diagnostics.find((entry) => entry.file === file && entry.line === line);
    assert.match(found?.message ?? '', message, `${file}:${line}`);
  }
}

await test('lint rejects each forbidden import and stripped side effect, and nothing else', () => {
  // allowed.ts under packages/game-core and adapters/demo must stay silent, as
  // must the plain nested call and console.info in stripped-call-side-effects.ts
  // and the pure-package test file that touches globalThis.
  assertDiagnostics(
    'tools/policy/isolated/boundaries/tsconfig.json',
    [
      ['packages/game-core/src/imports-node-builtin.ts', 2, /Pure package import of "node:fs"/],
      [
        'packages/game-core/src/imports-runtime-package.ts',
        1,
        /Pure package import of "@mpgd\/game-runtime\/game"/,
      ],
      ['packages/game-core/src/imports-undeclared-external.ts', 2, /Pure package import of "phaser"/],
      // The pure-package entry keeps the stripped-call selectors it replaces.
      ['packages/game-core/src/reaches-host-global.ts', 4, /globalThis in a pure package/],
      ['packages/game-core/src/reaches-host-global.ts', 5, /inside console\.debug\(\)/],
      [
        'packages/game-runtime/src/scenes/imports-platform-sdk.ts',
        2,
        /Platform SDK import of "@capacitor\/core"/,
      ],
      ['packages/game-runtime/src/stripped-call-side-effects.ts', 4, /inside console\.debug\(\)/],
      ['packages/game-runtime/src/stripped-call-side-effects.ts', 5, /inside console\.log\(\)/],
      ['packages/game-runtime/src/stripped-call-side-effects.ts', 6, /inside console\.trace\(\)/],
    ],
    ({ rule }) => rule === 'boundaries/dependencies' || rule === 'no-restricted-syntax',
  );
});

await test('the pure-package project rejects host globals it does not declare', () => {
  // Line 1 uses URL, the one declared global, and must compile.
  assertDiagnostics(
    'tools/policy/isolated/pure-globals/tsconfig.json',
    [
      ['uses-host-globals.ts', 2, /Cannot find name 'fetch'/],
      ['uses-host-globals.ts', 3, /Cannot find name 'document'/],
      ['uses-host-globals.ts', 4, /Cannot find name 'setTimeout'/],
      ['uses-host-globals.ts', 5, /Cannot find name 'console'/],
    ],
    ({ rule }) => rule === undefined,
  );
});

await test('the pure-package project compiles exactly the packages lint treats as pure', () => {
  const project = JSON.parse(
    readFileSync(resolve(repoRoot, 'tsconfig.pure-packages.json'), 'utf8'),
  ) as {
    readonly compilerOptions: { readonly lib: readonly string[]; readonly types: readonly string[] };
    readonly include: readonly string[];
  };
  assert.deepEqual(project.compilerOptions.lib, ['ES2022']);
  assert.deepEqual(project.compilerOptions.types, []);
  assert.deepEqual(project.include, [
    ...purePackages.map((name) => `packages/${name}/src/**/*.ts`),
    'tools/policy/isolated/pure-package-globals.d.ts',
  ]);
});

await test('the stripped-call lint rule covers every call strip.config.ts removes', () => {
  assert.deepEqual([...strippedCalls], stripConfig.calls);
});

await test('game acceptance scans for the platform SDKs the lint boundaries name', () => {
  assert.deepEqual([...platformSdkPackages], [...platformSdks]);
});

await test('strip.config.ts removes console output only, never assertions', () => {
  // A stripped call disappears from emitted code, tests included.
  for (const call of stripConfig.calls) {
    assert.match(call, /^console\.(?:log|debug|trace)$/);
  }
});

await test('pnpm check, pnpm lint and pnpm fix run the lint rules over the packages and the adapters', () => {
  // The rules apply only where a root project compiles the file: a workspace's
  // own `ttsc --noEmit` script does not load @ttsc/lint.
  const manifest = JSON.parse(readFileSync(resolve(repoRoot, 'package.json'), 'utf8')) as {
    readonly scripts: Readonly<Record<string, string>>;
  };
  const steps = (name: string): string[] => (manifest.scripts[name] ?? '').split(' && ');
  assert.ok(
    steps('check').includes('ttsc --noEmit -p tsconfig.tools.json'),
    'pnpm check must compile tsconfig.tools.json',
  );
  // `pnpm lint` and `pnpm fix` reach the rules only through the same root
  // project. Handing them to workspace scripts (`pnpm -r lint`) passes code
  // that pnpm check rejects.
  for (const [name, command] of [
    ['lint', 'ttsc --noEmit -p tsconfig.tools.json'],
    ['fix', 'ttsc fix -p tsconfig.tools.json'],
  ] as const) {
    assert.ok(steps(name).includes(command), `pnpm ${name} must run "${command}"`);
    for (const step of steps(name)) {
      assert.doesNotMatch(
        step,
        /\bpnpm\b.*(?:\s-r\b|--recursive|--filter|--dir|\s-C\b)/,
        `pnpm ${name} must not delegate to workspace scripts, which load no lint rule`,
      );
    }
  }
  const project = JSON.parse(readFileSync(resolve(repoRoot, 'tsconfig.tools.json'), 'utf8')) as {
    readonly include: readonly string[];
    readonly exclude: readonly string[];
  };
  for (const pattern of ['packages/**/*.ts', 'adapters/**/*.ts']) {
    assert.ok(project.include.includes(pattern), `tsconfig.tools.json must include ${pattern}`);
  }
  assert.deepEqual(
    project.exclude.filter((pattern) => !/dist|templates|tools\/policy\/isolated/.test(pattern)),
    [],
  );
});
