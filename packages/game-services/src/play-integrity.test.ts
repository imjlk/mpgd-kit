import assert from 'node:assert/strict';

import {
  createPlatformIntegrityRequestHash,
  readPlatformIntegrityTokenResult,
  type PlatformIntegrityTokenResult,
} from '@mpgd/platform/integrity';

import { GoogleAccessTokenError, parseGoogleServiceAccount } from './google-access-token.js';
import {
  createMemoryPlayIntegrityReplayStore,
  createPlayIntegrityAccessTokenSource,
  createPlayIntegrityClient,
  createPlayIntegrityVerifier,
  defaultPlayIntegrityClockToleranceMs,
  defaultPlayIntegrityMaxTokenAgeMs,
  PlayIntegrityApiError,
  playIntegrityClientFailureCodes,
  playIntegrityFindings,
  playIntegrityReplayTtlMarginSeconds,
  playIntegrityRequestBindingFindings,
  playIntegrityScope,
  readPlayIntegrityVerdict,
  type PlayIntegrityClient,
  type PlayIntegrityFinding,
  type PlayIntegrityVerificationEvent,
} from './play-integrity.js';

const packageName = 'com.example.game';
const integrityToken = 'eyJhbGciOiJBMjU2S1ciLCJlbmMiOiJBMjU2R0NNIn0.sample-integrity-token_value';
const accessToken = 'secret-access-token';
const now = Date.parse('2026-12-19T03:00:00Z');
const requestHash = await createPlatformIntegrityRequestHash(['claim-reward', 'nonce-1']);

/** What the game client sends: the gateway's answer, as the server reads it. */
const sent: PlatformIntegrityTokenResult = {
  ok: true,
  provider: 'play-integrity',
  token: integrityToken,
};

interface Payload {
  requestDetails?: Record<string, unknown>;
  appIntegrity?: Record<string, unknown>;
  deviceIntegrity?: Record<string, unknown>;
  accountDetails?: Record<string, unknown>;
  environmentDetails?: Record<string, unknown>;
  testingDetails?: Record<string, unknown>;
}

/** A decoded payload as Google documents it for a genuine install on a certified device. */
function genuine(overrides: Payload = {}): Payload {
  return {
    requestDetails: {
      requestPackageName: packageName,
      requestHash,
      timestampMillis: String(now - 1_500),
    },
    appIntegrity: {
      appRecognitionVerdict: 'PLAY_RECOGNIZED',
      packageName,
      certificateSha256Digest: ['6a6a1474b5cbbb2b1aa57e0bc3'],
      versionCode: '42',
    },
    deviceIntegrity: { deviceRecognitionVerdict: ['MEETS_DEVICE_INTEGRITY'] },
    accountDetails: { appLicensingVerdict: 'LICENSED' },
    ...overrides,
  };
}

interface Call {
  readonly url: string;
  readonly init: RequestInit;
}

function clientAnswering(
  answer: (call: Call) => Response | Promise<Response>,
  dropped: string[] = [],
) {
  const calls: Call[] = [];
  const client = createPlayIntegrityClient({
    getAccessToken: () => accessToken,
    invalidateAccessToken: (token) => {
      dropped.push(token);
    },
    fetch: async (url, init) => {
      const call = { url: String(url), init: init ?? {} };
      calls.push(call);
      return answer(call);
    },
  });
  return { client, calls, dropped };
}

function decoding(payload: unknown): PlayIntegrityClient {
  return clientAnswering(() => Response.json({ tokenPayloadExternal: payload })).client;
}

function googleError(
  status: number,
  googleStatus: string,
  headers: Record<string, string> = {},
): Response {
  return Response.json(
    { error: { code: status, message: `Detail naming ${integrityToken}`, status: googleStatus } },
    { status, headers },
  );
}

/** Neither the integrity token nor the access token may appear in anything an error shows. */
function assertRedacted(value: unknown): void {
  const seen = new Set<unknown>();
  const texts: string[] = [];
  const visit = (item: unknown): void => {
    if (item === undefined || item === null || seen.has(item)) {
      return;
    }
    if (typeof item !== 'object') {
      texts.push(String(item));
      return;
    }
    seen.add(item);
    if (item instanceof Error) {
      texts.push(item.message, item.stack ?? '', String(item));
      visit(item.cause);
    }
    for (const key of Object.getOwnPropertyNames(item)) {
      visit((item as Record<string, unknown>)[key]);
    }
  };
  visit(value);
  for (const text of texts) {
    assert.ok(!text.includes(integrityToken), 'the integrity token leaked');
    assert.ok(!text.includes(accessToken), 'the access token leaked');
  }
}

async function apiErrorOf(action: Promise<unknown>): Promise<PlayIntegrityApiError> {
  try {
    await action;
  } catch (error) {
    assert.ok(
      error instanceof PlayIntegrityApiError,
      `expected a PlayIntegrityApiError, got ${String(error)}`,
    );
    assert.equal(error.message, `Play Integrity decode failed: ${error.code}.`);
    assertRedacted(error);
    return error;
  }
  throw new Error('Expected the decode to fail.');
}

const signal = new AbortController().signal;

// The decode call: Google's endpoint, the service account's bearer token, the token in the body.
{
  const seen: AbortSignal[] = [];
  const calls: Call[] = [];
  const client = createPlayIntegrityClient({
    getAccessToken: (given) => {
      seen.push(given);
      return accessToken;
    },
    fetch: async (url, init) => {
      calls.push({ url: String(url), init: init ?? {} });
      return Response.json({ tokenPayloadExternal: genuine() });
    },
  });
  assert.deepEqual(
    await client.decodeIntegrityToken({ packageName, integrityToken, signal }),
    genuine(),
  );
  assert.deepEqual(seen, [signal]);
  assert.equal(calls.length, 1);
  const [call] = calls;
  assert.equal(
    call?.url,
    'https://playintegrity.googleapis.com/v1/com.example.game:decodeIntegrityToken',
  );
  assert.equal(call?.init.method, 'POST');
  assert.equal(call?.init.redirect, 'manual');
  assert.equal(call?.init.signal, signal);
  assert.deepEqual(call?.init.headers, {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
  });
  assert.deepEqual(JSON.parse(String(call?.init.body)), { integrityToken });
}

