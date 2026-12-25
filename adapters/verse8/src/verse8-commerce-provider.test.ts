import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ProductCatalog } from '@mpgd/catalog';
import { createUnsupportedCommerceCapabilities } from '@mpgd/platform';
import { CommerceError, type CommerceEvent } from '@mpgd/platform/commerce';

import { createVerse8Agent8CommerceService, type Verse8Agent8Context } from './agent8.js';
import {
  assertVerse8Agent8EventEvidence,
  createVerse8CommerceCapabilities,
  maximumVerse8ReportedPurchases,
  verse8Agent8EventEvidenceSchema,
  type Verse8RecordedPurchase,
} from './commerce-contract.js';
import {
  createVerse8CommerceProvider,
  verse8CommerceStoreCodes,
  verse8PurchaseFollowUpDelaysMs,
  type Verse8CommerceDialogClosedPayload,
  type Verse8CommerceShopClient,
  type Verse8CommerceShopItem,
  type Verse8PurchasesChange,
  type Verse8PurchasesChangeListener,
  type Verse8PurchaseSource,
} from './commerce-provider.js';
import { createVerse8PlatformGateway } from './index.js';

const products = [
  { id: 'COINS_100', type: 'consumable', platformProductId: 'coins-100' },
  { id: 'REMOVE_ADS', type: 'non_consumable', platformProductId: 'remove-ads' },
] as const;
const request = { logicalId: 'COINS_100', idempotencyKey: 'op-1', source: 'shop' } as const;

function item(
  input: Partial<Verse8CommerceShopItem> & { readonly productId: string },
): Verse8CommerceShopItem {
  return {
    name: input.productId,
    description: `Item ${input.productId}`,
    price: 10,
    purchasable: true,
    purchaseLimitReached: false,
    ...input,
  };
}

function createFixture(input: {
  readonly items?: readonly Verse8CommerceShopItem[];
  readonly recorded?: readonly Verse8RecordedPurchase[];
  readonly refreshError?: unknown;
  readonly buyError?: unknown;
  readonly canOpenShop?: boolean;
  readonly listError?: unknown;
  readonly products?: readonly { id: string; type: 'consumable' | 'non_consumable' | 'subscription'; platformProductId: string }[];
  /** When set, the provider observes this game-owned signal instead of the dialog. */
  readonly signalled?: boolean;
} = {}) {
  const items = [
    ...(input.items ?? [item({ productId: 'coins-100' }), item({ productId: 'remove-ads' })]),
  ];
  const recorded = [...(input.recorded ?? [])];
  const closeListeners = new Set<(payload: Verse8CommerceDialogClosedPayload) => void>();
  const client: Verse8CommerceShopClient = {
    init: vi.fn(),
    getItem: (productId) => items.find((candidate) => candidate.productId === productId),
    getItems: () => [...items],
    buyItem: vi.fn(() => {
      if (input.buyError !== undefined) {
        throw input.buyError;
      }
    }),
    refresh: vi.fn(async () => {
      if (input.refreshError !== undefined) {
        throw input.refreshError;
      }
    }),
    onClose: (callback) => {
      closeListeners.add(callback);
      return () => {
        closeListeners.delete(callback);
      };
    },
  };
  const listPurchases = vi.fn(async () => {
    if (input.listError !== undefined) {
      throw input.listError;
    }
    return [...recorded];
  });
  const purchaseListeners = new Set<Verse8PurchasesChangeListener>();
  const provider = createVerse8CommerceProvider({
    products: input.products ?? products,
    client,
    purchases: { listPurchases },
    canOpenShop: () => input.canOpenShop ?? true,
    ...(input.signalled !== true
      ? {}
      : {
          onPurchasesChanged: (listener: Verse8PurchasesChangeListener) => {
            purchaseListeners.add(listener);
            return () => {
              purchaseListeners.delete(listener);
            };
          },
        }),
  });
  return {
    provider,
    client,
    recorded,
    listPurchases,
    closeListeners,
    closeDialog: (purchased: boolean) => {
      for (const listener of closeListeners) {
        listener({ purchased });
      }
    },
    signal: (change?: Verse8PurchasesChange) => {
      for (const listener of purchaseListeners) {
        listener(change);
      }
    },
  };
}

