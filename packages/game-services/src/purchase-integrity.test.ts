import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import type {
  CommerceServiceCapabilities,
  CommerceServiceStoreCapabilities,
} from '@mpgd/platform/commerce';
import type {
  PlatformIntegrityProvider,
  PlatformIntegrityTokenResult,
} from '@mpgd/platform/integrity';

import {
  createGameServicesFetchBackendTransport,
  createGameServicesHttpBackendApi,
  gameServicesBackendEndpoints,
  GameServicesBackendError,
  GameServicesBackendTransportError,
  type GameServicesBackendTransport,
  type GameServicesBackendTransportRequest,
  type GameServicesBackendTransportResponse,
} from './client.js';
import {
  createPurchaseIntegrityRequestHash,
  defaultPurchaseIntegrityAction,
  defaultPurchaseIntegrityRequestHashParts,
  defaultPurchaseIntegrityWaitMs,
  encodePurchaseIntegrityHeader,
  purchaseIntegrityHeader,
  purchaseIntegrityHeaderMaxLength,
  readPurchaseIntegrityHeader,
  withCommerceStoreIntegrity,
  type PurchaseIntegrityClientOptions,
} from './purchase-integrity.js';
import type { VerifyPurchaseRequest, VerifyPurchaseResponse } from './types.js';