// HTTP failures map to stable codes; the error shows neither token nor Google's text.
{
  const cases: ReadonlyArray<{
    readonly answer: () => Response;
    readonly code: PlayIntegrityApiError['code'];
    readonly retryable: boolean;
    readonly status?: number;
    readonly retryAfterSeconds?: number;
  }> = [
    { answer: () => googleError(400, 'INVALID_ARGUMENT'), code: 'PLAY_INTEGRITY_API_INVALID_TOKEN', retryable: false, status: 400 },
    { answer: () => googleError(401, 'UNAUTHENTICATED'), code: 'PLAY_INTEGRITY_API_UNAUTHORIZED', retryable: true, status: 401 },
    { answer: () => googleError(403, 'PERMISSION_DENIED'), code: 'PLAY_INTEGRITY_API_FORBIDDEN', retryable: false, status: 403 },
    { answer: () => googleError(404, 'NOT_FOUND'), code: 'PLAY_INTEGRITY_API_NOT_FOUND', retryable: false, status: 404 },
    {
      answer: () => googleError(429, 'RESOURCE_EXHAUSTED', { 'Retry-After': '120' }),
      code: 'PLAY_INTEGRITY_API_QUOTA_EXCEEDED',
      retryable: true,
      status: 429,
      retryAfterSeconds: 120,
    },
    // A numeric zero is kept: "retry now" is an answer, not a missing header.
    {
      answer: () => googleError(429, 'RESOURCE_EXHAUSTED', { 'Retry-After': '0' }),
      code: 'PLAY_INTEGRITY_API_QUOTA_EXCEEDED',
      retryable: true,
      status: 429,
      retryAfterSeconds: 0,
    },
    // More than a day is cut to a day, and junk is no delay.
    {
      answer: () => googleError(503, 'UNAVAILABLE', { 'Retry-After': '999999' }),
      code: 'PLAY_INTEGRITY_API_UNAVAILABLE',
      retryable: true,
      status: 503,
      retryAfterSeconds: 86_400,
    },
    {
      answer: () => googleError(503, 'UNAVAILABLE', { 'Retry-After': 'soon' }),
      code: 'PLAY_INTEGRITY_API_UNAVAILABLE',
      retryable: true,
      status: 503,
    },
    // A used-up daily quota is not always HTTP 429: Google's canonical status decides.
    { answer: () => googleError(403, 'RESOURCE_EXHAUSTED'), code: 'PLAY_INTEGRITY_API_QUOTA_EXCEEDED', retryable: true, status: 403 },
    { answer: () => googleError(503, 'UNAVAILABLE'), code: 'PLAY_INTEGRITY_API_UNAVAILABLE', retryable: true, status: 503 },
    { answer: () => new Response('<html>busy</html>', { status: 500 }), code: 'PLAY_INTEGRITY_API_UNAVAILABLE', retryable: true, status: 500 },
    { answer: () => googleError(409, 'ABORTED'), code: 'PLAY_INTEGRITY_API_MALFORMED_RESPONSE', retryable: false, status: 409 },
    { answer: () => new Response(null, { status: 302, headers: { Location: 'https://example.com/' } }), code: 'PLAY_INTEGRITY_API_MALFORMED_RESPONSE', retryable: false, status: 302 },
    { answer: () => new Response('not json'), code: 'PLAY_INTEGRITY_API_MALFORMED_RESPONSE', retryable: false, status: 200 },
    { answer: () => Response.json({ tokenPayloadExternal: 'text' }), code: 'PLAY_INTEGRITY_API_MALFORMED_RESPONSE', retryable: false, status: 200 },
    { answer: () => Response.json({}), code: 'PLAY_INTEGRITY_API_MALFORMED_RESPONSE', retryable: false, status: 200 },
    { answer: () => new Response('x'.repeat(300 * 1024)), code: 'PLAY_INTEGRITY_API_MALFORMED_RESPONSE', retryable: false, status: 200 },
  ];
  for (const expected of cases) {
    const { client, dropped } = clientAnswering(expected.answer);
    const error = await apiErrorOf(
      client.decodeIntegrityToken({ packageName, integrityToken, signal }),
    );
    assert.equal(error.code, expected.code);
    assert.equal(error.retryable, expected.retryable);
    assert.equal(error.status, expected.status);
    assert.equal(error.retryAfterSeconds, expected.retryAfterSeconds);
    // Only a refused access token is dropped, so the next call mints a new one.
    assert.deepEqual(dropped, expected.status === 401 ? [accessToken] : []);
  }
}

// No answer, no access token, a cancelled call, and input that is never sent.
{
  const network = clientAnswering(() => {
    throw new TypeError(`fetch failed for ${integrityToken}`);
  });
  const unreachable = await apiErrorOf(
    network.client.decodeIntegrityToken({ packageName, integrityToken, signal }),
  );
  assert.equal(unreachable.code, 'PLAY_INTEGRITY_API_UNAVAILABLE');
  assert.equal(unreachable.retryable, true);
  assert.equal(unreachable.cause, undefined);

  let fetched = 0;
  const countingFetch = async (): Promise<Response> => {
    fetched += 1;
    return Response.json({ tokenPayloadExternal: genuine() });
  };
  const noToken = createPlayIntegrityClient({
    getAccessToken: () => {
      throw new GoogleAccessTokenError('GOOGLE_TOKEN_REJECTED', false, undefined);
    },
    fetch: countingFetch,
  });
  const unminted = await apiErrorOf(
    noToken.decodeIntegrityToken({ packageName, integrityToken, signal }),
  );
  assert.equal(unminted.code, 'PLAY_INTEGRITY_API_ACCESS_TOKEN_UNAVAILABLE');
  assert.equal(unminted.retryable, false);
  assert.ok(unminted.cause instanceof GoogleAccessTokenError);

  // Another rejection of an injected token source is not passed on as the cause.
  const foreignSource = createPlayIntegrityClient({
    getAccessToken: () => {
      throw new Error(`token source failed for ${integrityToken}`);
    },
    fetch: countingFetch,
  });
  const unknownSource = await apiErrorOf(
    foreignSource.decodeIntegrityToken({ packageName, integrityToken, signal }),
  );
  assert.equal(unknownSource.code, 'PLAY_INTEGRITY_API_ACCESS_TOKEN_UNAVAILABLE');
  assert.equal(unknownSource.retryable, true);
  assert.equal(unknownSource.cause, undefined);

  const blankToken = createPlayIntegrityClient({ getAccessToken: () => '', fetch: countingFetch });
  assert.equal(
    (await apiErrorOf(blankToken.decodeIntegrityToken({ packageName, integrityToken, signal }))).code,
    'PLAY_INTEGRITY_API_ACCESS_TOKEN_UNAVAILABLE',
  );

  const working = createPlayIntegrityClient({
    getAccessToken: () => accessToken,
    fetch: countingFetch,
  });
  const cancelled = new AbortController();
  cancelled.abort();
  assert.equal(
    (await apiErrorOf(working.decodeIntegrityToken({ packageName, integrityToken, signal: cancelled.signal }))).code,
    'PLAY_INTEGRITY_API_ABORTED',
  );
  for (const bad of ['', 'has space', 'line\nbreak', 'x'.repeat(32_769)]) {
    assert.equal(
      (await apiErrorOf(working.decodeIntegrityToken({ packageName, integrityToken: bad, signal }))).code,
      'PLAY_INTEGRITY_API_INVALID_TOKEN',
    );
  }
  for (const bad of [
    '',
    'nodots',
    'com.example/../x',
    'com.example.game:decodeIntegrityToken',
    '1com.example',
  ]) {
    await assert.rejects(
      working.decodeIntegrityToken({ packageName: bad, integrityToken, signal }),
      (error: unknown) => error instanceof TypeError && /package name is invalid/u.test(error.message),
    );
  }
  assert.equal(fetched, 0);

  // A token source that never answers is still bounded by the caller's signal.
  const stuck = createPlayIntegrityClient({
    getAccessToken: () => new Promise<string>(() => undefined),
    fetch: countingFetch,
  });
  const later = new AbortController();
  const pending = apiErrorOf(
    stuck.decodeIntegrityToken({ packageName, integrityToken, signal: later.signal }),
  );
  later.abort();
  assert.equal((await pending).code, 'PLAY_INTEGRITY_API_ABORTED');
  assert.equal(fetched, 0);
}

