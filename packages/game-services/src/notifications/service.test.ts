import assert from 'node:assert/strict';

import {
  referenceNotificationProviders,
  type NotificationDeliveryOutcome,
  type NotificationDeliveryProviderEntry,
  type NotificationTopicDeclaration,
} from '@mpgd/platform/notifications';

import type {
  NotificationRemoteDeliveryAnswer,
  NotificationRemoteDeliveryProvider,
  NotificationRemoteDeliveryRequest,
} from './delivery-provider.js';
import {
  createNotificationProviderRegistry,
  createNotificationServiceCatalog,
  type NotificationServiceCatalog,
} from './registry.js';
import {
  createNotificationService,
  maxClientNotificationConsentRecordsPerDay,
  NotificationConsentRateLimitError,
  type NotificationDispatchJob,
  type NotificationSession,
} from './service.js';
import {
  createInMemoryNotificationStore,
  notificationSendDueAt,
  type NotificationStore,
  type NotificationStoredSend,
} from './store.js';

const fcmEntry: NotificationDeliveryProviderEntry = referenceNotificationProviders.fcm;
const platformEntry: NotificationDeliveryProviderEntry = {
  provider: 'platform',
  purposes: ['service', 'requested'],
  addressing: 'platform-user',
  content: 'free-form',
  permission: { scope: 'app', serverReadable: false, allowance: 'persistent' },
  expiry: false,
  actions: false,
  link: false,
  mappingFields: [],
};

function fakeProvider(id: string, answers: NotificationRemoteDeliveryAnswer[] = []) {
  const calls: NotificationRemoteDeliveryRequest[] = [];
  const provider: NotificationRemoteDeliveryProvider & { readonly calls: typeof calls } = {
    id,
    calls,
    async send(request) {
      calls.push(request);
      const answer = answers.shift();
      if (answer === undefined) {
        return { status: 'accepted' };
      }
      return answer;
    },
  };
  return provider;
}

function clock(start: string) {
  let at = Date.parse(start);
  return {
    now: () => new Date(at).toISOString(),
    advance(seconds: number) {
      at += seconds * 1000;
    },
  };
}

const serviceTopic: NotificationTopicDeclaration = {
  id: 'friend-challenge',
  purpose: 'service',
  channels: ['remote'],
  route: '/?entry=challenge',
  copy: { ko: { title: '도전', body: '{{name}}님이 도전했어요.' } },
};

function vectorCatalog(
  topics: readonly NotificationTopicDeclaration[],
): NotificationServiceCatalog {
  return { defaultLocale: 'ko', topicsFor: () => topics };
}

const session = (
  player: string,
  installationId = 'install-1',
  sessionId = `s-${player}-${installationId}`,
): NotificationSession => ({
  player,
  sessionId,
  installationId,
});

async function expectCode(
  promise: Promise<unknown>,
  code: string,
  message?: string,
): Promise<void> {
  await assert.rejects(promise, (error: unknown) => {
    assert.equal((error as { readonly code?: unknown }).code, code, message);
    return true;
  });
}

// The registry checks itself once.
{
  const fcm = fakeProvider('fcm');
  assert.throws(
    () => createNotificationProviderRegistry([{ entry: fcmEntry, delivery: fakeProvider('other') }]),
    /registered for entry fcm/u,
  );
  assert.throws(
    () =>
      createNotificationProviderRegistry([
        { entry: fcmEntry, delivery: fcm },
        { entry: fcmEntry, delivery: fcm },
      ]),
    /registered twice/u,
  );
  assert.throws(
    () =>
      createNotificationProviderRegistry([
        {
          entry: {
            ...platformEntry,
            permission: { ...platformEntry.permission, allowance: 'per-send' },
          },
          delivery: fakeProvider('platform'),
          targets: ['wechat'],
        },
      ]),
    /per-send/u,
  );
  assert.throws(
    () =>
      createNotificationProviderRegistry([
        {
          entry: {
            ...platformEntry,
            permission: { ...platformEntry.permission, serverReadable: true },
          },
          delivery: fakeProvider('platform'),
          targets: ['reddit'],
        },
      ]),
    /no readPermission/u,
  );
  assert.throws(
    () =>
      createNotificationProviderRegistry([
        { entry: platformEntry, delivery: fakeProvider('platform') },
      ]),
    /needs its catalog targets/u,
  );
  assert.throws(
    () =>
      createNotificationProviderRegistry([
        { entry: fcmEntry, delivery: fcm },
        { entry: platformEntry, delivery: fakeProvider('platform'), targets: ['ios'] },
      ]),
    /target ios is served by both fcm and platform/u,
  );
  assert.throws(
    () =>
      createNotificationProviderRegistry([
        {
          entry: { ...platformEntry, limits: [{ count: 1, windowSeconds: 31 * 86_400 }] },
          delivery: fakeProvider('platform'),
          targets: ['ait'],
        },
      ]),
    /longer than the 30-day delivery history/u,
  );
  const registry = createNotificationProviderRegistry([{ entry: fcmEntry, delivery: fcm }]);
  // The reference targets of fcm, and a published snapshot without the mapping rules.
  assert.deepEqual(registry.provider('fcm')?.targets, ['android', 'ios']);
  const snapshot = registry.snapshot();
  assert.deepEqual(snapshot.targets, { android: 'fcm', ios: 'fcm' });
  assert.equal('mapping' in (snapshot.providers[0] ?? {}), false);
}

// Two targets share FCM: each endpoint's target picks the mapping the gate and provider read.
{
  const fcm = fakeProvider('fcm');
  const registry = createNotificationProviderRegistry([{ entry: fcmEntry, delivery: fcm }]);
  const catalog = createNotificationServiceCatalog(
    {
      version: '2026-10-19',
      defaultLocale: 'ko',
      topics: [
        {
          id: 'friend-challenge',
          purpose: 'service',
          channels: ['remote'],
          route: '/?entry=challenge',
          copy: { ko: { title: '도전', body: '도전이 왔어요.' } },
          targets: { android: { channelId: 'social' }, ios: {} },
        },
        {
          id: 'android-only',
          purpose: 'service',
          channels: ['remote'],
          route: '/',
          copy: { ko: { title: 'A', body: 'B' } },
          targets: { android: { channelId: 'misc' } },
        },
      ],
    },
    { registry },
  );
  assert.throws(
    () =>
      createNotificationServiceCatalog(
        {
          version: 'x',
          defaultLocale: 'ko',
          topics: [
            { id: 'bad', purpose: 'service', channels: ['remote'], route: 'https://evil.example/' },
          ],
        },
        { registry },
      ),
    /Invalid notification topic catalog/u,
  );
  const time = clock('2026-10-19T03:00:00Z');
  const store = createInMemoryNotificationStore();
  const service = createNotificationService({ store, registry, catalog, now: time.now });
  for (const [installation, target] of [
    ['a-android', 'android'],
    ['b-ios', 'ios'],
  ] as const) {
    await service.registerEndpoint(session('p-1', installation), {
      target,
      registration: {
        provider: 'fcm',
        address: { kind: 'fcm-token', value: `tok-${installation}`, permission: 'granted' },
      },
    });
  }
  await expectCode(
    service.registerEndpoint(session('p-1', 'c'), {
      target: 'ait',
      registration: {
        provider: 'fcm',
        address: { kind: 'fcm-token', value: 'tok-c', permission: 'granted' },
      },
    }),
    'NOTIFICATIONS_INVALID_INPUT',
  );
  assert.deepEqual(
    await service.deliver({ idempotencyKey: 'k-1', player: 'p-1', topic: 'friend-challenge' }),
    {
      status: 'delivered',
      alreadyProcessed: false,
    },
  );
  assert.deepEqual(
    fcm.calls.map((call) => [call.idempotencyKey, call.topic.mapping]),
    [
      ['k-1:a-android', { channelId: 'social' }],
      ['k-1:b-ios', {}],
    ],
  );
  // A topic the iOS target does not map reaches only the Android endpoint.
  await service.deliver({ idempotencyKey: 'k-2', player: 'p-1', topic: 'android-only' });
  assert.deepEqual(
    fcm.calls.slice(2).map((call) => call.idempotencyKey),
    ['k-2:a-android'],
  );
}

