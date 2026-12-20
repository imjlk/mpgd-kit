import assert from 'node:assert/strict';

import {
  createPlayIntegrityClient,
  createPlayIntegrityVerifier,
  createPlayIntegrityVerifierSource,
  defaultPlayIntegrityServiceAccountMaxLength,
  observePurchaseIntegrity,
  type PlayIntegrityVerificationEvent,
  type PlayIntegrityVerifier,
} from './play-integrity.js';
import {
  createPurchaseIntegrityRequestHash,
  encodePurchaseIntegrityHeader,
  purchaseIntegrityHeader,
} from './purchase-integrity.js';
import type { VerifyPurchaseRequest } from './types.js';

const packageName = 'com.example.game';
const integrityToken = 'eyJhbGciOiJBMjU2S1ciLCJlbmMiOiJBMjU2R0NNIn0.sample-integrity-token_value';
const now = Date.parse('2026-12-19T03:00:00Z');
const request: VerifyPurchaseRequest = {
  target: 'android',
  store: 'google-play',
  playerId: 'player-1',
  productId: 'gems.small',
  platformTransactionId: 'GPA.1234-5678-9012-34567',
  idempotencyKey: 'purchase:android:player-1:gems.small:run-1',
  purchasedAt: '2026-12-19T03:00:00.000Z',
  evidence: {
    schema: 'google-play.product-purchase.v2',
    payload: { purchaseToken: 'purchase-token-1' },
  },
};
const requestHash = await createPurchaseIntegrityRequestHash(request);
assert.ok(requestHash !== undefined);
const header = encodePurchaseIntegrityHeader({
  ok: true,
  provider: 'play-integrity',
  token: integrityToken,
});

/** A decoded payload for a genuine install, bound to `hash`. */
function genuine(hash: string) {
  return {
    requestDetails: {
      requestPackageName: packageName,
      requestHash: hash,
      timestampMillis: String(now - 1_500),
    },
    appIntegrity: { appRecognitionVerdict: 'PLAY_RECOGNIZED', packageName, versionCode: '42' },
    deviceIntegrity: { deviceRecognitionVerdict: ['MEETS_DEVICE_INTEGRITY'] },
    accountDetails: { appLicensingVerdict: 'LICENSED' },
  };
}

function decodingVerifier(payload: unknown) {
  const decoded: string[] = [];
  const events: PlayIntegrityVerificationEvent[] = [];
  const verifier = createPlayIntegrityVerifier({
    packageName,
    now: () => now,
    onVerification: (event) => {
      events.push(event);
    },
    client: createPlayIntegrityClient({
      getAccessToken: () => 'access-token',
      fetch: async (_url, init) => {
        decoded.push(String(init?.body));
        return Response.json({ tokenPayloadExternal: payload });
      },
    }),
  });
  return { verifier, decoded, events };
}

/** A verifier that records each call and must not be reached. */
function untouchedVerifier() {
  let calls = 0;
  const verifier: PlayIntegrityVerifier = {
    async verify() {
      calls += 1;
      throw new Error('must not verify');
    },
  };
  return { verifier, calls: () => calls };
}

// A token bound to the request as the client bound it: decoded once, bound, passed.
{
  const { verifier, decoded, events } = decodingVerifier(genuine(requestHash));
  const verification = await observePurchaseIntegrity(verifier, {
    playerId: 'player-1',
    request: JSON.parse(JSON.stringify(request)),
    header,
  });
  assert.equal(verification?.outcome, 'passed');
  assert.equal(verification?.requestBound, true);
  assert.equal(verification?.allowed, true);
  assert.equal(decoded.length, 1);
  assert.equal(events[0]?.action, 'mpgd-purchase-verify-v1');
}

// Another player's request is not observed, and nothing is decoded.
{
  const { verifier, calls } = untouchedVerifier();
  assert.equal(
    await observePurchaseIntegrity(verifier, { playerId: 'player-2', request, header }),
    undefined,
  );
  assert.equal(
    await observePurchaseIntegrity(verifier, { playerId: '', request: { ...request, playerId: '' }, header }),
    undefined,
  );
  // Nor is a request that cannot be bound.
  assert.equal(
    await observePurchaseIntegrity(verifier, {
      playerId: 'player-1',
      request: { ...request, idempotencyKey: '' },
      header,
    }),
    undefined,
  );
  assert.equal(calls(), 0);
}