// The access token source signs for the Play Integrity scope and drops a refused token.
{
  assert.equal(playIntegrityScope, 'https://www.googleapis.com/auth/playintegrity');
  // A key generated for this run only: no real Google credential is involved.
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
  const body = btoa(String.fromCharCode(...pkcs8)).match(/.{1,64}/gu)?.join('\n') ?? '';
  // Spelled in two parts so the public-readiness scan does not take this
  // generated key for a committed one.
  const label = ['PRIVATE', 'KEY'].join(' ');
  const header = `-----BEGIN ${label}-----`;
  const footer = `-----END ${label}-----`;
  const serviceAccount = parseGoogleServiceAccount({
    type: 'service_account',
    private_key: `${header}\n${body}\n${footer}\n`,
    client_email: 'integrity-verifier@example-project.iam.gserviceaccount.com',
  });
  const assertions: string[] = [];
  let at = now;
  const tokens = createPlayIntegrityAccessTokenSource({
    serviceAccount,
    now: () => at,
    fetch: async (_url, init) => {
      assertions.push(new URLSearchParams(String(init.body)).get('assertion') ?? '');
      return Response.json({
        access_token: `minted-${assertions.length}`,
        expires_in: 3599,
        token_type: 'Bearer',
      });
    },
  });
  assert.equal(await tokens.get(), 'minted-1');
  assert.equal(await tokens.get(), 'minted-1');
  const claims = JSON.parse(
    new TextDecoder().decode(
      Uint8Array.from(
        atob((assertions[0]?.split('.')[1] ?? '').replaceAll('-', '+').replaceAll('_', '/')),
        (char) => char.charCodeAt(0),
      ),
    ),
  ) as { scope?: string };
  assert.equal(claims.scope, playIntegrityScope);
  // A 401 drops the cached token once; a second 401 within the minute keeps the new one.
  tokens.invalidate('minted-1');
  assert.equal(await tokens.get(), 'minted-2');
  at += 5_000;
  tokens.invalidate('minted-2');
  assert.equal(await tokens.get(), 'minted-2');
  assert.equal(assertions.length, 2);
}

// The normalizer reads what Google documents and tolerates what it leaves out.
{
  assert.deepEqual(readPlayIntegrityVerdict(genuine()), {
    requestDetails: { requestPackageName: packageName, requestHash, timestampMillis: now - 1_500 },
    appIntegrity: {
      appRecognitionVerdict: 'PLAY_RECOGNIZED',
      packageName,
      certificateSha256Digest: ['6a6a1474b5cbbb2b1aa57e0bc3'],
      versionCode: '42',
    },
    deviceIntegrity: { deviceRecognitionVerdict: ['MEETS_DEVICE_INTEGRITY'] },
    accountDetails: { appLicensingVerdict: 'LICENSED' },
    testing: false,
  });
  // Every section is optional: nothing reads as unknown, never as a pass.
  assert.deepEqual(readPlayIntegrityVerdict({}), {
    requestDetails: {},
    appIntegrity: { appRecognitionVerdict: 'UNKNOWN', certificateSha256Digest: [] },
    deviceIntegrity: { deviceRecognitionVerdict: [] },
    accountDetails: { appLicensingVerdict: 'UNKNOWN' },
    testing: false,
  });
  for (const notPayload of [undefined, null, 'text', 7, [], true]) {
    assert.equal(readPlayIntegrityVerdict(notPayload), undefined);
  }
  // Opt-in sections, values a later API version adds, and junk in place of a field.
  const rich = readPlayIntegrityVerdict({
    requestDetails: {
      requestPackageName: 7,
      requestHash: '',
      nonce: 'classic-nonce',
      timestampMillis: now,
    },
    appIntegrity: {
      appRecognitionVerdict: 'A_FUTURE_VERDICT',
      certificateSha256Digest: 'not-a-list',
      versionCode: 43,
    },
    deviceIntegrity: {
      deviceRecognitionVerdict: [
        'MEETS_BASIC_INTEGRITY',
        'MEETS_STRONG_INTEGRITY',
        'MEETS_BASIC_INTEGRITY',
        7,
        'bad label',
      ],
      recentDeviceActivity: { deviceActivityLevel: 'LEVEL_2' },
      deviceAttributes: { sdkVersion: 36 },
    },
    accountDetails: { appLicensingVerdict: 'UNEVALUATED' },
    environmentDetails: {
      playProtectVerdict: 'NO_ISSUES',
      appAccessRiskVerdict: { appsDetected: ['KNOWN_INSTALLED', 'UNKNOWN_CAPTURING'] },
    },
    testingDetails: { isTestingResponse: true },
    aFieldAddedLater: { anything: true },
  });
  assert.deepEqual(rich, {
    requestDetails: { nonce: 'classic-nonce', timestampMillis: now },
    appIntegrity: {
      appRecognitionVerdict: 'UNKNOWN',
      certificateSha256Digest: [],
      versionCode: '43',
    },
    deviceIntegrity: {
      deviceRecognitionVerdict: ['MEETS_BASIC_INTEGRITY', 'MEETS_STRONG_INTEGRITY'],
      recentDeviceActivityLevel: 'LEVEL_2',
      sdkVersion: 36,
    },
    accountDetails: { appLicensingVerdict: 'UNEVALUATED' },
    environmentDetails: {
      playProtectVerdict: 'NO_ISSUES',
      appsDetected: ['KNOWN_INSTALLED', 'UNKNOWN_CAPTURING'],
    },
    testing: true,
  });
  for (const timestampMillis of ['-1', '1.5', 'soon', '0', {}, '99999999999999999999']) {
    assert.equal(
      readPlayIntegrityVerdict({ requestDetails: { timestampMillis } })?.requestDetails.timestampMillis,
      undefined,
    );
  }
  const hostile = new Proxy(
    {},
    {
      get() {
        throw new Error('no');
      },
    },
  );
  assert.equal(readPlayIntegrityVerdict(hostile), undefined);
}

function verifierFor(
  payload: unknown,
  options: Partial<Parameters<typeof createPlayIntegrityVerifier>[0]> = {},
) {
  const events: PlayIntegrityVerificationEvent[] = [];
  const verifier = createPlayIntegrityVerifier({
    packageName,
    client: decoding(payload),
    now: () => now,
    onVerification: (event) => {
      events.push(event);
    },
    ...options,
  });
  return { verifier, events };
}

// Genuine: bound to the request, nothing found, and the log event carries no token or hash.
{
  const { verifier, events } = verifierFor(genuine());
  const verification = await verifier.verify({ result: sent, requestHash, action: 'claim-reward' });
  assert.deepEqual(verification, {
    provider: 'play-integrity',
    outcome: 'passed',
    findings: [],
    mode: 'observe',
    allowed: true,
    blockedBy: [],
    requestBound: true,
    verdict: readPlayIntegrityVerdict(genuine()),
    tokenAgeMs: 1_500,
  });
  assert.deepEqual(events, [
    {
      provider: 'play-integrity',
      packageName,
      action: 'claim-reward',
      outcome: 'passed',
      findings: [],
      mode: 'observe',
      allowed: true,
      blockedBy: [],
      requestBound: true,
      appRecognitionVerdict: 'PLAY_RECOGNIZED',
      deviceRecognitionVerdict: ['MEETS_DEVICE_INTEGRITY'],
      appLicensingVerdict: 'LICENSED',
      versionCode: '42',
      testing: false,
      tokenAgeMs: 1_500,
    },
  ]);
  const logged = JSON.stringify(events);
  assert.ok(!logged.includes(integrityToken));
  assert.ok(!logged.includes(requestHash));
  assert.ok(!logged.includes('6a6a1474b5cbbb2b1aa57e0bc3'));
}