// Android advertising (AR1): the service starts on a catalog that maps an
// advertising topic to android only when the deployment says the shell
// renders it, and then sends advertising under the Korean rules only to the
// Android installations that registered the renderer. iOS shows the opt-out
// category's action itself and never keeps the claim.
{
  const registry = createNotificationProviderRegistry([
    { entry: fcmEntry, delivery: fakeProvider('fcm') },
  ]);
  const androidAdvertising = {
    version: '2026-10-25',
    defaultLocale: 'ko',
    topics: [
      {
        id: 'events',
        purpose: 'advertising',
        channels: ['remote'],
        route: '/events',
        optOutRoute: '/settings/notifications',
        copy: { ko: { title: '이벤트', body: '이벤트가 시작됐어요.' } },
        targets: { android: { channelId: 'mpgd-advertising' } },
      },
    ],
  };
  assert.throws(
    () =>
      createNotificationServiceCatalog(androidAdvertising, {
        registry,
        deployment: { advertisingRules: 'none' },
      }),
    /maps to android only when the shell renders it/u,
  );
  assert.equal(
    createNotificationServiceCatalog(androidAdvertising, {
      registry,
      deployment: { advertisingRules: 'none', shellRendersAdvertising: true },
    }).topicsFor('android').length,
    1,
  );
}
{
  const fcm = fakeProvider('fcm');
  const registry = createNotificationProviderRegistry([{ entry: fcmEntry, delivery: fcm }]);
  const events: NotificationTopicDeclaration = {
    id: 'events',
    purpose: 'advertising',
    channels: ['remote'],
    route: '/events',
    optOutRoute: '/settings/notifications',
    copy: { ko: { title: '이벤트', body: '이벤트가 시작됐어요.' } },
  };
  const catalog: NotificationServiceCatalog = {
    defaultLocale: 'ko',
    topicsFor: (target) => [
      { ...events, mapping: target === 'android' ? { channelId: 'mpgd-advertising' } : {} },
      { ...serviceTopic, mapping: {} },
    ],
  };
  const store = createInMemoryNotificationStore();
  const service = createNotificationService({
    store,
    registry,
    catalog,
    deployment: {
      advertisingRules: 'kr',
      advertisingSender: { contact: '02-000-0000' },
      shellRendersAdvertising: true,
    },
    now: () => '2026-10-19T03:00:00Z',
  });
  for (const [installation, target, rendersAdvertising] of [
    ['a-old-shell', 'android', undefined],
    ['b-renderer', 'android', true],
    ['c-ios', 'ios', true],
    ['d-false', 'android', false],
  ] as const) {
    await service.registerEndpoint(session('p-1', installation), {
      target,
      registration: {
        provider: 'fcm',
        address: {
          kind: 'fcm-token',
          value: `tok-${installation}`,
          permission: 'granted',
          ...(rendersAdvertising === undefined ? {} : { rendersAdvertising }),
        },
      },
    });
  }
  // Only an Android registration keeps the claim.
  assert.deepEqual(
    (await store.listEndpoints({ player: 'p-1', provider: 'fcm' }))
      .map((endpoint) => [endpoint.installationId, endpoint.address.rendersAdvertising]),
    [
      ['a-old-shell', undefined],
      ['b-renderer', true],
      ['c-ios', undefined],
      ['d-false', undefined],
    ],
  );
  await service.recordConsent(session('p-1'), {
    kind: 'advertising',
    state: 'granted',
    source: 'player',
    textVersion: 'v1',
  });
  assert.deepEqual(
    await service.deliver({ idempotencyKey: 'ad-1', player: 'p-1', topic: 'events' }),
    { status: 'delivered', alreadyProcessed: false },
  );
  assert.deepEqual(
    fcm.calls.map((call) => [call.idempotencyKey, call.recipient]),
    [
      [
        'ad-1:b-renderer',
        {
          kind: 'device',
          installationId: 'b-renderer',
          address: { kind: 'fcm-token', value: 'tok-b-renderer', rendersAdvertising: true },
        },
      ],
      [
        'ad-1:c-ios',
        {
          kind: 'device',
          installationId: 'c-ios',
          address: { kind: 'fcm-token', value: 'tok-c-ios' },
        },
      ],
    ],
  );
  // The rendered content carries the label and the opt-out action for the shell.
  assert.deepEqual(fcm.calls[0]?.content.actions, [
    { id: 'advertising-opt-out', title: '수신거부', route: '/settings/notifications' },
  ]);
  // Other purposes reach every Android installation.
  await service.deliver({
    idempotencyKey: 'svc-1',
    player: 'p-1',
    topic: 'friend-challenge',
    templateData: { name: 'Mina' },
  });
  assert.deepEqual(
    fcm.calls.slice(2).map((call) => call.idempotencyKey),
    ['svc-1:a-old-shell', 'svc-1:b-renderer', 'svc-1:c-ios', 'svc-1:d-false'],
  );
  // With only an old shell, the send is suppressed as the gate's step 1 answers.
  const old = createNotificationService({
    store: createInMemoryNotificationStore(),
    registry: createNotificationProviderRegistry([
      { entry: fcmEntry, delivery: fakeProvider('fcm') },
    ]),
    catalog,
    deployment: {
      advertisingRules: 'kr',
      advertisingSender: { contact: '02-000-0000' },
      shellRendersAdvertising: true,
    },
    now: () => '2026-10-19T03:00:00Z',
  });
  await old.registerEndpoint(session('p-2', 'a-old-shell'), {
    target: 'android',
    registration: {
      provider: 'fcm',
      address: { kind: 'fcm-token', value: 'tok-old', permission: 'granted' },
    },
  });
  await old.recordConsent(session('p-2', 'a-old-shell'), {
    kind: 'advertising',
    state: 'granted',
    source: 'player',
    textVersion: 'v1',
  });
  assert.deepEqual(await old.deliver({ idempotencyKey: 'ad-2', player: 'p-2', topic: 'events' }), {
    status: 'suppressed',
    reason: 'purpose-unsupported',
  });
}

// A provider that serves android alone takes a registration without a
// target; the endpoint is still an Android one for the advertising rule.
{
  const fcm = fakeProvider('fcm');
  const events: NotificationTopicDeclaration = {
    id: 'events',
    purpose: 'advertising',
    channels: ['remote'],
    route: '/events',
    optOutRoute: '/settings/notifications',
    copy: { ko: { title: '이벤트', body: '이벤트가 시작됐어요.' } },
    mapping: {},
  };
  const store = createInMemoryNotificationStore();
  const service = createNotificationService({
    store,
    registry: createNotificationProviderRegistry([
      { entry: fcmEntry, delivery: fcm, targets: ['android'] },
    ]),
    catalog: vectorCatalog([events]),
    deployment: {
      advertisingRules: 'kr',
      advertisingSender: { contact: '02-000-0000' },
      shellRendersAdvertising: true,
    },
    now: () => '2026-10-19T03:00:00Z',
  });
  for (const [installation, rendersAdvertising] of [
    ['old', false],
    ['renderer', true],
  ] as const) {
    await service.registerEndpoint(session('p-1', installation), {
      registration: {
        provider: 'fcm',
        address: {
          kind: 'fcm-token',
          value: `tok-${installation}`,
          permission: 'granted',
          rendersAdvertising,
        },
      },
    });
  }
  await service.recordConsent(session('p-1'), {
    kind: 'advertising',
    state: 'granted',
    source: 'player',
    textVersion: 'v1',
  });
  await service.deliver({ idempotencyKey: 'ad-1', player: 'p-1', topic: 'events' });
  assert.deepEqual(
    fcm.calls.map((call) => call.idempotencyKey),
    ['ad-1:renderer'],
  );
  // On a provider that serves ios alone the claim is dropped and every
  // endpoint shows the category's action itself.
  const iosStore = createInMemoryNotificationStore();
  const ios = createNotificationService({
    store: iosStore,
    registry: createNotificationProviderRegistry([
      { entry: fcmEntry, delivery: fakeProvider('fcm'), targets: ['ios'] },
    ]),
    catalog: vectorCatalog([events]),
    deployment: { advertisingRules: 'kr', advertisingSender: { contact: '02-000-0000' } },
    now: () => '2026-10-19T03:00:00Z',
  });
  await ios.registerEndpoint(session('p-1', 'phone'), {
    registration: {
      provider: 'fcm',
      address: {
        kind: 'fcm-token',
        value: 'tok-phone',
        permission: 'granted',
        rendersAdvertising: true,
      },
    },
  });
  assert.deepEqual(
    (await iosStore.getEndpoint({ provider: 'fcm', installationId: 'phone' }))?.address,
    { kind: 'fcm-token', value: 'tok-phone' },
  );
  await ios.recordConsent(session('p-1', 'phone'), {
    kind: 'advertising',
    state: 'granted',
    source: 'player',
    textVersion: 'v1',
  });
  assert.deepEqual(
    await ios.deliver({ idempotencyKey: 'ad-ios', player: 'p-1', topic: 'events' }),
    { status: 'delivered', alreadyProcessed: false },
  );
  // A stored target the provider no longer serves reads as `topicFor` reads
  // it: an Android endpoint kept from before reads the ios mapping on an
  // ios-only provider and delivers, and on a provider that still serves
  // android among others its missing claim keeps advertising away.
  const staleStore = createInMemoryNotificationStore();
  await staleStore.putEndpoint({
    provider: 'fcm',
    installationId: 'old-android',
    player: 'p-1',
    address: { kind: 'fcm-token', value: 'tok-old-android' },
    permission: 'granted',
    target: 'android',
    sessionId: 's-old',
    lastRegisteredAt: '2026-10-19T03:00:00Z',
  });
  // And one whose stored target (`ios`) the provider no longer serves.
  await staleStore.putEndpoint({
    provider: 'fcm',
    installationId: 'old-ios',
    player: 'p-2',
    address: { kind: 'fcm-token', value: 'tok-old-ios' },
    permission: 'granted',
    target: 'ios',
    sessionId: 's-old-ios',
    lastRegisteredAt: '2026-10-19T03:00:00Z',
  });
  for (const [targets, expected] of [
    [['ios'], 'delivered'],
    [['web', 'android'], 'suppressed'],
  ] as const) {
    const stale = createNotificationService({
      store: staleStore,
      registry: createNotificationProviderRegistry([
        { entry: fcmEntry, delivery: fakeProvider('fcm'), targets },
      ]),
      catalog: vectorCatalog([events]),
      deployment: {
        advertisingRules: 'kr',
        advertisingSender: { contact: '02-000-0000' },
        shellRendersAdvertising: true,
      },
      now: () => '2026-10-19T03:00:00Z',
    });
    await stale.recordConsent(session('p-1', 'old-android'), {
      kind: 'advertising',
      state: 'granted',
      source: 'player',
      textVersion: 'v1',
    });
    const outcome = await stale.deliver({
      idempotencyKey: `ad-stale-${targets.join('-')}`,
      player: 'p-1',
      topic: 'events',
    });
    assert.equal(outcome.status, expected, targets.join(','));
    if (targets.length === 2) {
      // The stale `ios` endpoint may read the android mapping here, so its
      // missing claim keeps advertising away.
      await stale.recordConsent(session('p-2', 'old-ios'), {
        kind: 'advertising',
        state: 'granted',
        source: 'player',
        textVersion: 'v1',
      });
      assert.deepEqual(
        await stale.deliver({ idempotencyKey: 'ad-stale-old-ios', player: 'p-2', topic: 'events' }),
        { status: 'suppressed', reason: 'purpose-unsupported' },
      );
    }
  }
}