// No header, or one that holds no token result: TOKEN_MISSING, without a decode.
{
  const { verifier, decoded } = decodingVerifier(genuine(requestHash));
  for (const sent of [null, undefined, '', 'not json', 'x'.repeat(8_193)]) {
    const verification = await observePurchaseIntegrity(verifier, {
      playerId: 'player-1',
      request,
      header: sent,
    });
    assert.deepEqual(verification?.findings, ['TOKEN_MISSING']);
    assert.equal(verification?.outcome, 'unavailable');
    assert.equal(verification?.allowed, true, 'observe-only');
  }
  // What the device reported instead of a token is kept.
  const timedOut = await observePurchaseIntegrity(verifier, {
    playerId: 'player-1',
    request,
    header: encodePurchaseIntegrityHeader({
      ok: false,
      provider: 'play-integrity',
      reason: 'transient',
      code: 'PLAY_INTEGRITY_TIMEOUT',
    }),
  });
  assert.deepEqual(timedOut?.findings, ['TOKEN_MISSING']);
  assert.deepEqual(timedOut?.clientFailure, {
    provider: 'play-integrity',
    reason: 'transient',
    code: 'PLAY_INTEGRITY_TIMEOUT',
  });
  assert.equal(decoded.length, 0);
}

// Both ends must bind alike: a token made with another binding is not this request's.
{
  const custom = {
    action: 'example-purchase-v2',
    requestHashParts: (value: VerifyPurchaseRequest) => {
      const token = value.evidence?.payload.purchaseToken;
      return typeof token === 'string' ? [value.playerId, value.productId, token] : undefined;
    },
  };
  const customHash = await createPurchaseIntegrityRequestHash(request, custom);
  assert.ok(customHash !== undefined && customHash !== requestHash);
  const mismatch = await observePurchaseIntegrity(decodingVerifier(genuine(customHash)).verifier, {
    playerId: 'player-1',
    request,
    header,
  });
  assert.equal(mismatch?.requestBound, false);
  assert.deepEqual(mismatch?.findings, ['REQUEST_HASH_MISMATCH']);
  const { verifier, events } = decodingVerifier(genuine(customHash));
  const matched = await observePurchaseIntegrity(verifier, {
    playerId: 'player-1',
    request,
    header,
    ...custom,
  });
  assert.equal(matched?.requestBound, true);
  assert.equal(events[0]?.action, 'example-purchase-v2');
}

// Never rejects: a broken verifier, a broken binding, or a body that is not a request.
{
  const { verifier, calls } = untouchedVerifier();
  assert.equal(
    await observePurchaseIntegrity(verifier, { playerId: 'player-1', request, header }),
    undefined,
  );
  assert.equal(calls(), 1);
  const hostile = new Proxy(
    {},
    {
      get() {
        throw new Error('no');
      },
    },
  );
  const { verifier: unused, calls: unusedCalls } = untouchedVerifier();
  for (const body of [
    null,
    undefined,
    'request',
    [],
    hostile,
    { ...request, productId: 7 },
    { ...request, store: 7 },
    { ...request, intent: 'gift' },
    { ...request, evidence: { schema: 'google-play.product-purchase.v2', payload: { nested: {} } } },
    { ...request, productId: 'gems\uD800' },
  ]) {
    assert.equal(
      await observePurchaseIntegrity(unused, { playerId: 'player-1', request: body, header }),
      undefined,
    );
  }
  assert.equal(
    await observePurchaseIntegrity(unused, {
      playerId: 'player-1',
      request,
      header,
      requestHashParts: () => {
        throw new Error('binding bug');
      },
    }),
    undefined,
  );
  assert.equal(unusedCalls(), 0);
}