// Each sample verdict yields its finding, and observe-only refuses none of them.
{
  const samples: ReadonlyArray<{
    readonly name: string;
    readonly payload: Payload;
    readonly findings: readonly PlayIntegrityFinding[];
    readonly requestBound: boolean;
  }> = [
    {
      name: 'unrecognized app',
      payload: genuine({
        appIntegrity: {
          appRecognitionVerdict: 'UNRECOGNIZED_VERSION',
          packageName,
          certificateSha256Digest: ['Zm9yZWlnbi1jZXJ0aWZpY2F0ZQ'],
          versionCode: '42',
        },
      }),
      findings: ['APP_NOT_RECOGNIZED'],
      requestBound: true,
    },
    {
      name: 'app not evaluated',
      payload: genuine({ appIntegrity: { appRecognitionVerdict: 'UNEVALUATED' } }),
      findings: ['APP_NOT_RECOGNIZED'],
      requestBound: true,
    },
    {
      // Play omits the label list for a rooted or emulated device.
      name: 'no device integrity',
      payload: genuine({ deviceIntegrity: {} }),
      findings: ['DEVICE_INTEGRITY_NOT_MET'],
      requestBound: true,
    },
    {
      name: 'basic integrity only',
      payload: genuine({ deviceIntegrity: { deviceRecognitionVerdict: ['MEETS_BASIC_INTEGRITY'] } }),
      findings: ['DEVICE_INTEGRITY_NOT_MET'],
      requestBound: true,
    },
    {
      name: 'unlicensed',
      payload: genuine({ accountDetails: { appLicensingVerdict: 'UNLICENSED' } }),
      findings: ['APP_NOT_LICENSED'],
      requestBound: true,
    },
    {
      name: 'hash mismatch',
      payload: genuine({
        requestDetails: {
          requestPackageName: packageName,
          requestHash: await createPlatformIntegrityRequestHash(['claim-reward', 'another-nonce']),
          timestampMillis: String(now - 1_500),
        },
      }),
      findings: ['REQUEST_HASH_MISMATCH'],
      requestBound: false,
    },
    {
      name: 'no request hash (a classic token)',
      payload: genuine({
        requestDetails: { requestPackageName: packageName, nonce: 'classic-nonce', timestampMillis: String(now - 1_500) },
      }),
      findings: ['REQUEST_HASH_MISMATCH'],
      requestBound: false,
    },
    {
      name: 'stale token',
      payload: genuine({
        requestDetails: {
          requestPackageName: packageName,
          requestHash,
          timestampMillis: String(now - defaultPlayIntegrityMaxTokenAgeMs - 1),
        },
      }),
      findings: ['TOKEN_STALE'],
      requestBound: false,
    },
    {
      name: 'timestamp in the future',
      payload: genuine({
        requestDetails: {
          requestPackageName: packageName,
          requestHash,
          timestampMillis: String(now + defaultPlayIntegrityClockToleranceMs + 1),
        },
      }),
      findings: ['TOKEN_TIMESTAMP_INVALID'],
      requestBound: false,
    },
    {
      name: 'no timestamp',
      payload: genuine({ requestDetails: { requestPackageName: packageName, requestHash } }),
      findings: ['TOKEN_TIMESTAMP_INVALID'],
      requestBound: false,
    },
    {
      name: 'another package',
      payload: genuine({
        requestDetails: { requestPackageName: 'com.example.other', requestHash, timestampMillis: String(now - 1_500) },
      }),
      findings: ['PACKAGE_NAME_MISMATCH'],
      requestBound: false,
    },
    {
      name: 'recognized as another package',
      payload: genuine({ appIntegrity: { appRecognitionVerdict: 'PLAY_RECOGNIZED', packageName: 'com.example.other' } }),
      findings: ['PACKAGE_NAME_MISMATCH'],
      requestBound: false,
    },
    {
      // A token Google has already decoded comes back with cleared verdicts.
      name: 'everything at once',
      payload: {
        requestDetails: { requestPackageName: packageName, requestHash: 'bm90LXRoZS1oYXNoLXlvdS13YW50', timestampMillis: '1' },
        appIntegrity: { appRecognitionVerdict: 'UNEVALUATED' },
        deviceIntegrity: {},
        accountDetails: { appLicensingVerdict: 'UNEVALUATED' },
      },
      findings: ['REQUEST_HASH_MISMATCH', 'TOKEN_STALE', 'APP_NOT_RECOGNIZED', 'DEVICE_INTEGRITY_NOT_MET', 'APP_NOT_LICENSED'],
      requestBound: false,
    },
  ];
  for (const sample of samples) {
    const { verifier, events } = verifierFor(sample.payload);
    const verification = await verifier.verify({ result: sent, requestHash });
    assert.deepEqual(verification.findings, sample.findings, sample.name);
    assert.equal(verification.outcome, 'flagged', sample.name);
    assert.equal(verification.requestBound, sample.requestBound, sample.name);
    // Observe-only: a bad verdict is reported and never refused.
    assert.equal(verification.mode, 'observe', sample.name);
    assert.equal(verification.allowed, true, sample.name);
    assert.deepEqual(verification.blockedBy, [], sample.name);
    assert.deepEqual(verification.verdict, readPlayIntegrityVerdict(sample.payload), sample.name);
    assert.deepEqual(events[0]?.findings, sample.findings, sample.name);
  }
}

// The freshness window and the clock tolerance are inclusive at their edges and configurable.
{
  const at = (timestampMillis: number): Payload =>
    genuine({
      requestDetails: {
        requestPackageName: packageName,
        requestHash,
        timestampMillis: String(timestampMillis),
      },
    });
  const edge = await verifierFor(at(now - defaultPlayIntegrityMaxTokenAgeMs)).verifier.verify({
    result: sent,
    requestHash,
  });
  assert.equal(edge.outcome, 'passed');
  assert.equal(edge.tokenAgeMs, defaultPlayIntegrityMaxTokenAgeMs);
  const ahead = await verifierFor(at(now + defaultPlayIntegrityClockToleranceMs)).verifier.verify({
    result: sent,
    requestHash,
  });
  assert.equal(ahead.outcome, 'passed');
  const strict = verifierFor(at(now - 10_001), {
    maxTokenAgeMs: 10_000,
    clockToleranceMs: 0,
  }).verifier;
  assert.deepEqual((await strict.verify({ result: sent, requestHash })).findings, ['TOKEN_STALE']);
  const exact = verifierFor(at(now + 1), { clockToleranceMs: 0 }).verifier;
  assert.deepEqual((await exact.verify({ result: sent, requestHash })).findings, [
    'TOKEN_TIMESTAMP_INVALID',
  ]);
}