// Queue dispatch: the gate runs when the job runs; a lost job is replayed after the lease.
{
  const time = clock('2026-10-19T03:00:00Z');
  const fcm = fakeProvider('fcm');
  const jobs: NotificationDispatchJob[] = [];
  const errors: string[] = [];
  let refuse = false;
  const store = createInMemoryNotificationStore();
  const service = createNotificationService({
    store,
    registry: createNotificationProviderRegistry([
      { entry: fcmEntry, delivery: fcm, targets: ['vector'] },
    ]),
    catalog: vectorCatalog([serviceTopic]),
    now: time.now,
    queue: {
      async enqueue(batch) {
        if (refuse) {
          throw new Error('queue down');
        }
        jobs.push(...batch);
      },
    },
    onError: (_error, context) => {
      errors.push(context.operation);
    },
  });
  for (const installation of ['i-1', 'i-2']) {
    await service.registerEndpoint(session('p-1', installation), {
      registration: {
        provider: 'fcm',
        address: { kind: 'fcm-token', value: `tok-${installation}`, permission: 'granted' },
      },
    });
  }
  const send = {
    idempotencyKey: 'q-1',
    player: 'p-1',
    topic: 'friend-challenge',
    templateData: { name: 'Mina' },
  };
  assert.deepEqual(await service.deliver(send), { status: 'in-flight' });
  assert.equal(fcm.calls.length, 0);
  assert.deepEqual(
    jobs.map((job) => job.rowKey),
    ['q-1:i-1', 'q-1:i-2'],
  );
  // The second endpoint unbinds before its job runs: the gate, run at the call, finds no endpoint.
  await service.unregisterEndpoint(session('p-1', 'i-2'), { provider: 'fcm' });
  for (const job of jobs) {
    await service.dispatch(job);
  }
  // A duplicate queue delivery of a finished job does nothing.
  await service.dispatch(jobs[0] as NotificationDispatchJob);
  assert.deepEqual(
    fcm.calls.map((call) => call.idempotencyKey),
    ['q-1:i-1'],
  );
  assert.equal(fcm.calls[0]?.content.body, 'Mina님이 도전했어요.');
  assert.deepEqual(await service.deliver(send), { status: 'delivered', alreadyProcessed: true });
  // A queue that refuses keeps the rows; once the lease ends, dispatchDue takes them for the queue again.
  refuse = true;
  assert.deepEqual(await service.deliver({ ...send, idempotencyKey: 'q-2' }), {
    status: 'in-flight',
  });
  assert.deepEqual(errors, ['queue.enqueue']);
  assert.deepEqual((await service.dispatchDue()).results, []);
  time.advance(301);
  refuse = false;
  const due = await service.dispatchDue();
  assert.deepEqual(due, {
    results: [{ sendKey: 'q-2', outcome: { status: 'in-flight' } }],
    failed: 0,
  });
  assert.equal(fcm.calls.length, 1, 'with a queue bound, due rows are not sent inline');
  assert.deepEqual(jobs.at(-1), { sendKey: 'q-2', provider: 'fcm', rowKey: 'q-2:i-1' });
  await service.dispatch(jobs.at(-1) as NotificationDispatchJob);
  assert.deepEqual(await service.deliver({ ...send, idempotencyKey: 'q-2' }), {
    status: 'delivered',
    alreadyProcessed: true,
  });
  // Retrying with another request under the key is a conflict.
  await expectCode(
    service.deliver({ ...send, templateData: { name: 'Jun' } }),
    'NOTIFICATIONS_IDEMPOTENCY_CONFLICT',
  );
}

// Send inputs: bounds, unknown fields, reserved prefixes and topics, and caller errors.
{
  const fcm = fakeProvider('fcm');
  const store = createInMemoryNotificationStore();
  const service = createNotificationService({
    store,
    registry: createNotificationProviderRegistry([{ entry: fcmEntry, delivery: fcm, targets: ['vector'] }]),
    catalog: {
      defaultLocale: 'ko',
      notices: {
        topic: 'consent-notice',
        copy: {
          ko: Object.fromEntries([
            'consent-result.advertising.granted',
            'consent-result.advertising.withdrawn',
            'consent-result.night.granted',
            'consent-result.night.withdrawn',
            'reconfirmation.advertising',
            'reconfirmation.night',
          ].map((variant) => [variant, { title: `[게임] ${variant}`, body: '{{consentDate}} 처리' }])) as never,
        },
      },
      topicsFor: () => [serviceTopic, { id: 'consent-notice', purpose: 'service', channels: ['remote'], route: '/' }],
    },
    now: () => '2026-10-19T03:00:00Z',
  });
  await service.registerEndpoint(session('p-1'), {
    registration: {
      provider: 'fcm',
      address: { kind: 'fcm-token', value: 'tok', permission: 'granted' },
    },
  });
  for (const bad of [
    null,
    { idempotencyKey: '', player: 'p-1', topic: 'friend-challenge' },
    { idempotencyKey: 'reminder:x', player: 'p-1', topic: 'friend-challenge' },
    { idempotencyKey: 'notice:x', player: 'p-1', topic: 'friend-challenge' },
    { idempotencyKey: 'k', player: 'p-1', topic: 'friend-challenge', extra: true },
    { idempotencyKey: 'k', player: 'p-1', topic: 'friend-challenge', data: { n: 1 } },
    { idempotencyKey: 'k', player: 'p-1', topic: 'friend-challenge', data: { route: '/x' } },
    { idempotencyKey: 'k', player: 'p-1', topic: 'friend-challenge', data: { topic: 'x' } },
    { idempotencyKey: 'k', player: '', topic: 'friend-challenge' },
    { idempotencyKey: 'k', player: 'p-1', topic: 'consent-notice' },
  ]) {
    await expectCode(service.deliver(bad), 'NOTIFICATIONS_INVALID_INPUT', JSON.stringify(bad));
  }
  // Missing template data is a caller error, and the key stays free for a corrected send.
  await expectCode(
    service.deliver({ idempotencyKey: 'k', player: 'p-1', topic: 'friend-challenge' }),
    'NOTIFICATIONS_INVALID_INPUT',
  );
  assert.deepEqual(store.inspect().sends, []);
  assert.deepEqual(
    await service.deliver({ idempotencyKey: 'k', player: 'p-1', topic: 'friend-challenge', templateData: { name: 'A' } }),
    { status: 'delivered', alreadyProcessed: false },
  );
  assert.throws(
    () =>
      createNotificationService({
        store,
        registry: createNotificationProviderRegistry([]),
        catalog: {
          defaultLocale: 'ko',
          notices: { topic: 'consent-notice', copy: {} },
          topicsFor: () => [],
        },
      }),
    /notices block/u,
  );
}

// Consent records: dated by the backend, at least 1 ms apart, never from a provider.
{
  const store = createInMemoryNotificationStore();
  const service = createNotificationService({
    store,
    registry: createNotificationProviderRegistry([]),
    catalog: vectorCatalog([]),
    now: () => '2026-10-19T03:00:00Z',
  });
  const first = await service.recordConsent(session('p-1'), {
    kind: 'advertising',
    state: 'granted',
    source: 'player',
    textVersion: 'v1',
    at: '1999-01-01T00:00:00Z',
  });
  const second = await service.recordConsent(session('p-1'), {
    kind: 'night',
    state: 'granted',
    source: 'player',
    textVersion: 'v1',
  });
  assert.equal(first.at, '2026-10-19T03:00:00Z');
  assert.equal(second.at, '2026-10-19T03:00:00.001Z');
  for (const bad of [
    { kind: 'host-agreement', topic: 't', state: 'denied', source: 'provider' },
    { kind: 'advertising', state: 'granted', source: 'player' },
    { kind: 'topic-preference', topic: 't', state: 'blocked', source: 'player' },
    'granted',
  ]) {
    await expectCode(
      service.recordConsent(session('p-1'), bad),
      'NOTIFICATIONS_INVALID_INPUT',
      JSON.stringify(bad),
    );
  }
  assert.equal((await service.listConsent(session('p-1'))).length, 2);
  assert.deepEqual(await service.listConsent(session('p-2')), []);
  // Without the Korean rules no notice is listed or recorded.
  assert.deepEqual(await service.listNotices(session('p-1')), []);
}

