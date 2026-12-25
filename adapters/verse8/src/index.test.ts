import { describe, expect, it } from 'vitest';

import { createUnsupportedCommerceCapabilities } from '@mpgd/platform';

import {
  createVerse8CommerceProducts,
  createVerse8PlatformGateway,
  type Verse8AdPresentationEvent,
  type Verse8AdPresentationSource,
  type Verse8AdsClient,
  type Verse8AuthClient,
  type Verse8VisibilitySource,
  type Verse8VXShopClient,
} from './index';

const credential = {
  account: '0x1234567890abcdef' as const,
  verse: 'production',
  exp: 4_000_000_000,
};

describe('adapter-verse8', () => {
  it('derives VXShop mappings only from catalog products configured for Verse8', () => {
    expect(createVerse8CommerceProducts({
      version: 'test',
      products: [{
        id: 'COINS_100',
        type: 'consumable',
        grant: { type: 'currency', currency: 'coin', amount: 100 },
        platformProductIds: { verse8: 'coins-100' },
      }, {
        id: 'REMOVE_ADS',
        type: 'non_consumable',
        grant: { type: 'entitlement', entitlement: 'remove_ads' },
        platformProductIds: { android: 'remove_ads' },
      }, {
        id: 'HINT_PACK_5',
        type: 'consumable',
        grant: { type: 'resource', resource: 'hint', amount: 5 },
        platformProductIds: { verse8: 'hint-pack-5' },
      }],
    })).toEqual([{
      id: 'COINS_100',
      type: 'consumable',
      platformProductId: 'coins-100',
    }]);
  });

  it('derives VXShop mappings for a custom Verse8 deployment target', () => {
    expect(createVerse8CommerceProducts({
      version: 'custom-target',
      products: [{
        id: 'COINS_100',
        type: 'consumable',
        grant: { type: 'currency', currency: 'coin', amount: 100 },
        platformProductIds: { 'verse8-staging': ' coins-100-staging ' },
      }],
    }, 'verse8-staging')).toEqual([{
      id: 'COINS_100',
      type: 'consumable',
      platformProductId: 'coins-100-staging',
    }]);
  });

  it('exposes Verse8 host ads while keeping unimplemented capabilities unavailable', async () => {
    const gateway = createVerse8PlatformGateway({
      authClient: authenticatedClient(),
      resolveAdPlacementId() {
        return 'verse8-placement';
      },
    });

    const capabilities = await gateway.getCapabilities();
    expect(capabilities).toMatchObject({
      nativeAds: true,
      rewardedAds: true,
      interstitialAds: true,
      nativeLeaderboard: false,
      remoteLeaderboard: false,
      cloudSave: false,
      localizedContent: true,
      commerce: createUnsupportedCommerceCapabilities(),
    });
    expect(capabilities).not.toHaveProperty('nativeIap');
    expect(capabilities).not.toHaveProperty('subscriptionIap');
    expect(gateway.commerce).toBeUndefined();
    expect(gateway.target).toBe('verse8');
    expect(gateway.sharing).toBeUndefined();
    expect(gateway.notifications).toBeUndefined();
  });

  it('uses explicitly injected Agent8 cloud storage without a local fallback', async () => {
    const values = new Map<string, unknown>();
    const calls: string[] = [];
    const gateway = createVerse8PlatformGateway({
      authClient: authenticatedClient(),
      agent8Storage: {
        async load(input) {
          calls.push(`load:${input.key}`);
          const value = values.get(input.key);
          return value === undefined ? null : { value };
        },
        async save(input) {
          calls.push(`save:${input.key}`);
          values.set(input.key, input.value);
        },
      },
      storage: {
        getItem() {
          throw new Error('local storage must not be read');
        },
        setItem() {
          throw new Error('local storage must not be written');
        },
      },
    });

    await expect(gateway.getCapabilities()).resolves.toMatchObject({ cloudSave: true });
    await gateway.storage.save({ key: 'slot-1', value: { level: 3 } });
    await expect(gateway.storage.load({ key: 'slot-1' })).resolves.toEqual({
      value: { level: 3 },
    });
    expect(calls).toEqual(['save:slot-1', 'load:slot-1']);
  });

  it('fails closed when local storage is unavailable', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

    try {
      Reflect.deleteProperty(globalThis, 'localStorage');
      const gateway = createVerse8PlatformGateway({ authClient: authenticatedClient() });

      await expect(gateway.storage.load({ key: 'slot-1' })).rejects.toThrow(
        'Verse8 local storage is unavailable',
      );
      await expect(
        gateway.storage.save({ key: 'slot-1', value: { level: 3 } }),
      ).rejects.toThrow('Verse8 local storage is unavailable');
    } finally {
      if (descriptor === undefined) {
        Reflect.deleteProperty(globalThis, 'localStorage');
      } else {
        Object.defineProperty(globalThis, 'localStorage', descriptor);
      }
    }
  });

  it('maps Verse8 signer credentials to a server-verified identity', async () => {
    const gateway = createVerse8PlatformGateway({
      authClient: authenticatedClient(),
    });

    await expect(gateway.identity.getPlayer()).resolves.toEqual({
      playerId: credential.account,
    });
    await expect(gateway.identity.getSession?.()).resolves.toEqual({
      identityLevel: 'authenticated',
      playerId: credential.account,
      trustLevel: 'server-verified',
    });
  });

  it('maps a verified self-signed credential to platform-anonymous identity', async () => {
    const authClient: Verse8AuthClient = {
      getUser(options) {
        if (options?.requireTrustedSigner === true) {
          throw new Error('not signed by the trusted Verse8 signer');
        }

        return credential;
      },
    };
    const gateway = createVerse8PlatformGateway({ authClient });

    await expect(gateway.identity.getSession?.()).resolves.toEqual({
      identityLevel: 'platform-anonymous',
      playerId: credential.account,
      trustLevel: 'platform-asserted',
    });
  });

  it('falls back to a local guest when the auth credential is unusable', async () => {
    const gateway = createVerse8PlatformGateway({
      authClient: {
        getUser() {
          throw new Error('missing auth token');
        },
      },
    });

    await expect(gateway.identity.getPlayer()).resolves.toBeNull();
    await expect(gateway.identity.getSession?.()).resolves.toEqual({
      identityLevel: 'guest',
      trustLevel: 'local',
    });
  });

  it('sells nothing without VXShop and keeps unmapped ads and leaderboard unavailable', async () => {
    const gateway = createVerse8PlatformGateway({ authClient: authenticatedClient() });

    const capabilities = await gateway.getCapabilities();
    expect(capabilities).toMatchObject({
      nativeAds: false,
      rewardedAds: false,
      interstitialAds: false,
    });
    expect(gateway.commerce).toBeUndefined();
    expect(capabilities.commerce).toEqual(createUnsupportedCommerceCapabilities());
    // A fresh block on every read, never shared between snapshots.
    expect((await gateway.getCapabilities()).commerce).not.toBe(capabilities.commerce);
    await expect(
      gateway.ads.showRewarded({
        placementId: 'CONTINUE_AFTER_FAIL',
        idempotencyKey: 'reward-1',
      }),
    ).resolves.toEqual({ status: 'unavailable', rewardGranted: false });
    await expect(
      gateway.leaderboard.submitScore({
        leaderboardId: 'default',
        score: 1,
        runId: 'run-1',
        submittedAt: new Date().toISOString(),
      }),
    ).resolves.toEqual({ submitted: false });
  });

  it('sells nothing when VXShop lacks the authority acknowledgement, products, or purchase source', async () => {
    const purchases = { listPurchases: async () => [] };
    const products = [{
      id: 'REMOVE_ADS',
      type: 'non_consumable' as const,
      platformProductId: 'remove-ads',
    }];
    const gateways = [
      createVerse8PlatformGateway({
        authClient: authenticatedClient(),
        vxShop: {
          purchaseEventAuthority: 'client' as unknown as 'agent8-server',
          products,
          purchases,
        },
      }),
      createVerse8PlatformGateway({
        authClient: authenticatedClient(),
        vxShop: { purchaseEventAuthority: 'agent8-server', products: [], purchases },
      }),
      createVerse8PlatformGateway({
        authClient: authenticatedClient(),
        vxShop: {
          purchaseEventAuthority: 'agent8-server',
          products,
          purchases: undefined as unknown as typeof purchases,
        },
      }),
    ];

    for (const gateway of gateways) {
      expect(gateway.commerce).toBeUndefined();
      await expect(gateway.getCapabilities()).resolves.toMatchObject({
        commerce: createUnsupportedCommerceCapabilities(),
      });
    }
  });

  it('opens VXShop as launched while the Agent8 server stays authoritative', async () => {
    const shopCalls: unknown[] = [];
    const shop = createShopClient(shopCalls);
    const gateway = createVerse8PlatformGateway({
      authClient: authenticatedClient(),
      vxShop: {
        purchaseEventAuthority: 'agent8-server',
        products: [{
          id: 'REMOVE_ADS',
          type: 'non_consumable',
          platformProductId: 'remove-ads',
        }],
        purchases: { listPurchases: async () => [] },
        client: shop,
        canOpenShop: () => true,
      },
    });

    const capabilities = await gateway.getCapabilities();
    expect(capabilities).toMatchObject({
      commerce: { availability: 'available', lifecycle: { finish: 'none' } },
    });
    expect(capabilities).not.toHaveProperty('nativeIap');
    expect(capabilities).not.toHaveProperty('subscriptionIap');
    expect(gateway.commerce?.store).toBe('verse8');
    await expect(gateway.commerce?.fetchProducts({})).resolves.toMatchObject([{
      logicalId: 'REMOVE_ADS',
      store: 'verse8',
      storeSku: 'remove-ads',
      kind: 'durable',
      title: 'Remove Ads',
      description: 'Remove advertisements.',
      price: { formatted: '100 VX' },
    }]);
    // The dialog reports no result a client could trust: nothing is granted here.
    await expect(gateway.commerce?.requestPurchase({
      logicalId: 'REMOVE_ADS',
      source: 'shop',
      idempotencyKey: 'purchase-1',
    })).resolves.toEqual({ outcome: 'launched' });
    expect(shopCalls).toEqual([
      ['init', { autoRefresh: false }],
      ['refresh'],
      ['refresh'],
      ['buyItem', 'remove-ads'],
    ]);
  });

  it('fails closed when VXShop cannot open or the configured product is unavailable', async () => {
    const baseOptions = {
      purchaseEventAuthority: 'agent8-server' as const,
      products: [{
        id: 'REMOVE_ADS',
        type: 'non_consumable' as const,
        platformProductId: 'remove-ads',
      }],
      purchases: { listPurchases: async () => [] },
    };
    const request = {
      logicalId: 'REMOVE_ADS',
      source: 'shop' as const,
    };
    const standaloneCalls: unknown[] = [];
    const standaloneGateway = createVerse8PlatformGateway({
      authClient: authenticatedClient(),
      vxShop: {
        ...baseOptions,
        client: createShopClient(standaloneCalls),
        canOpenShop: () => false,
      },
    });

    await expect(standaloneGateway.commerce?.requestPurchase({
      ...request,
      idempotencyKey: 'purchase-standalone',
    })).resolves.toMatchObject({
      outcome: 'failed',
      error: { code: 'CONFIGURATION_REQUIRED', storeCode: 'VERSE8_SHOP_UNAVAILABLE' },
    });

    const throwingCalls: unknown[] = [];
    const throwingAvailabilityGateway = createVerse8PlatformGateway({
      authClient: authenticatedClient(),
      vxShop: {
        ...baseOptions,
        client: createShopClient(throwingCalls),
        canOpenShop() {
          throw new Error('host inspection failed');
        },
      },
    });

    // The reconciler turns a provider throw into a failed outcome; no shop opens either way.
    await expect(throwingAvailabilityGateway.commerce?.requestPurchase({
      ...request,
      idempotencyKey: 'purchase-host-error',
    })).rejects.toThrow('host inspection failed');

    const missingProductCalls: unknown[] = [];
    const missingProductGateway = createVerse8PlatformGateway({
      authClient: authenticatedClient(),
      vxShop: {
        ...baseOptions,
        products: [{
          id: 'COINS_100',
          type: 'consumable',
          platformProductId: 'missing-product',
        }],
        client: createShopClient(missingProductCalls),
        canOpenShop: () => true,
      },
    });

    await expect(missingProductGateway.commerce?.requestPurchase({
      logicalId: 'COINS_100',
      source: 'shop',
      idempotencyKey: 'purchase-missing',
    })).resolves.toMatchObject({
      outcome: 'failed',
      error: { code: 'ITEM_UNAVAILABLE', storeCode: 'VERSE8_PRODUCT_NOT_LISTED' },
    });
    for (const calls of [standaloneCalls, throwingCalls, missingProductCalls]) {
      expect(calls).not.toContainEqual(['buyItem', expect.anything()]);
    }
  });

  it('turns rewarded callbacks into evidence candidates without trusting reward values', async () => {
    const calls: unknown[] = [];
    const native = createNativePresentation();
    const gateway = createVerse8PlatformGateway({
      authClient: authenticatedClient(),
      adPresentation: native.source,
      adsClient: createAdsClient({
        async showRewarded(input) {
          calls.push(input);
          setTimeout(() => native.emit({ requestId: input.requestId ?? '', sequence: 1, state: 'closed' }), 0);
          return {
            status: 'rewarded',
            requestId: 'reward-1',
            reward: {
              amount: 999_999,
              type: 'untrusted-client-value',
            },
            platform: 'web',
          };
        },
      }),
      adsTimeoutMs: 12_000,
      resolveAdPlacementId(placementId) {
        return placementId === 'CONTINUE_AFTER_FAIL' ? 'rewarded_continue' : undefined;
      },
    });

    const reward = await gateway.ads.showRewarded({
      placementId: 'CONTINUE_AFTER_FAIL',
      idempotencyKey: 'reward-1',
    });

    expect(reward).toEqual({
      status: 'completed',
      rewardGranted: false,
      evidence: {
        schema: 'verse8.ads.reward.v1',
        payload: {
          requestId: 'reward-1',
          placementId: 'rewarded_continue',
        },
      },
    });
    // A grant-shaped result would let a gateway consumer bypass the ledger.
    expect(reward).not.toHaveProperty('ledgerEntryId');
    expect(calls).toEqual([
      {
        placementId: 'rewarded_continue',
        timeoutMs: 12_000,
        requestId: 'reward-1',
        meta: {
          logicalPlacementId: 'CONTINUE_AFTER_FAIL',
        },
      },
    ]);
  });

  it('maps dismissed and unsupported host outcomes without producing grant evidence', async () => {
    const native = createNativePresentation();
    const dismissedGateway = createVerse8PlatformGateway({
      authClient: authenticatedClient(),
      adPresentation: native.source,
      adsClient: createAdsClient({
        async showRewarded(input) {
          return {
            status: 'dismissed',
            requestId: input.requestId ?? '',
          };
        },
        async showInterstitial(input) {
          return {
            status: 'dismissed',
            requestId: input.requestId ?? '',
          };
        },
      }),
      resolveAdPlacementId() {
        return 'verse8-placement';
      },
    });

    await expect(
      dismissedGateway.ads.showRewarded({
        placementId: 'CONTINUE_AFTER_FAIL',
        idempotencyKey: 'dismissed',
      }),
    ).resolves.toEqual({ status: 'skipped', rewardGranted: false });
    await expect(
      dismissedGateway.ads.showInterstitial?.({
        placementId: 'STAGE_END_INTERSTITIAL',
      }),
    ).resolves.toEqual({ status: 'shown' });

    const unsupportedGateway = createVerse8PlatformGateway({
      authClient: authenticatedClient(),
      adPresentation: native.source,
      adsClient: createAdsClient({
        async showRewarded(input) {
          return {
            status: 'failed',
            requestId: input.requestId ?? '',
            error: { code: 'unsupported_env' },
          };
        },
      }),
      resolveAdPlacementId() {
        return 'verse8-placement';
      },
    });

    await expect(
      unsupportedGateway.ads.showRewarded({
        placementId: 'CONTINUE_AFTER_FAIL',
        idempotencyKey: 'unsupported',
      }),
    ).resolves.toEqual({ status: 'unavailable', rewardGranted: false });
  });

  it('persists local data with a Verse8-specific namespace', async () => {
    const values = new Map<string, string>();
    const gateway = createVerse8PlatformGateway({
      authClient: authenticatedClient(),
      storage: {
        getItem(key) {
          return values.get(key) ?? null;
        },
        setItem(key, value) {
          values.set(key, value);
        },
      },
    });

    await gateway.storage.save({ key: 'save:v1', value: { coins: 25 } });

    expect(values.get(`mpgd:verse8:${credential.account}:save:v1`)).toBe('{"coins":25}');
    await expect(gateway.storage.load({ key: 'save:v1' })).resolves.toEqual({
      value: { coins: 25 },
    });

    const guestGateway = createVerse8PlatformGateway({
      authClient: {
        getUser() {
          throw new Error('missing auth token');
        },
      },
      storage: {
        getItem(key) {
          return values.get(key) ?? null;
        },
        setItem(key, value) {
          values.set(key, value);
        },
      },
    });

    await guestGateway.storage.save({ key: 'save:v1', value: { coins: 0 } });

    expect(values.get('mpgd:verse8:guest:save:v1')).toBe('{"coins":0}');
    await expect(gateway.storage.load({ key: 'save:v1' })).resolves.toEqual({
      value: { coins: 25 },
    });
  });

  it('translates iframe visibility changes into lifecycle events', () => {
    let listener: (() => void) | undefined;
    let hidden = false;
    const visibility: Verse8VisibilitySource = {
      get hidden() {
        return hidden;
      },
      addEventListener(_type, callback) {
        listener = callback;
      },
      removeEventListener() {},
    };
    const gateway = createVerse8PlatformGateway({
      authClient: authenticatedClient(),
      visibility,
    });
    const calls: string[] = [];

    gateway.lifecycle.onPause(() => calls.push('pause'));
    gateway.lifecycle.onResume(() => calls.push('resume'));
    hidden = true;
    listener?.();
    hidden = false;
    listener?.();

    expect(calls).toEqual(['pause', 'resume']);
  });
});