// Accepted device labels are the game's choice.
{
  const basic = genuine({
    deviceIntegrity: { deviceRecognitionVerdict: ['MEETS_BASIC_INTEGRITY'] },
  });
  const lenient = verifierFor(basic, {
    acceptedDeviceLabels: ['MEETS_DEVICE_INTEGRITY', 'MEETS_BASIC_INTEGRITY'],
  }).verifier;
  assert.equal((await lenient.verify({ result: sent, requestHash })).outcome, 'passed');
  const strong = verifierFor(genuine(), {
    acceptedDeviceLabels: ['MEETS_STRONG_INTEGRITY'],
  }).verifier;
  assert.deepEqual((await strong.verify({ result: sent, requestHash })).findings, [
    'DEVICE_INTEGRITY_NOT_MET',
  ]);
}

// A test response configured in Play Console is marked, so a log can tell it from a real verdict.
{
  const { verifier, events } = verifierFor(
    genuine({ testingDetails: { isTestingResponse: true } }),
  );
  const verification = await verifier.verify({ result: sent, requestHash });
  assert.equal(verification.verdict?.testing, true);
  assert.equal(events[0]?.testing, true);
}

// No verdict: an API error, a used-up quota, a malformed answer, and a missing token.
{
  const events: PlayIntegrityVerificationEvent[] = [];
  const outage = createPlayIntegrityVerifier({
    packageName,
    client: clientAnswering(() => googleError(503, 'UNAVAILABLE')).client,
    now: () => now,
    onVerification: (event) => {
      events.push(event);
    },
  });
  assert.deepEqual(await outage.verify({ result: sent, requestHash, action: 'claim-reward' }), {
    provider: 'play-integrity',
    outcome: 'unavailable',
    findings: ['DECODE_FAILED'],
    mode: 'observe',
    allowed: true,
    blockedBy: [],
    requestBound: false,
    error: { code: 'PLAY_INTEGRITY_API_UNAVAILABLE', retryable: true },
  });
  assert.deepEqual(events, [
    {
      provider: 'play-integrity',
      packageName,
      action: 'claim-reward',
      outcome: 'unavailable',
      findings: ['DECODE_FAILED'],
      mode: 'observe',
      allowed: true,
      blockedBy: [],
      requestBound: false,
      errorCode: 'PLAY_INTEGRITY_API_UNAVAILABLE',
    },
  ]);

  const quota = createPlayIntegrityVerifier({
    packageName,
    client: clientAnswering(() => googleError(429, 'RESOURCE_EXHAUSTED', { 'Retry-After': '3600' })).client,
    now: () => now,
  });
  const exhausted = await quota.verify({ result: sent, requestHash });
  assert.deepEqual(exhausted.findings, ['DECODE_FAILED']);
  assert.deepEqual(exhausted.error, {
    code: 'PLAY_INTEGRITY_API_QUOTA_EXCEEDED',
    retryable: true,
    retryAfterSeconds: 3600,
  });
  assert.equal(exhausted.allowed, true);

  const invalid = createPlayIntegrityVerifier({
    packageName,
    client: clientAnswering(() => googleError(400, 'INVALID_ARGUMENT')).client,
    now: () => now,
  });
  assert.deepEqual((await invalid.verify({ result: sent, requestHash })).error, {
    code: 'PLAY_INTEGRITY_API_INVALID_TOKEN',
    retryable: false,
  });

  // A client of the game's own that throws something else is an outage, not a crash.
  const broken = createPlayIntegrityVerifier({
    packageName,
    client: {
      decodeIntegrityToken: async () => {
        throw new Error(`boom ${integrityToken}`);
      },
    },
    now: () => now,
  });
  const crashed = await broken.verify({ result: sent, requestHash });
  assert.deepEqual(crashed.error, { code: 'PLAY_INTEGRITY_API_UNAVAILABLE', retryable: true });
  assertRedacted(crashed);

  const garbled = createPlayIntegrityVerifier({
    packageName,
    client: { decodeIntegrityToken: async () => 'not a payload' },
    now: () => now,
  });
  const unreadable = await garbled.verify({ result: sent, requestHash });
  assert.deepEqual(unreadable.findings, ['MALFORMED_VERDICT']);
  assert.equal(unreadable.outcome, 'unavailable');

  // Nothing is decoded when the client sent no Play Integrity token.
  let decodes = 0;
  const counting = createPlayIntegrityVerifier({
    packageName,
    client: {
      decodeIntegrityToken: async () => {
        decodes += 1;
        return genuine();
      },
    },
    now: () => now,
    onVerification: (event) => {
      events.push(event);
    },
  });
  events.length = 0;
  const absent = await counting.verify({ result: undefined, requestHash });
  assert.deepEqual(absent, {
    provider: 'play-integrity',
    outcome: 'unavailable',
    findings: ['TOKEN_MISSING'],
    mode: 'observe',
    allowed: true,
    blockedBy: [],
    requestBound: false,
  });
  const failed = await counting.verify({
    result: readPlatformIntegrityTokenResult({
      ok: false,
      provider: 'play-integrity',
      reason: 'transient',
      code: 'PLAY_INTEGRITY_NETWORK_ERROR',
    }),
    requestHash,
  });
  assert.deepEqual(failed.findings, ['TOKEN_MISSING']);
  assert.deepEqual(failed.clientFailure, {
    provider: 'play-integrity',
    reason: 'transient',
    code: 'PLAY_INTEGRITY_NETWORK_ERROR',
  });
  const unsupported = await counting.verify({
    result: { ok: false, provider: 'none', reason: 'unsupported' },
    requestHash,
  });
  assert.deepEqual(unsupported.clientFailure, { provider: 'none', reason: 'unsupported' });
  // Another provider's token is not Play's to decode.
  const foreign = await counting.verify({
    result: { ok: true, provider: 'app-attest', token: integrityToken },
    requestHash,
  });
  assert.deepEqual(foreign.findings, ['TOKEN_MISSING']);
  assert.equal(foreign.clientFailure, undefined);
  // A client names its own code: the handler gets it, the log event only a code the plugin reports.
  const invented = await counting.verify({
    result: readPlatformIntegrityTokenResult({
      ok: false,
      provider: 'play-integrity',
      reason: 'unavailable',
      code: 'PLAYER_ALICE',
    }),
    requestHash,
  });
  assert.deepEqual(invented.clientFailure, {
    provider: 'play-integrity',
    reason: 'unavailable',
    code: 'PLAYER_ALICE',
  });
  assert.equal(decodes, 0);
  assert.deepEqual(
    events.map((event) => [event.findings, event.clientFailureReason, event.clientFailureCode]),
    [
      [['TOKEN_MISSING'], undefined, undefined],
      [['TOKEN_MISSING'], 'transient', 'PLAY_INTEGRITY_NETWORK_ERROR'],
      [['TOKEN_MISSING'], 'unsupported', undefined],
      [['TOKEN_MISSING'], undefined, undefined],
      [['TOKEN_MISSING'], 'unavailable', undefined],
    ],
  );
  assert.equal(playIntegrityClientFailureCodes.includes('PLAY_INTEGRITY_NETWORK_ERROR'), true);
  assert.equal(
    new Set(playIntegrityClientFailureCodes).size,
    playIntegrityClientFailureCodes.length,
  );
}