async function flush(): Promise<void> {
  for (let tick = 0; tick < 8; tick += 1) {
    await Promise.resolve();
  }
}

describe('createVerse8CommerceProvider', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('declares the verse8 profile', async () => {
    const { provider } = createFixture();
    expect(provider.store).toBe('verse8');
    await expect(provider.getCapabilities()).resolves.toEqual(
      createVerse8CommerceCapabilities('available'),
    );
    expect(createVerse8CommerceCapabilities('available')).toMatchObject({
      purchase: { consumable: true, durable: true, subscription: false, quantity: false },
      lifecycle: {
        availablePurchases: false,
        pending: true,
        restore: true,
        events: true,
        finish: 'none',
      },
      authority: { evidence: 'server-push', accountBinding: 'host' },
    });
    const empty = createVerse8CommerceProvider({
      products: [],
      client: createFixture().client,
      purchases: { listPurchases: async () => [] },
    });
    await expect(empty.getCapabilities()).resolves.toMatchObject({
      availability: 'configuration-required',
    });
    const subscriptionOnly = createFixture({
      products: [{ id: 'VIP', type: 'subscription', platformProductId: 'vip' }],
    });
    await expect(subscriptionOnly.provider.getCapabilities()).resolves.toMatchObject({
      availability: 'configuration-required',
    });
  });

  it('lists the configured products VXShop offers, priced in VX', async () => {
    const { provider, client } = createFixture({
      items: [item({ productId: 'coins-100', name: '100 Coins', description: 'Coins', price: 5 })],
    });
    await expect(provider.fetchProducts({})).resolves.toEqual([
      {
        logicalId: 'COINS_100',
        store: 'verse8',
        storeSku: 'coins-100',
        kind: 'consumable',
        title: '100 Coins',
        description: 'Coins',
        price: { formatted: '5 VX', currencyCode: 'VX' },
      },
    ]);
    expect(client.init).toHaveBeenCalledWith({ autoRefresh: false });
    await expect(provider.fetchProducts({ type: 'subscription' })).resolves.toEqual([]);
    await expect(provider.fetchProducts({ logicalIds: ['REMOVE_ADS'] })).resolves.toEqual([]);
    const failing = createFixture({ refreshError: new Error('offline') });
    await expect(failing.provider.fetchProducts({})).rejects.toMatchObject({
      code: 'STORE_UNAVAILABLE',
      storeCode: verse8CommerceStoreCodes.shopRefreshFailed,
      retryable: true,
    });
  });

  it('opens the VXShop dialog and answers launched', async () => {
    const { provider, client } = createFixture();
    await expect(provider.requestPurchase(request)).resolves.toEqual({ outcome: 'launched' });
    expect(client.refresh).toHaveBeenCalledTimes(1);
    expect(client.buyItem).toHaveBeenCalledWith('coins-100');
  });

  it('fails before the dialog opens when the item cannot be bought', async () => {
    const outsideIframe = createFixture({ canOpenShop: false });
    await expect(outsideIframe.provider.requestPurchase(request)).resolves.toMatchObject({
      outcome: 'failed',
      error: { code: 'CONFIGURATION_REQUIRED', storeCode: verse8CommerceStoreCodes.shopUnavailable },
    });
    expect(outsideIframe.client.buyItem).not.toHaveBeenCalled();

    const unlisted = createFixture({ items: [] });
    await expect(unlisted.provider.requestPurchase(request)).resolves.toMatchObject({
      outcome: 'failed',
      error: { code: 'ITEM_UNAVAILABLE', storeCode: verse8CommerceStoreCodes.productNotListed },
    });

    const limited = createFixture({
      items: [item({ productId: 'coins-100', purchaseLimitReached: true })],
    });
    await expect(limited.provider.requestPurchase(request)).resolves.toMatchObject({
      outcome: 'failed',
      error: { code: 'ITEM_UNAVAILABLE', storeCode: verse8CommerceStoreCodes.purchaseLimitReached },
    });

    const blocked = createFixture({
      items: [item({ productId: 'coins-100', purchasable: false, purchaseBlockReason: 'sold out' })],
    });
    await expect(blocked.provider.requestPurchase(request)).resolves.toMatchObject({
      outcome: 'failed',
      error: {
        code: 'ITEM_UNAVAILABLE',
        storeCode: verse8CommerceStoreCodes.productNotPurchasable,
        message: expect.stringContaining('sold out'),
      },
    });

    const offline = createFixture({ refreshError: { code: 'fixture-unavailable' } });
    await expect(offline.provider.requestPurchase(request)).resolves.toMatchObject({
      outcome: 'failed',
      error: { code: 'STORE_UNAVAILABLE', storeCode: 'fixture-unavailable', retryable: true },
    });

    const unknown = createFixture();
    await expect(unknown.provider.requestPurchase({ ...request, logicalId: 'NOPE' })).resolves.toMatchObject({
      outcome: 'failed',
      error: { code: 'ITEM_UNAVAILABLE', storeCode: verse8CommerceStoreCodes.productNotConfigured },
    });
    await expect(unknown.provider.requestPurchase({ ...request, quantity: 2 })).rejects.toThrow(
      CommerceError,
    );

    const dialogFailure = createFixture({ buyError: new Error('dialog already open') });
    await expect(dialogFailure.provider.requestPurchase(request)).resolves.toMatchObject({
      outcome: 'failed',
      error: {
        code: 'STORE_UNAVAILABLE',
        storeCode: verse8CommerceStoreCodes.shopDialogFailed,
        retryable: true,
      },
    });

    const subscription = createFixture({
      products: [{ id: 'VIP', type: 'subscription', platformProductId: 'vip' }],
      items: [item({ productId: 'vip' })],
    });
    await expect(subscription.provider.requestPurchase({ ...request, logicalId: 'VIP' })).rejects
      .toMatchObject({ code: 'ITEM_UNAVAILABLE' });
    expect(subscription.client.buyItem).not.toHaveBeenCalled();
  });

  it('lists no available purchases and reports recorded purchases as events', async () => {
    const fixture = createFixture({
      recorded: [
        { purchaseId: '7', productId: 'coins-100', quantity: 1, grantedAt: '2026-10-12T00:00:00.000Z' },
        { purchaseId: '8', productId: 'other-game', quantity: 1 },
        { purchaseId: ' 8 ', productId: 'coins-100', quantity: 1 },
      ],
    });
    await expect(fixture.provider.getAvailablePurchases({ includePending: true })).resolves.toEqual([]);
    await fixture.provider.restorePurchases();
    await fixture.provider.restorePurchases();
    // No listener yet: the VXShop dialog is not observed, and the events are buffered.
    expect(fixture.closeListeners.size).toBe(0);
    const events: CommerceEvent[] = [];
    const unsubscribe = fixture.provider.subscribe((event) => events.push(event));
    expect(events).toEqual([
      {
        type: 'purchaseUpdated',
        purchase: {
          store: 'verse8',
          transactionId: '7',
          storeSku: 'coins-100',
          logicalId: 'COINS_100',
          quantity: 1,
          state: 'purchased',
          purchasedAt: '2026-10-12T00:00:00.000Z',
          token: '7',
          evidence: {
            schema: verse8Agent8EventEvidenceSchema,
            payload: { purchaseId: '7', productId: 'coins-100', quantity: 1 },
          },
          accountBinding: { kind: 'host-identity' },
        },
      },
    ]);
    expect(fixture.closeListeners.size).toBe(1);

    // The dialog closing after a purchase re-reads the server; closing without one does not.
    fixture.recorded.push({ purchaseId: '9', productId: 'remove-ads', quantity: 1 });
    fixture.closeDialog(false);
    await flush();
    expect(events).toHaveLength(1);
    fixture.closeDialog(true);
    await flush();
    expect(events).toHaveLength(2);
    expect(events[1]).toMatchObject({ purchase: { transactionId: '9', logicalId: 'REMOVE_ADS' } });

    // The last listener leaving detaches the dialog; the next listener's own
    // re-read finds what was recorded meanwhile.
    unsubscribe();
    expect(fixture.closeListeners.size).toBe(0);
    fixture.recorded.push({ purchaseId: '10', productId: 'coins-100', quantity: 1 });
    const late: CommerceEvent[] = [];
    fixture.provider.subscribe((event) => late.push(event));
    await flush();
    expect(late).toHaveLength(1);
    expect(late[0]).toMatchObject({ purchase: { transactionId: '10' } });
    expect(fixture.closeListeners.size).toBe(1);
    fixture.provider.dispose();
    expect(fixture.closeListeners.size).toBe(0);
  });

  it('reports the newest recorded purchases within the bound and surfaces an unreadable source', async () => {
    const many = createFixture({
      recorded: Array.from({ length: maximumVerse8ReportedPurchases + 1 }, (_, index) => ({
        purchaseId: String(index),
        productId: 'coins-100',
        quantity: 1,
      })),
    });
    const events: CommerceEvent[] = [];
    many.provider.subscribe((event) => events.push(event));
    await many.provider.restorePurchases();
    expect(events).toHaveLength(maximumVerse8ReportedPurchases);
    // The oldest purchase is the one left out: a reconciler has seen it long ago.
    expect(events.some((event) =>
      event.type === 'purchaseUpdated' && event.purchase.transactionId === '0')).toBe(false);
    expect(events.at(-1)).toMatchObject({
      purchase: { transactionId: String(maximumVerse8ReportedPurchases) },
    });

    const broken = createFixture({ listError: new Error('agent8 down') });
    await expect(broken.provider.restorePurchases()).rejects.toMatchObject({
      code: 'STORE_UNAVAILABLE',
      storeCode: verse8CommerceStoreCodes.purchasesUnavailable,
      retryable: true,
    });
  });

  it('re-reads the server for the first listener, so a restart finds purchases recorded meanwhile', async () => {
    const fixture = createFixture({
      recorded: [{ purchaseId: '3', productId: 'coins-100', quantity: 1 }],
    });
    const events: CommerceEvent[] = [];
    fixture.provider.subscribe((event) => events.push(event));
    await flush();
    expect(events).toHaveLength(1);
    expect(fixture.listPurchases).toHaveBeenCalledTimes(1);
  });

  it('follows a purchase signal nothing was recorded for yet with spaced re-reads', async () => {
    vi.useFakeTimers();
    const fixture = createFixture();
    const events: CommerceEvent[] = [];
    fixture.provider.subscribe((event) => events.push(event));
    await flush();
    fixture.listPurchases.mockClear();

    // The dialog closed and no record ever arrives: every follow-up reads once.
    fixture.closeDialog(true);
    await flush();
    expect(fixture.listPurchases).toHaveBeenCalledTimes(1);
    expect(events).toEqual([]);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(fixture.listPurchases).toHaveBeenCalledTimes(verse8PurchaseFollowUpDelaysMs.length + 1);
    expect(events).toEqual([]);

    // The record arrives after the first delay: the remaining follow-ups are cancelled.
    fixture.listPurchases.mockClear();
    fixture.closeDialog(true);
    await flush();
    fixture.recorded.push({ purchaseId: '4', productId: 'coins-100', quantity: 1 });
    await vi.advanceTimersByTimeAsync(verse8PurchaseFollowUpDelaysMs[0] ?? 0);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ purchase: { transactionId: '4' } });
    await vi.advanceTimersByTimeAsync(600_000);
    expect(fixture.listPurchases).toHaveBeenCalledTimes(2);

    // A signal that reported something schedules nothing, and dispose cancels pending re-reads.
    fixture.recorded.push({ purchaseId: '5', productId: 'coins-100', quantity: 1 });
    fixture.closeDialog(true);
    await flush();
    expect(events).toHaveLength(2);
    fixture.closeDialog(true);
    await flush();
    fixture.provider.dispose();
    const calls = fixture.listPurchases.mock.calls.length;
    await vi.advanceTimersByTimeAsync(600_000);
    expect(fixture.listPurchases).toHaveBeenCalledTimes(calls);
  });

  it('follows up when a purchase signal carries no new purchase id', async () => {
    vi.useFakeTimers();
    const fixture = createFixture({ signalled: true });
    const events: CommerceEvent[] = [];
    fixture.provider.subscribe((event) => events.push(event));
    await flush();
    fixture.listPurchases.mockClear();

    // An empty list is not a recorded purchase. The Agent8 grant lands later.
    fixture.signal({ purchases: [] });
    await flush();
    expect(fixture.listPurchases).toHaveBeenCalledTimes(1);
    expect(events).toEqual([]);
    fixture.recorded.push({ purchaseId: '11', productId: 'coins-100', quantity: 1 });
    await vi.advanceTimersByTimeAsync(verse8PurchaseFollowUpDelaysMs[0] ?? 0);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ purchase: { transactionId: '11' } });
    const callsAfterGrant = fixture.listPurchases.mock.calls.length;
    await vi.advanceTimersByTimeAsync(600_000);
    expect(fixture.listPurchases).toHaveBeenCalledTimes(callsAfterGrant);

    // A list of ids already reported is also nothing new.
    fixture.listPurchases.mockClear();
    fixture.signal({
      purchases: [{ purchaseId: '11', productId: 'coins-100', quantity: 1 }],
    });
    await flush();
    expect(events).toHaveLength(1);
    expect(fixture.listPurchases).toHaveBeenCalledTimes(1);
    fixture.recorded.push({ purchaseId: '12', productId: 'coins-100', quantity: 1 });
    await vi.advanceTimersByTimeAsync(verse8PurchaseFollowUpDelaysMs[0] ?? 0);
    expect(events).toHaveLength(2);
    expect(events[1]).toMatchObject({ purchase: { transactionId: '12' } });

    // A signal that names a new purchase id reports it at once and schedules nothing.
    fixture.listPurchases.mockClear();
    fixture.signal({
      purchases: [{ purchaseId: '13', productId: 'coins-100', quantity: 1 }],
    });
    await flush();
    expect(events).toHaveLength(3);
    expect(events[2]).toMatchObject({ purchase: { transactionId: '13' } });
    const callsAfterNamed = fixture.listPurchases.mock.calls.length;
    await vi.advanceTimersByTimeAsync(600_000);
    expect(fixture.listPurchases).toHaveBeenCalledTimes(callsAfterNamed);

    // An empty signal whose immediate re-read already sees the grant schedules nothing.
    fixture.recorded.push({ purchaseId: '14', productId: 'remove-ads', quantity: 1 });
    fixture.listPurchases.mockClear();
    fixture.signal({ purchases: [] });
    await flush();
    expect(events).toHaveLength(4);
    expect(events[3]).toMatchObject({ purchase: { transactionId: '14', logicalId: 'REMOVE_ADS' } });
    const callsAfterImmediate = fixture.listPurchases.mock.calls.length;
    await vi.advanceTimersByTimeAsync(600_000);
    expect(fixture.listPurchases).toHaveBeenCalledTimes(callsAfterImmediate);
    fixture.provider.dispose();
  });

  it('does not follow up a newly reported purchase id after the reported-id bound is full', async () => {
    vi.useFakeTimers();
    const fixture = createFixture({
      signalled: true,
      recorded: Array.from({ length: maximumVerse8ReportedPurchases }, (_, index) => ({
        purchaseId: String(index + 1),
        productId: 'coins-100',
        quantity: 1,
      })),
    });
    const events: CommerceEvent[] = [];
    fixture.provider.subscribe((event) => events.push(event));
    await flush();
    expect(events).toHaveLength(maximumVerse8ReportedPurchases);
    fixture.listPurchases.mockClear();

    const nextId = String(maximumVerse8ReportedPurchases + 1);
    fixture.signal({
      purchases: [{ purchaseId: nextId, productId: 'coins-100', quantity: 1 }],
    });
    expect(events.some((event) =>
      event.type === 'purchaseUpdated' && event.purchase.transactionId === nextId)).toBe(true);
    await flush();
    const callsAfterSignal = fixture.listPurchases.mock.calls.length;
    await vi.advanceTimersByTimeAsync(600_000);
    expect(fixture.listPurchases).toHaveBeenCalledTimes(callsAfterSignal);
    fixture.provider.dispose();
  });

  it('does not follow up when the immediate re-read reports a new id after the bound is full', async () => {
    vi.useFakeTimers();
    const fixture = createFixture({
      signalled: true,
      recorded: Array.from({ length: maximumVerse8ReportedPurchases }, (_, index) => ({
        purchaseId: String(index + 1),
        productId: 'coins-100',
        quantity: 1,
      })),
    });
    const events: CommerceEvent[] = [];
    fixture.provider.subscribe((event) => events.push(event));
    await flush();
    fixture.listPurchases.mockClear();

    const nextId = String(maximumVerse8ReportedPurchases + 1);
    fixture.recorded.push({ purchaseId: nextId, productId: 'coins-100', quantity: 1 });
    fixture.signal({ purchases: [] });
    await flush();
    expect(events.at(-1)).toMatchObject({ purchase: { transactionId: nextId } });
    const callsAfterRead = fixture.listPurchases.mock.calls.length;
    await vi.advanceTimersByTimeAsync(600_000);
    expect(fixture.listPurchases).toHaveBeenCalledTimes(callsAfterRead);
    fixture.provider.dispose();
  });

  it('keeps follow-ups for an earlier unsettled purchase when a later signal reports a new id', async () => {
    vi.useFakeTimers();
    const fixture = createFixture({ signalled: true });
    const events: CommerceEvent[] = [];
    fixture.provider.subscribe((event) => events.push(event));
    await flush();
    fixture.listPurchases.mockClear();

    fixture.signal({ purchases: [] });
    await flush();
    expect(fixture.listPurchases).toHaveBeenCalledTimes(1);

    fixture.signal({
      purchases: [{ purchaseId: 'b', productId: 'coins-100', quantity: 1 }],
    });
    await flush();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ purchase: { transactionId: 'b' } });

    fixture.recorded.push({ purchaseId: 'a', productId: 'remove-ads', quantity: 1 });
    await vi.advanceTimersByTimeAsync(verse8PurchaseFollowUpDelaysMs[0] ?? 0);
    expect(events).toHaveLength(2);
    expect(events[1]).toMatchObject({ purchase: { transactionId: 'a', logicalId: 'REMOVE_ADS' } });
    fixture.provider.dispose();
  });

  it('keeps an earlier follow-up window when a later id-less close finds another purchase', async () => {
    vi.useFakeTimers();
    const fixture = createFixture();
    const events: CommerceEvent[] = [];
    fixture.provider.subscribe((event) => events.push(event));
    await flush();
    fixture.listPurchases.mockClear();

    // Purchase A closed with no id and no record yet, so a follow-up window opens.
    fixture.closeDialog(true);
    await flush();
    expect(fixture.listPurchases).toHaveBeenCalledTimes(1);
    expect(events).toEqual([]);

    // Purchase B's default onClose also carries no id. Its immediate re-read finds B.
    fixture.recorded.push({ purchaseId: 'b', productId: 'coins-100', quantity: 1 });
    fixture.closeDialog(true);
    await flush();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ purchase: { transactionId: 'b' } });

    // A's record lands afterward and must still be emitted by a follow-up read.
    const callsAfterB = fixture.listPurchases.mock.calls.length;
    fixture.recorded.push({ purchaseId: 'a', productId: 'remove-ads', quantity: 1 });
    await vi.advanceTimersByTimeAsync(verse8PurchaseFollowUpDelaysMs[0] ?? 0);
    expect(events.some((event) =>
      event.type === 'purchaseUpdated' && event.purchase.transactionId === 'a')).toBe(true);
    expect(fixture.listPurchases.mock.calls.length).toBeGreaterThan(callsAfterB);
    fixture.provider.dispose();
  });

  it('does not drop an in-flight unsettled signal when a stale read resolves after resubscribe', async () => {
    vi.useFakeTimers();
    const fixture = createFixture();
    const events: CommerceEvent[] = [];
    const unsubscribe = fixture.provider.subscribe((event) => events.push(event));
    await flush();
    fixture.listPurchases.mockClear();

    let hangNext = 0;
    const hung: Array<() => void> = [];
    fixture.listPurchases.mockImplementation(() => {
      if (hangNext > 0) {
        hangNext -= 1;
        return new Promise((resolve) => {
          hung.push(() => {
            resolve([]);
          });
        });
      }
      return Promise.resolve([...fixture.recorded]);
    });

    // The immediate read is still pending when the last listener leaves.
    hangNext = 1;
    fixture.closeDialog(true);
    await flush();
    expect(hung).toHaveLength(1);
    unsubscribe();

    const late = fixture.provider.subscribe((event) => events.push(event));
    await flush();
    // A fresh window is open, then another id-less close starts a read that stays pending.
    fixture.closeDialog(true);
    await flush();
    hangNext = 1;
    fixture.closeDialog(true);
    await flush();
    expect(hung).toHaveLength(2);

    // The stale read resolves into the new observation. It must not clear the pending count.
    hung[0]?.();
    await flush();
    await vi.advanceTimersByTimeAsync(600_000);
    hung[1]?.();
    await flush();

    fixture.recorded.push({ purchaseId: 'late', productId: 'coins-100', quantity: 1 });
    await vi.advanceTimersByTimeAsync(verse8PurchaseFollowUpDelaysMs[0] ?? 0);
    expect(events.some((event) =>
      event.type === 'purchaseUpdated' && event.purchase.transactionId === 'late')).toBe(true);
    late();
    fixture.provider.dispose();
  });

  it('keeps an earlier follow-up window when a full reported set re-reads an evicted id', async () => {
    vi.useFakeTimers();
    const fixture = createFixture({
      signalled: true,
      recorded: Array.from({ length: maximumVerse8ReportedPurchases }, (_, index) => ({
        purchaseId: String(index + 1),
        productId: 'coins-100',
        quantity: 1,
      })),
    });
    const events: CommerceEvent[] = [];
    fixture.provider.subscribe((event) => events.push(event));
    await flush();
    fixture.listPurchases.mockClear();

    fixture.signal({ purchases: [] });
    await flush();

    const nextId = String(maximumVerse8ReportedPurchases + 1);
    fixture.signal({
      purchases: [{ purchaseId: nextId, productId: 'coins-100', quantity: 1 }],
    });
    await flush();
    expect(events.some((event) =>
      event.type === 'purchaseUpdated' && event.purchase.transactionId === nextId)).toBe(true);

    fixture.recorded.push({ purchaseId: 'a', productId: 'remove-ads', quantity: 1 });
    await vi.advanceTimersByTimeAsync(verse8PurchaseFollowUpDelaysMs[0] ?? 0);
    expect(events.some((event) =>
      event.type === 'purchaseUpdated' && event.purchase.transactionId === 'a')).toBe(true);
    fixture.provider.dispose();
  });

  it('does not follow up after the last listener unsubscribes during the immediate re-read', async () => {
    vi.useFakeTimers();
    const fixture = createFixture({ signalled: true });
    const unsubscribe = fixture.provider.subscribe(() => {});
    await flush();
    fixture.listPurchases.mockClear();
    let release = (): void => {};
    fixture.listPurchases.mockImplementation(
      () => new Promise((resolve) => {
        release = () => {
          resolve([]);
        };
      }),
    );
    fixture.signal({ purchases: [] });
    await flush();
    expect(fixture.listPurchases).toHaveBeenCalledTimes(1);
    unsubscribe();
    release();
    await flush();
    const callsAfterUnsubscribe = fixture.listPurchases.mock.calls.length;
    await vi.advanceTimersByTimeAsync(600_000);
    expect(fixture.listPurchases).toHaveBeenCalledTimes(callsAfterUnsubscribe);
    fixture.provider.dispose();
  });

  it('validates verse8.agent8-event.v1 evidence the way a server registry entry must', () => {
    expect(() => assertVerse8Agent8EventEvidence({ schema: 'other', payload: {} })).toThrow(TypeError);
    expect(() => assertVerse8Agent8EventEvidence({
      schema: verse8Agent8EventEvidenceSchema,
      payload: { purchaseId: ' 7', productId: 'coins-100', quantity: 1 },
    })).toThrow(TypeError);
    expect(() => assertVerse8Agent8EventEvidence({
      schema: verse8Agent8EventEvidenceSchema,
      payload: { purchaseId: '7', productId: 'coins-100', quantity: 0 },
    })).toThrow(TypeError);
    expect(() => assertVerse8Agent8EventEvidence({
      schema: verse8Agent8EventEvidenceSchema,
      payload: { purchaseId: '7', productId: '', quantity: 1 },
    })).toThrow(TypeError);
    expect(assertVerse8Agent8EventEvidence({
      schema: verse8Agent8EventEvidenceSchema,
      payload: { purchaseId: '7', productId: 'coins-100', quantity: 2 },
    })).toEqual({ purchaseId: '7', productId: 'coins-100', quantity: 2 });
  });
});

