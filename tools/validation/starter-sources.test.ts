import assert from 'node:assert/strict';
import test from 'node:test';

import { checkStarterSources, type StarterManifestBlock } from './starter-sources.js';

const root = 'examples/phaser-starter';
const manifest = `${root}/agent/game.manifest.json`;
const check = (
  files: readonly { readonly path: string; readonly source: string }[],
  blocks: readonly StarterManifestBlock[] = [],
): string[] => checkStarterSources(files, blocks, root, manifest);

const rewardedScene = {
  path: 'src/scenes/PlayScene.ts',
  source: [
    'const action = context.gameRuntime.actions?.createRewardedAdController();',
    'const result = await action?.execute({ placementId: "CONTINUE_AFTER_FAIL" });',
  ].join('\n'),
};

await test('a file that creates an action controller must be a manifest entry with its capability', () => {
  const [failure, ...rest] = check([rewardedScene]);
  assert.deepEqual(rest, []);
  assert.match(failure ?? '', /PlayScene\.ts creates a rewarded-ad action controller/);
  assert.match(failure ?? '', /no block with entry "src\/scenes\/PlayScene\.ts"/);
  assert.match(failure ?? '', /lists the "rewarded-ad" capability/);

  // A block for another file, or without the capability, does not count.
  assert.equal(
    check(
      [rewardedScene],
      [
        { entry: 'src/game/simulation/state.ts', capabilities: ['rewarded-ad'] },
        { entry: 'src/scenes/PlayScene.ts', capabilities: ['scene-shell'] },
      ],
    ).length,
    1,
  );
  assert.deepEqual(
    check([rewardedScene], [{ entry: 'src/scenes/PlayScene.ts', capabilities: ['rewarded-ad'] }]),
    [],
  );
});

await test('purchase controllers need the purchase capability', () => {
  const file = {
    path: 'src/platform/shop.ts',
    source: 'export const shop = coordinator.createPurchaseController();',
  };
  assert.match(check([file]).join('\n'), /creates a purchase action controller/);
  assert.deepEqual(
    check([file], [{ entry: 'src/platform/shop.ts', capabilities: ['purchase'] }]),
    [],
  );
});

await test('scene and simulation code must not call a ledger method', () => {
  const failures = check([
    {
      path: 'src/scenes/PlayScene.ts',
      source: [
        'const claim =',
        '  context.gameServices.client?.claimRewardedAd ?? recovery.claimRewardedAd;',
        'await services.purchase({ productId: "coins" });',
      ].join('\n'),
    },
    {
      path: 'src/game/simulation/state.ts',
      source: 'void client.claimRewardedAd(input);',
    },
  ]);
  assert.equal(failures.length, 3);
  assert.match(
    failures[0] ?? '',
    /PlayScene\.ts:2 \(also line 2\) calls the game-services ledger method claimRewardedAd/,
  );
  assert.match(failures[0] ?? '', /createRewardedAdController\(\)/);
  assert.match(failures[1] ?? '', /PlayScene\.ts:3 calls the game-services ledger method purchase/);
  assert.match(failures[1] ?? '', /createPurchaseController\(\)/);
  assert.match(failures[2] ?? '', /state\.ts:1 calls the game-services ledger method claimRewardedAd/);
});

await test('platform code, tests and comments may name ledger methods', () => {
  assert.deepEqual(
    check([
      { path: 'src/platform/gameServices.ts', source: 'return client.claimRewardedAd(input);' },
      { path: 'src/scenes/PlayScene.test.ts', source: 'expect(client.claimRewardedAd).called();' },
      {
        path: 'src/scenes/PlayScene.ts',
        source: [
          '// The controller calls claimRewardedAd; see https://example.com/purchase(',
          '/* client.purchase(input) */',
          'const label = "purchase";',
        ].join('\n'),
      },
    ]),
    [],
  );
});