// The log hook gets its own arrays: editing them changes neither the answer nor the decision.
{
  const tampering = createPlayIntegrityVerifier({
    packageName,
    client: {
      decodeIntegrityToken: async () =>
        genuine({ deviceIntegrity: { deviceRecognitionVerdict: [] } }),
    },
    blockOn: ['DEVICE_INTEGRITY_NOT_MET'],
    now: () => now,
    onVerification: (event) => {
      (event.findings as PlayIntegrityFinding[]).length = 0;
      (event.blockedBy as PlayIntegrityFinding[]).length = 0;
      (event.deviceRecognitionVerdict as string[]).push('MEETS_DEVICE_INTEGRITY');
    },
  });
  const blocked = await tampering.verify({ result: sent, requestHash });
  assert.deepEqual(blocked.findings, ['DEVICE_INTEGRITY_NOT_MET']);
  assert.deepEqual(blocked.blockedBy, ['DEVICE_INTEGRITY_NOT_MET']);
  assert.equal(blocked.allowed, false);
  assert.deepEqual(blocked.verdict?.deviceIntegrity.deviceRecognitionVerdict, []);
}

// A version code is an int64: one past the largest is not kept.
{
  const versionCodeOf = (versionCode: unknown): string | undefined =>
    readPlayIntegrityVerdict(
      genuine({ appIntegrity: { appRecognitionVerdict: 'PLAY_RECOGNIZED', versionCode } }),
    )
      ?.appIntegrity.versionCode;
  assert.equal(versionCodeOf('9223372036854775807'), '9223372036854775807');
  assert.equal(versionCodeOf('9223372036854775808'), undefined);
  assert.equal(versionCodeOf('9999999999999999999'), undefined);
  assert.equal(versionCodeOf('1000000000000000000'), '1000000000000000000');
}

// A fetch that ignores the signal does not hold a direct caller of the client,
// and the response it still delivers is dropped unread.
{
  let deliver: (response: Response) => void = () => undefined;
  let started = false;
  let cancelled = false;
  const deaf = createPlayIntegrityClient({
    getAccessToken: () => accessToken,
    fetch: () =>
      new Promise<Response>((resolve) => {
        started = true;
        deliver = resolve;
      }),
  });
  const caller = new AbortController();
  const pending = apiErrorOf(
    deaf.decodeIntegrityToken({ packageName, integrityToken, signal: caller.signal }),
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(started, true);
  caller.abort();
  const aborted = await pending;
  assert.equal(aborted.code, 'PLAY_INTEGRITY_API_ABORTED');
  assert.equal(aborted.retryable, true);
  deliver(
    new Response(
      new ReadableStream<Uint8Array>({
        cancel() {
          cancelled = true;
        },
      }),
    ),
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(cancelled, true);
}

// A refused access token is forgotten before the error body is read: a body
// that stalls does not leave it cached.
{
  let finish: () => void = () => undefined;
  const dropped: string[] = [];
  const stalled = clientAnswering(
    () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            finish = () => controller.close();
          },
        }),
        { status: 401 },
      ),
    dropped,
  );
  const pending = apiErrorOf(
    stalled.client.decodeIntegrityToken({ packageName, integrityToken, signal }),
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(dropped, [accessToken]);
  finish();
  const refused = await pending;
  assert.equal(refused.code, 'PLAY_INTEGRITY_API_UNAUTHORIZED');
  assert.deepEqual(dropped, [accessToken]);
}

// `Retry-After` may be an HTTP date, as the OAuth client already reads it.
{
  const inTwoMinutes = new Date(Date.now() + 120_000).toUTCString();
  const dated = await apiErrorOf(
    clientAnswering(() => googleError(503, 'UNAVAILABLE', { 'Retry-After': inTwoMinutes })).client
      .decodeIntegrityToken({ packageName, integrityToken, signal }),
  );
  assert.equal(dated.code, 'PLAY_INTEGRITY_API_UNAVAILABLE');
  assert.ok(
    dated.retryAfterSeconds !== undefined && dated.retryAfterSeconds > 100 && dated.retryAfterSeconds <= 121,
    String(dated.retryAfterSeconds),
  );
  const past = await apiErrorOf(
    clientAnswering(() => googleError(503, 'UNAVAILABLE', { 'Retry-After': new Date(0).toUTCString() })).client
      .decodeIntegrityToken({ packageName, integrityToken, signal }),
  );
  assert.equal(past.retryAfterSeconds, undefined);
}

// A caller that aborts right after the call starts nothing: neither the token
// source nor the request runs, although both are queued behind the signal check.
{
  let minted = 0;
  let fetched = 0;
  const client = createPlayIntegrityClient({
    getAccessToken: () => {
      minted += 1;
      return accessToken;
    },
    fetch: async () => {
      fetched += 1;
      return Response.json({ tokenPayloadExternal: {} });
    },
  });
  const caller = new AbortController();
  const pending = apiErrorOf(
    client.decodeIntegrityToken({ packageName, integrityToken, signal: caller.signal }),
  );
  caller.abort();
  assert.equal((await pending).code, 'PLAY_INTEGRITY_API_ABORTED');
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual([minted, fetched], [0, 0]);

  // Wherever the abort falls after the token source answered, the request
  // never starts with a signal that is already aborted. The abort is moved
  // one turn of the job queue at a time across the point where the request
  // is queued.
  for (let turns = 0; turns <= 12; turns += 1) {
    const afterToken = new AbortController();
    let startedAborted = 0;
    const racing = createPlayIntegrityClient({
      getAccessToken: () => {
        let turn = Promise.resolve();
        for (let passed = 0; passed < turns; passed += 1) {
          turn = turn.then(() => undefined);
        }
        void turn.then(() => afterToken.abort());
        return accessToken;
      },
      fetch: async (_url, init) => {
        startedAborted += init?.signal?.aborted === true ? 1 : 0;
        return Response.json({ tokenPayloadExternal: {} });
      },
    });
    await racing.decodeIntegrityToken({ packageName, integrityToken, signal: afterToken.signal })
      .catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(startedAborted, 0, `an abort ${String(turns)} turns after the token`);
  }
}