// Consent writes are bounded: an identical repeat is not written, and a player has a daily cap.
{
  const time = clock('2026-10-19T03:00:00Z');
  const store = createInMemoryNotificationStore();
  const service = createNotificationService({
    store,
    registry: createNotificationProviderRegistry([]),
    catalog: vectorCatalog([]),
    now: time.now,
  });
  const report = (state: string, extra: Readonly<Record<string, unknown>> = {}) =>
    service.recordConsent(session('p-1'), {
      kind: 'host-agreement',
      topic: 't',
      state,
      source: 'client-report',
      ...extra,
    });
  const first = await report('granted', { evidence: { schema: 'e.v1', payload: { value: 1 } } });
  time.advance(60);
  // Same kind, topic, state, and source: the stored record answers, unwritten.
  assert.deepEqual(
    await report('granted', { evidence: { schema: 'e.v1', payload: { value: 2 } } }),
    first,
  );
  assert.equal((await service.listConsent(session('p-1'))).length, 1);
  // A different topic, kind, or state is written.
  await service.recordConsent(session('p-1'), {
    kind: 'host-agreement',
    topic: 'u',
    state: 'granted',
    source: 'client-report',
  });
  await report('denied');
  await report('granted');
  // Only the latest record is compared: granted again after the denial was written above.
  assert.equal((await service.listConsent(session('p-1'))).length, 4);
  // The topic-less permission kind repeats on its own, apart from topic kinds.
  const permission = () =>
    service.recordConsent(session('p-1'), {
      kind: 'delivery-permission',
      state: 'granted',
      source: 'client-report',
    });
  await permission();
  await permission();
  assert.equal((await service.listConsent(session('p-1'))).length, 5);
  // Advertising and night records are always written: a second refusal or a renewed consent owes a notice.
  for (const state of ['withdrawn', 'withdrawn', 'granted', 'granted']) {
    await service.recordConsent(session('p-1'), {
      kind: 'advertising',
      state,
      source: 'player',
      textVersion: 'v1',
    });
  }
  assert.equal((await service.listConsent(session('p-1'))).length, 9);

  // The cap counts client records over a rolling day; provider records do not count.
  const capped = createInMemoryNotificationStore();
  const capService = createNotificationService({
    store: capped,
    registry: createNotificationProviderRegistry([]),
    catalog: vectorCatalog([]),
    now: time.now,
  });
  await capped.appendConsent({
    player: 'p-1',
    record: { kind: 'host-agreement', topic: 'x', state: 'denied', source: 'provider' },
    at: time.now(),
  });
  time.advance(1);
  const firstWrite = time.now();
  for (let index = 0; index < maxClientNotificationConsentRecordsPerDay; index += 1) {
    await capService.recordConsent(session('p-1'), {
      kind: 'topic-preference',
      topic: 't',
      state: index % 2 === 0 ? 'granted' : 'withdrawn',
      source: 'player',
    });
    time.advance(60);
  }
  const refused = await capService
    .recordConsent(session('p-1'), { kind: 'night', state: 'granted', source: 'player', textVersion: 'v1' })
    .then(() => undefined, (error: unknown) => error);
  assert.ok(refused instanceof NotificationConsentRateLimitError);
  assert.equal(refused.code, 'NOTIFICATIONS_TEMPORARILY_UNAVAILABLE');
  assert.equal(refused.retryable, true);
  // The first write leaves the window a day after it was made.
  const expected = Math.ceil((Date.parse(firstWrite) + 86_400_000 - Date.parse(time.now())) / 1000);
  assert.equal(refused.retryAfterSeconds, expected);
  // An identical repeat still answers while capped, since it writes nothing.
  assert.equal(
    (await capService.recordConsent(session('p-1'), { kind: 'topic-preference', topic: 't', state: 'withdrawn', source: 'player' })).state,
    'withdrawn',
  );
  // Another player is not capped, and the player is again once the first write leaves the window.
  await capService.recordConsent(session('p-2'), {
    kind: 'night',
    state: 'granted',
    source: 'player',
    textVersion: 'v1',
  });
  time.advance(expected);
  await capService.recordConsent(session('p-1'), {
    kind: 'night',
    state: 'granted',
    source: 'player',
    textVersion: 'v1',
  });
  // The write also compacts: the first preference, now a day old and superseded, is deleted.
  assert.equal(
    (await capService.listConsent(session('p-1'))).length,
    maxClientNotificationConsentRecordsPerDay + 1,
  );
}

// Under the Korean rules every advertising or night record owes its notice, repeats included.
{
  const time = clock('2026-10-19T03:00:00Z');
  const service = createNotificationService({
    store: createInMemoryNotificationStore(),
    registry: createNotificationProviderRegistry([]),
    catalog: vectorCatalog([]),
    deployment: { advertisingRules: 'kr', advertisingSender: { contact: '02-000-0000' } },
    now: time.now,
  });
  for (const [kind, state] of [
    ['advertising', 'withdrawn'],
    ['advertising', 'withdrawn'],
    ['night', 'granted'],
    ['night', 'granted'],
  ]) {
    await service.recordConsent(session('p-1'), {
      kind,
      state,
      source: 'player',
      textVersion: 'v1',
    });
    time.advance(60);
  }
  assert.deepEqual(
    (await service.listNotices(session('p-1'))).map((notice) => notice.variant),
    [
      'consent-result.advertising.refused',
      'consent-result.advertising.refused',
      'consent-result.night.granted',
      'consent-result.night.granted',
    ],
  );
  // Those always-written repeats count toward the daily cap.
  for (let index = 4; index < maxClientNotificationConsentRecordsPerDay; index += 1) {
    await service.recordConsent(session('p-1'), {
      kind: 'night',
      state: 'granted',
      source: 'player',
      textVersion: 'v1',
    });
  }
  await assert.rejects(
    service.recordConsent(session('p-1'), {
      kind: 'night',
      state: 'granted',
      source: 'player',
      textVersion: 'v1',
    }),
    NotificationConsentRateLimitError,
  );
}

// Notices under the Korean rules: recorded only while listed, and named to the millisecond.
{
  const time = clock('2026-10-19T03:00:00Z');
  const store = createInMemoryNotificationStore();
  const service = createNotificationService({
    store,
    registry: createNotificationProviderRegistry([]),
    catalog: vectorCatalog([]),
    deployment: { advertisingRules: 'kr', advertisingSender: { contact: '02-000-0000' } },
    now: time.now,
  });
  const consent = await service.recordConsent(session('p-1'), {
    kind: 'advertising',
    state: 'granted',
    source: 'player',
    textVersion: 'v1',
  });
  const [notice] = await service.listNotices(session('p-1'));
  assert.deepEqual(notice, {
    kind: 'consent-result',
    record: { kind: 'advertising', state: 'granted', at: consent.at, textVersion: 'v1' },
    dueBy: '2026-11-02',
    variant: 'consent-result.advertising.granted',
  });
  await expectCode(
    service.recordNoticeShown(session('p-1'), { kind: 'consent-result' }),
    'NOTIFICATIONS_INVALID_INPUT',
  );
  // A name that names another instant records nothing.
  await service.recordNoticeShown(session('p-1'), {
    kind: 'consent-result',
    record: { kind: 'advertising', at: '2026-10-19T03:00:01Z' },
    dueBy: '2026-11-02',
  });
  assert.equal((await service.listNotices(session('p-1'))).length, 1);
  // Another spelling of the same instant matches.
  await service.recordNoticeShown(session('p-1'), {
    kind: 'consent-result',
    record: { kind: 'advertising', at: '2026-10-19T12:00:00+09:00' },
    dueBy: '2026-11-02',
  });
  await service.recordNoticeShown(session('p-1'), notice);
  assert.deepEqual(await service.listNotices(session('p-1')), []);
  assert.equal(store.inspect().noticesGiven.length, 1);
  assert.equal(store.inspect().noticesGiven[0]?.channel, 'in-game');
}

// Endpoints: bound to the session, unbound at its end or expiry, stale after 60 days, purged later.
{
  const time = clock('2026-10-19T03:00:00Z');
  const fcm = fakeProvider('fcm');
  const store = createInMemoryNotificationStore();
  const service = createNotificationService({
    store,
    registry: createNotificationProviderRegistry([
      {
        entry: fcmEntry,
        delivery: fcm,
        targets: ['vector'],
        addressKinds: ['fcm-token'],
      },
    ]),
    catalog: vectorCatalog([{ ...serviceTopic, copy: { ko: { title: 'T', body: 'B' } } }]),
    now: time.now,
  });
  const register = (current: NotificationSession, value: string, kind = 'fcm-token') =>
    service.registerEndpoint(current, {
      registration: { provider: 'fcm', address: { kind, value, permission: 'granted' } },
    });
  // A Firebase installation id is reserved, and the refusal says so.
  await assert.rejects(register(session('p-1'), 'fid', 'fcm-installation'), {
    code: 'NOTIFICATIONS_INVALID_INPUT',
    message: /cannot send to fcm-installation addresses\. Firebase installation ids \(fcm-installation\) are reserved and refused until FCM can send to them/u,
  });
  await expectCode(
    service.registerEndpoint(session('p-1'), {
      registration: { provider: 'nope', address: { kind: 'platform-user' } },
    }),
    'NOTIFICATIONS_INVALID_INPUT',
  );
  await expectCode(
    service.registerEndpoint(session('p-1'), {
      registration: { provider: 'fcm', address: { kind: 'platform-user' } },
    }),
    'NOTIFICATIONS_INVALID_INPUT',
  );
  await assert.rejects(
    service.listConsent({ player: '', sessionId: 's', installationId: 'i' }),
    TypeError,
  );
  await register(
    { ...session('p-1', 'i-1', 'sess-a'), expiresAt: '2026-10-20T03:00:00Z' },
    'tok-a',
  );
  await register(session('p-1', 'i-2', 'sess-b'), 'tok-b');
  const deliver = (key: string) => service.deliver({
    idempotencyKey: key,
    player: 'p-1',
    topic: 'friend-challenge',
  });
  await deliver('e-1');
  assert.deepEqual(
    fcm.calls.map((call) => call.idempotencyKey),
    ['e-1:i-1', 'e-1:i-2'],
  );
  // The first session expires: its endpoint counts as unbound.
  time.advance(86_400);
  await deliver('e-2');
  assert.deepEqual(
    fcm.calls.slice(2).map((call) => call.idempotencyKey),
    ['e-2:i-2'],
  );
  // The second session ends: nothing is left.
  await service.endSession({ sessionId: 'sess-b' });
  assert.deepEqual(await deliver('e-3'), { status: 'unavailable', reason: 'no-endpoint' });
  // A new registration that is never refreshed goes stale after 60 days.
  await register(session('p-1', 'i-3', 'sess-c'), 'tok-c');
  time.advance(60 * 86_400);
  assert.deepEqual(await deliver('e-4'), { status: 'unavailable', reason: 'no-endpoint' });
  // The expired session's endpoint goes now, and both delivered keys are past their 30 days.
  assert.deepEqual(await service.purge(), { sends: 2, history: 2, endpoints: 1 });
  // The stale endpoint goes 30 days after it went stale.
  time.advance(30 * 86_400 + 1);
  assert.deepEqual(await service.purge(), { sends: 0, history: 0, endpoints: 1 });
  assert.deepEqual(store.inspect().endpoints, []);
}