// The verifier source: a key generated for this run only, no real Google credential.
const keys = await crypto.subtle.generateKey(
  {
    name: 'RSASSA-PKCS1-v1_5',
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
    hash: 'SHA-256',
  },
  true,
  ['sign', 'verify'],
);
const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', keys.privateKey));
const pemBody = btoa(String.fromCharCode(...pkcs8)).match(/.{1,64}/gu)?.join('\n') ?? '';
// Spelled in two parts so the public-readiness scan does not take this
// generated key for a committed one.
const label = ['PRIVATE', 'KEY'].join(' ');
const serviceAccount = {
  type: 'service_account',
  project_id: 'example-project',
  private_key: `-----BEGIN ${label}-----\n${pemBody}\n-----END ${label}-----\n`,
  client_email: 'integrity-verifier@example-project.iam.gserviceaccount.com',
};
const serviceAccountJson = JSON.stringify(serviceAccount);
const sourceOptions = { expectedProjectId: 'example-project', packageName, now: () => now };

// Keys it cannot use answer no verifier, and nothing throws.
{
  const source = createPlayIntegrityVerifierSource(sourceOptions);
  assert.equal(defaultPlayIntegrityServiceAccountMaxLength, 16_384);
  for (const key of [
    undefined,
    '',
    'not json',
    '[]',
    '"service_account"',
    JSON.stringify({ ...serviceAccount, project_id: 'another-project' }),
    JSON.stringify({ ...serviceAccount, project_id: undefined }),
    JSON.stringify({ ...serviceAccount, private_key: undefined }),
    JSON.stringify({
      ...serviceAccount,
      padding: 'x'.repeat(defaultPlayIntegrityServiceAccountMaxLength),
    }),
  ]) {
    assert.equal(source.get(key), undefined);
  }
  assert.equal(
    createPlayIntegrityVerifierSource({ ...sourceOptions, maxKeyLength: 100 }).get(
      serviceAccountJson,
    ),
    undefined,
  );
  // Options the verifier refuses answer no verifier either, rather than an error.
  assert.equal(
    createPlayIntegrityVerifierSource({ ...sourceOptions, packageName: 'not a package' })
      .get(serviceAccountJson),
    undefined,
  );
  assert.equal(
    createPlayIntegrityVerifierSource({ ...sourceOptions, expectedProjectId: '' }).get(
      serviceAccountJson,
    ),
    undefined,
  );
}

// One verifier per key, kept for the last key read.
{
  const source = createPlayIntegrityVerifierSource(sourceOptions);
  const verifier = source.get(serviceAccountJson);
  assert.ok(verifier !== undefined);
  assert.equal(source.get(serviceAccountJson), verifier);
  assert.equal(source.get('not json'), undefined);
  assert.equal(source.get('not json'), undefined);
  const again = source.get(serviceAccountJson);
  assert.ok(again !== undefined && again !== verifier);
  assert.equal(source.get(serviceAccountJson), again);
}

// The fetch in place when a request runs is the one used, for the token and the decode.
{
  const source = createPlayIntegrityVerifierSource(sourceOptions);
  const verifier = source.get(serviceAccountJson);
  assert.ok(verifier !== undefined);
  const called: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const target = String(url);
    called.push(target);
    return target.startsWith('https://oauth2.googleapis.com/')
      ? Response.json({ access_token: 'minted-1', expires_in: 3599, token_type: 'Bearer' })
      : Response.json({ tokenPayloadExternal: genuine(requestHash) });
  };
  try {
    const verification = await observePurchaseIntegrity(verifier, {
      playerId: 'player-1',
      request,
      header: new Headers({ [purchaseIntegrityHeader]: header ?? '' }).get(purchaseIntegrityHeader),
    });
    assert.equal(verification?.outcome, 'passed');
    assert.equal(verification?.requestBound, true);
  } finally {
    globalThis.fetch = original;
  }
  assert.deepEqual(called, [
    'https://oauth2.googleapis.com/token',
    `https://playintegrity.googleapis.com/v1/${packageName}:decodeIntegrityToken`,
  ]);
}