// The caller's abort also ends a response whose body stalls after the headers
// arrived, an answer or an error, whether or not the stream's cancel settles.
for (const status of [200, 500]) {
  for (const cancelSettles of [true, false]) {
    let cancelled = false;
    const stalled = clientAnswering(
      () =>
        new Response(
          new ReadableStream<Uint8Array>({
            cancel() {
              cancelled = true;
              return cancelSettles ? undefined : new Promise<void>(() => undefined);
            },
          }),
          { status },
        ),
    );
    const caller = new AbortController();
    const pending = apiErrorOf(
      stalled.client.decodeIntegrityToken({ packageName, integrityToken, signal: caller.signal }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    caller.abort();
    const aborted = await pending;
    assert.equal(aborted.code, 'PLAY_INTEGRITY_API_ABORTED', `status ${status}`);
    assert.equal(aborted.retryable, true);
    assert.equal(cancelled, true);
  }
}

// A redirect whose body never finishes cancelling does not hold the caller either.
{
  const redirected = clientAnswering(
    () =>
      new Response(
        new ReadableStream<Uint8Array>({ cancel: () => new Promise<void>(() => undefined) }),
        { status: 302 },
      ),
  );
  const refused = await apiErrorOf(
    redirected.client.decodeIntegrityToken({ packageName, integrityToken, signal }),
  );
  assert.equal(refused.code, 'PLAY_INTEGRITY_API_MALFORMED_RESPONSE');
}

// The decode call is bounded: a timeout is an outage, the caller's own abort is an abort.
{
  const hanging: PlayIntegrityClient = {
    decodeIntegrityToken: ({ signal: given }) =>
      new Promise((_resolve, reject) => {
        given.addEventListener('abort', () => reject(new PlayIntegrityApiError('PLAY_INTEGRITY_API_ABORTED', true)), {
          once: true,
        });
      }),
  };
  const slow = createPlayIntegrityVerifier({ packageName, client: hanging, timeoutMs: 20 });
  assert.deepEqual((await slow.verify({ result: sent, requestHash })).error, {
    code: 'PLAY_INTEGRITY_API_UNAVAILABLE',
    retryable: true,
  });
  const patient = createPlayIntegrityVerifier({ packageName, client: hanging, timeoutMs: 60_000 });
  const caller = new AbortController();
  const pending = patient.verify({ result: sent, requestHash, signal: caller.signal });
  caller.abort();
  assert.deepEqual((await pending).error, { code: 'PLAY_INTEGRITY_API_ABORTED', retryable: true });
  const already = new AbortController();
  already.abort();
  assert.deepEqual(
    (await patient.verify({ result: sent, requestHash, signal: already.signal })).error,
    {
      code: 'PLAY_INTEGRITY_API_ABORTED',
      retryable: true,
    },
  );
  // A client that ignores the signal altogether is still bounded.
  const deaf = createPlayIntegrityVerifier({
    packageName,
    client: { decodeIntegrityToken: () => new Promise(() => undefined) },
    timeoutMs: 20,
  });
  assert.deepEqual((await deaf.verify({ result: sent, requestHash })).error, {
    code: 'PLAY_INTEGRITY_API_UNAVAILABLE',
    retryable: true,
  });
}

// Replay: one token serves one request, and only a token bound to the request is recorded.
{
  let at = now;
  const claims: Array<readonly [string, number]> = [];
  const memory = createMemoryPlayIntegrityReplayStore({ now: () => at });
  const replayStore = {
    claim: async (key: string, ttlSeconds: number) => {
      claims.push([key, ttlSeconds]);
      return memory.claim(key, ttlSeconds);
    },
  };
  const verifier = createPlayIntegrityVerifier({
    packageName,
    client: decoding(genuine()),
    now: () => at,
    replayStore,
  });
  const first = await verifier.verify({ result: sent, requestHash });
  assert.equal(first.outcome, 'passed');
  const second = await verifier.verify({ result: sent, requestHash });
  assert.deepEqual(second.findings, ['TOKEN_REPLAYED']);
  assert.equal(second.requestBound, false);
  assert.equal(second.allowed, true);
  // The key is a digest, never the token, and outlives the time the token
  // could be accepted by a margin.
  assert.equal(claims.length, 2);
  assert.match(claims[0]?.[0] ?? '', /^play-integrity-token-sha256:[0-9a-f]{64}$/u);
  assert.ok(!(claims[0]?.[0] ?? '').includes(integrityToken));
  assert.equal(playIntegrityReplayTtlMarginSeconds, 60);
  assert.equal(
    claims[0]?.[1],
    (defaultPlayIntegrityMaxTokenAgeMs + defaultPlayIntegrityClockToleranceMs) / 1000
      + playIntegrityReplayTtlMarginSeconds,
  );
  // Another token is another claim.
  const other = await verifier.verify({
    result: { ...sent, token: `${integrityToken}-2` },
    requestHash,
  });
  assert.equal(other.outcome, 'passed');
  // A token for another request is refused before the store is asked.
  const before = claims.length;
  const elsewhere = await verifier.verify({
    result: { ...sent, token: `${integrityToken}-3` },
    requestHash: 'bm90LXRoZS1oYXNoLXlvdS13YW50',
  });
  assert.deepEqual(elsewhere.findings, ['REQUEST_HASH_MISMATCH']);
  assert.equal(claims.length, before);
  // The memory store forgets a key once its time is up: 210 seconds after `now`.
  at += 209_000;
  assert.equal(await memory.claim(claims[0]?.[0] ?? '', 150), false);
  at += 1_000;
  assert.equal(await memory.claim(claims[0]?.[0] ?? '', 150), true);

  // A token stamped as far ahead as the clock tolerance allows is accepted
  // for the longest: the whole window after its own timestamp. Its entry is
  // still there at that last instant, and for the margin after it.
  let later = now;
  const ahead = createPlayIntegrityVerifier({
    packageName,
    client: decoding(
      genuine({
        requestDetails: {
          requestPackageName: packageName,
          requestHash,
          timestampMillis: String(now + defaultPlayIntegrityClockToleranceMs),
        },
      }),
    ),
    now: () => later,
    replayStore: createMemoryPlayIntegrityReplayStore({ now: () => later }),
  });
  assert.equal((await ahead.verify({ result: sent, requestHash })).outcome, 'passed');
  later = now + defaultPlayIntegrityClockToleranceMs + defaultPlayIntegrityMaxTokenAgeMs;
  const lastInstant = await ahead.verify({ result: sent, requestHash });
  assert.deepEqual(lastInstant.findings, ['TOKEN_REPLAYED']);
  assert.equal(lastInstant.tokenAgeMs, defaultPlayIntegrityMaxTokenAgeMs);

  const failing = createPlayIntegrityVerifier({
    packageName,
    client: decoding(genuine()),
    now: () => now,
    replayStore: {
      claim: async () => {
        throw new Error('storage is down');
      },
    },
  });
  const unknown = await failing.verify({ result: sent, requestHash });
  assert.deepEqual(unknown.findings, ['REPLAY_CHECK_UNAVAILABLE']);
  assert.equal(unknown.requestBound, false);
  assert.equal(unknown.allowed, true);

  // A store that never answers is a failed check, not a request that hangs.
  const stalled = createPlayIntegrityVerifier({
    packageName,
    client: decoding(genuine()),
    now: () => now,
    timeoutMs: 20,
    replayStore: { claim: () => new Promise<boolean>(() => undefined) },
  });
  const waited = await stalled.verify({ result: sent, requestHash });
  assert.deepEqual(waited.findings, ['REPLAY_CHECK_UNAVAILABLE']);
  assert.equal(waited.allowed, true);

  // A claim whose turn comes after the check was already reported as failed
  // is not made: the store records no use that nobody was told of.
  const lateKeys: string[] = [];
  const slowDigest = {
    digest: async (algorithm: AlgorithmIdentifier, data: BufferSource) => {
      await new Promise((resolve) => setTimeout(resolve, 60));
      return crypto.subtle.digest(algorithm, data);
    },
  } as unknown as SubtleCrypto;
  const late = createPlayIntegrityVerifier({
    packageName,
    client: decoding(genuine()),
    now: () => now,
    timeoutMs: 20,
    subtle: slowDigest,
    replayStore: {
      claim: async (key) => {
        lateKeys.push(key);
        return true;
      },
    },
  });
  const tooLate = await late.verify({ result: sent, requestHash });
  assert.deepEqual(tooLate.findings, ['REPLAY_CHECK_UNAVAILABLE']);
  await new Promise((resolve) => setTimeout(resolve, 90));
  assert.deepEqual(lateKeys, []);

  // The token that is recorded is the one whose verdict was judged, also when
  // the caller's object changes while Google decodes it.
  const recorded: string[] = [];
  const changing = { ...sent };
  const swapping = createPlayIntegrityVerifier({
    packageName,
    client: {
      decodeIntegrityToken: async () => {
        (changing as { token: string }).token = `${sent.token}-other`;
        return genuine();
      },
    },
    now: () => now,
    replayStore: {
      claim: async (key) => {
        recorded.push(key);
        return true;
      },
    },
  });
  assert.deepEqual((await swapping.verify({ result: changing, requestHash })).findings, []);
  const digest = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sent.token)),
  );
  assert.deepEqual(recorded, [
    `play-integrity-token-sha256:${[...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`,
  ]);

  // A caller that aborts right after the call does not start the decode.
  let decodes = 0;
  const counted = createPlayIntegrityVerifier({
    packageName,
    client: {
      decodeIntegrityToken: async () => {
        decodes += 1;
        return genuine();
      },
    },
    now: () => now,
  });
  const leaving = new AbortController();
  const left = counted.verify({ result: sent, requestHash, signal: leaving.signal });
  leaving.abort();
  await left;
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(decodes, 0);
}

