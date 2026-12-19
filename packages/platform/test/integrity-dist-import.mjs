import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import {
  createPlatformIntegrityRequestHash,
  createUnsupportedPlatformIntegrityProvider,
  isPlatformIntegrityRequestHash,
  readPlatformIntegrityTokenResult,
} from '@mpgd/platform/integrity';

const hash = await createPlatformIntegrityRequestHash(['claim-reward', 'nonce']);
assert.equal(hash, createHash('sha256').update('12:claim-reward5:nonce').digest('base64url'));
assert.equal(isPlatformIntegrityRequestHash(hash), true);
assert.equal(isPlatformIntegrityRequestHash('player@example.com'), false);
const provider = createUnsupportedPlatformIntegrityProvider();
assert.deepEqual(await provider.getStatus(), { provider: 'none', state: 'unsupported' });
assert.equal(await provider.prepare(), false);
assert.deepEqual(await provider.requestToken(hash), { ok: false, provider: 'none', reason: 'unsupported' });
assert.deepEqual(
  readPlatformIntegrityTokenResult({ ok: true, provider: 'play-integrity', token: 'abc.def' }),
  { ok: true, provider: 'play-integrity', token: 'abc.def' },
);
assert.equal(readPlatformIntegrityTokenResult({ ok: true, provider: 'play-integrity' }), undefined);