describe('Verse8 gateway commerce', () => {
  it('offers the provider and the capability block only with the Agent8 purchase source', async () => {
    const { client } = createFixture();
    const vxShop = {
      purchaseEventAuthority: 'agent8-server' as const,
      products: [{ id: 'COINS_100', type: 'consumable' as const, platformProductId: 'coins-100' }],
      client,
      canOpenShop: () => true,
    };
    // Without a purchase source the gateway sells nothing (the type requires one).
    const without = createVerse8PlatformGateway({
      vxShop: { ...vxShop, purchases: undefined as unknown as Verse8PurchaseSource },
    });
    expect(without.commerce).toBeUndefined();
    const withoutCapabilities = await without.getCapabilities();
    expect(withoutCapabilities.commerce).toEqual(createUnsupportedCommerceCapabilities());
    expect(withoutCapabilities).not.toHaveProperty('nativeIap');

    const gateway = createVerse8PlatformGateway({
      vxShop: { ...vxShop, purchases: { listPurchases: async () => [] } },
    });
    expect(gateway.commerce?.store).toBe('verse8');
    const capabilities = await gateway.getCapabilities();
    expect(capabilities.commerce).toEqual(createVerse8CommerceCapabilities('available'));
    expect(capabilities).not.toHaveProperty('nativeIap');
    expect(capabilities).not.toHaveProperty('subscriptionIap');
    await expect(gateway.commerce?.requestPurchase(request)).resolves.toEqual({ outcome: 'launched' });
    expect(client.buyItem).toHaveBeenCalledWith('coins-100');
  });
});