// Enforcement is the game's explicit choice, finding by finding.
{
  assert.deepEqual(playIntegrityRequestBindingFindings, [
    'MALFORMED_VERDICT',
    'PACKAGE_NAME_MISMATCH',
    'REQUEST_HASH_MISMATCH',
    'TOKEN_TIMESTAMP_INVALID',
    'TOKEN_STALE',
    'TOKEN_REPLAYED',
  ]);
  for (const finding of playIntegrityRequestBindingFindings) {
    assert.ok(playIntegrityFindings.includes(finding));
  }
  // An empty list is still observe-only.
  const observing = verifierFor(
    genuine({ accountDetails: { appLicensingVerdict: 'UNLICENSED' } }),
    { blockOn: [] },
  ).verifier;
  const observed = await observing.verify({ result: sent, requestHash });
  assert.equal(observed.mode, 'observe');
  assert.equal(observed.allowed, true);

  const binding = { blockOn: playIntegrityRequestBindingFindings };
  const mismatched = await verifierFor(genuine(), binding).verifier.verify({
    result: sent,
    requestHash: 'bm90LXRoZS1oYXNoLXlvdS13YW50',
  });
  assert.equal(mismatched.mode, 'enforce');
  assert.equal(mismatched.allowed, false);
  assert.deepEqual(mismatched.blockedBy, ['REQUEST_HASH_MISMATCH']);

  // Findings outside the list are still reported and still allowed.
  const rooted = await verifierFor(genuine({ deviceIntegrity: {} }), binding).verifier.verify({
    result: sent,
    requestHash,
  });
  assert.deepEqual(rooted.findings, ['DEVICE_INTEGRITY_NOT_MET']);
  assert.equal(rooted.mode, 'enforce');
  assert.equal(rooted.allowed, true);
  assert.deepEqual(rooted.blockedBy, []);
  const noToken = await verifierFor(genuine(), binding).verifier.verify({
    result: undefined,
    requestHash,
  });
  assert.equal(noToken.allowed, true);
  const outage = createPlayIntegrityVerifier({
    packageName,
    client: clientAnswering(() => googleError(503, 'UNAVAILABLE')).client,
    ...binding,
  });
  assert.equal((await outage.verify({ result: sent, requestHash })).allowed, true);
  assert.equal(
    (await verifierFor(genuine(), binding).verifier.verify({ result: sent, requestHash })).allowed,
    true,
  );

  // A stricter game names more, and the event says what refused the request.
  const strict = verifierFor(
    genuine({ deviceIntegrity: {}, accountDetails: { appLicensingVerdict: 'UNLICENSED' } }),
    {
      blockOn: ['TOKEN_MISSING', 'DEVICE_INTEGRITY_NOT_MET'],
    },
  );
  const refused = await strict.verifier.verify({ result: sent, requestHash });
  assert.deepEqual(refused.findings, ['DEVICE_INTEGRITY_NOT_MET', 'APP_NOT_LICENSED']);
  assert.deepEqual(refused.blockedBy, ['DEVICE_INTEGRITY_NOT_MET']);
  assert.equal(refused.allowed, false);
  assert.deepEqual(strict.events[0]?.blockedBy, ['DEVICE_INTEGRITY_NOT_MET']);
  assert.equal(strict.events[0]?.allowed, false);
  assert.equal((await strict.verifier.verify({ result: undefined, requestHash })).allowed, false);
}

// The log hook never changes the answer, and bad configuration fails at startup.
{
  const throwing = verifierFor(genuine(), {
    onVerification: () => {
      throw new Error('logging is down');
    },
  }).verifier;
  assert.equal((await throwing.verify({ result: sent, requestHash })).outcome, 'passed');
  const rejecting = verifierFor(genuine(), {
    onVerification: async () => Promise.reject(new Error('no')),
  }).verifier;
  assert.equal((await rejecting.verify({ result: sent, requestHash })).outcome, 'passed');
  // A hook that never settles does not hold the answer up beyond the bound.
  const stuck = verifierFor(genuine(), {
    timeoutMs: 20,
    onVerification: () => new Promise<void>(() => undefined),
  }).verifier;
  assert.equal((await stuck.verify({ result: sent, requestHash })).outcome, 'passed');
  // An action that is not a short machine name is left out of the event.
  const { verifier, events } = verifierFor(genuine());
  await verifier.verify({ result: sent, requestHash, action: 'Claim reward for player 42' });
  assert.equal(events[0]?.action, undefined);
  // An expected hash the server forgot to compute never matches.
  assert.deepEqual((await verifier.verify({ result: sent, requestHash: '' })).findings, [
    'REQUEST_HASH_MISMATCH',
  ]);

  const client = decoding(genuine());
  assert.throws(
    () => createPlayIntegrityVerifier({ packageName: 'nodots', client }),
    /package name is invalid/u,
  );
  assert.throws(
    () =>
      createPlayIntegrityVerifier({
        packageName,
        client,
        blockOn: ['NOT_A_FINDING' as PlayIntegrityFinding],
      }),
    /Unknown Play Integrity finding/u,
  );
  assert.throws(
    () => createPlayIntegrityVerifier({ packageName, client, acceptedDeviceLabels: [] }),
    /at least one label/u,
  );
  assert.throws(
    () => createPlayIntegrityVerifier({ packageName, client, maxTokenAgeMs: 0 }),
    RangeError,
  );
  assert.throws(
    () => createPlayIntegrityVerifier({ packageName, client, clockToleranceMs: -1 }),
    RangeError,
  );
  assert.throws(
    () => createPlayIntegrityVerifier({ packageName, client, timeoutMs: Number.NaN }),
    RangeError,
  );
  // A delay no timer can hold would fire at once and fail every decode.
  assert.throws(
    () => createPlayIntegrityVerifier({ packageName, client, timeoutMs: 2 ** 31 }),
    /at most 2147483647/u,
  );
}