// A session's later end, reported on any authenticated call, keeps its endpoints bound.
{
  const time = clock('2026-10-19T03:00:00Z');
  const fcm = fakeProvider('fcm');
  const store = createInMemoryNotificationStore();
  const errors: string[] = [];
  const service = createNotificationService({
    store,
    registry: createNotificationProviderRegistry([
      { entry: fcmEntry, delivery: fcm, targets: ['vector'], addressKinds: ['fcm-token'] },
    ]),
    catalog: vectorCatalog([{ ...serviceTopic, copy: { ko: { title: 'T', body: 'B' } } }]),
    now: time.now,
    onError: (_error, context) => errors.push(context.operation),
  });
  const ending = (expiresAt?: string): NotificationSession => ({
    ...session('p-1', 'i-1', 'sess-a'),
    ...(expiresAt === undefined ? {} : { expiresAt }),
  });
  const storedEnd = () => store.inspect().endpoints.map((endpoint) => endpoint.sessionExpiresAt);
  await service.registerEndpoint(ending('2026-10-20T03:00:00Z'), {
    registration: {
      provider: 'fcm',
      address: { kind: 'fcm-token', value: 'tok-a', permission: 'granted' },
    },
  });
  // Each authenticated call moves the end later, never earlier.
  await service.listConsent(ending('2026-10-21T03:00:00Z'));
  assert.deepEqual(storedEnd(), ['2026-10-21T03:00:00Z']);
  await service.listNotices(ending('2026-10-20T12:00:00Z'));
  assert.deepEqual(storedEnd(), ['2026-10-21T03:00:00Z']);
  await service.recordConsent(ending('2026-10-22T03:00:00+09:00'), {
    kind: 'topic-preference',
    topic: 'friend-challenge',
    state: 'granted',
    source: 'player',
  });
  assert.deepEqual(storedEnd(), ['2026-10-21T18:00:00Z']);
  // Another session of the player's does not move this one.
  await service.listConsent({
    ...session('p-1', 'i-2', 'sess-b'),
    expiresAt: '2027-01-01T00:00:00Z',
  });
  assert.deepEqual(storedEnd(), ['2026-10-21T18:00:00Z']);
  // Past the first end, the refreshed endpoint still receives, and purge keeps it.
  time.advance(2 * 86_400);
  assert.equal((await service.purge()).endpoints, 0);
  await service.deliver({ idempotencyKey: 'x-1', player: 'p-1', topic: 'friend-challenge' });
  assert.deepEqual(
    fcm.calls.map((call) => call.idempotencyKey),
    ['x-1:i-1'],
  );
  // A session that no longer ends on its own clears the end.
  await service.recordNoticeShown(ending(), {
    kind: 'consent-result',
    record: { kind: 'advertising', at: '2026-10-19T03:00:00Z' },
    dueBy: '2026-11-02',
  });
  assert.deepEqual(storedEnd(), [undefined]);
  // Clearing is one-way: a later reported end does not bring one back.
  await service.unregisterEndpoint(ending('2026-10-25T03:00:00Z'), { provider: 'other' });
  assert.deepEqual(storedEnd(), [undefined]);
  // A store that cannot extend is reported and never fails the call.
  const failing: NotificationStore = {
    ...store,
    extendSessionEndpoints: async () => {
      throw new Error('store is down');
    },
  };
  const degraded = createNotificationService({
    store: failing,
    registry: createNotificationProviderRegistry([]),
    catalog: vectorCatalog([]),
    now: time.now,
    onError: (_error, context) => errors.push(context.operation),
  });
  assert.equal((await degraded.listConsent(ending('2026-10-30T03:00:00Z'))).length, 1);
  assert.deepEqual(errors, ['endpoints.extend']);
}

// Several providers, provider failures, and the direct caller's replay after the lease.
{
  const time = clock('2026-10-19T03:00:00Z');
  const fcm = fakeProvider('fcm', [{ status: 'accepted' }]);
  const platform = fakeProvider('platform');
  let throwNext = false;
  const flaky: NotificationRemoteDeliveryProvider = {
    id: 'platform',
    async send(request) {
      if (throwNext) {
        throwNext = false;
        throw new Error('socket hang up');
      }
      return platform.send(request);
    },
  };
  const store = createInMemoryNotificationStore();
  const errors: string[] = [];
  const service = createNotificationService({
    store,
    registry: createNotificationProviderRegistry([
      { entry: fcmEntry, delivery: fcm, targets: ['android'] },
      { entry: platformEntry, delivery: flaky, targets: ['web'] },
    ]),
    catalog: vectorCatalog([{ ...serviceTopic, copy: { ko: { title: 'T', body: 'B' } } }]),
    resolvePlatformRecipient: ({ player }) => (player === 'p-1' ? 'platform-user-1' : undefined),
    now: time.now,
    onError: (_error, context) => {
      errors.push(context.operation);
    },
  });
  await service.recordConsent(session('p-1'), {
    kind: 'delivery-permission',
    state: 'granted',
    source: 'client-report',
  });
  await service.registerEndpoint(session('p-1'), {
    registration: {
      provider: 'fcm',
      address: { kind: 'fcm-token', value: 'tok', permission: 'granted' },
    },
  });
  await service.registerEndpoint(session('p-1'), {
    registration: { provider: 'platform', address: { kind: 'platform-user' }, locale: 'en-US' },
  });
  // Without a provider, every provider the player has a recipient on.
  await service.deliver({ idempotencyKey: 'm-1', player: 'p-1', topic: 'friend-challenge' });
  assert.equal(fcm.calls.length, 1);
  assert.deepEqual(
    platform.calls.map((call) => [call.idempotencyKey, call.recipient, call.locale]),
    [['m-1', { kind: 'platform-user', id: 'platform-user-1' }, 'en-US']],
  );
  // A provider that throws is ambiguous: the claim is kept until the lease ends.
  throwNext = true;
  const only = {
    idempotencyKey: 'm-2',
    player: 'p-1',
    topic: 'friend-challenge',
    provider: 'platform',
  };
  assert.deepEqual(await service.deliver(only), { status: 'in-flight' });
  assert.deepEqual(errors, ['provider.send']);
  // The first replay waits the claim lease (300 s), not more.
  time.advance(299);
  assert.deepEqual(await service.deliver(only), { status: 'in-flight' });
  time.advance(1);
  assert.deepEqual(await service.deliver(only), { status: 'delivered', alreadyProcessed: false });
  assert.deepEqual(
    platform.calls.map((call) => call.idempotencyKey),
    ['m-1', 'm-2'],
  );
  // An unknown provider has no recipient.
  assert.deepEqual(await service.deliver({ ...only, idempotencyKey: 'm-3', provider: 'nope' }), {
    status: 'unavailable',
    reason: 'no-endpoint',
  });
  // An unscoped send that FCM delivered while the platform answer was ambiguous: the
  // platform row stays due though the send counts as delivered, so the due replay (not
  // only a caller's retry, tested below) sends it once its lease ends.
  throwNext = true;
  const both = { idempotencyKey: 'm-4', player: 'p-1', topic: 'friend-challenge' };
  assert.deepEqual(await service.deliver(both), { status: 'delivered', alreadyProcessed: false });
  const pending = store.inspect().sends.find((send) => send.key === 'm-4');
  assert.deepEqual(
    pending?.rows.map((row) => [row.provider, row.state.status]),
    [
      ['fcm', 'delivered'],
      ['platform', 'in-flight'],
    ],
  );
  assert.equal(notificationSendDueAt(pending as NotificationStoredSend), '2026-10-19T03:10:00Z');
  time.advance(300);
  await service.dispatchDue();
  assert.deepEqual(
    platform.calls.map((call) => call.idempotencyKey),
    ['m-1', 'm-2', 'm-4'],
  );
  assert.deepEqual(
    store.inspect().sends.find((send) => send.key === 'm-4')?.rows.map((row) => row.state.status),
    ['delivered', 'delivered'],
  );
}

// Rate limits: the first deferral waits retryAfterSeconds, later ones back off with jitter, and 24 hours ends it.
{
  const time = clock('2026-10-19T03:00:00Z');
  const answers: NotificationRemoteDeliveryAnswer[] = Array.from({ length: 40 }, () => ({
    status: 'rate-limited',
    retryAfterSeconds: 3600,
  }));
  const platform = fakeProvider('platform', answers);
  const store = createInMemoryNotificationStore();
  const service = createNotificationService({
    store,
    registry: createNotificationProviderRegistry([
      { entry: platformEntry, delivery: platform, targets: ['web'] },
    ]),
    catalog: vectorCatalog([{ ...serviceTopic, copy: { ko: { title: 'T', body: 'B' } } }]),
    resolvePlatformRecipient: () => 'u-1',
    now: time.now,
    random: () => 0.5,
  });
  await service.recordConsent(session('p-1'), {
    kind: 'delivery-permission',
    state: 'granted',
    source: 'client-report',
  });
  const first = await service.deliver({
    idempotencyKey: 'r-1',
    player: 'p-1',
    topic: 'friend-challenge',
  });
  assert.deepEqual(first, {
    status: 'deferred',
    reason: 'provider-rate-limited',
    until: '2026-10-19T04:00:00Z',
  });
  time.advance(3600);
  const [second] = (await service.dispatchDue()).results;
  // 3600 s doubled, with 12.5% jitter.
  assert.deepEqual(second?.outcome, {
    status: 'deferred',
    reason: 'provider-rate-limited',
    until: new Date(Date.parse('2026-10-19T04:00:00Z') + 7200 * 1.125 * 1000).toISOString().replace(
      '.000Z',
      'Z',
    ),
  });
  let last: NotificationDeliveryOutcome | undefined = second?.outcome;
  for (let round = 0; round < 10 && last?.status === 'deferred'; round += 1) {
    time.advance(86_400);
    last = (await service.dispatchDue()).results[0]?.outcome;
  }
  assert.deepEqual(last, { status: 'unavailable', reason: 'provider-rate-limited' });
  assert.deepEqual(store.inspect().sends, []);
}