function authenticatedClient(): Verse8AuthClient {
  return {
    getUser() {
      return credential;
    },
  };
}

function createAdsClient(
  overrides: Partial<Verse8AdsClient> = {},
): Verse8AdsClient {
  return {
    async showRewarded() {
      return {
        status: 'failed',
        requestId: 'default-rewarded-request',
        error: { code: 'platform_error' },
      };
    },
    async showInterstitial() {
      return {
        status: 'failed',
        requestId: 'default-interstitial-request',
        error: { code: 'platform_error' },
      };
    },
    ...overrides,
  };
}

function createShopClient(calls: unknown[]): Verse8VXShopClient {
  const item = {
    productId: 'remove-ads',
    name: 'Remove Ads',
    description: 'Remove advertisements.',
    price: 100,
    purchasable: true,
    purchaseLimitReached: false,
  };

  return {
    init(options) {
      calls.push(['init', options]);
    },
    getItem(productId) {
      return productId === item.productId ? item : undefined;
    },
    getItems() {
      return [item];
    },
    buyItem(productId) {
      calls.push(['buyItem', productId]);
    },
    async refresh() {
      calls.push(['refresh']);
    },
  };
}

function createNativePresentation(): { source: Verse8AdPresentationSource; emit(
  event: Verse8AdPresentationEvent,
): void
} {
  const listeners = new Set<(event: Verse8AdPresentationEvent) => void>();
  return {
    source: {
      subscribe(listener) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    },
    emit(event) {
      for (const listener of listeners) {
        listener(event);
      }
    },
  };
}

describe('adapter-verse8 platform analytics', () => {
  it('reports platform analytics as unsupported and drops every log', async () => {
    const gateway = createVerse8PlatformGateway({ authClient: authenticatedClient() });
    await expect(gateway.analytics?.getStatus()).resolves.toEqual({
      provider: 'none',
      state: 'unsupported',
      logTypes: [],
    });
    await expect(gateway.analytics?.log({ logName: 'play_start', logType: 'event' })).resolves.toBe(false);
  });
});
