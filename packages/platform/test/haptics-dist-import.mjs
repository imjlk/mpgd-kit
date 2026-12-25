import assert from 'node:assert/strict';

import {
  createHaptics,
  createUnsupportedPlatformHapticsProvider,
  isPlatformHapticEffect,
  platformHapticEffects,
  readPlatformHapticsStatus,
} from '@mpgd/platform/haptics';

assert.equal(platformHapticEffects.length, 7);
assert.equal(isPlatformHapticEffect('impact-light'), true);
assert.equal(isPlatformHapticEffect('buzz'), false);
const unsupported = createUnsupportedPlatformHapticsProvider();
assert.deepEqual(await unsupported.getStatus(), { provider: 'none', state: 'unsupported' });
assert.equal(await unsupported.play('success'), false);
assert.equal(readPlatformHapticsStatus({ provider: 'apps-in-toss', state: 'ready' }), undefined);

const played = [];
const haptics = createHaptics({
  provider: {
    getStatus: async () => ({ provider: 'test', state: 'available' }),
    play: async (effect) => {
      played.push(effect);
      return true;
    },
  },
});
haptics.play('selection');
haptics.setEnabled(false);
haptics.play('success');
assert.deepEqual(played, ['selection']);
assert.equal(await haptics.isAvailable(), true);
assert.equal(await createHaptics({ provider: undefined }).isAvailable(), false);