// The ledger under contention, and providers that break the contract.
{
  const time = clock('2026-10-19T03:00:00Z');
  const inner = createInMemoryNotificationStore();
  let conflicts = 0;
  const contended: NotificationStore = {
    ...inner,
    async updateSend(write) {
      // Another row's worker wins the race for a send that already has rows.
      const held = await inner.getSend(write.key);
      if (conflicts > 0 && (held?.send.rows.length ?? 0) > 0) {
        conflicts -= 1;
        return false;
      }
      return inner.updateSend(write);
    },
  };
  const answers: NotificationRemoteDeliveryAnswer[] = [];
  const fcm = fakeProvider('fcm', answers);
  const reports: string[] = [];
  const service = createNotificationService({
    onError: (_error, context) => {
      reports.push(`${context.operation}:${context.provider ?? ''}:${context.rowKey ?? ''}`);
    },
    store: contended,
    registry: createNotificationProviderRegistry([
      { entry: fcmEntry, delivery: fcm, targets: ['vector'] },
    ]),
    catalog: vectorCatalog([{ ...serviceTopic, copy: { ko: { title: 'T', body: 'B' } } }]),
    now: time.now,
  });
  await service.registerEndpoint(session('p-1'), {
    registration: {
      provider: 'fcm',
      address: { kind: 'fcm-token', value: 'tok', permission: 'granted' },
    },
  });
  // A few lost compare-and-sets are retried.
  conflicts = 3;
  assert.deepEqual(
    await service.deliver({ idempotencyKey: 'c-1', player: 'p-1', topic: 'friend-challenge' }),
    {
      status: 'delivered',
      alreadyProcessed: false,
    },
  );
  // A row whose claim never lands is not sent: the caller is told to retry,
  // and the stored row runs once its lease ends.
  conflicts = 1000;
  await expectCode(
    service.deliver({ idempotencyKey: 'c-2', player: 'p-1', topic: 'friend-challenge' }),
    'NOTIFICATIONS_TEMPORARILY_UNAVAILABLE',
  );
  conflicts = 0;
  assert.equal(fcm.calls.length, 1);
  time.advance(300);
  assert.deepEqual((await service.dispatchDue()).results, [
    { sendKey: 'c-2', outcome: { status: 'delivered', alreadyProcessed: false } },
  ]);
  assert.equal(fcm.calls.length, 2);
  // An answer outside the five kinds counts as ambiguous: the claim is kept.
  answers.push({ status: 'sent' } as unknown as NotificationRemoteDeliveryAnswer);
  assert.deepEqual(
    await service.deliver({ idempotencyKey: 'c-3', player: 'p-1', topic: 'friend-challenge' }),
    {
      status: 'in-flight',
    },
  );
  // An ambiguous device row is replayed after each lease, for a day, and then left in flight.
  let replays = 0;
  for (let hour = 0; hour < 26; hour += 1) {
    answers.push(...Array.from({ length: 12 }, () => ({ status: 'ambiguous' }) as const));
    for (let lease = 0; lease < 12; lease += 1) {
      time.advance(300);
      replays += (await service.dispatchDue()).results.length;
    }
    answers.length = 0;
  }
  // Leases double from five minutes (the claim lease) to an hour: about 26 replays in the day.
  assert.ok(replays >= 20 && replays <= 30, `replayed with backoff for about a day: ${replays}`);
  assert.deepEqual((await service.dispatchDue()).results, []);
  // The row whose replays end is reported once, with where it is.
  assert.deepEqual(
    reports.filter((entry) => entry.startsWith('dispatch.abandoned')),
    ['dispatch.abandoned:fcm:c-3:install-1'],
  );
  assert.deepEqual(
    await service.deliver({ idempotencyKey: 'c-3', player: 'p-1', topic: 'friend-challenge' }),
    {
      status: 'in-flight',
    },
  );
}

// The claim lease is whole seconds: a fraction that is whole milliseconds is still refused.
for (const claimLeaseSeconds of [0.5, 0.001, 1.5, 0, -1, 86_401, Number.NaN]) {
  assert.throws(
    () =>
      createNotificationService({
        store: createInMemoryNotificationStore(),
        registry: createNotificationProviderRegistry([]),
        catalog: vectorCatalog([]),
        claimLeaseSeconds,
      }),
    /whole number of seconds/u,
    String(claimLeaseSeconds),
  );
}
for (const claimLeaseSeconds of [1, 86_400]) {
  createNotificationService({
    store: createInMemoryNotificationStore(),
    registry: createNotificationProviderRegistry([]),
    catalog: vectorCatalog([]),
    claimLeaseSeconds,
  });
}

// The send-time permission read waits for the gate's earlier steps: a host outage
// does not turn an unknown topic or a missing recipient into a retry.
{
  let reads = 0;
  let recipient: string | undefined = 'u-1';
  const platform = fakeProvider('platform', [{ status: 'accepted' }]);
  let readFails = false;
  let hostAnswer: 'granted' | 'denied' = 'granted';
  const jobs: NotificationDispatchJob[] = [];
  const readableStore = createInMemoryNotificationStore();
  const service = createNotificationService({
    store: readableStore,
    registry: createNotificationProviderRegistry([
      {
        entry: {
          ...platformEntry,
          permission: { ...platformEntry.permission, serverReadable: true },
        },
        delivery: {
          id: 'platform',
          send: (request) => platform.send(request),
          async readPermission() {
            reads += 1;
            if (readFails) {
              throw new Error('host down');
            }
            return hostAnswer;
          },
        },
        targets: ['web'],
      },
    ]),
    catalog: vectorCatalog([{ ...serviceTopic, copy: { ko: { title: 'T', body: 'B' } } }]),
    resolvePlatformRecipient: () => recipient,
    queue: {
      async enqueue(batch) {
        jobs.push(...batch);
      },
    },
  });
  readFails = true;
  assert.deepEqual(
    await service.deliver({ idempotencyKey: 'r-1', player: 'p-1', topic: 'not-in-the-catalog' }),
    { status: 'suppressed', reason: 'topic-unknown' },
  );
  recipient = undefined;
  assert.deepEqual(
    await service.deliver({ idempotencyKey: 'r-2', player: 'p-1', topic: 'friend-challenge' }),
    { status: 'unavailable', reason: 'no-endpoint' },
  );
  assert.equal(reads, 0);
  // Past those steps the read is needed, and its failure is a retry.
  recipient = 'u-1';
  await expectCode(
    service.deliver({ idempotencyKey: 'r-3', player: 'p-1', topic: 'friend-challenge' }),
    'NOTIFICATIONS_TEMPORARILY_UNAVAILABLE',
    'a needed read that fails is a retry',
  );
  assert.equal(reads, 1);
  assert.ok(!readableStore.inspect().sends.some((send) => send.key === 'r-3'));
  // A refusal the host's answer decides still reads it.
  readFails = false;
  hostAnswer = 'denied';
  assert.equal(
    (await service.deliver({ idempotencyKey: 'r-5', player: 'p-1', topic: 'friend-challenge' })).status,
    'suppressed',
  );
  assert.equal(reads, 2);
  hostAnswer = 'granted';
  // The same holds at the provider call: a queued row whose recipient is gone by then is
  // answered without the host.
  readFails = false;
  assert.deepEqual(
    await service.deliver({ idempotencyKey: 'r-4', player: 'p-1', topic: 'friend-challenge' }),
    { status: 'in-flight' },
  );
  assert.equal(reads, 3);
  readFails = true;
  recipient = undefined;
  await service.dispatch(jobs[0] as NotificationDispatchJob);
  assert.deepEqual(
    await service.deliver({ idempotencyKey: 'r-4', player: 'p-1', topic: 'friend-challenge' }),
    { status: 'unavailable', reason: 'no-endpoint' },
  );
  assert.equal(reads, 3);
  assert.equal(platform.calls.length, 0);
}

// A failure before the provider call puts the row back; queued jobs run once.
{
  const time = clock('2026-10-19T03:00:00Z');
  let readFails = true;
  const platform = fakeProvider('platform', [{ status: 'ambiguous' }]);
  const readable: NotificationRemoteDeliveryProvider = {
    id: 'platform',
    send: (request) => platform.send(request),
    async readPermission() {
      if (readFails) {
        readFails = false;
        throw new Error('host down');
      }
      return 'granted';
    },
  };
  const jobs: NotificationDispatchJob[] = [];
  const errors: string[] = [];
  const service = createNotificationService({
    store: createInMemoryNotificationStore(),
    registry: createNotificationProviderRegistry([
      {
        entry: {
          ...platformEntry,
          permission: { ...platformEntry.permission, serverReadable: true },
        },
        delivery: readable,
        targets: ['web'],
      },
    ]),
    catalog: vectorCatalog([{ ...serviceTopic, copy: { ko: { title: 'T', body: 'B' } } }]),
    resolvePlatformRecipient: () => 'u-1',
    now: time.now,
    queue: {
      async enqueue(batch) {
        jobs.push(...batch);
      },
    },
    onError: (_error, context) => {
      errors.push(context.operation);
    },
  });
  // The first read happens at the plan, and fails there: nothing is stored.
  await expectCode(
    service.deliver({ idempotencyKey: 'f-1', player: 'p-1', topic: 'friend-challenge' }),
    'NOTIFICATIONS_TEMPORARILY_UNAVAILABLE',
  );
  assert.deepEqual(
    await service.deliver({ idempotencyKey: 'f-1', player: 'p-1', topic: 'friend-challenge' }),
    {
      status: 'in-flight',
    },
  );
  readFails = true;
  // The job's read fails: the row is released, not stranded.
  await expectCode(
    service.dispatch(jobs[0] as NotificationDispatchJob),
    'NOTIFICATIONS_TEMPORARILY_UNAVAILABLE',
  );
  assert.equal(platform.calls.length, 0);
  await service.dispatch(jobs[0] as NotificationDispatchJob);
  assert.equal(platform.calls.length, 1);
  // A redelivered job does not replay an attempted (ambiguous) row; the lease does,
  // through a new job, since a queue is bound.
  await service.dispatch(jobs[0] as NotificationDispatchJob);
  assert.equal(platform.calls.length, 1);
  time.advance(300); // the first replay waits the claim lease
  assert.deepEqual((await service.dispatchDue()).results, [
    { sendKey: 'f-1', outcome: { status: 'in-flight' } },
  ]);
  assert.equal(platform.calls.length, 1);
  await service.dispatch(jobs.at(-1) as NotificationDispatchJob);
  assert.equal(platform.calls.length, 2);
  assert.deepEqual(
    await service.deliver({ idempotencyKey: 'f-1', player: 'p-1', topic: 'friend-challenge' }),
    { status: 'delivered', alreadyProcessed: true },
  );
  assert.deepEqual(errors, []);
}

