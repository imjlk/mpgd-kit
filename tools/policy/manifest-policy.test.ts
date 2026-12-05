import assert from 'node:assert/strict';
import test from 'node:test';

import {
  isPlatformSdkHost,
  parseManifest,
  validateManifestPolicy,
  type PackageManifest,
} from './manifest-policy.js';

const manifest = (file: string, ...dependencies: string[]): PackageManifest => ({
  file,
  dependencies,
});

await test('manifest policy rejects banned tools and frameworks in any manifest', () => {
  const errors = validateManifestPolicy([
    manifest('package.json', 'tsx', 'ttsc'),
    manifest('packages/cli/package.json', 'eslint', '@typescript-eslint/parser', 'prettier'),
    manifest('apps/mobile-capacitor/package.json', 'react-native', '@capacitor/core'),
    manifest('packages/cli/templates/phaser-game/package.json', '@cocos/creator-types', 'phaser'),
  ]).join('\n');
  assert.match(errors, /package\.json: "tsx" is not allowed\. Run TypeScript with ttsx/);
  assert.match(errors, /"eslint" is not allowed\. Lint and format TypeScript with @ttsc\/lint/);
  assert.match(errors, /"@typescript-eslint\/parser" is not allowed/);
  assert.match(errors, /"prettier" is not allowed/);
  assert.match(errors, /"react-native" is not allowed\. The mobile baseline is Capacitor/);
  assert.match(errors, /"@cocos\/creator-types" is not allowed\. Games are built on Phaser/);
  assert.doesNotMatch(errors, /"ttsc"|"phaser"|"@capacitor\/core"/);
});

await test('manifest policy reads the package an npm alias installs', () => {
  const aliased = parseManifest('packages/cli/package.json', {
    dependencies: { 'lint-engine': 'npm:eslint@9.0.0', typia: '^15.0.0' },
    devDependencies: { 'eslint-js': 'npm:@eslint/js@^9', runner: 'npm:tsx' },
    peerDependencies: { phaser: 'catalog:' },
    scripts: { build: 'ttsc', broken: 1 },
  });
  assert.deepEqual(aliased.dependencies, [
    '@eslint/js',
    'eslint',
    'eslint-js',
    'lint-engine',
    'phaser',
    'runner',
    'tsx',
    'typia',
  ]);
  assert.deepEqual(aliased.scripts, { build: 'ttsc' });
  const errors = validateManifestPolicy([aliased]).join('\n');
  assert.match(errors, /"eslint" is not allowed/);
  assert.match(errors, /"@eslint\/js" is not allowed/);
  assert.match(errors, /"tsx" is not allowed/);
  assert.deepEqual(parseManifest('package.json', null).dependencies, []);
});

await test('manifest policy keeps pure packages to their allowed dependencies', () => {
  assert.deepEqual(
    validateManifestPolicy([
      manifest('packages/catalog/package.json', '@mpgd/platform', 'typia', 'ttsc', 'typescript'),
      manifest('packages/game-core/package.json', '@mpgd/game-save', 'vitest'),
      manifest('packages/game-runtime/package.json', 'phaser'),
    ]),
    [],
  );
  const errors = validateManifestPolicy([
    manifest('packages/game-core/package.json', 'phaser'),
    manifest('packages/analytics/package.json', '@mpgd/game-runtime'),
    manifest('packages/game-save/package.json', '@capacitor/preferences'),
  ]).join('\n');
  assert.match(errors, /packages\/game-core\/package\.json: "phaser" is not allowed in a pure/);
  assert.match(errors, /packages\/analytics\/package\.json: "@mpgd\/game-runtime" is not allowed/);
  assert.match(errors, /packages\/game-save\/package\.json: "@capacitor\/preferences" is not/);
});

await test('manifest policy confines platform SDKs to their hosts', () => {
  assert.deepEqual(
    validateManifestPolicy([
      manifest('adapters/capacitor/package.json', '@capacitor/core', '@capacitor-community/admob'),
      manifest('native-plugins/capacitor-storekit/package.json', '@capacitor/core'),
      manifest('apps/target-devvit/package.json', '@devvit/web', 'devvit'),
      manifest('apps/mobile-capacitor/package.json', '@capacitor/ios'),
      manifest('packages/cli/templates/phaser-game/apps/target-ait/package.json', '@ait-kit/sdk'),
      manifest('examples/lite-starter/package.json', '@apps-in-toss/web-framework'),
      // A server-side partner API client is not a client platform SDK.
      manifest('packages/game-services/package.json', '@ait-kit/api-core'),
    ]),
    [],
  );
  const errors = validateManifestPolicy([
    manifest('packages/game-runtime/package.json', '@capacitor/core'),
    manifest('examples/phaser-starter/package.json', '@devvit/web'),
    manifest('apps/game-services-worker/package.json', '@verse8/ads'),
  ]).join('\n');
  assert.match(errors, /packages\/game-runtime\/package\.json: platform SDK "@capacitor\/core"/);
  assert.match(errors, /examples\/phaser-starter\/package\.json: platform SDK "@devvit\/web"/);
  assert.match(errors, /apps\/game-services-worker\/package\.json: platform SDK "@verse8\/ads"/);
  assert.match(errors, /Reach the platform through PlatformGateway/);
});

await test('a platform SDK host is matched by any path suffix, like the lint elements', () => {
  assert.equal(isPlatformSdkHost('adapters/ait'), true);
  assert.equal(isPlatformSdkHost('examples/lite-starter/apps/target-devvit'), true);
  assert.equal(isPlatformSdkHost('apps/game-services-worker'), false);
  assert.equal(isPlatformSdkHost('packages/platform'), false);
  assert.equal(isPlatformSdkHost(''), false);
});

