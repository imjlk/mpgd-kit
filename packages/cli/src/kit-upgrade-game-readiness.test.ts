import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { setUpGameLint } from './game-lint-starter.js';
import { inspectKitUpgradeGameReadiness } from './kit-upgrade-game-readiness.js';

const gameRoot = mkdtempSync(path.join(tmpdir(), 'mpgd-upgrade-readiness-'));
const write = (file: string, content: string): void => {
  mkdirSync(path.dirname(path.join(gameRoot, file)), { recursive: true });
  writeFileSync(path.join(gameRoot, file), content);
};
const writeManifest = (devDependencies: Record<string, string>): void =>
  write(
    'package.json',
    `${
      JSON.stringify({
        name: 'game',
        scripts: {
          check: 'ttsc --noEmit -p tsconfig.json && ttsc --noEmit -p tsconfig.tools.json',
          lint: 'ttsc --noEmit -p tsconfig.json && ttsc --noEmit -p tsconfig.tools.json',
          format: 'ttsc format -p tsconfig.json && ttsc format -p tsconfig.tools.json',
        },
        devDependencies,
      }, null, 2)
    }\n`,
  );
const kinds = (): string[] =>
  inspectKitUpgradeGameReadiness(gameRoot).map((advisory) =>
    advisory.file === undefined ? advisory.kind : `${advisory.kind}:${advisory.file}`,
  );

try {
  // A directory without a manifest gives no advice and does not throw.
  assert.deepEqual(kinds(), []);

  // A game generated before lint was optional: stale agent text, no lint, an SDK import.
  writeManifest({ ttsc: '0.37.2', typescript: '7.0.2' });
  write(
    'AGENTS.md',
    [
      '- Keep pure game packages free of Phaser, DOM, network, and platform SDKs.',
      '- Do not put side effects inside debug calls that a production strip pass may',
      '  remove.',
      '- Use `ttsc` and `@ttsc/lint`; do not add ESLint or Prettier for TypeScript.',
      '',
    ].join('\n'),
  );
  write(
    '.agents/skills/use-mpgd-kit/SKILL.md',
    '- Use `ttsx`, `ttsc`, and `@ttsc/lint`; do not add `tsx`, ESLint, or Prettier.\n',
  );
  write('src/scenes/PlayScene.ts', "import { App } from '@capacitor/app';\n\nexport { App };\n");
  assert.deepEqual(kinds(), [
    'sdk-import:src/scenes/PlayScene.ts',
    'lint-optional:package.json',
    'agent-text:AGENTS.md',
    'agent-text:.agents/skills/use-mpgd-kit/SKILL.md',
  ]);
  const advisories = inspectKitUpgradeGameReadiness(gameRoot);
  assert.match(
    advisories[0]?.message ?? '',
    /^src\/scenes\/PlayScene\.ts:1 imports "@capacitor\/app"\. "mpgd game accept" fails/u,
  );
  assert.match(advisories[1]?.message ?? '', /mpgd game lint init <game>/u);
  assert.match(
    advisories[2]?.message ?? '',
    /AGENTS\.md has statements .* do not hold here: .*strip pass.*; .*pure packages.*; .*@ttsc\/lint/u,
  );
  assert.match(advisories[3]?.message ?? '', /has a statement .* does not hold here/u);

  // After `mpgd game lint init`, the lint statement is true and the hint goes away.
  setUpGameLint(gameRoot);
  write('AGENTS.md', '- Use `ttsc` and `@ttsc/lint`; do not add ESLint or Prettier.\n');
  rmSync(path.join(gameRoot, '.agents'), { recursive: true });
  rmSync(path.join(gameRoot, 'src'), { recursive: true });
  assert.deepEqual(kinds(), []);

  // A lint package that trails the compiler, and a missing config.
  writeManifest({ '@ttsc/lint': '0.37.1', ttsc: '0.37.2' });
  rmSync(path.join(gameRoot, 'lint.config.ts'));
  assert.deepEqual(kinds(), ['lint-version:package.json', 'lint-config:lint.config.ts']);

  // More imports than the plan lists are summarized in one line.
  writeManifest({ '@ttsc/lint': '0.37.2', ttsc: '0.37.2' });
  setUpGameLint(gameRoot);
  for (let index = 0; index < 23; index += 1) {
    write(`src/sdk/file${String(index).padStart(2, '0')}.ts`, "import '@devvit/web/client';\n");
  }
  const many = inspectKitUpgradeGameReadiness(gameRoot);
  assert.equal(many.length, 21);
  assert.equal(many[20]?.message, '3 more platform SDK imports under src are not listed.');
} finally {
  rmSync(gameRoot, { recursive: true, force: true });
}

console.info('kit upgrade game readiness: ok');