// Two sends claimed together under a cap of one: exactly one goes.
{
  const time = clock('2026-10-19T03:00:00Z');
  const release: (() => void)[] = [];
  const calls: string[] = [];
  const slow: NotificationRemoteDeliveryProvider = {
    id: 'fcm',
    async send(request) {
      calls.push(request.sendKey);
      await new Promise<void>((resolve) => {
        release.push(resolve);
      });
      return { status: 'accepted' };
    },
  };
  const jobs: NotificationDispatchJob[] = [];
  const service = createNotificationService({
    store: createInMemoryNotificationStore(),
    registry: createNotificationProviderRegistry([
      { entry: fcmEntry, delivery: slow, targets: ['vector'] },
    ]),
    catalog: vectorCatalog([
      { ...serviceTopic, copy: { ko: { title: 'T', body: 'B' } }, frequency: { maxPerDay: 1 } },
    ]),
    now: time.now,
    queue: {
      async enqueue(batch) {
        jobs.push(...batch);
      },
    },
  });
  await service.registerEndpoint(session('p-1'), {
    registration: {
      provider: 'fcm',
      address: { kind: 'fcm-token', value: 'tok', permission: 'granted' },
    },
  });
  await service.deliver({ idempotencyKey: 'cap-b', player: 'p-1', topic: 'friend-challenge' });
  await service.deliver({ idempotencyKey: 'cap-a', player: 'p-1', topic: 'friend-challenge' });
  const running = Promise.all(jobs.map((job) => service.dispatch(job)));
  while (calls.length === 0) {
    await new Promise((resolve) => {
      setTimeout(resolve, 1);
    });
  }
  await new Promise((resolve) => {
    setTimeout(resolve, 20);
  });
  for (const resolve of release) {
    resolve();
  }
  await running;
  // Claimed in the same millisecond, the lower key goes first and the other counts it.
  assert.deepEqual(calls, ['cap-a']);
}

// One send delivered through two providers is one send for the topic's cap.
{
  const fcm = fakeProvider('fcm');
  const platform = fakeProvider('platform');
  const time = clock('2026-10-19T03:00:00Z');
  const service = createNotificationService({
    store: createInMemoryNotificationStore(),
    registry: createNotificationProviderRegistry([
      { entry: fcmEntry, delivery: fcm, targets: ['android'] },
      { entry: platformEntry, delivery: platform, targets: ['web'] },
    ]),
    catalog: vectorCatalog([
      { ...serviceTopic, copy: { ko: { title: 'T', body: 'B' } }, frequency: { maxPerDay: 2 } },
    ]),
    resolvePlatformRecipient: () => 'u-1',
    now: time.now,
  });
  await service.recordConsent(session('p-1'), {
    kind: 'delivery-permission',
    state: 'granted',
    source: 'client-report',
  });
  await service.registerEndpoint(session('p-1'), {
    registration: {
      provider: 'fcm',
      address: { kind: 'fcm-token', value: 'tok', permission: 'granted' },
    },
  });
  const deliver = (key: string) => service.deliver({
    idempotencyKey: key,
    player: 'p-1',
    topic: 'friend-challenge',
  });
  await deliver('t-1');
  time.advance(1);
  await deliver('t-2');
  time.advance(1);
  assert.deepEqual(await deliver('t-3'), { status: 'suppressed', reason: 'frequency-capped' });
  assert.deepEqual([fcm.calls.length, platform.calls.length], [2, 2]);
}

// A platform row left ambiguous next to a delivered device row is replayed by the caller's retry.
{
  const time = clock('2026-10-19T03:00:00Z');
  const fcm = fakeProvider('fcm');
  const platform = fakeProvider('platform', [{ status: 'ambiguous' }]);
  const service = createNotificationService({
    store: createInMemoryNotificationStore(),
    registry: createNotificationProviderRegistry([
      { entry: fcmEntry, delivery: fcm, targets: ['android'] },
      { entry: platformEntry, delivery: platform, targets: ['web'] },
    ]),
    catalog: vectorCatalog([{ ...serviceTopic, copy: { ko: { title: 'T', body: 'B' } } }]),
    resolvePlatformRecipient: () => 'u-1',
    now: time.now,
  });
  await service.recordConsent(session('p-1'), {
    kind: 'delivery-permission',
    state: 'granted',
    source: 'client-report',
  });
  await service.registerEndpoint(session('p-1'), {
    registration: {
      provider: 'fcm',
      address: { kind: 'fcm-token', value: 'tok', permission: 'granted' },
    },
  });
  const send = { idempotencyKey: 'mix-1', player: 'p-1', topic: 'friend-challenge' };
  assert.deepEqual(await service.deliver(send), { status: 'delivered', alreadyProcessed: false });
  time.advance(300); // the first replay waits the claim lease
  assert.deepEqual(await service.deliver(send), { status: 'delivered', alreadyProcessed: true });
  assert.deepEqual([fcm.calls.length, platform.calls.length], [1, 2]);
  assert.deepEqual((await service.dispatchDue()).results, []);
}

// A provider serving two targets needs the registration's target; a later longer Retry-After wins.
{
  const time = clock('2026-10-19T03:00:00Z');
  const platform = fakeProvider('platform', [
    { status: 'rate-limited', retryAfterSeconds: 1 },
    { status: 'rate-limited', retryAfterSeconds: 3600 },
  ]);
  const service = createNotificationService({
    store: createInMemoryNotificationStore(),
    registry: createNotificationProviderRegistry([
      { entry: fcmEntry, delivery: fakeProvider('fcm'), targets: ['android', 'ios'] },
      { entry: platformEntry, delivery: platform, targets: ['web'] },
    ]),
    catalog: vectorCatalog([{ ...serviceTopic, copy: { ko: { title: 'T', body: 'B' } } }]),
    resolvePlatformRecipient: () => 'u-1',
    now: time.now,
    random: () => 0,
  });
  await expectCode(
    service.registerEndpoint(session('p-1'), {
      registration: {
        provider: 'fcm',
        address: { kind: 'fcm-token', value: 'tok', permission: 'granted' },
      },
    }),
    'NOTIFICATIONS_INVALID_INPUT',
  );
  await service.recordConsent(session('p-1'), {
    kind: 'delivery-permission',
    state: 'granted',
    source: 'client-report',
  });
  const first = await service.deliver({
    idempotencyKey: 'ra-1',
    player: 'p-1',
    topic: 'friend-challenge',
    provider: 'platform',
  });
  assert.deepEqual(first, {
    status: 'deferred',
    reason: 'provider-rate-limited',
    until: '2026-10-19T03:00:01Z',
  });
  time.advance(1);
  const [second] = (await service.dispatchDue()).results;
  assert.deepEqual(second?.outcome, {
    status: 'deferred',
    reason: 'provider-rate-limited',
    until: '2026-10-19T04:00:01Z',
  });
  // A game records a notice it showed, never a push.
  await expectCode(
    service.recordNoticeShown(
      session('p-1'),
      {
        kind: 'consent-result',
        record: { kind: 'advertising', at: '2026-10-19T03:00:00Z' },
        dueBy: '2026-11-02',
      },
      { channel: 'push' as never },
    ),
    'NOTIFICATIONS_INVALID_INPUT',
  );
}

// Failures in a replay: a released row backs off, a failing send is counted, history never forces a replay.
{
  const time = clock('2026-10-19T03:00:00Z');
  let readFails = 0;
  let historyFails = 0;
  const platform = fakeProvider('platform', [{ status: 'rate-limited', retryAfterSeconds: 60 }]);
  const inner = createInMemoryNotificationStore();
  const store: NotificationStore = {
    ...inner,
    async addHistory(entry) {
      if (historyFails > 0) {
        historyFails -= 1;
        throw new Error('history down');
      }
      return inner.addHistory(entry);
    },
  };
  const errors: string[] = [];
  const service = createNotificationService({
    store,
    registry: createNotificationProviderRegistry([
      {
        entry: {
          ...platformEntry,
          permission: { ...platformEntry.permission, serverReadable: true },
        },
        delivery: {
          id: 'platform',
          send: (request) => platform.send(request),
          async readPermission() {
            if (readFails > 0) {
              readFails -= 1;
              throw new Error('host down');
            }
            return 'granted';
          },
        },
        targets: ['web'],
      },
    ]),
    catalog: vectorCatalog([{ ...serviceTopic, copy: { ko: { title: 'T', body: 'B' } } }]),
    resolvePlatformRecipient: () => 'u-1',
    now: time.now,
    random: () => 0,
    onError: (_error, context) => {
      errors.push(`${context.operation}:${context.provider ?? ''}:${context.rowKey ?? ''}`);
    },
  });
  // Rate-limited first: the row waits 60 s; nothing was sent, so no replay window starts.
  assert.equal(
    (await service.deliver({ idempotencyKey: 'rf-1', player: 'p-1', topic: 'friend-challenge' })).status,
    'deferred',
  );
  const firstAttempt = inner.inspect().sends[0]?.rows[0]?.firstAttemptedAt;
  assert.equal(firstAttempt, undefined);
  // The replay's host read fails: the send counts as failed, the row is put back for a minute.
  time.advance(60);
  readFails = 1;
  assert.deepEqual(await service.dispatchDue(), {
    results: [],
    failed: 1,
  });
  assert.deepEqual(errors, ['dispatchDue::']);
  time.advance(30);
  assert.deepEqual(await service.dispatchDue(), { results: [], failed: 0 });
  time.advance(31);
  // The history write fails three times; the delivery still settles, once.
  historyFails = 3;
  const [delivered] = (await service.dispatchDue()).results;
  assert.deepEqual(delivered?.outcome, { status: 'delivered', alreadyProcessed: false });
  assert.equal(errors.filter((entry) => entry.startsWith('history.add')).length, 1);
  time.advance(600);
  assert.deepEqual(await service.dispatchDue(), { results: [], failed: 0 });
  assert.equal(platform.calls.length, 2);
  // A queue job for a long installation id is still a valid job.
  await service.dispatch({
    sendKey: 'rf-1',
    provider: 'platform',
    rowKey: `rf-1:${'%E4%B8%AD'.repeat(2048)}`,
  });
}