describe('Verse8 Agent8 commerce service purchases', () => {
  const catalog = {
    version: 'test',
    products: [{
      id: 'COINS_100',
      type: 'consumable',
      grant: { type: 'currency', currency: 'coin', amount: 100 },
      platformProductIds: { verse8: 'coins-100' },
    }],
  } satisfies ProductCatalog;

  it('lists the recorded purchases of an account oldest first', async () => {
    let state: Readonly<Record<string, unknown>> = {};
    const context: Verse8Agent8Context = {
      getUserState: async () => state,
      updateUserState: async (_account, next) => {
        state = { ...state, ...next };
        return state;
      },
      lock: async (_key, callback) => callback(),
    };
    const service = createVerse8Agent8CommerceService({
      catalog,
      now: () => '2026-10-12T00:00:00.000Z',
    });
    await expect(service.listPurchases('0xplayer', context)).resolves.toEqual([]);
    await service.handleItemPurchased(
      { account: '0xplayer', purchaseId: 12, productId: 'coins-100', quantity: 1 },
      context,
    );
    await service.handleItemPurchased(
      { account: '0xplayer', purchaseId: 3, productId: 'coins-100', quantity: 2 },
      context,
    );
    await expect(service.listPurchases('0xplayer', context)).resolves.toEqual([
      { purchaseId: '3', productId: 'coins-100', quantity: 2, grantedAt: '2026-10-12T00:00:00.000Z' },
      { purchaseId: '12', productId: 'coins-100', quantity: 1, grantedAt: '2026-10-12T00:00:00.000Z' },
    ]);
  });
});
