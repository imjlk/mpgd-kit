import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { renderGameLintConfig, setUpGameLint } from './game-lint-starter.js';
import { platformSdkPackages } from './platform-sdk-imports.js';

const config = renderGameLintConfig();
for (const name of platformSdkPackages) {
  assert.ok(config.includes(`  '${name}',\n`), name);
}
assert.match(config, /'boundaries\/dependencies'/u);
assert.match(config, /satisfies ITtscLintConfig;\n$/u);

const fixtureRoot = mkdtempSync(path.join(tmpdir(), 'mpgd-game-lint-'));
try {
  const manifestFile = path.join(fixtureRoot, 'package.json');
  const configFile = path.join(fixtureRoot, 'lint.config.ts');
  const writeManifest = (manifest: unknown): void =>
    writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
  const readManifest = (): { devDependencies: Record<string, string> } =>
    JSON.parse(readFileSync(manifestFile, 'utf8')) as { devDependencies: Record<string, string> };

  assert.throws(() => setUpGameLint(fixtureRoot), /Missing game package\.json/u);
  writeManifest({ name: 'game', devDependencies: { typescript: '7.0.2' } });
  assert.throws(() => setUpGameLint(fixtureRoot), /does not declare "ttsc"/u);
  assert.deepEqual(readManifest().devDependencies, { typescript: '7.0.2' });

  // The new entry lands where a sorted list has it; the other entries keep their order.
  writeManifest({
    name: 'game',
    devDependencies: {
      '@mpgd/cli': '^0.74.0',
      '@ttsc/unplugin': '0.37.2',
      '@types/node': '^24.0.0',
      ttsc: '0.37.2',
      typescript: '7.0.2',
    },
  });
  const first = setUpGameLint(fixtureRoot);
  assert.deepEqual(
    { added: first.addedDependency, wrote: first.wroteConfig, version: first.lintVersion },
    { added: true, wrote: true, version: '0.37.2' },
  );
  assert.deepEqual(Object.keys(readManifest().devDependencies), [
    '@mpgd/cli',
    '@ttsc/lint',
    '@ttsc/unplugin',
    '@types/node',
    'ttsc',
    'typescript',
  ]);
  assert.equal(readManifest().devDependencies['@ttsc/lint'], '0.37.2');
  assert.equal(readFileSync(configFile, 'utf8'), config);

  // A second run keeps a declaration and a config file the game has changed.
  const manifest = readManifest();
  manifest.devDependencies['@ttsc/lint'] = '0.37.1';
  writeManifest(manifest);
  writeFileSync(configFile, 'export default {};\n');
  const second = setUpGameLint(fixtureRoot);
  assert.deepEqual(
    { added: second.addedDependency, wrote: second.wroteConfig, version: second.lintVersion },
    { added: false, wrote: false, version: '0.37.1' },
  );
  assert.equal(readFileSync(configFile, 'utf8'), 'export default {};\n');

  // A config path that is a link is refused instead of written through.
  rmSync(configFile);
  const outside = path.join(fixtureRoot, 'outside.ts');
  writeFileSync(outside, 'export default {};\n');
  symlinkSync(outside, configFile);
  assert.throws(() => setUpGameLint(fixtureRoot), /Expected a regular file/u);
  assert.equal(readFileSync(outside, 'utf8'), 'export default {};\n');

  // So is a link whose target does not exist: nothing is created or changed.
  rmSync(configFile);
  const missing = path.join(fixtureRoot, 'missing.ts');
  symlinkSync(missing, configFile);
  writeManifest({ name: 'game', devDependencies: { ttsc: '0.37.2' } });
  assert.throws(() => setUpGameLint(fixtureRoot), /Expected a regular file/u);
  assert.equal(existsSync(missing), false);
  assert.deepEqual(readManifest().devDependencies, { ttsc: '0.37.2' });
} finally {
  rmSync(fixtureRoot, { recursive: true, force: true });
}

console.info('game lint starter: ok');
