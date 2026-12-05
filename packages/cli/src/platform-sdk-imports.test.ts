import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  describePlatformSdkImports,
  findPlatformSdkImports,
  isPlatformSdkSpecifier,
  listModuleSpecifiers,
} from './platform-sdk-imports.js';

for (const specifier of [
  '@capacitor/core',
  '@capacitor-community/admob',
  '@apps-in-toss/web-framework',
  '@ait-kit/sdk',
  '@ait-kit/sdk/ads',
  '@devvit/web/client',
  'devvit',
  '@verse8/ads',
]) {
  assert.equal(isPlatformSdkSpecifier(specifier), true, specifier);
}
for (const specifier of [
  '@mpgd/adapter-capacitor',
  '@mpgd/platform',
  '@ait-kit/api-core',
  '@ait-kit/sdk-tools',
  'devvit-helpers',
  'phaser',
  './capacitor/core',
]) {
  assert.equal(isPlatformSdkSpecifier(specifier), false, specifier);
}

const specifiers = (source: string): string[] =>
  listModuleSpecifiers(source).map((entry) => `${entry.line}:${entry.specifier}`);

// Every form that loads a module, each on its own line.
assert.deepEqual(
  specifiers(
    [
      "import { App } from '@capacitor/app';",
      'import type { Plugin } from "@capacitor/core";',
      "import '@devvit/web/client';",
      "export * from '@verse8/ads';",
      'export {',
      '  showAd,',
      "} from '@apps-in-toss/web-framework';",
      "const sdk = await import('@ait-kit/sdk');",
      'const lazy = import(`devvit`);',
      "const legacy = require('@capawesome/capacitor-app-update');",
      "type Core = import('@capacitor/core').Plugin;",
      "import legacyModule = require('@capacitor-firebase/analytics');",
    ].join('\n'),
  ),
  [
    '1:@capacitor/app',
    '2:@capacitor/core',
    '3:@devvit/web/client',
    '4:@verse8/ads',
    '7:@apps-in-toss/web-framework',
    '8:@ait-kit/sdk',
    '9:devvit',
    '10:@capawesome/capacitor-app-update',
    '11:@capacitor/core',
    '12:@capacitor-firebase/analytics',
  ],
);

// Text that only looks like an import.
assert.deepEqual(
  specifiers(
    [
      "// import { App } from '@capacitor/app';",
      "/* import '@devvit/web';",
      "   export * from '@verse8/ads'; */",
      'const text = "import { App } from \'@capacitor/app\'";',
      "const template = `import('@capacitor/core') costs ${count} and from '@devvit/web'`;",
      "const nested = `${items.map((item) => `from '@verse8/ads' ${item}`).join(', ')}`;",
      "const pattern = /from '@capacitor\\/core'/u;",
      "const half = total / 2; const other = '@capacitor/core';",
      "const list = Array.from('@capacitor/core');",
      "loader.import('@capacitor/core');",
      "registry.require('@devvit/web');",
      "const options = { from: '@capacitor/core' };",
      'const dynamic = import(`@capacitor/${name}`);',
      "import { real } from './real';",
    ].join('\n'),
  ),
  ['14:./real'],
);

// A `/` after a condition starts a regular expression; after a call it divides.
assert.deepEqual(
  specifiers(
    [
      "if (enabled) /import('@capacitor\\/core')/.test(text);",
      "while (more) /require('@devvit\\/web')/u.exec(text);",
      "for await (const item of items) /from '@verse8\\/ads'/u.test(item);",
      "const ratio = scale(total) / 2; const sdk = import('@capacitor/app'); const half = 1 / 2;",
      "const odd = flow.if(ready) / 2; const other = require('@capacitor/core'); const rest = 4 / 2;",
    ].join('\n'),
  ),
  ['4:@capacitor/app', '5:@capacitor/core'],
);

// An unterminated string does not hide the lines after it.
assert.deepEqual(specifiers("const broken = 'oops\nimport '@capacitor/core';"), [
  '2:@capacitor/core',
]);

const gameRoot = mkdtempSync(path.join(tmpdir(), 'mpgd-sdk-imports-'));
try {
  assert.deepEqual(findPlatformSdkImports(gameRoot), []);

  const write = (file: string, content: string): void => {
    mkdirSync(path.dirname(path.join(gameRoot, file)), { recursive: true });
    writeFileSync(path.join(gameRoot, file), content);
  };
  write('src/main.ts', "import { PlatformGateway } from '@mpgd/platform';\n");
  write(
    'src/scenes/PlayScene.ts',
    "import Phaser from 'phaser';\n\nimport { App } from '@capacitor/app';\n",
  );
  write('src/platform/ads.mjs', "export const ads = await import('@verse8/ads');\n");
  write('src/notes.md', "import '@capacitor/core';\n");
  write('src/node_modules/pkg/index.ts', "import '@capacitor/core';\n");
  write('apps/target-devvit/src/main.ts', "import { context } from '@devvit/web/client';\n");
  write('outside/sdk.ts', "import '@capacitor/core';\n");
  symlinkSync(
    path.join(gameRoot, 'outside'),
    path.join(gameRoot, 'src/linked'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );

  const imports = findPlatformSdkImports(gameRoot);
  assert.deepEqual(imports, [
    { file: 'src/platform/ads.mjs', line: 1, specifier: '@verse8/ads' },
    { file: 'src/scenes/PlayScene.ts', line: 3, specifier: '@capacitor/app' },
  ]);
  const description = describePlatformSdkImports(imports);
  assert.match(description, /^2 platform SDK imports in game code:/u);
  assert.match(description, /src\/scenes\/PlayScene\.ts:3 imports "@capacitor\/app"/u);
  assert.match(description, /PlatformGateway/u);
  assert.match(describePlatformSdkImports(imports.slice(0, 1)), /^1 platform SDK import in/u);
} finally {
  rmSync(gameRoot, { recursive: true, force: true });
}

console.info('platform SDK import scan: ok');