// The replay window starts at the first ambiguous call and survives a rate-limit deferral.
{
  const time = clock('2026-10-19T03:00:00Z');
  const fcm = fakeProvider('fcm', [
    { status: 'ambiguous' },
    { status: 'rate-limited', retryAfterSeconds: 60 },
    { status: 'ambiguous' },
  ]);
  const store = createInMemoryNotificationStore();
  const service = createNotificationService({
    store,
    registry: createNotificationProviderRegistry([
      { entry: fcmEntry, delivery: fcm, targets: ['vector'] },
    ]),
    catalog: vectorCatalog([{ ...serviceTopic, copy: { ko: { title: 'T', body: 'B' } } }]),
    now: time.now,
  });
  await service.registerEndpoint(session('p-1'), {
    registration: {
      provider: 'fcm',
      address: { kind: 'fcm-token', value: 'tok', permission: 'granted' },
    },
  });
  await service.deliver({ idempotencyKey: 'w-1', player: 'p-1', topic: 'friend-challenge' });
  const first = store.inspect().sends[0]?.rows[0]?.firstAttemptedAt;
  assert.equal(first, '2026-10-19T03:00:00Z');
  time.advance(300); // the first replay waits the claim lease
  await service.dispatchDue();
  assert.equal(store.inspect().sends[0]?.rows[0]?.state.status, 'deferred');
  time.advance(60);
  await service.dispatchDue();
  assert.equal(store.inspect().sends[0]?.rows[0]?.firstAttemptedAt, first);
}

// Only a configuration rejection is reported; a player's refusal is not an alert.
{
  const fcm = fakeProvider('fcm', [
    { status: 'rejected', reason: 'configuration', providerCode: 'SENDER_ID_MISMATCH' },
    { status: 'rejected', reason: 'recipient' },
    { status: 'rejected', reason: 'agreement' },
    { status: 'rejected', reason: 'configuration', providerCode: 'MESSAGE_EXPIRED' },
  ]);
  const reports: string[] = [];
  const store = createInMemoryNotificationStore();
  const service = createNotificationService({
    store,
    registry: createNotificationProviderRegistry([
      { entry: fcmEntry, delivery: fcm, targets: ['vector'] },
    ]),
    catalog: vectorCatalog([{ ...serviceTopic, copy: { ko: { title: 'T', body: 'B' } } }]),
    now: () => '2026-10-19T03:00:00Z',
    onError: (_error, context) => {
      reports.push(context.operation);
    },
  });
  await service.registerEndpoint(session('p-1'), {
    registration: {
      provider: 'fcm',
      address: { kind: 'fcm-token', value: 'tok', permission: 'granted' },
    },
  });
  for (const key of ['rj-1', 'rj-2', 'rj-3', 'rj-4']) {
    assert.deepEqual(
      await service.deliver({ idempotencyKey: key, player: 'p-1', topic: 'friend-challenge' }),
      { status: 'unavailable', reason: 'provider-rejected' },
    );
  }
  assert.deepEqual(reports, ['provider.rejected']);
  assert.deepEqual(
    store.inspect().consent.map((record) => [record.kind, record.state, record.source]),
    [['host-agreement', 'denied', 'provider']],
  );
}

// A null channel is a wrong type, not the default.
{
  const service = createNotificationService({
    store: createInMemoryNotificationStore(),
    registry: createNotificationProviderRegistry([]),
    catalog: vectorCatalog([]),
    now: () => '2026-10-19T03:00:00Z',
  });
  await expectCode(
    service.recordNoticeShown(
      session('p-1'),
      {
        kind: 'consent-result',
        record: { kind: 'advertising', at: '2026-10-19T03:00:00Z' },
        dueBy: '2026-11-02',
      },
      { channel: null as never },
    ),
    'NOTIFICATIONS_INVALID_INPUT',
  );
}

// Ambiguous replays through the scheduler: the first waits the claim lease to the
// millisecond, and each later answer doubles the wait.
{
  const time = clock('2026-10-19T03:00:00Z');
  const fcm = fakeProvider(
    'fcm',
    Array.from({ length: 4 }, () => ({ status: 'ambiguous' }) as const),
  );
  const store = createInMemoryNotificationStore();
  const service = createNotificationService({
    store,
    registry: createNotificationProviderRegistry([
      { entry: fcmEntry, delivery: fcm, targets: ['vector'] },
    ]),
    catalog: vectorCatalog([{ ...serviceTopic, copy: { ko: { title: 'T', body: 'B' } } }]),
    now: time.now,
  });
  await service.registerEndpoint(session('p-1'), {
    registration: {
      provider: 'fcm',
      address: { kind: 'fcm-token', value: 'tok', permission: 'granted' },
    },
  });
  await service.deliver({ idempotencyKey: 'a-1', player: 'p-1', topic: 'friend-challenge' });
  const dueIn = (): number =>
    (Date.parse(notificationSendDueAt(store.inspect().sends[0] as NotificationStoredSend) ?? '') -
      Date.parse(time.now()))
    / 1000;
  const waits = [dueIn()];
  time.advance(299);
  assert.deepEqual((await service.dispatchDue()).results, [], 'not due a millisecond early');
  time.advance(1);
  for (let replay = 0; replay < 3; replay += 1) {
    assert.equal((await service.dispatchDue()).results.length, 1);
    waits.push(dueIn());
    time.advance(waits[waits.length - 1] ?? 0);
  }
  assert.deepEqual(waits, [300, 600, 1200, 2400]);
  assert.equal(fcm.calls.length, 4);
}

// A host read that fails is skipped; the send still goes through a provider that can be checked.
{
  const time = clock('2026-10-19T03:00:00Z');
  const fcm = fakeProvider('fcm');
  const hostCalls: string[] = [];
  const host: NotificationRemoteDeliveryProvider = {
    id: 'host',
    async send(request) {
      hostCalls.push(request.player);
      return { status: 'accepted' };
    },
    async readPermission() {
      throw new Error('host down');
    },
  };
  const hostEntry: NotificationDeliveryProviderEntry = {
    ...platformEntry,
    provider: 'host',
    permission: { scope: 'app', serverReadable: true, allowance: 'persistent' },
  };
  const service = createNotificationService({
    store: createInMemoryNotificationStore(),
    registry: createNotificationProviderRegistry([
      { entry: hostEntry, delivery: host, targets: ['host'] },
      { entry: fcmEntry, delivery: fcm, targets: ['vector'] },
    ]),
    catalog: vectorCatalog([{ ...serviceTopic, copy: { ko: { title: 'T', body: 'B' } } }]),
    resolvePlatformRecipient: ({ player }) => `user-${player}`,
    now: time.now,
  });
  await service.registerEndpoint(session('p-1'), {
    registration: {
      provider: 'fcm',
      address: { kind: 'fcm-token', value: 'tok', permission: 'granted' },
    },
  });
  assert.deepEqual(
    await service.deliver({ idempotencyKey: 'host-down', player: 'p-1', topic: 'friend-challenge' }),
    { status: 'delivered', alreadyProcessed: false },
  );
  assert.equal(fcm.calls.length, 1);
  assert.deepEqual(hostCalls, [], 'the unread host is not sent to');
  const onlyHost = createNotificationService({
    store: createInMemoryNotificationStore(),
    registry: createNotificationProviderRegistry([
      { entry: hostEntry, delivery: host, targets: ['host'] },
    ]),
    catalog: vectorCatalog([{ ...serviceTopic, copy: { ko: { title: 'T', body: 'B' } } }]),
    resolvePlatformRecipient: ({ player }) => `user-${player}`,
    now: time.now,
  });
  await expectCode(
    onlyHost.deliver({ idempotencyKey: 'host-only', player: 'p-1', topic: 'friend-challenge' }),
    'NOTIFICATIONS_TEMPORARILY_UNAVAILABLE',
  );
}

// An ambiguous provider code is kept and reported when the replay window ends.
{
  const time = clock('2026-10-19T03:00:00Z');
  const reports: string[] = [];
  const fcm: NotificationRemoteDeliveryProvider & { calls: number } = {
    id: 'fcm',
    calls: 0,
    async send() {
      this.calls += 1;
      return { status: 'ambiguous', providerCode: 'INTERNAL' };
    },
  };
  const service = createNotificationService({
    onError: (error, context) => {
      if (context.operation === 'dispatch.abandoned') {
        reports.push(error instanceof Error ? error.message : String(error));
      }
    },
    store: createInMemoryNotificationStore(),
    registry: createNotificationProviderRegistry([
      { entry: fcmEntry, delivery: fcm, targets: ['vector'] },
    ]),
    catalog: vectorCatalog([{ ...serviceTopic, copy: { ko: { title: 'T', body: 'B' } } }]),
    now: time.now,
  });
  await service.registerEndpoint(session('p-1'), {
    registration: {
      provider: 'fcm',
      address: { kind: 'fcm-token', value: 'tok', permission: 'granted' },
    },
  });
  await service.deliver({ idempotencyKey: 'code-1', player: 'p-1', topic: 'friend-challenge' });
  for (let step = 0; step < 40 && reports.length === 0; step += 1) {
    time.advance(3_600);
    await service.dispatchDue();
  }
  assert.equal(reports.length, 1);
  assert.match(
    reports[0] ?? '',
    /INTERNAL/u,
    'the ambiguous provider code reaches the abandonment report',
  );
  assert.ok(fcm.calls > 1);
}

console.info('Notifications service unit tests passed.');