const integrityToken = 'eyJhbGciOiJBMjU2S1ciLCJlbmMiOiJBMjU2R0NNIn0.sample-integrity-token_value';
const issued: PlatformIntegrityTokenResult = {
  ok: true,
  provider: 'play-integrity',
  token: integrityToken,
};
const v1Request: VerifyPurchaseRequest = {
  target: 'android',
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
const request: VerifyPurchaseRequest = { ...v1Request, store: 'google-play' };
const granted: VerifyPurchaseResponse = {
  verified: true,
  ledgerEntryId: 'ledger-1',
  alreadyProcessed: false,
};

/** The request hash as the platform spec defines it, computed here without the kit. */
function referenceHash(parts: readonly string[]): string {
  const preimage = parts.map((part) => `${Buffer.byteLength(part, 'utf8')}:${part}`).join('');
  return createHash('sha256').update(preimage).digest('base64url');
}

function storeRow(store: string, integrity: boolean): CommerceServiceStoreCapabilities {
  return {
    store,
    schemas: [`${store}.example.v1`],
    finish: 'server',
    purchase: { consumable: true, durable: true, subscription: false },
    ...(integrity ? { integrity: { provider: 'play-integrity', mode: 'observe' } } : {}),
  };
}

function capabilitiesWith(integrityStores: readonly string[]): CommerceServiceCapabilities {
  return {
    commerceProtocolVersion: '2.0.0-draft.1',
    stores: ['google-play', 'app-store'].map((store) =>
      storeRow(store, integrityStores.includes(store)),
    ),
  };
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

// The default binding: a fixed vector, the v1 store resolution, and missing parts.
{
  const parts = defaultPurchaseIntegrityRequestHashParts(request);
  assert.deepEqual(parts, [
    'google-play',
    'player-1',
    'gems.small',
    'GPA.1234-5678-9012-34567',
    'purchase:android:player-1:gems.small:run-1',
  ]);
  const hash = await createPurchaseIntegrityRequestHash(request);
  assert.equal(defaultPurchaseIntegrityAction, 'mpgd-purchase-verify-v1');
  assert.equal(hash, '1LJXL6U9JRUJ_PelLvk7T42RPqBHlIis8eqoiVnFk4M');
  assert.equal(hash, referenceHash([defaultPurchaseIntegrityAction, ...(parts ?? [])]));
  // A v1 request names its store through its target.
  assert.equal(await createPurchaseIntegrityRequestHash(v1Request), hash);
  assert.equal(
    defaultPurchaseIntegrityRequestHashParts({ ...v1Request, target: 'ios' })?.[0],
    'app-store',
  );
  assert.equal(
    defaultPurchaseIntegrityRequestHashParts({ ...v1Request, target: 'microsoft-store' })?.[0],
    'microsoft-store',
  );
  assert.equal(
    defaultPurchaseIntegrityRequestHashParts({ ...v1Request, store: 'credit-wallet' })?.[0],
    'credit-wallet',
  );
  // Any part missing or empty: nothing to bind.
  for (const broken of [
    { ...request, store: '' },
    { ...request, playerId: '' },
    { ...request, productId: '' },
    { ...request, platformTransactionId: '' },
    { ...request, idempotencyKey: '' },
  ]) {
    assert.equal(defaultPurchaseIntegrityRequestHashParts(broken), undefined);
    assert.equal(await createPurchaseIntegrityRequestHash(broken), undefined);
  }
  // A body that never passed the type check (a server reads what it was sent).
  const untyped: VerifyPurchaseRequest = JSON.parse(
    JSON.stringify({ ...request, platformTransactionId: 7, idempotencyKey: undefined }),
  );
  assert.equal(defaultPurchaseIntegrityRequestHashParts(untyped), undefined);
  // A game's own binding.
  assert.equal(
    await createPurchaseIntegrityRequestHash(request, {
      action: 'example-purchase-v2',
      requestHashParts: (value) => [value.playerId, value.productId],
    }),
    referenceHash(['example-purchase-v2', 'player-1', 'gems.small']),
  );
  assert.equal(
    await createPurchaseIntegrityRequestHash(request, { requestHashParts: () => undefined }),
    undefined,
  );
  await assert.rejects(
    createPurchaseIntegrityRequestHash({ ...request, productId: 'gems\uD800' }),
    TypeError,
  );
}

// The header: printable JSON of a token result, at most 8192 characters.
{
  assert.equal(purchaseIntegrityHeader, 'x-mpgd-purchase-integrity');
  assert.equal(purchaseIntegrityHeaderMaxLength, 8192);
  const value = encodePurchaseIntegrityHeader(issued);
  assert.equal(value, JSON.stringify(issued));
  assert.deepEqual(readPurchaseIntegrityHeader(value), issued);
  const failure: PlatformIntegrityTokenResult = {
    ok: false,
    provider: 'play-integrity',
    reason: 'transient',
    code: 'PLAY_INTEGRITY_NETWORK_ERROR',
  };
  assert.deepEqual(readPurchaseIntegrityHeader(encodePurchaseIntegrityHeader(failure)), failure);
  // Read through the platform reader first: only the result's own fields, and never a bad token.
  const padded = JSON.parse(JSON.stringify({ ...issued, playerId: 'player-1' }));
  assert.equal(encodePurchaseIntegrityHeader(padded), JSON.stringify(issued));
  assert.equal(encodePurchaseIntegrityHeader({ ...issued, token: 'has a space' }), undefined);
  // At the limit and one past it.
  const overhead = JSON.stringify({ ...issued, token: '' }).length;
  const atLimit = { ...issued, token: 'a'.repeat(purchaseIntegrityHeaderMaxLength - overhead) };
  assert.equal(encodePurchaseIntegrityHeader(atLimit)?.length, purchaseIntegrityHeaderMaxLength);
  const pastLimit = { ...atLimit, token: `${atLimit.token}a` };
  assert.equal(encodePurchaseIntegrityHeader(pastLimit), undefined);
  assert.deepEqual(readPurchaseIntegrityHeader(JSON.stringify(atLimit)), atLimit);
  assert.equal(readPurchaseIntegrityHeader(JSON.stringify(pastLimit)), undefined);
  // Read guards: nothing there, not JSON, not a token result.
  for (const sent of [
    undefined,
    null,
    '',
    'not json',
    '{"ok":true',
    '[]',
    'null',
    '{"ok":true,"provider":"play-integrity"}',
    '{"ok":false,"provider":"play-integrity","reason":"sometimes"}',
    ` ${' '.repeat(purchaseIntegrityHeaderMaxLength)}`,
  ]) {
    assert.equal(readPurchaseIntegrityHeader(sent), undefined);
  }
}

// A server publishes the capability on one store's row, as a copy.
{
  const service = capabilitiesWith([]);
  const published = withCommerceStoreIntegrity(service, 'google-play', {
    provider: 'play-integrity',
    mode: 'observe',
  });
  assert.deepEqual(published, capabilitiesWith(['google-play']));
  assert.deepEqual(service, capabilitiesWith([]), 'the input is not changed');
  assert.equal(published.stores[1], service.stores[1], 'other rows are kept as they are');
  const enforced = withCommerceStoreIntegrity(published, 'google-play', {
    provider: 'play-integrity',
    mode: 'enforce',
  });
  assert.deepEqual(enforced.stores[0]?.integrity, { provider: 'play-integrity', mode: 'enforce' });
  assert.equal(
    withCommerceStoreIntegrity(service, 'devvit', { provider: 'play-integrity', mode: 'observe' }),
    service,
    'a store the backend does not serve is not published',
  );
}

interface FakeBackend {
  readonly transport: GameServicesBackendTransport;
  readonly sent: GameServicesBackendTransportRequest[];
  capabilities: unknown;
  answer: (
    request: GameServicesBackendTransportRequest,
  ) => Promise<GameServicesBackendTransportResponse>;
}

function fakeBackend(capabilities: unknown = capabilitiesWith(['google-play'])): FakeBackend {
  const sent: GameServicesBackendTransportRequest[] = [];
  const backend: FakeBackend = {
    sent,
    capabilities,
    answer: async (call) =>
      call.endpoint === gameServicesBackendEndpoints.getCommerceCapabilities
        ? { status: 200, body: backend.capabilities }
        : { status: 200, body: granted },
    transport: {
      async send(call) {
        sent.push(call);
        return backend.answer(call);
      },
    },
  };
  return backend;
}

function fakeProvider(
  answer: (
    requestHash: string,
  ) => Promise<PlatformIntegrityTokenResult> | PlatformIntegrityTokenResult,
) {
  const hashes: string[] = [];
  let prepares = 0;
  const provider: PlatformIntegrityProvider = {
    async getStatus() {
      return { provider: 'play-integrity', state: 'available' };
    },
    async prepare() {
      prepares += 1;
      return true;
    },
    async requestToken(requestHash) {
      hashes.push(requestHash);
      return answer(requestHash);
    },
  };
  return { provider, hashes, prepares: () => prepares };
}

function apiWith(backend: FakeBackend, integrity: PurchaseIntegrityClientOptions) {
  return createGameServicesHttpBackendApi({ transport: backend.transport, integrity }).purchases;
}

function headerOf(call: GameServicesBackendTransportRequest | undefined): string | undefined {
  return call?.headers?.[purchaseIntegrityHeader];
}

// Without the option, the requests are exactly what they were.
{
  const backend = fakeBackend();
  const purchases = createGameServicesHttpBackendApi({ transport: backend.transport }).purchases;
  assert.deepEqual(await purchases.getCommerceCapabilities?.(), capabilitiesWith(['google-play']));
  assert.deepEqual(await purchases.verifyPurchase(request), granted);
  assert.deepEqual(backend.sent, [
    { method: 'POST', endpoint: gameServicesBackendEndpoints.getCommerceCapabilities, body: {} },
    { method: 'POST', endpoint: gameServicesBackendEndpoints.verifyPurchase, body: request },
  ]);
  assert.ok(backend.sent.every((call) => !Object.hasOwn(call, 'headers')));
}

// With the option, nothing changes until the capabilities name the store.
{
  const backend = fakeBackend(capabilitiesWith(['app-store']));
  const { provider, hashes, prepares } = fakeProvider(() => issued);
  const purchases = apiWith(backend, { provider });
  assert.deepEqual(await purchases.verifyPurchase(request), granted, 'no capabilities read yet');
  await purchases.getCommerceCapabilities?.();
  assert.deepEqual(await purchases.verifyPurchase(request), granted, 'another store reads tokens');
  assert.deepEqual(hashes, []);
  assert.ok(backend.sent.every((call) => !Object.hasOwn(call, 'headers')));
  await settle();
  assert.equal(prepares(), 1, 'a store that reads tokens is enough to warm up');
}

// A store that reads tokens: one warm-up, and a token bound to the request in the header.
{
  const backend = fakeBackend();
  const { provider, hashes, prepares } = fakeProvider(() => issued);
  const purchases = apiWith(backend, { provider });
  await purchases.getCommerceCapabilities?.();
  await purchases.getCommerceCapabilities?.();
  await settle();
  assert.equal(prepares(), 1);
  assert.deepEqual(await purchases.verifyPurchase(request), granted);
  assert.deepEqual(hashes, [
    referenceHash([
      defaultPurchaseIntegrityAction,
      'google-play',
      'player-1',
      'gems.small',
      'GPA.1234-5678-9012-34567',
      'purchase:android:player-1:gems.small:run-1',
    ]),
  ]);
  const verify = backend.sent.at(-1);
  assert.deepEqual(verify?.body, request);
  assert.deepEqual(verify?.headers, { [purchaseIntegrityHeader]: JSON.stringify(issued) });
  // A v1 request of the same store, through its target.
  await purchases.verifyPurchase(v1Request);
  assert.equal(headerOf(backend.sent.at(-1)), JSON.stringify(issued));
  // Another store's request goes without.
  await purchases.verifyPurchase({ ...request, store: 'app-store' });
  assert.equal(Object.hasOwn(backend.sent.at(-1) ?? {}, 'headers'), false);
  await settle();
  assert.equal(prepares(), 1, 'warmed up once, however often the capabilities are read');
}

// A warm-up that fails or throws changes nothing.
{
  const backend = fakeBackend();
  const { provider } = fakeProvider(() => issued);
  const purchases = apiWith(backend, {
    provider: {
      ...provider,
      prepare: () => {
        throw new Error('no Play Store');
      },
    },
  });
  assert.deepEqual(await purchases.getCommerceCapabilities?.(), capabilitiesWith(['google-play']));
  await settle();
  await purchases.verifyPurchase(request);
  assert.equal(headerOf(backend.sent.at(-1)), JSON.stringify(issued));
}

// What the device answered is sent as it is: a failure too.
{
  const backend = fakeBackend();
  const failure: PlatformIntegrityTokenResult = {
    ok: false,
    provider: 'play-integrity',
    reason: 'unavailable',
    code: 'PLAY_INTEGRITY_PLAY_STORE_NOT_FOUND',
  };
  const purchases = apiWith(backend, { provider: fakeProvider(() => failure).provider });
  await purchases.getCommerceCapabilities?.();
  assert.deepEqual(await purchases.verifyPurchase(request), granted);
  assert.equal(headerOf(backend.sent.at(-1)), JSON.stringify(failure));
}

// A token that does not come in time is a PLAY_INTEGRITY_TIMEOUT failure, sent within waitMs.
{
  const backend = fakeBackend();
  const waitMs = 40;
  const purchases = apiWith(backend, {
    provider: fakeProvider(() => new Promise<PlatformIntegrityTokenResult>(() => undefined)).provider,
    waitMs,
  });
  await purchases.getCommerceCapabilities?.();
  const started = performance.now();
  assert.deepEqual(await purchases.verifyPurchase(request), granted);
  const elapsed = performance.now() - started;
  assert.ok(elapsed >= waitMs - 5 && elapsed < waitMs + 1_000, `waited ${elapsed} ms`);
  assert.deepEqual(readPurchaseIntegrityHeader(headerOf(backend.sent.at(-1))), {
    ok: false,
    provider: 'play-integrity',
    reason: 'transient',
    code: 'PLAY_INTEGRITY_TIMEOUT',
  });
  assert.equal(defaultPurchaseIntegrityWaitMs, 1500);
}

// No hash, a provider that throws, or a result too long to send: no header, as before.
{
  const backend = fakeBackend();
  const unbound = fakeProvider(() => issued);
  const noParts = apiWith(backend, {
    provider: unbound.provider,
    requestHashParts: () => undefined,
  });
  await noParts.getCommerceCapabilities?.();
  assert.deepEqual(await noParts.verifyPurchase(request), granted);
  assert.deepEqual(unbound.hashes, [], 'no token is asked for a request that cannot be bound');
  const throwing = apiWith(backend, {
    provider: fakeProvider(() => {
      throw new Error('binder died');
    }).provider,
  });
  await throwing.getCommerceCapabilities?.();
  assert.deepEqual(await throwing.verifyPurchase(request), granted);
  const oversized = apiWith(backend, {
    provider: fakeProvider(() => ({ ...issued, token: 'a'.repeat(9_000) })).provider,
  });
  await oversized.getCommerceCapabilities?.();
  assert.deepEqual(await oversized.verifyPurchase(request), granted);
  const verifies = backend.sent.filter(
    (call) => call.endpoint === gameServicesBackendEndpoints.verifyPurchase,
  );
  assert.equal(verifies.length, 3);
  assert.ok(verifies.every((call) => !Object.hasOwn(call, 'headers')));
}

// A game's own binding is what the provider is asked to bind.
{
  const backend = fakeBackend();
  const { provider, hashes } = fakeProvider(() => issued);
  const purchases = apiWith(backend, {
    provider,
    action: 'example-purchase-v2',
    requestHashParts: (value) => [value.playerId, value.productId],
  });
  await purchases.getCommerceCapabilities?.();
  await purchases.verifyPurchase(request);
  assert.deepEqual(hashes, [referenceHash(['example-purchase-v2', 'player-1', 'gems.small'])]);
}

// A malformed capabilities answer stops the header; a failed read keeps what was read last.
{
  const backend = fakeBackend();
  const purchases = apiWith(backend, { provider: fakeProvider(() => issued).provider });
  await purchases.getCommerceCapabilities?.();
  const answer = backend.answer;
  backend.answer = async (call) =>
    call.endpoint === gameServicesBackendEndpoints.getCommerceCapabilities
      ? { status: 503, body: { error: 'UNAVAILABLE' } }
      : answer(call);
  await assert.rejects(
    Promise.resolve(purchases.getCommerceCapabilities?.()),
    GameServicesBackendError,
  );
  await purchases.verifyPurchase(request);
  assert.equal(headerOf(backend.sent.at(-1)), JSON.stringify(issued));
  backend.answer = answer;
  for (const malformed of [
    null,
    'capabilities',
    { commerceProtocolVersion: '2.0.0-draft.1', stores: 'google-play' },
    {
      commerceProtocolVersion: '2.0.0-draft.1',
      stores: [{ store: 'google-play', integrity: true }],
    },
    {
      commerceProtocolVersion: '2.0.0-draft.1',
      stores: [{ store: 'google-play', integrity: { provider: 'app-attest', mode: 'observe' } }],
    },
  ]) {
    await purchases.getCommerceCapabilities?.();
    backend.capabilities = malformed;
    await purchases.getCommerceCapabilities?.();
    await purchases.verifyPurchase(request);
    assert.equal(Object.hasOwn(backend.sent.at(-1) ?? {}, 'headers'), false);
    backend.capabilities = capabilitiesWith(['google-play']);
  }
}

// A request with the header that fails with a TypeError (a refused CORS
// preflight) is sent once more without it, and the header stops until the
// next capabilities read.
{
  const backend = fakeBackend();
  const { provider, hashes } = fakeProvider(() => issued);
  const answer = backend.answer;
  backend.answer = async (call) => {
    if (headerOf(call) !== undefined) {
      throw new TypeError('Failed to fetch');
    }
    return answer(call);
  };
  const purchases = apiWith(backend, { provider });
  await purchases.getCommerceCapabilities?.();
  assert.deepEqual(await purchases.verifyPurchase(request), granted);
  const verifies = () => backend.sent.filter(
    (call) => call.endpoint === gameServicesBackendEndpoints.verifyPurchase,
  );
  assert.equal(verifies().length, 2);
  assert.equal(headerOf(verifies()[0]), JSON.stringify(issued));
  assert.deepEqual(verifies()[1], {
    method: 'POST',
    endpoint: gameServicesBackendEndpoints.verifyPurchase,
    body: request,
  });
  // Stopped: no token is asked for and no header sent.
  assert.deepEqual(await purchases.verifyPurchase(request), granted);
  assert.equal(verifies().length, 3);
  assert.equal(Object.hasOwn(verifies()[2] ?? {}, 'headers'), false);
  assert.equal(hashes.length, 1);
  // Until the capabilities are read again.
  backend.answer = answer;
  await purchases.getCommerceCapabilities?.();
  await purchases.verifyPurchase(request);
  assert.equal(headerOf(verifies()[3]), JSON.stringify(issued));
  assert.equal(hashes.length, 2);
}

// A capabilities read that comes in while the refused attempt is out is newer
// than the refusal: the stop it would cause is dropped and the header goes on.
{
  const backend = fakeBackend();
  const { provider, hashes } = fakeProvider(() => issued);
  const answer = backend.answer;
  const purchases = apiWith(backend, { provider });
  backend.answer = async (call) => {
    if (headerOf(call) !== undefined) {
      await purchases.getCommerceCapabilities?.();
      throw new TypeError('Failed to fetch');
    }
    return answer(call);
  };
  await purchases.getCommerceCapabilities?.();
  assert.deepEqual(await purchases.verifyPurchase(request), granted);
  backend.answer = answer;
  assert.deepEqual(await purchases.verifyPurchase(request), granted);
  const verifies = backend.sent.filter(
    (call) => call.endpoint === gameServicesBackendEndpoints.verifyPurchase,
  );
  assert.equal(verifies.length, 3);
  assert.equal(Object.hasOwn(verifies[1] ?? {}, 'headers'), false);
  assert.equal(headerOf(verifies[2]), JSON.stringify(issued));
  assert.equal(hashes.length, 2);
}

// The fetch transport refuses a redirect of a request that carries the token,
// whatever the header's case, and leaves every other request as it was.
{
  const inits: { readonly redirect?: string }[] = [];
  const transport = createGameServicesFetchBackendTransport({
    baseUrl: 'https://services.example.test',
    fetch: async (_url, init) => {
      inits.push(init);
      return { ok: true, status: 200, text: async () => JSON.stringify(granted) };
    },
  });
  for (const headers of [
    { [purchaseIntegrityHeader]: JSON.stringify(issued) },
    { 'X-MPGD-Purchase-Integrity': JSON.stringify(issued) },
    undefined,
    { authorization: 'Bearer session' },
  ]) {
    await transport.send({
      method: 'POST',
      endpoint: gameServicesBackendEndpoints.verifyPurchase,
      body: request,
      ...(headers === undefined ? {} : { headers }),
    });
  }
  assert.deepEqual(
    inits.map((init) => init.redirect),
    ['error', 'error', undefined, undefined],
  );
  assert.equal(Object.hasOwn(inits[2] ?? {}, 'redirect'), false);
}

// A redirect refused for the token reads as a TypeError as well: the verification
// goes once more without the token (free to follow it), and the header stops.
{
  const urls: string[] = [];
  const headered: boolean[] = [];
  const { provider } = fakeProvider(() => issued);
  const purchases = createGameServicesHttpBackendApi({
    transport: createGameServicesFetchBackendTransport({
      baseUrl: 'https://services.example.test',
      fetch: async (url, init) => {
        urls.push(url);
        headered.push(Object.hasOwn(init.headers, purchaseIntegrityHeader));
        if (init.redirect === 'error') {
          throw new TypeError('Failed to fetch');
        }
        const body = url.endsWith(gameServicesBackendEndpoints.getCommerceCapabilities)
          ? capabilitiesWith(['google-play'])
          : granted;
        return { ok: true, status: 200, text: async () => JSON.stringify(body) };
      },
    }),
    integrity: { provider },
  }).purchases;
  await purchases.getCommerceCapabilities?.();
  assert.deepEqual(await purchases.verifyPurchase(request), granted);
  assert.deepEqual(await purchases.verifyPurchase(request), granted);
  assert.deepEqual(headered, [false, true, false, false]);
  assert.deepEqual(
    urls.map((url) => url.slice('https://services.example.test'.length)),
    [
      gameServicesBackendEndpoints.getCommerceCapabilities,
      gameServicesBackendEndpoints.verifyPurchase,
      gameServicesBackendEndpoints.verifyPurchase,
      gameServicesBackendEndpoints.verifyPurchase,
    ],
  );
}

// A network failure also reaches the client as a TypeError. When the resend
// without the header fails too, the header was not the cause: the failure is
// the caller's and the next verification sends the header again.
{
  const backend = fakeBackend();
  const { provider, hashes } = fakeProvider(() => issued);
  const answer = backend.answer;
  const purchases = apiWith(backend, { provider });
  await purchases.getCommerceCapabilities?.();
  backend.answer = async (call) => {
    if (call.endpoint === gameServicesBackendEndpoints.verifyPurchase) {
      throw new TypeError('Failed to fetch');
    }
    return answer(call);
  };
  await assert.rejects(purchases.verifyPurchase(request), GameServicesBackendTransportError);
  const verifies = () => backend.sent.filter(
    (call) => call.endpoint === gameServicesBackendEndpoints.verifyPurchase,
  );
  assert.equal(verifies().length, 2);
  assert.equal(headerOf(verifies()[0]), JSON.stringify(issued));
  assert.equal(Object.hasOwn(verifies()[1] ?? {}, 'headers'), false);
  backend.answer = answer;
  assert.deepEqual(await purchases.verifyPurchase(request), granted);
  assert.equal(headerOf(verifies()[2]), JSON.stringify(issued));
  assert.equal(hashes.length, 2);
}

// Any other failure is the caller's, unchanged, and nothing is sent again.
{
  const backend = fakeBackend();
  const answer = backend.answer;
  const purchases = apiWith(backend, { provider: fakeProvider(() => issued).provider });
  await purchases.getCommerceCapabilities?.();
  backend.answer = async (call) => {
    if (call.endpoint === gameServicesBackendEndpoints.verifyPurchase) {
      throw new Error('socket closed');
    }
    return answer(call);
  };
  await assert.rejects(purchases.verifyPurchase(request), (error) => {
    assert.ok(error instanceof GameServicesBackendTransportError);
    assert.equal(error.endpoint, gameServicesBackendEndpoints.verifyPurchase);
    return true;
  });
  backend.answer = async (call) =>
    call.endpoint === gameServicesBackendEndpoints.verifyPurchase
      ? { status: 503, body: { error: 'UNAVAILABLE' } }
      : answer(call);
  await assert.rejects(purchases.verifyPurchase(request), GameServicesBackendError);
  const verifies = backend.sent.filter(
    (call) => call.endpoint === gameServicesBackendEndpoints.verifyPurchase,
  );
  assert.equal(verifies.length, 2);
  assert.ok(verifies.every((call) => headerOf(call) === JSON.stringify(issued)));
}

// A request sent without the header is never sent again, a TypeError included.
{
  const backend = fakeBackend();
  const answer = backend.answer;
  const purchases = apiWith(backend, { provider: fakeProvider(() => issued).provider });
  await purchases.getCommerceCapabilities?.();
  backend.answer = async (call) => {
    if (call.endpoint === gameServicesBackendEndpoints.verifyPurchase) {
      throw new TypeError('Failed to fetch');
    }
    return answer(call);
  };
  await assert.rejects(
    purchases.verifyPurchase({ ...request, store: 'app-store' }),
    GameServicesBackendTransportError,
  );
  assert.equal(
    backend.sent.filter((call) => call.endpoint === gameServicesBackendEndpoints.verifyPurchase).length,
    1,
  );
}

// A wait that no timer can hold is refused when the API is created.
for (const waitMs of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, 2_147_483_648]) {
  assert.throws(
    () =>
      createGameServicesHttpBackendApi({
        transport: fakeBackend().transport,
        integrity: { provider: fakeProvider(() => issued).provider, waitMs },
      }),
    RangeError,
  );
}
