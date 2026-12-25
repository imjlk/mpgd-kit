/**
 * Browser-only SDK 3 development substitute.
 *
 * Vite aliases the native Apps in Toss module to this file only for explicit
 * local wrapper development. It intentionally exposes no ads, promotions, or
 * commerce: those paths must be verified in the Toss app sandbox/console.
 */

const localStorageValues = new Map<string, string>();

function unsupported(): boolean {
  return false;
}

function noOpSubscription(): () => void {
  return () => {};
}

/**
 * Local browsers have no native safe-area constant. Throwing preserves the
 * wrapper's CSS `env(safe-area-inset-*)` fallback while keeping ESM exports in
 * parity with the SDK surface consumed by the adapter.
 */
export const SafeArea = {
  get(): never {
    throw new Error('SafeArea is unavailable in the Apps in Toss local mock.');
  },
  subscribe(_input: { readonly onEvent: (insets: unknown) => void }): () => void {
    return noOpSubscription();
  },
};

export const Storage = {
  async getItem(key: string): Promise<string | null> {
    return localStorageValues.get(key) ?? null;
  },
  async setItem(key: string, value: string): Promise<void> {
    localStorageValues.set(key, value);
  },
  async removeItem(key: string): Promise<void> {
    localStorageValues.delete(key);
  },
};

export const User = {
  async getAnonymousKey(): Promise<{ readonly type: 'HASH'; readonly hash: string }> {
    return { type: 'HASH', hash: 'ait-local-player' };
  },
};

export async function getUserKeyForGame(): Promise<{ readonly type: 'HASH'; readonly hash: string }> {
  return User.getAnonymousKey();
}

export async function getTossShareLink(): Promise<string> {
  return globalThis.location?.href ?? 'https://localhost/';
}

export async function share(): Promise<void> {}

export function isMinVersionSupported(): boolean {
  return false;
}

/**
 * Local browsers have no Toss console; logs only reach the developer console.
 * `isMinVersionSupported` answers false, so the host bridge treats this as a
 * Toss app older than 5.208.0 and drops `event` logs before they get here.
 */
function localAnalyticsLog(params: unknown): Promise<void> {
  console.debug('[mpgd/adapter-ait] local analytics log', params);
  return Promise.resolve();
}

export const Analytics = {
  log: localAnalyticsLog,
  screen: localAnalyticsLog,
  click: localAnalyticsLog,
  impression: localAnalyticsLog,
};

/** Local browsers have no Toss haptics; the effect only reaches the developer console. */
export const Device = {
  async triggerHaptic(options: { readonly type: string }): Promise<void> {
    console.debug('[mpgd/adapter-ait] local haptic', options.type);
  },
};

export const grantPromotionRewardForGame = Object.assign(async (): Promise<'ERROR'> => 'ERROR', {
  isSupported: unsupported,
});

export const Notification = {
  requestAgreement: Object.assign((_callbacks: unknown): (() => void) => noOpSubscription(), {
    isSupported: unsupported,
  }),
};

/** Local browsers have no launch scheme URL; the host bridge then reads the page URL. */
export const Environment = {
  get initialURL(): string {
    return '';
  },
};

export const loadFullScreenAd = Object.assign(
  (_callbacks: unknown): (() => void) => noOpSubscription(),
  { isSupported: unsupported },
);

export const showFullScreenAd = Object.assign(
  (_callbacks: unknown): (() => void) => noOpSubscription(),
  { isSupported: unsupported },
);

export const TossAds = {
  initialize: Object.assign((_options: unknown): void => {}, { isSupported: unsupported }),
  attachBanner: Object.assign(
    (_adGroupId: string, _target: string | HTMLElement, _options?: unknown) => ({
      destroy(): void {},
    }),
    { isSupported: unsupported },
  ),
  destroy: Object.assign((_slotId: string): void => {}, { isSupported: unsupported }),
  destroyAll: Object.assign((): void => {}, { isSupported: unsupported }),
};

export async function openGameCenterLeaderboard(): Promise<void> {}

export async function submitGameCenterLeaderBoardScore(): Promise<{ readonly statusCode: 'ERROR' }> {
  return { statusCode: 'ERROR' };
}

export const IAP = {
  createOneTimePurchaseOrder: Object.assign(
    (_callbacks: unknown): (() => void) => noOpSubscription(),
    { isSupported: unsupported },
  ),
  getProductItemList: Object.assign(
    async (): Promise<{ readonly products: readonly unknown[] }> => ({ products: [] }),
    { isSupported: unsupported },
  ),
  getPendingOrders: Object.assign(
    async (): Promise<{ readonly orders: readonly unknown[] }> => ({ orders: [] }),
    { isSupported: unsupported },
  ),
  completeProductGrant: Object.assign(async (): Promise<boolean> => false, {
    isSupported: unsupported,
  }),
};