await test('manifest policy requires the SDK check before every Devvit upload', () => {
  const checkSdk = 'pnpm exec mpgd kit devvit-check --project .';
  const checked = 'pnpm run check:sdk && pnpm run prepare:icon:production && devvit upload';
  assert.deepEqual(
    validateManifestPolicy([
      {
        file: 'apps/target-devvit/package.json',
        dependencies: [],
        scripts: { 'check:sdk': checkSdk, upload: checked, publish: `${checked} --public` },
      },
      { file: 'apps/target-ait/package.json', dependencies: [], scripts: { build: 'vite build' } },
    ]),
    [],
  );
  const errors = validateManifestPolicy([
    {
      file: 'apps/target-devvit/package.json',
      dependencies: [],
      scripts: { 'check:sdk': 'echo ok', upload: 'devvit upload', publish: 'devvit publish' },
    },
  ]).join('\n');
  assert.match(errors, /scripts\.upload uploads to Devvit and must start with "pnpm run check:sdk &&"/);
  assert.match(errors, /scripts\.publish uploads to Devvit/);
  assert.match(errors, /scripts\.check:sdk must run "mpgd kit devvit-check"/);
});

await test('the SDK check script has to execute the checker and keep its failure', () => {
  const upload = 'pnpm run check:sdk && devvit upload';
  const checkErrors = (checkSdk: string) =>
    validateManifestPolicy([
      {
        file: 'apps/target-devvit/package.json',
        dependencies: [],
        scripts: { 'check:sdk': checkSdk, upload },
      },
    ]);
  for (const accepted of [
    'pnpm exec mpgd kit devvit-check --project .',
    'pnpm --dir ../.. mpgd kit devvit-check --project apps/target-devvit',
    'mpgd kit devvit-check',
    'pnpm exec mpgd kit devvit-check --project . && pnpm run build',
  ]) {
    assert.deepEqual(checkErrors(accepted), [], accepted);
  }
  for (const rejected of [
    'echo mpgd kit devvit-check',
    'pnpm exec mpgd kit devvit-check --project . || true',
    'pnpm exec mpgd kit devvit-check --project . ; true',
    'pnpm exec mpgd kit devvit-check --project . | cat',
    'pnpm exec mpgd kit devvit-check --project .\ntrue',
    'true # && pnpm exec mpgd kit devvit-check --project .',
    'pnpm exec mpgd kit devvit-check --project . & true',
    'echo $(pnpm exec mpgd kit devvit-check --project .) && true',
    'pnpm exec mpgd kit devvit-check-skip',
    "echo '&& pnpm exec mpgd kit devvit-check --project .'",
    'echo "&& pnpm exec mpgd kit devvit-check --project ."',
    'echo \\&& pnpm exec mpgd kit devvit-check --project .',
    'exit 0 && pnpm exec mpgd kit devvit-check --project .',
    'pnpm exec mpgd kit devvit-check --project . &&',
    '',
  ]) {
    assert.match(checkErrors(rejected).join('\n'), /scripts\.check:sdk must run/, rejected);
  }
});

await test('scripts run TypeScript with ttsx, and root scripts through its runner', () => {
  const scripts = (file: string, command: string) =>
    validateManifestPolicy([{ file, dependencies: [], scripts: { task: command } }]);
  for (const [file, command] of [
    ['package.json', 'node tools/run-ttsx.mjs --project tsconfig.tools.json tools/task.ts'],
    ['package.json', 'ttsc --noEmit -p tsconfig.tools.json && pnpm -r check'],
    ['examples/lite-starter/package.json', 'ttsx --project tsconfig.tools.json tools/task.ts'],
    ['packages/i18n/package.json', 'cd ../.. && pnpm exec ttsx --no-plugins tools/task.ts'],
  ] as const) {
    assert.deepEqual(scripts(file, command), [], command);
  }
  assert.match(
    scripts('package.json', 'ttsx tools/task.ts').join('\n'),
    /scripts\.task runs ttsx directly\. Root scripts use "node tools\/run-ttsx\.mjs"/,
  );
  assert.match(
    scripts('package.json', 'pnpm build && pnpm exec ttsx tools/task.ts').join('\n'),
    /runs ttsx directly/,
  );
  for (const file of ['package.json', 'packages/cli/package.json']) {
    assert.match(
      scripts(file, 'npx tsx tools/task.ts').join('\n'),
      /scripts\.task runs tsx\. Run TypeScript with ttsx/,
    );
  }
});

await test('lint, format and fix scripts need @ttsc/lint, except in generated games', () => {
  const errors = (file: string, ...dependencies: string[]) =>
    validateManifestPolicy([
      {
        file,
        dependencies,
        scripts: { check: 'ttsc --noEmit', lint: 'ttsc --noEmit', format: 'ttsc format', fix: 'ttsc fix' },
      },
    ]).join('\n');
  const inert = errors('packages/game-core/package.json', 'ttsc');
  for (const name of ['lint', 'format', 'fix']) {
    assert.match(inert, new RegExp(`scripts\\.${name} cannot apply a lint or format rule`));
  }
  assert.doesNotMatch(inert, /scripts\.check/);
  for (const file of ['package.json', 'packages/bridge/package.json']) {
    assert.equal(errors(file, 'ttsc', '@ttsc/lint'), '', file);
  }
  for (const file of [
    'examples/lite-starter/package.json',
    'examples/lite-starter/apps/target-ait/package.json',
    'packages/cli/templates/phaser-game/package.json',
    'packages/cli/templates/phaser-game/apps/target-devvit/package.json',
  ]) {
    assert.equal(errors(file, 'ttsc'), '', file);
  }
  assert.match(errors('examples/lite-starter-copy/package.json', 'ttsc'), /scripts\.lint/);
});
