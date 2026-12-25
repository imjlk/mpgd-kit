import type { ProductCatalog } from '@mpgd/catalog';

import {
  createDevelopmentGameServicesEvidenceVerifier,
  createGameServicesBackend,
  InMemoryGameServicesStore,
  type EntitlementLedgerGrant,
  type VerifyPurchaseRequest,
} from './index';
import {
  createInMemoryMicrosoftStoreRecoveryOwnershipStore,
  createMicrosoftStoreCollectionsClient,
  createMicrosoftStorePurchaseBoundary,
  microsoftStoreCollectionsConsumeUrl,
  microsoftStoreCollectionsQueryUrl,
  microsoftStoreDigitalGoodsEvidenceSchema,
  type CreateMicrosoftStorePurchaseBoundaryInput,
  type MicrosoftStoreCollectionsClient,
  type MicrosoftStoreCollectionsCredentials,
  type MicrosoftStoreConsumptionReceipt,
  type MicrosoftStoreRecoveryOwnershipStore,
} from './microsoft-store-purchase';

const assert = {
  equal(actual: unknown, expected: unknown, context = ''): void {
    if (actual !== expected) {
      throw new Error(`Expected ${String(expected)}, received ${String(actual)}. ${context}`);
    }
  },
  deepEqual(actual: unknown, expected: unknown): void {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      throw new Error(`Expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}.`);
    }
  },
  throws(callback: () => unknown, pattern: RegExp): void {
    try {
      callback();
    } catch (error) {
      if (error instanceof Error && pattern.test(error.message)) {
        return;
      }
      throw error;
    }
    throw new Error(`Expected callback to throw ${String(pattern)}.`);
  },
};

const inAppOfferToken = 'ttokdoku_hint_pack_20';
const storeId = '9N0000000001';
const collectionItemId = 'collection-item-20';
// Collections v9 examples serialize datetime fields with an explicit UTC offset.
const modifiedDate = '2030-01-02T03:04:05.0000000+00:00';
const credentials = {
  accessToken: 'entra-service-token',
  userStoreId: 'server-resolved-user-store-id',
  accountBindingId: 'store-account-link-1',
} as const satisfies MicrosoftStoreCollectionsCredentials;
const catalog = {
  version: 'microsoft-store-test',
  products: [
    {
      id: 'HINT_PACK_20',
      type: 'consumable',
      grant: { type: 'resource', resource: 'hint', amount: 20 },
      platformProductIds: { 'microsoft-store': inAppOfferToken },
    },
  ],
} as const satisfies ProductCatalog;
const placements = { version: 'microsoft-store-test', placements: [] } as const;

class TrackingStore extends InMemoryGameServicesStore {
  constructor(private readonly events: string[]) {
    super();
  }

  override recordEntitlementGrant(input: EntitlementLedgerGrant) {
    this.events.push(`ledger:${input.idempotencyKey}`);
    return super.recordEntitlementGrant(input);
  }
}

class FixtureCollectionsClient implements MicrosoftStoreCollectionsClient {
  readonly events: string[];
  readonly consumeTrackingIds: string[] = [];
  nextConsumeResponse: unknown;
  nextQueryError: unknown;
  queryResponse: unknown = {
    items: [
      {
        id: collectionItemId,
        modifiedDate,
        productId: storeId,
        productKind: 'UnmanagedConsumable',
        quantity: 1,
        status: 'Active',
        transactionId: 'provider-order-id',
      },
    ],
  };

  constructor(events: string[]) {
    this.events = events;
  }

  async queryProduct(input: { readonly storeId: string }): Promise<unknown> {
    this.events.push(`provider:query:${input.storeId}`);
    if (this.nextQueryError !== undefined) {
      const error = this.nextQueryError;
      this.nextQueryError = undefined;
      throw error;
    }
    return structuredClone(this.queryResponse);
  }

  async consumeProduct(input: {
    readonly storeId: string;
    readonly trackingId: string;
  }): Promise<unknown> {
    this.events.push(`provider:consume:${input.storeId}`);
    this.consumeTrackingIds.push(input.trackingId);
    if (this.nextConsumeResponse !== undefined) {
      const response = this.nextConsumeResponse;
      this.nextConsumeResponse = undefined;
      return response;
    }
    return {
      itemId: collectionItemId,
      productId: input.storeId,
      transactionId: 'consume-transaction-id',
      trackingId: input.trackingId,
      newQuantity: 0,
    };
  }
}

function createRequest(overrides: Partial<VerifyPurchaseRequest> = {}): VerifyPurchaseRequest {
  return {
    target: 'microsoft-store',
    playerId: 'player-microsoft-store',
    productId: 'HINT_PACK_20',
    platformTransactionId: inAppOfferToken,
    idempotencyKey: 'microsoft-store-purchase-1',
    purchasedAt: '2030-01-02T03:04:05.000Z',
    evidence: {
      schema: microsoftStoreDigitalGoodsEvidenceSchema,
      payload: {
        itemId: inAppOfferToken,
        purchaseToken: inAppOfferToken,
      },
    },
    ...overrides,
  };
}

function createHarness(input: {
  readonly events?: string[];
  readonly sandbox?: string;
  readonly store?: TrackingStore;
  readonly storeIds?: Readonly<Record<string, string>>;
  readonly catalog?: ProductCatalog;
  readonly historicalProductMappings?: Readonly<Record<
    string,
    readonly { readonly inAppOfferToken: string; readonly storeId: string }[]
  >>;
  readonly resolveCredentials?: (
    playerId: string,
    signal: AbortSignal,
  ) => Promise<MicrosoftStoreCollectionsCredentials> | MicrosoftStoreCollectionsCredentials;
  readonly recoveryOwnershipStore?: MicrosoftStoreRecoveryOwnershipStore;
  readonly persistConsumptionReceipt?: CreateMicrosoftStorePurchaseBoundaryInput['persistConsumptionReceipt'];
  readonly onRelease?: () => void;
  readonly collectionsClient?: MicrosoftStoreCollectionsClient;
} = {}) {
  const events = input.events ?? [];
  const client = new FixtureCollectionsClient(events);
  const boundary = createMicrosoftStorePurchaseBoundary({
    client: input.collectionsClient ?? client,
    inAppOfferTokens: {
      HINT_PACK_20: input.catalog?.products[0]?.platformProductIds['microsoft-store']
        ?? inAppOfferToken,
    },
    storeIds: input.storeIds ?? { HINT_PACK_20: storeId },
    ...(input.persistConsumptionReceipt === undefined ? {} : { persistConsumptionReceipt: input.persistConsumptionReceipt }),
    ...(input.historicalProductMappings === undefined
      ? {}
      : { historicalProductMappings: input.historicalProductMappings }),
    resolveCredentials: input.resolveCredentials ?? (() => ({
      ...credentials,
      ...(input.sandbox === undefined ? {} : { sandbox: input.sandbox }),
    })),
    recoveryOwnershipStore: input.recoveryOwnershipStore ?? {
      async claim(ownership) {
        return ownership;
      },
      async get(ownership) {
        return {
          ...ownership,
          generation: ownership.generation ?? 'default-recovery-generation',
          providerPurchaseId:
            `microsoft-store:${ownership.storeId}:${collectionItemId}:${modifiedDate}`,
        };
      },
      async release() { input.onRelease?.(); },
    },
    now: () => '2030-01-02T03:04:06.000Z',
  });
  const developmentVerifier = createDevelopmentGameServicesEvidenceVerifier();
  const store = input.store ?? new TrackingStore(events);
  const backend = createGameServicesBackend({
    catalog: input.catalog ?? catalog,
    placements,
    store,
    evidenceVerifier: {
      verifyPurchase: (verificationInput) => boundary.verifyPurchase(verificationInput),
      verifyAdReward: (verificationInput) => (
        developmentVerifier.verifyAdReward(verificationInput)
      ),
    },
    purchaseGrantFinalizer: boundary,
    now: () => '2030-01-02T03:04:07.000Z',
  });
  return { backend, boundary, client, events, store };
}

function createRecoveryOwnershipInput(
  playerId: string,
  purchasedInAppOfferToken = inAppOfferToken,
  idempotencyKey = 'recovery-generation-1',
) {
  return {
    playerId,
    productId: 'HINT_PACK_20',
    inAppOfferToken,
    purchaseToken: purchasedInAppOfferToken,
    idempotencyKey,
    evidence: {
      schema: microsoftStoreDigitalGoodsEvidenceSchema,
      payload: {
        itemId: purchasedInAppOfferToken,
        purchaseToken: purchasedInAppOfferToken,
      },
    },
    signal: new AbortController().signal,
  } as const;
}

const durableRecoveryOwnership = createInMemoryMicrosoftStoreRecoveryOwnershipStore();
const ownershipHarness = createHarness({ recoveryOwnershipStore: durableRecoveryOwnership });
assert.deepEqual(
  await ownershipHarness.boundary.hasRecoveryOwnership(
    createRecoveryOwnershipInput('player-microsoft-store'),
  ),
  { status: 'denied' },
);

const trustedTokenOwnershipStore = createInMemoryMicrosoftStoreRecoveryOwnershipStore();
const trustedTokenOwnershipHarness = createHarness({
  recoveryOwnershipStore: trustedTokenOwnershipStore,
});
assert.deepEqual(
  await trustedTokenOwnershipHarness.boundary.claimRecoveryOwnership({
    ...createRecoveryOwnershipInput('player-attacker'),
    inAppOfferToken: 'attacker-controlled-token',
  }),
  { status: 'denied' },
);
assert.deepEqual(
  await trustedTokenOwnershipHarness.boundary.claimRecoveryOwnership(
    createRecoveryOwnershipInput('player-microsoft-store'),
  ),
  { status: 'granted', idempotencyKey: 'recovery-generation-1' },
);

const historicalOwnershipStore = createInMemoryMicrosoftStoreRecoveryOwnershipStore();
const historicalOwnershipHarness = createHarness({
  recoveryOwnershipStore: historicalOwnershipStore,
  historicalProductMappings: {
    HINT_PACK_20: [
      {
        inAppOfferToken: 'ttokdoku_hint_pack_20_legacy',
        storeId: '9N0000000000',
      },
    ],
  },
});
historicalOwnershipHarness.client.queryResponse = {
  items: [{
    id: collectionItemId,
    modifiedDate,
    productId: '9N0000000000',
    productKind: 'UnmanagedConsumable',
    quantity: 1,
    status: 'Active',
  }],
};
assert.deepEqual(
  await historicalOwnershipHarness.boundary.claimRecoveryOwnership(
    createRecoveryOwnershipInput(
      'player-microsoft-store',
      'ttokdoku_hint_pack_20_legacy',
    ),
  ),
  { status: 'granted', idempotencyKey: 'recovery-generation-1' },
);
assert.deepEqual(
  await historicalOwnershipHarness.boundary.hasRecoveryOwnership(
    createRecoveryOwnershipInput(
      'player-microsoft-store',
      'ttokdoku_hint_pack_20_legacy',
    ),
  ),
  { status: 'granted', idempotencyKey: 'recovery-generation-1' },
);
const historicalRecoveryWithGeneration = createRecoveryOwnershipInput(
  'player-microsoft-store',
  'ttokdoku_hint_pack_20_legacy',
);
const {
  idempotencyKey: ignoredRecoveryGeneration,
  ...generationlessHistoricalRecovery
} = historicalRecoveryWithGeneration;
void ignoredRecoveryGeneration;
assert.deepEqual(
  await historicalOwnershipHarness.boundary.hasRecoveryOwnership(
    generationlessHistoricalRecovery,
  ),
  { status: 'granted', idempotencyKey: 'recovery-generation-1' },
);
assert.deepEqual(
  await historicalOwnershipHarness.boundary.claimRecoveryOwnership(
    createRecoveryOwnershipInput('player-microsoft-store', 'unknown-token'),
  ),
  { status: 'denied' },
);
ownershipHarness.events.length = 0;
const unclaimedRecoveryResult = await ownershipHarness.backend.purchases.verifyPurchase(
  createRequest({ idempotencyKey: 'unclaimed-recovery' }),
);
assert.equal(unclaimedRecoveryResult.verified, false);
assert.equal(unclaimedRecoveryResult.reason, 'MICROSOFT_STORE_RECOVERY_OWNERSHIP_REQUIRED');
assert.deepEqual(ownershipHarness.events, []);
assert.deepEqual(
  await ownershipHarness.boundary.claimRecoveryOwnership(
    createRecoveryOwnershipInput(
      'player-microsoft-store',
      inAppOfferToken,
      'claimed-recovery',
    ),
  ),
  { status: 'granted', idempotencyKey: 'claimed-recovery' },
);
assert.deepEqual(
  await ownershipHarness.boundary.claimRecoveryOwnership(
    createRecoveryOwnershipInput(
      'player-microsoft-store',
      inAppOfferToken,
      'replacement-generation',
    ),
  ),
  { status: 'denied' },
);
assert.deepEqual(
  await ownershipHarness.boundary.claimRecoveryOwnership(
    createRecoveryOwnershipInput('player-other', inAppOfferToken, 'claimed-recovery'),
  ),
  { status: 'denied' },
);
ownershipHarness.client.queryResponse = { items: [] };
assert.deepEqual(
  await ownershipHarness.boundary.hasRecoveryOwnership(
    createRecoveryOwnershipInput('player-microsoft-store', inAppOfferToken, 'claimed-recovery'),
  ),
  { status: 'granted', idempotencyKey: 'claimed-recovery' },
);
assert.deepEqual(
  await ownershipHarness.boundary.hasRecoveryOwnership(
    createRecoveryOwnershipInput('player-microsoft-store', inAppOfferToken, 'wrong-generation'),
  ),
  { status: 'denied' },
);
const {
  idempotencyKey: ignoredMissingPurchaseGeneration,
  ...generationlessMissingPurchase
} = createRecoveryOwnershipInput('player-microsoft-store');
void ignoredMissingPurchaseGeneration;
assert.deepEqual(
  await ownershipHarness.boundary.hasRecoveryOwnership(generationlessMissingPurchase),
  { status: 'unavailable' },
);
ownershipHarness.client.queryResponse = {
  items: [{
    id: collectionItemId,
    modifiedDate,
    productId: storeId,
    productKind: 'UnmanagedConsumable',
    quantity: 1,
    status: 'Active',
  }],
};
const claimedRecoveryResult = await ownershipHarness.backend.purchases.verifyPurchase(
  createRequest({ idempotencyKey: 'claimed-recovery' }),
);
assert.equal(claimedRecoveryResult.verified, true);
assert.equal(
  claimedRecoveryResult.finalization?.status,
  'completed',
  'claimedRecoveryResult: ' + JSON.stringify(claimedRecoveryResult.finalization),
);
assert.deepEqual(
  await ownershipHarness.boundary.hasRecoveryOwnership(
    createRecoveryOwnershipInput(
      'player-microsoft-store',
      inAppOfferToken,
      'claimed-recovery',
    ),
  ),
  { status: 'denied' },
);

const unavailableOwnershipHarness = createHarness({
  resolveCredentials() {
    throw new Error('identity unavailable');
  },
});
assert.deepEqual(
  await unavailableOwnershipHarness.boundary.claimRecoveryOwnership(
    createRecoveryOwnershipInput('player-microsoft-store'),
  ),
  { status: 'unavailable' },
);

const unavailableOwnershipStoreHarness = createHarness({
  recoveryOwnershipStore: {
    async claim() {
      throw new Error('ownership store unavailable');
    },
    async get() {
      throw new Error('ownership store unavailable');
    },
    async release() {},
  },
});
assert.deepEqual(
  await unavailableOwnershipStoreHarness.boundary.claimRecoveryOwnership(
    createRecoveryOwnershipInput('player-microsoft-store'),
  ),
  { status: 'unavailable' },
);

let sandboxOwnershipClaimCount = 0;
const sandboxOwnershipHarness = createHarness({
  sandbox: 'XDKS.1',
  recoveryOwnershipStore: {
    async claim(ownership) {
      sandboxOwnershipClaimCount += 1;
      return ownership;
    },
    async get() {
      throw new Error('must not read ownership for unsupported sandbox');
    },
    async release() {},
  },
});
assert.deepEqual(
  await sandboxOwnershipHarness.boundary.claimRecoveryOwnership(
    createRecoveryOwnershipInput('player-microsoft-store'),
  ),
  { status: 'denied' },
);
assert.equal(sandboxOwnershipClaimCount, 0);

const generationOwnershipStore = createInMemoryMicrosoftStoreRecoveryOwnershipStore();
const oldGeneration = {
  accountBindingHash: 'binding-hash',
  storeId,
  playerId: 'player-microsoft-store',
  generation: 'old-generation',
  providerPurchaseId: 'provider-purchase-old',
} as const;
const newGeneration = { ...oldGeneration, generation: 'new-generation' } as const;
assert.deepEqual(await generationOwnershipStore.claim(oldGeneration), oldGeneration);
assert.deepEqual(await generationOwnershipStore.claim(newGeneration), oldGeneration);
const newPurchase = {
  ...newGeneration,
  providerPurchaseId: 'provider-purchase-new',
} as const;
assert.equal(
  await generationOwnershipStore.claim({ ...newPurchase, playerId: 'player-other' }),
  undefined,
);
assert.deepEqual(await generationOwnershipStore.claim(newPurchase), oldGeneration);
await generationOwnershipStore.release(oldGeneration);
assert.equal(await generationOwnershipStore.get(newPurchase), undefined);
assert.deepEqual(await generationOwnershipStore.claim(newPurchase), newPurchase);

const advancedOwnershipStore = createInMemoryMicrosoftStoreRecoveryOwnershipStore();
const advancedOwnershipHarness = createHarness({
  recoveryOwnershipStore: advancedOwnershipStore,
});
advancedOwnershipHarness.client.consumeProduct = async () => {
  throw new Error('consume still pending');
};
assert.deepEqual(
  await advancedOwnershipHarness.boundary.claimRecoveryOwnership(
    createRecoveryOwnershipInput('player-microsoft-store', inAppOfferToken, 'stale-generation'),
  ),
  { status: 'granted', idempotencyKey: 'stale-generation' },
);
const unconsumedGrant = await advancedOwnershipHarness.backend.purchases.verifyPurchase(
  createRequest({ idempotencyKey: 'stale-generation' }),
);
assert.equal(unconsumedGrant.verified, true);
assert.equal(unconsumedGrant.alreadyProcessed, false);
assert.equal(unconsumedGrant.finalization?.status, 'pending');
assert.equal(
  advancedOwnershipHarness.events.filter((event) => event === 'ledger:stale-generation').length,
  1,
);
const nextModifiedDate = '2030-01-02T04:04:05.0000000+00:00';
advancedOwnershipHarness.client.queryResponse = {
  items: [{
    id: collectionItemId,
    modifiedDate: nextModifiedDate,
    productId: storeId,
    productKind: 'UnmanagedConsumable',
    quantity: 1,
    status: 'Active',
    transactionId: 'provider-order-id',
  }],
};
assert.deepEqual(
  await advancedOwnershipHarness.boundary.claimRecoveryOwnership(
    createRecoveryOwnershipInput('player-microsoft-store', inAppOfferToken, 'fresh-generation'),
  ),
  { status: 'denied' },
);
const { idempotencyKey: ignoredFreshGeneration, ...generationlessRefresh } =
  createRecoveryOwnershipInput('player-microsoft-store');
void ignoredFreshGeneration;
assert.deepEqual(
  await advancedOwnershipHarness.boundary.hasRecoveryOwnership(generationlessRefresh),
  { status: 'granted', idempotencyKey: 'stale-generation' },
);
const refreshedGrant = await advancedOwnershipHarness.backend.purchases.verifyPurchase(
  createRequest({ idempotencyKey: 'fresh-generation' }),
);
assert.equal(refreshedGrant.verified, false);
assert.equal(refreshedGrant.reason, 'MICROSOFT_STORE_RECOVERY_OWNERSHIP_REQUIRED');
assert.equal(
  advancedOwnershipHarness.events.filter((event) => event.startsWith('ledger:')).length,
  1,
);
const replayedGrant = await advancedOwnershipHarness.backend.purchases.verifyPurchase(
  createRequest({ idempotencyKey: 'stale-generation' }),
);
assert.equal(replayedGrant.verified, true);
assert.equal(replayedGrant.alreadyProcessed, true);
assert.equal(
  advancedOwnershipHarness.events.filter((event) => event.startsWith('ledger:')).length,
  1,
);
advancedOwnershipHarness.client.queryResponse = {
  items: [{
    id: 'collection-item-20-next',
    modifiedDate: nextModifiedDate,
    productId: storeId,
    productKind: 'UnmanagedConsumable',
    quantity: 1,
    status: 'Active',
  }],
};
assert.deepEqual(
  await advancedOwnershipHarness.boundary.claimRecoveryOwnership(
    createRecoveryOwnershipInput('player-microsoft-store', inAppOfferToken, 'fresh-generation'),
  ),
  { status: 'denied' },
);
assert.deepEqual(
  await advancedOwnershipHarness.boundary.hasRecoveryOwnership(generationlessRefresh),
  { status: 'denied' },
);
const rotatedItemGrant = await advancedOwnershipHarness.backend.purchases.verifyPurchase(
  createRequest({ idempotencyKey: 'fresh-generation' }),
);
assert.equal(rotatedItemGrant.verified, false);
assert.equal(
  advancedOwnershipHarness.events.filter((event) => event.startsWith('ledger:')).length,
  1,
);

// An already-granted exact generation must still finalize after Collections rotates the
// item and transaction ids. The stored verification id stays the ledger key, so the
// rotated listing is not a second grant. A different generation stays denied until release.
const rotatedGeneration = 'exact-rotated-generation';
const rotatedCollectionItemId = 'collection-item-20-rotated';
const rotatedTransactionId = 'rotated-order-id';
const rotatedOwnership = createInMemoryMicrosoftStoreRecoveryOwnershipStore();
let rotatedReleaseAllowed = false;
const rotatedHarness = createHarness({
  recoveryOwnershipStore: {
    claim: (ownership) => rotatedOwnership.claim(ownership),
    get: (ownership) => rotatedOwnership.get(ownership),
    async release(ownership) {
      if (!rotatedReleaseAllowed) {
        throw new Error('ownership release unavailable');
      }
      await rotatedOwnership.release(ownership);
    },
  },
});
assert.deepEqual(
  await rotatedHarness.boundary.claimRecoveryOwnership(
    createRecoveryOwnershipInput('player-microsoft-store', inAppOfferToken, rotatedGeneration),
  ),
  { status: 'granted', idempotencyKey: rotatedGeneration },
);
const rotatedFirstGrant = await rotatedHarness.backend.purchases.verifyPurchase(
  createRequest({ idempotencyKey: rotatedGeneration }),
);
assert.equal(rotatedFirstGrant.verified, true);
assert.equal(rotatedFirstGrant.alreadyProcessed, false);
assert.equal(rotatedFirstGrant.finalization?.status, 'pending');
assert.equal(
  rotatedFirstGrant.finalization?.reason,
  'MICROSOFT_STORE_RECOVERY_OWNERSHIP_RELEASE_UNAVAILABLE',
);
const rotatedLedgerBefore = await rotatedHarness.store.listEntitlementTransactions();
assert.equal(rotatedLedgerBefore.length, 1);
const rotatedVerificationId = rotatedLedgerBefore[0]?.evidenceVerificationId;
assert.equal(
  rotatedVerificationId,
  `microsoft-store:${storeId}:${collectionItemId}:provider-order-id`,
);
rotatedHarness.client.queryResponse = {
  items: [{
    id: rotatedCollectionItemId,
    modifiedDate: nextModifiedDate,
    productId: storeId,
    productKind: 'UnmanagedConsumable',
    quantity: 1,
    status: 'Active',
    transactionId: rotatedTransactionId,
  }],
};
assert.deepEqual(
  await rotatedHarness.boundary.claimRecoveryOwnership(
    createRecoveryOwnershipInput('player-microsoft-store', inAppOfferToken, 'fresh-after-rotation'),
  ),
  { status: 'denied' },
);
assert.deepEqual(
  await rotatedHarness.boundary.hasRecoveryOwnership(
    createRecoveryOwnershipInput('player-microsoft-store', inAppOfferToken, rotatedGeneration),
  ),
  { status: 'granted', idempotencyKey: rotatedGeneration },
);
const { idempotencyKey: ignoredRotatedGeneration, ...rotatedGenerationless } =
  createRecoveryOwnershipInput('player-microsoft-store');
void ignoredRotatedGeneration;
assert.deepEqual(
  await rotatedHarness.boundary.hasRecoveryOwnership(
    rotatedGenerationless,
  ),
  { status: 'denied' },
);
const rotatedFreshGrant = await rotatedHarness.backend.purchases.verifyPurchase(
  createRequest({ idempotencyKey: 'fresh-after-rotation' }),
);
assert.equal(rotatedFreshGrant.verified, false);
assert.equal((await rotatedHarness.store.listEntitlementTransactions()).length, 1);
rotatedReleaseAllowed = true;
const rotatedExactRetry = await rotatedHarness.backend.purchases.verifyPurchase(
  createRequest({ idempotencyKey: rotatedGeneration }),
);
assert.equal(rotatedExactRetry.verified, true);
assert.equal(rotatedExactRetry.alreadyProcessed, true);
assert.equal(rotatedExactRetry.ledgerEntryId, rotatedFirstGrant.ledgerEntryId);
assert.equal(rotatedExactRetry.finalization?.status, 'completed');
assert.equal(rotatedExactRetry.finalization?.action, 'consume');
const rotatedLedgerAfter = await rotatedHarness.store.listEntitlementTransactions();
assert.equal(rotatedLedgerAfter.length, 1);
assert.equal(rotatedLedgerAfter[0]?.evidenceVerificationId, rotatedVerificationId);
assert.equal(rotatedHarness.client.consumeTrackingIds.length, 2);
assert.equal(
  rotatedHarness.client.consumeTrackingIds[0],
  rotatedHarness.client.consumeTrackingIds[1],
);
assert.deepEqual(
  await rotatedHarness.boundary.hasRecoveryOwnership(
    createRecoveryOwnershipInput('player-microsoft-store', inAppOfferToken, rotatedGeneration),
  ),
  { status: 'denied' },
);
assert.deepEqual(
  await rotatedHarness.boundary.claimRecoveryOwnership(
    createRecoveryOwnershipInput('player-microsoft-store', inAppOfferToken, 'purchase-after-release'),
  ),
  { status: 'granted', idempotencyKey: 'purchase-after-release' },
);

// The same exact generation can consume when the retry echo uses the rotated item id.
// The ledger key remains the stored verification id.
const echoedOwnership = createInMemoryMicrosoftStoreRecoveryOwnershipStore();
let echoedReleaseAllowed = false;
const echoedHarness = createHarness({
  recoveryOwnershipStore: {
    claim: (ownership) => echoedOwnership.claim(ownership),
    get: (ownership) => echoedOwnership.get(ownership),
    async release(ownership) {
      if (!echoedReleaseAllowed) {
        throw new Error('ownership release unavailable');
      }
      await echoedOwnership.release(ownership);
    },
  },
});
echoedHarness.client.consumeProduct = async () => {
  throw new Error('consume still pending');
};
assert.deepEqual(
  await echoedHarness.boundary.claimRecoveryOwnership(
    createRecoveryOwnershipInput('player-microsoft-store', inAppOfferToken, 'echo-generation'),
  ),
  { status: 'granted', idempotencyKey: 'echo-generation' },
);
const echoedFirstGrant = await echoedHarness.backend.purchases.verifyPurchase(
  createRequest({ idempotencyKey: 'echo-generation' }),
);
assert.equal(echoedFirstGrant.verified, true);
assert.equal(echoedFirstGrant.finalization?.status, 'pending');
assert.equal((await echoedHarness.store.listEntitlementTransactions()).length, 1);
echoedHarness.client.queryResponse = {
  items: [{
    id: rotatedCollectionItemId,
    modifiedDate: nextModifiedDate,
    productId: storeId,
    productKind: 'UnmanagedConsumable',
    quantity: 1,
    status: 'Active',
    transactionId: rotatedTransactionId,
  }],
};
const echoedFreshGrant = await echoedHarness.backend.purchases.verifyPurchase(
  createRequest({ idempotencyKey: 'echo-fresh-generation' }),
);
assert.equal(echoedFreshGrant.verified, false);
assert.equal((await echoedHarness.store.listEntitlementTransactions()).length, 1);
echoedReleaseAllowed = true;
echoedHarness.client.consumeProduct = async (input) => {
  echoedHarness.events.push(`provider:consume:${input.storeId}`);
  echoedHarness.client.consumeTrackingIds.push(input.trackingId);
  return {
    itemId: rotatedCollectionItemId,
    productId: input.storeId,
    trackingId: input.trackingId,
    newQuantity: 1,
  };
};
const echoedRetry = await echoedHarness.backend.purchases.verifyPurchase(
  createRequest({ idempotencyKey: 'echo-generation' }),
);
assert.equal(echoedRetry.verified, true);
assert.equal(echoedRetry.alreadyProcessed, true);
assert.equal(echoedRetry.ledgerEntryId, echoedFirstGrant.ledgerEntryId);
assert.equal(
  echoedRetry.finalization?.status,
  'completed',
  JSON.stringify(echoedRetry.finalization),
);
assert.equal((await echoedHarness.store.listEntitlementTransactions()).length, 1);
assert.equal(
  (await echoedHarness.store.listEntitlementTransactions())[0]?.evidenceVerificationId,
  `microsoft-store:${storeId}:${collectionItemId}:provider-order-id`,
);

// A repurchase whose tracking-id retry reports the current balance, not a second
// consume, releases the stale claim and then admits the new generation.
const repurchaseOwnership = createInMemoryMicrosoftStoreRecoveryOwnershipStore();
const repurchaseHarness = createHarness({
  recoveryOwnershipStore: repurchaseOwnership,
});
assert.deepEqual(
  await repurchaseHarness.boundary.claimRecoveryOwnership(
    createRecoveryOwnershipInput('player-microsoft-store', inAppOfferToken, 'first-purchase'),
  ),
  { status: 'granted', idempotencyKey: 'first-purchase' },
);
repurchaseHarness.client.consumeProduct = async () => {
  throw new Error('release still pending');
};
const firstPurchase = await repurchaseHarness.backend.purchases.verifyPurchase(
  createRequest({ idempotencyKey: 'first-purchase' }),
);
assert.equal(firstPurchase.verified, true);
assert.equal((await repurchaseHarness.store.listEntitlementTransactions()).length, 1);
repurchaseHarness.client.queryResponse = {
  items: [{
    id: rotatedCollectionItemId,
    modifiedDate: nextModifiedDate,
    productId: storeId,
    productKind: 'UnmanagedConsumable',
    quantity: 1,
    status: 'Active',
    transactionId: rotatedTransactionId,
  }],
};
repurchaseHarness.client.consumeProduct = async (input) => ({
  itemId: rotatedCollectionItemId,
  productId: input.storeId,
  trackingId: input.trackingId,
  newQuantity: 1,
});
const fulfilledRetry = await repurchaseHarness.backend.purchases.verifyPurchase(
  createRequest({ idempotencyKey: 'first-purchase' }),
);
assert.equal(fulfilledRetry.verified, true);
assert.equal(fulfilledRetry.alreadyProcessed, true);
assert.equal(
  fulfilledRetry.finalization?.status,
  'completed',
  JSON.stringify(fulfilledRetry.finalization),
);
assert.equal((await repurchaseHarness.store.listEntitlementTransactions()).length, 1);
assert.deepEqual(
  await repurchaseHarness.boundary.claimRecoveryOwnership(
    createRecoveryOwnershipInput('player-microsoft-store', inAppOfferToken, 'repurchase'),
  ),
  { status: 'granted', idempotencyKey: 'repurchase' },
);
const repurchaseGrant = await repurchaseHarness.backend.purchases.verifyPurchase(
  createRequest({ idempotencyKey: 'repurchase' }),
);
assert.equal(repurchaseGrant.verified, true);
assert.equal(repurchaseGrant.alreadyProcessed, false);
const repurchaseRows = await repurchaseHarness.store.listEntitlementTransactions();
assert.equal(
  repurchaseRows.length,
  2,
  repurchaseRows.map((row) => `${row.idempotencyKey}:${row.evidenceVerificationId}`).join(' | '),
);
assert.equal(
  repurchaseRows[0]?.evidenceVerificationId,
  `microsoft-store:${storeId}:${collectionItemId}:provider-order-id`,
);
if (repurchaseRows[1]?.evidenceVerificationId === repurchaseRows[0]?.evidenceVerificationId) {
  throw new Error('repurchase reused the fulfilled verification id');
}

// A tracking-id retry is a prior-fulfillment confirmation only when Consume
// reports a numeric current balance and the granted item. A missing or
// malformed balance, or an unrelated item, must keep the claim.
const confirmationOwnership = createInMemoryMicrosoftStoreRecoveryOwnershipStore();
const confirmationHarness = createHarness({
  recoveryOwnershipStore: confirmationOwnership,
});
assert.deepEqual(
  await confirmationHarness.boundary.claimRecoveryOwnership(
    createRecoveryOwnershipInput(
      'player-microsoft-store',
      inAppOfferToken,
      'confirmation-generation',
    ),
  ),
  { status: 'granted', idempotencyKey: 'confirmation-generation' },
);
confirmationHarness.client.consumeProduct = async () => {
  throw new Error('first consume still pending');
};
const confirmationGrant = await confirmationHarness.backend.purchases.verifyPurchase(
  createRequest({ idempotencyKey: 'confirmation-generation' }),
);
assert.equal(confirmationGrant.verified, true);
assert.equal(confirmationGrant.finalization?.status, 'pending');
assert.equal((await confirmationHarness.store.listEntitlementTransactions()).length, 1);
for (const response of [
  { name: 'omitted-balance', body: {} },
  { name: 'null-balance', body: { newQuantity: null, itemId: collectionItemId } },
  { name: 'string-balance', body: { newQuantity: '1', itemId: collectionItemId } },
  { name: 'fractional-balance', body: { newQuantity: 1.5, itemId: collectionItemId } },
  { name: 'negative-balance', body: { newQuantity: -1, itemId: collectionItemId } },
  { name: 'unrelated-item', body: { newQuantity: 1, itemId: 'other-item' } },
  { name: 'missing-item', body: { newQuantity: 1 } },
]) {
  confirmationHarness.client.consumeProduct = async (input) => ({
    ...response.body,
    trackingId: input.trackingId,
  });
  const retry = await confirmationHarness.backend.purchases.verifyPurchase(
    createRequest({ idempotencyKey: 'confirmation-generation' }),
  );
  assert.equal(retry.verified, true, response.name);
  assert.equal(retry.alreadyProcessed, true, response.name);
  assert.equal(
    retry.finalization?.status,
    'pending',
    `${response.name}:${JSON.stringify(retry.finalization)}`,
  );
  assert.equal(
    retry.finalization?.reason,
    'MICROSOFT_STORE_CONSUME_RESPONSE_MISMATCH',
    response.name,
  );
}
assert.deepEqual(
  await confirmationHarness.boundary.claimRecoveryOwnership(
    createRecoveryOwnershipInput(
      'player-microsoft-store',
      inAppOfferToken,
      'confirmation-repurchase',
    ),
  ),
  { status: 'denied' },
);
assert.equal((await confirmationHarness.store.listEntitlementTransactions()).length, 1);
confirmationHarness.client.consumeProduct = async (input) => ({
  itemId: collectionItemId,
  productId: input.storeId,
  trackingId: input.trackingId,
  newQuantity: 1,
});
const confirmedRetry = await confirmationHarness.backend.purchases.verifyPurchase(
  createRequest({ idempotencyKey: 'confirmation-generation' }),
);
assert.equal(confirmedRetry.verified, true);
assert.equal(confirmedRetry.alreadyProcessed, true);
assert.equal(
  confirmedRetry.finalization?.status,
  'completed',
  JSON.stringify(confirmedRetry.finalization),
);
assert.equal((await confirmationHarness.store.listEntitlementTransactions()).length, 1);

// Without transactionId, modifiedDate distinguishes a later purchase. While the
// claim is unreleased, a changed date must not mint a generation or a ledger row.
const dateFenceOwnership = createInMemoryMicrosoftStoreRecoveryOwnershipStore();
const dateFenceHarness = createHarness({
  recoveryOwnershipStore: dateFenceOwnership,
});
dateFenceHarness.client.queryResponse = {
  items: [{
    id: collectionItemId,
    modifiedDate,
    productId: storeId,
    productKind: 'UnmanagedConsumable',
    quantity: 1,
    status: 'Active',
  }],
};
dateFenceHarness.client.consumeProduct = async () => {
  throw new Error('consume still pending');
};
assert.deepEqual(
  await dateFenceHarness.boundary.claimRecoveryOwnership(
    createRecoveryOwnershipInput('player-microsoft-store', inAppOfferToken, 'date-generation'),
  ),
  { status: 'granted', idempotencyKey: 'date-generation' },
);
const dateGrant = await dateFenceHarness.backend.purchases.verifyPurchase(
  createRequest({ idempotencyKey: 'date-generation' }),
);
assert.equal(dateGrant.verified, true);
assert.equal(dateGrant.alreadyProcessed, false);
const dateRowsBefore = await dateFenceHarness.store.listEntitlementTransactions();
assert.equal(dateRowsBefore.length, 1);
const dateVerificationId = dateRowsBefore[0]?.evidenceVerificationId;
assert.equal(dateVerificationId, `microsoft-store:${storeId}:${collectionItemId}:${modifiedDate}`);
dateFenceHarness.client.queryResponse = {
  items: [{
    id: collectionItemId,
    modifiedDate: nextModifiedDate,
    productId: storeId,
    productKind: 'UnmanagedConsumable',
    quantity: 1,
    status: 'Active',
  }],
};
assert.deepEqual(
  await dateFenceHarness.boundary.claimRecoveryOwnership(
    createRecoveryOwnershipInput(
      'player-microsoft-store',
      inAppOfferToken,
      'date-fresh-generation',
    ),
  ),
  { status: 'denied' },
);
const { idempotencyKey: ignoredDateGeneration, ...dateGenerationless } =
  createRecoveryOwnershipInput('player-microsoft-store');
void ignoredDateGeneration;
assert.deepEqual(
  await dateFenceHarness.boundary.hasRecoveryOwnership(
    dateGenerationless,
  ),
  { status: 'granted', idempotencyKey: 'date-generation' },
);
const dateFreshGrant = await dateFenceHarness.backend.purchases.verifyPurchase(
  createRequest({ idempotencyKey: 'date-fresh-generation' }),
);
assert.equal(dateFreshGrant.verified, false);
assert.equal(dateFreshGrant.reason, 'MICROSOFT_STORE_RECOVERY_OWNERSHIP_REQUIRED');
const dateReplay = await dateFenceHarness.backend.purchases.verifyPurchase(
  createRequest({ idempotencyKey: 'date-generation' }),
);
assert.equal(dateReplay.verified, true);
assert.equal(dateReplay.alreadyProcessed, true);
assert.equal(dateReplay.ledgerEntryId, dateGrant.ledgerEntryId);
assert.equal((await dateFenceHarness.store.listEntitlementTransactions()).length, 1);
assert.equal(
  (await dateFenceHarness.store.listEntitlementTransactions())[0]?.evidenceVerificationId,
  dateVerificationId,
);
dateFenceHarness.client.consumeProduct = async (input) => ({
  itemId: collectionItemId,
  productId: input.storeId,
  trackingId: input.trackingId,
  newQuantity: 0,
});
const dateFinalized = await dateFenceHarness.backend.purchases.verifyPurchase(
  createRequest({ idempotencyKey: 'date-generation' }),
);
assert.equal(dateFinalized.verified, true);
assert.equal(dateFinalized.alreadyProcessed, true);
assert.equal(dateFinalized.finalization?.status, 'completed');
assert.equal((await dateFenceHarness.store.listEntitlementTransactions()).length, 1);
assert.equal(
  (await dateFenceHarness.store.listEntitlementTransactions())[0]?.evidenceVerificationId,
  dateVerificationId,
);

// After that claim is consumed and released, the same item id with a new
// modifiedDate and no transactionId is a new purchase and grants once.
const dateRepurchaseOwnership = createInMemoryMicrosoftStoreRecoveryOwnershipStore();
const dateRepurchaseHarness = createHarness({
  recoveryOwnershipStore: dateRepurchaseOwnership,
});
dateRepurchaseHarness.client.queryResponse = {
  items: [{
    id: collectionItemId,
    modifiedDate,
    productId: storeId,
    productKind: 'UnmanagedConsumable',
    quantity: 1,
    status: 'Active',
  }],
};
assert.deepEqual(
  await dateRepurchaseHarness.boundary.claimRecoveryOwnership(
    createRecoveryOwnershipInput('player-microsoft-store', inAppOfferToken, 'date-first'),
  ),
  { status: 'granted', idempotencyKey: 'date-first' },
);
const dateFirst = await dateRepurchaseHarness.backend.purchases.verifyPurchase(
  createRequest({ idempotencyKey: 'date-first' }),
);
assert.equal(dateFirst.verified, true);
assert.equal(dateFirst.alreadyProcessed, false);
assert.equal(dateFirst.finalization?.status, 'completed');
const dateFirstRows = await dateRepurchaseHarness.store.listEntitlementTransactions();
assert.equal(dateFirstRows.length, 1);
assert.equal(
  dateFirstRows[0]?.evidenceVerificationId,
  `microsoft-store:${storeId}:${collectionItemId}:${modifiedDate}`,
);
dateRepurchaseHarness.client.queryResponse = {
  items: [{
    id: collectionItemId,
    modifiedDate: nextModifiedDate,
    productId: storeId,
    productKind: 'UnmanagedConsumable',
    quantity: 1,
    status: 'Active',
  }],
};
assert.deepEqual(
  await dateRepurchaseHarness.boundary.claimRecoveryOwnership(
    createRecoveryOwnershipInput('player-microsoft-store', inAppOfferToken, 'date-repurchase'),
  ),
  { status: 'granted', idempotencyKey: 'date-repurchase' },
);
const dateRepurchase = await dateRepurchaseHarness.backend.purchases.verifyPurchase(
  createRequest({ idempotencyKey: 'date-repurchase' }),
);
assert.equal(dateRepurchase.verified, true);
assert.equal(dateRepurchase.alreadyProcessed, false);
const dateRepurchaseRows = await dateRepurchaseHarness.store.listEntitlementTransactions();
assert.equal(
  dateRepurchaseRows.length,
  2,
  dateRepurchaseRows.map((row) => `${row.idempotencyKey}:${row.evidenceVerificationId}`).join(' | '),
);
assert.equal(
  dateRepurchaseRows[1]?.evidenceVerificationId,
  `microsoft-store:${storeId}:${collectionItemId}:${nextModifiedDate}`,
);
if (dateRepurchaseRows[1]?.evidenceVerificationId === dateRepurchaseRows[0]?.evidenceVerificationId) {
  throw new Error('repurchase without transactionId reused the fulfilled verification id');
}

const legacyVerificationId =
  `microsoft-store:${storeId}:${collectionItemId}:${modifiedDate}`;
const legacyEvents: string[] = [];
const legacyHarness = createHarness({ events: legacyEvents });
legacyHarness.client.nextConsumeResponse = {
  itemId: collectionItemId,
  trackingId: 'legacy-tracking',
  newQuantity: 0,
};
const legacyGrant = await legacyHarness.backend.purchases.verifyPurchase(
  createRequest({ idempotencyKey: 'legacy-generation' }),
);
assert.equal(legacyGrant.verified, true);
assert.equal(legacyGrant.alreadyProcessed, false);
const legacyRows = await legacyHarness.store.listEntitlementTransactions();
assert.equal(legacyRows.length, 1);
assert.equal(legacyRows[0]?.evidenceVerificationId, legacyVerificationId);
legacyHarness.client.queryResponse = {
  items: [{
    id: collectionItemId,
    modifiedDate: nextModifiedDate,
    productId: storeId,
    productKind: 'UnmanagedConsumable',
    quantity: 1,
    status: 'Active',
    transactionId: 'provider-order-id',
  }],
};
const legacyReplay = await legacyHarness.backend.purchases.verifyPurchase(
  createRequest({ idempotencyKey: 'legacy-generation-retry' }),
);
assert.equal(legacyReplay.verified, true);
assert.equal(legacyReplay.alreadyProcessed, true);
assert.equal(legacyReplay.ledgerEntryId, legacyGrant.ledgerEntryId);
assert.equal((await legacyHarness.store.listEntitlementTransactions()).length, 1);
assert.equal(legacyEvents.filter((event) => event.startsWith('ledger:')).length, 1);

// A changed collection item is not a new purchase while the previous claim is unreleased,
// even when the item id is long enough to have previously minted a hashed generation.
const boundedRecoveryHarness = createHarness({
  recoveryOwnershipStore: createInMemoryMicrosoftStoreRecoveryOwnershipStore(),
});
await boundedRecoveryHarness.boundary.claimRecoveryOwnership(
  createRecoveryOwnershipInput('player-microsoft-store', inAppOfferToken, 'earlier-checkout'),
);
boundedRecoveryHarness.client.queryResponse = {
  items: [{
    id: `collection-${'a'.repeat(240)}`,
    modifiedDate,
    productId: storeId,
    productKind: 'UnmanagedConsumable',
    quantity: 1,
    status: 'Active',
  }],
};
const { idempotencyKey: _previousGeneration, ...withoutGeneration } =
  createRecoveryOwnershipInput('player-microsoft-store');
assert.deepEqual(await boundedRecoveryHarness.boundary.hasRecoveryOwnership(
  withoutGeneration,
), { status: 'denied' });
assert.deepEqual(boundedRecoveryHarness.events, [
  `provider:query:${storeId}`,
  `provider:query:${storeId}`,
]);

const oversizedGenerationHarness = createHarness({
  recoveryOwnershipStore: createInMemoryMicrosoftStoreRecoveryOwnershipStore(),
});
assert.deepEqual(
  await oversizedGenerationHarness.boundary.claimRecoveryOwnership(
    createRecoveryOwnershipInput('player-microsoft-store', inAppOfferToken, 'x'.repeat(257)),
  ),
  { status: 'denied' },
);
assert.deepEqual(oversizedGenerationHarness.events, []);

const completed = createHarness();
const completedResult = await completed.backend.purchases.verifyPurchase(createRequest());
assert.equal(completedResult.verified, true);
assert.equal(
  completedResult.finalization?.status,
  'completed',
  'completedResult: ' + JSON.stringify(completedResult.finalization),
);
assert.equal(completedResult.finalization?.action, 'consume');
assert.deepEqual(completed.events, [
  `provider:query:${storeId}`,
  'ledger:microsoft-store-purchase-1',
  `provider:consume:${storeId}`,
]);

const releaseUnavailable = createHarness({
  recoveryOwnershipStore: {
    async claim(ownership) {
      return ownership;
    },
    async get(ownership) {
      return {
        ...ownership,
        generation: 'release-generation',
        providerPurchaseId:
          `microsoft-store:${ownership.storeId}:${collectionItemId}:${modifiedDate}`,
      };
    },
    async release() {
      throw new Error('ownership release unavailable');
    },
  },
});
const releaseUnavailableResult = await releaseUnavailable.backend.purchases.verifyPurchase(
  createRequest({ idempotencyKey: 'release-generation' }),
);
assert.equal(releaseUnavailableResult.verified, true);
assert.equal(releaseUnavailableResult.finalization?.status, 'pending');
assert.equal(
  releaseUnavailableResult.finalization?.reason,
  'MICROSOFT_STORE_RECOVERY_OWNERSHIP_RELEASE_UNAVAILABLE',
);
assert.deepEqual(releaseUnavailable.events, [
  `provider:query:${storeId}`,
  'ledger:release-generation',
  `provider:consume:${storeId}`,
]);

const wrongKind = createHarness();
wrongKind.client.queryResponse = {
  items: [
    {
      id: collectionItemId,
      modifiedDate,
      productId: storeId,
      productKind: 'Durable',
      quantity: 1,
      status: 'Active',
    },
  ],
};
const wrongKindResult = await wrongKind.backend.purchases.verifyPurchase(createRequest());
assert.equal(wrongKindResult.verified, false);
assert.equal(wrongKindResult.reason, 'MICROSOFT_STORE_PRODUCT_KIND_MISMATCH');
assert.deepEqual(wrongKind.events, [`provider:query:${storeId}`]);

let missingMappingRejected = false;
try {
  createHarness({ storeIds: { HINT_PACK_120: '9N0000000002' } });
} catch (error) {
  missingMappingRejected = error instanceof TypeError
    && error.message
      === 'Microsoft Store Digital Goods mapping requires a Store ID: HINT_PACK_20';
}
assert.equal(missingMappingRejected, true);

const historicalInAppOfferToken = 'ttokdoku_hint_pack_20_legacy';
const historicalStoreId = '9N0000000000';
const historicalMapping = createHarness({
  historicalProductMappings: {
    HINT_PACK_20: [
      {
        inAppOfferToken: historicalInAppOfferToken,
        storeId: historicalStoreId,
      },
    ],
  },
});
historicalMapping.client.queryResponse = {
  items: [{
    id: collectionItemId,
    modifiedDate,
    productId: historicalStoreId,
    productKind: 'UnmanagedConsumable',
    quantity: 1,
    status: 'Active',
  }],
};
const historicalMappingResult = await historicalMapping.backend.purchases.verifyPurchase(
  createRequest({
    platformTransactionId: historicalInAppOfferToken,
    idempotencyKey: 'historical-product-mapping',
    evidence: {
      schema: microsoftStoreDigitalGoodsEvidenceSchema,
      payload: {
        itemId: historicalInAppOfferToken,
        purchaseToken: historicalInAppOfferToken,
      },
    },
  }),
);
assert.equal(historicalMappingResult.verified, true);
assert.equal(
  historicalMappingResult.finalization?.status,
  'completed',
  'historicalMappingResult: ' + JSON.stringify(historicalMappingResult.finalization),
);
assert.deepEqual(historicalMapping.events, [
  `provider:query:${historicalStoreId}`,
  'ledger:historical-product-mapping',
  `provider:consume:${historicalStoreId}`,
]);

const unknownHistoricalToken = createHarness();
const unknownHistoricalTokenResult = await unknownHistoricalToken.backend.purchases.verifyPurchase(
  createRequest({
    platformTransactionId: historicalInAppOfferToken,
    idempotencyKey: 'unknown-historical-product-mapping',
    evidence: {
      schema: microsoftStoreDigitalGoodsEvidenceSchema,
      payload: {
        itemId: historicalInAppOfferToken,
        purchaseToken: historicalInAppOfferToken,
      },
    },
  }),
);
assert.equal(unknownHistoricalTokenResult.verified, false);
assert.equal(
  unknownHistoricalTokenResult.reason,
  'MICROSOFT_STORE_DIGITAL_GOODS_EVIDENCE_REQUIRED',
);
assert.deepEqual(unknownHistoricalToken.events, []);

const notPropagated = createHarness();
notPropagated.client.queryResponse = {};
const notPropagatedResult = await notPropagated.backend.purchases.verifyPurchase(
  createRequest({ idempotencyKey: 'not-propagated' }),
);
assert.equal(notPropagatedResult.verified, false);
assert.equal(notPropagatedResult.reason, 'MICROSOFT_STORE_PURCHASE_NOT_PROPAGATED');
assert.deepEqual(notPropagated.events, [`provider:query:${storeId}`]);

const emptyItems = createHarness();
emptyItems.client.queryResponse = { items: [] };
const emptyItemsResult = await emptyItems.backend.purchases.verifyPurchase(
  createRequest({ idempotencyKey: 'empty-items' }),
);
assert.equal(emptyItemsResult.verified, false);
assert.equal(emptyItemsResult.reason, 'MICROSOFT_STORE_PURCHASE_NOT_PROPAGATED');
assert.deepEqual(emptyItems.events, [`provider:query:${storeId}`]);

const multipleUnits = createHarness();
multipleUnits.client.queryResponse = {
  items: [
    {
      id: collectionItemId,
      modifiedDate,
      productId: storeId,
      productKind: 'UnmanagedConsumable',
      quantity: 2,
      status: 'Active',
    },
  ],
};
const multipleUnitsResult = await multipleUnits.backend.purchases.verifyPurchase(
  createRequest({ idempotencyKey: 'multiple-units' }),
);
assert.equal(multipleUnitsResult.verified, false);
assert.equal(multipleUnitsResult.reason, 'MICROSOFT_STORE_PURCHASE_QUANTITY_MISMATCH');
assert.deepEqual(multipleUnits.events, [`provider:query:${storeId}`]);

const collectionsUnavailable = createHarness();
collectionsUnavailable.client.nextQueryError = new Error('provider unavailable');
const collectionsUnavailableResult = await collectionsUnavailable.backend.purchases.verifyPurchase(
  createRequest({ idempotencyKey: 'collections-unavailable' }),
);
assert.equal(collectionsUnavailableResult.verified, false);
assert.equal(collectionsUnavailableResult.reason, 'MICROSOFT_STORE_COLLECTIONS_UNAVAILABLE');
assert.deepEqual(collectionsUnavailable.events, [`provider:query:${storeId}`]);

const credentialsUnavailable = createHarness({
  resolveCredentials() {
    throw new Error('identity service unavailable');
  },
});
const credentialsUnavailableResult = await credentialsUnavailable.backend.purchases.verifyPurchase(
  createRequest({ idempotencyKey: 'credentials-unavailable' }),
);
assert.equal(credentialsUnavailableResult.verified, false);
assert.equal(credentialsUnavailableResult.reason, 'MICROSOFT_STORE_CREDENTIALS_UNAVAILABLE');
assert.deepEqual(credentialsUnavailable.events, []);

const invalidCredentials = createHarness({
  resolveCredentials: () => ({ ...credentials, accessToken: ' ' }),
});
const invalidCredentialsResult = await invalidCredentials.backend.purchases.verifyPurchase(
  createRequest({ idempotencyKey: 'invalid-credentials' }),
);
assert.equal(invalidCredentialsResult.verified, false);
assert.equal(invalidCredentialsResult.reason, 'MICROSOFT_STORE_CREDENTIALS_INVALID');
assert.deepEqual(invalidCredentials.events, []);

const untrustedToken = createHarness();
const untrustedTokenResult = await untrustedToken.backend.purchases.verifyPurchase(
  createRequest({
    platformTransactionId: 'client-invented-transaction',
  }),
);
assert.equal(untrustedTokenResult.verified, false);
assert.equal(untrustedTokenResult.reason, 'MICROSOFT_STORE_DIGITAL_GOODS_EVIDENCE_REQUIRED');
assert.deepEqual(untrustedToken.events, []);

const sandbox = createHarness({ sandbox: 'XDKS.1' });
const sandboxResult = await sandbox.backend.purchases.verifyPurchase(
  createRequest({ idempotencyKey: 'sandbox-purchase' }),
);
assert.equal(sandboxResult.verified, false);
assert.equal(sandboxResult.reason, 'MICROSOFT_STORE_XSTS_REQUIRED_FOR_SANDBOX');
assert.deepEqual(sandbox.events, []);

let credentialResolutionCount = 0;
const invalidFinalizationCredentials = createHarness({
  resolveCredentials: () => {
    credentialResolutionCount += 1;
    return credentialResolutionCount === 1 ? credentials : { ...credentials, userStoreId: '' };
  },
});
const invalidFinalizationCredentialsResult =
  await invalidFinalizationCredentials.backend.purchases.verifyPurchase(
    createRequest({ idempotencyKey: 'invalid-finalization-credentials' }),
  );
assert.equal(invalidFinalizationCredentialsResult.verified, true);
assert.equal(invalidFinalizationCredentialsResult.finalization?.status, 'pending');
assert.equal(
  invalidFinalizationCredentialsResult.finalization?.reason,
  'MICROSOFT_STORE_CREDENTIALS_INVALID',
);
assert.deepEqual(invalidFinalizationCredentials.events, [
  `provider:query:${storeId}`,
  'ledger:invalid-finalization-credentials',
]);

let changedBindingResolutionCount = 0;
const changedFinalizationBinding = createHarness({
  resolveCredentials: () => {
    changedBindingResolutionCount += 1;
    return changedBindingResolutionCount === 1
      ? credentials
      : { ...credentials, accountBindingId: 'store-account-link-2' };
  },
});
const changedFinalizationBindingResult =
  await changedFinalizationBinding.backend.purchases.verifyPurchase(
    createRequest({ idempotencyKey: 'changed-finalization-binding' }),
  );
assert.equal(changedFinalizationBindingResult.verified, true);
assert.equal(changedFinalizationBindingResult.finalization?.status, 'pending');
assert.equal(
  changedFinalizationBindingResult.finalization?.reason,
  'MICROSOFT_STORE_ACCOUNT_BINDING_CHANGED',
);
assert.deepEqual(changedFinalizationBinding.events, [
  `provider:query:${storeId}`,
  'ledger:changed-finalization-binding',
]);

let renewedUserStoreIdResolutionCount = 0;
const renewedUserStoreId = createHarness({
  resolveCredentials: () => {
    renewedUserStoreIdResolutionCount += 1;
    return renewedUserStoreIdResolutionCount === 1
      ? credentials
      : { ...credentials, userStoreId: 'renewed-user-store-id-for-the-same-account' };
  },
});
const renewedUserStoreIdResult = await renewedUserStoreId.backend.purchases.verifyPurchase(
  createRequest({ idempotencyKey: 'renewed-user-store-id' }),
);
assert.equal(renewedUserStoreIdResult.verified, true);
assert.equal(
  renewedUserStoreIdResult.finalization?.status,
  'completed',
  'renewedUserStoreIdResult: ' + JSON.stringify(renewedUserStoreIdResult.finalization),
);
assert.deepEqual(renewedUserStoreId.events, [
  `provider:query:${storeId}`,
  'ledger:renewed-user-store-id',
  `provider:consume:${storeId}`,
]);

const consumeRecovery = createHarness();
consumeRecovery.client.nextConsumeResponse = { malformed: true };
const pendingConsume = await consumeRecovery.backend.purchases.verifyPurchase(
  createRequest({ idempotencyKey: 'consume-recovery-original' }),
);
const { evidence: ignoredRecoveryEvidence, ...evidenceLessRecoveryRequest } = createRequest({
  idempotencyKey: 'consume-recovery-original',
});
void ignoredRecoveryEvidence;
const recoveredConsume = await consumeRecovery.backend.purchases.verifyPurchase(
  evidenceLessRecoveryRequest,
);
assert.equal(pendingConsume.verified, true);
assert.equal(pendingConsume.finalization?.status, 'pending');
assert.equal(recoveredConsume.verified, true);
assert.equal(recoveredConsume.alreadyProcessed, true);
assert.equal(
  recoveredConsume.finalization?.status,
  'completed',
  'recoveredConsume: ' + JSON.stringify(recoveredConsume.finalization),
);
assert.deepEqual(consumeRecovery.events, [
  `provider:query:${storeId}`,
  'ledger:consume-recovery-original',
  `provider:consume:${storeId}`,
  `provider:consume:${storeId}`,
]);
assert.equal(consumeRecovery.client.consumeTrackingIds.length, 2);
assert.equal(
  consumeRecovery.client.consumeTrackingIds[0],
  consumeRecovery.client.consumeTrackingIds[1],
);

const migratedStoreEvents: string[] = [];
const beforeStoreIdMigration = createHarness({ events: migratedStoreEvents });
beforeStoreIdMigration.client.nextConsumeResponse = { malformed: true };
const beforeStoreIdMigrationResult = await beforeStoreIdMigration.backend.purchases.verifyPurchase(
  createRequest({ idempotencyKey: 'store-id-migration' }),
);
const afterStoreIdMigration = createHarness({
  events: migratedStoreEvents,
  store: beforeStoreIdMigration.store,
  storeIds: { HINT_PACK_20: '9N0000000009' },
});
const afterStoreIdMigrationResult = await afterStoreIdMigration.backend.purchases.verifyPurchase(
  createRequest({ idempotencyKey: 'store-id-migration' }),
);
assert.equal(beforeStoreIdMigrationResult.finalization?.status, 'pending');
assert.equal(afterStoreIdMigrationResult.verified, true);
assert.equal(afterStoreIdMigrationResult.alreadyProcessed, true);
assert.equal(
  afterStoreIdMigrationResult.finalization?.status,
  'completed',
  'afterStoreIdMigrationResult: ' + JSON.stringify(afterStoreIdMigrationResult.finalization),
);
assert.deepEqual(migratedStoreEvents, [
  `provider:query:${storeId}`,
  'ledger:store-id-migration',
  `provider:consume:${storeId}`,
  `provider:consume:${storeId}`,
]);

const offerTokenMigrationEvents: string[] = [];
const legacyCatalog = {
  ...catalog,
  products: [
    {
      ...catalog.products[0],
      platformProductIds: { 'microsoft-store': historicalInAppOfferToken },
    },
  ],
} satisfies ProductCatalog;
const beforeOfferTokenMigration = createHarness({
  events: offerTokenMigrationEvents,
  catalog: legacyCatalog,
  storeIds: { HINT_PACK_20: historicalStoreId },
});
beforeOfferTokenMigration.client.queryResponse = {
  items: [{
    id: collectionItemId,
    modifiedDate,
    productId: historicalStoreId,
    productKind: 'UnmanagedConsumable',
    quantity: 1,
    status: 'Active',
  }],
};
beforeOfferTokenMigration.client.nextConsumeResponse = { malformed: true };
const beforeOfferTokenMigrationResult =
  await beforeOfferTokenMigration.backend.purchases.verifyPurchase(
    createRequest({
      platformTransactionId: historicalInAppOfferToken,
      idempotencyKey: 'offer-token-migration-original',
      evidence: {
        schema: microsoftStoreDigitalGoodsEvidenceSchema,
        payload: {
          itemId: historicalInAppOfferToken,
          purchaseToken: historicalInAppOfferToken,
        },
      },
    }),
  );
const afterOfferTokenMigration = createHarness({
  events: offerTokenMigrationEvents,
  store: beforeOfferTokenMigration.store,
  historicalProductMappings: {
    HINT_PACK_20: [
      {
        inAppOfferToken: historicalInAppOfferToken,
        storeId: historicalStoreId,
      },
    ],
  },
});
afterOfferTokenMigration.client.queryResponse = structuredClone(
  beforeOfferTokenMigration.client.queryResponse,
);
const afterOfferTokenMigrationResult =
  await afterOfferTokenMigration.backend.purchases.verifyPurchase(
    createRequest({
      platformTransactionId: historicalInAppOfferToken,
      idempotencyKey: 'offer-token-migration-recovery',
      evidence: {
        schema: microsoftStoreDigitalGoodsEvidenceSchema,
        payload: {
          itemId: historicalInAppOfferToken,
          purchaseToken: historicalInAppOfferToken,
        },
      },
    }),
  );
assert.equal(beforeOfferTokenMigrationResult.finalization?.status, 'pending');
assert.equal(afterOfferTokenMigrationResult.verified, true);
assert.equal(afterOfferTokenMigrationResult.alreadyProcessed, true);
assert.equal(
  afterOfferTokenMigrationResult.finalization?.status,
  'completed',
  'afterOfferTokenMigrationResult: ' + JSON.stringify(afterOfferTokenMigrationResult.finalization),
);
assert.deepEqual(offerTokenMigrationEvents, [
  `provider:query:${historicalStoreId}`,
  'ledger:offer-token-migration-original',
  `provider:consume:${historicalStoreId}`,
  `provider:query:${historicalStoreId}`,
  `provider:consume:${historicalStoreId}`,
]);

let duplicateStoreIdRejected = false;
try {
  createMicrosoftStorePurchaseBoundary({
    client: new FixtureCollectionsClient([]),
    inAppOfferTokens: {
      HINT_PACK_20: inAppOfferToken,
      HINT_PACK_120: 'ttokdoku_hint_pack_120',
    },
    storeIds: {
      HINT_PACK_20: storeId,
      HINT_PACK_120: storeId,
    },
    resolveCredentials: () => credentials,
    recoveryOwnershipStore: createInMemoryMicrosoftStoreRecoveryOwnershipStore(),
  });
} catch (error) {
  duplicateStoreIdRejected = error instanceof TypeError
    && error.message === `Duplicate Microsoft Store product mapping: ${storeId}`;
}
assert.equal(duplicateStoreIdRejected, true);

let duplicateHistoricalTokenRejected = false;
try {
  createMicrosoftStorePurchaseBoundary({
    client: new FixtureCollectionsClient([]),
    inAppOfferTokens: {
      HINT_PACK_20: inAppOfferToken,
      HINT_PACK_120: 'ttokdoku_hint_pack_120',
    },
    storeIds: {
      HINT_PACK_20: storeId,
      HINT_PACK_120: '9N0000000120',
    },
    historicalProductMappings: {
      HINT_PACK_20: [
        {
          inAppOfferToken: 'ttokdoku_hint_pack_120',
          storeId: historicalStoreId,
        },
      ],
    },
    resolveCredentials: () => credentials,
    recoveryOwnershipStore: createInMemoryMicrosoftStoreRecoveryOwnershipStore(),
  });
} catch (error) {
  duplicateHistoricalTokenRejected = error instanceof TypeError
    && error.message
      === 'Duplicate Microsoft Store Digital Goods mapping: ttokdoku_hint_pack_120';
}
assert.equal(duplicateHistoricalTokenRejected, true);

const requests: {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Record<string, unknown>;
}[] = [];
const httpClient = createMicrosoftStoreCollectionsClient({
  userAgent: 'mpgd-game-services-test',
  fetch: async (url, init) => {
    requests.push({
      url,
      headers: init.headers,
      body: JSON.parse(init.body) as Record<string, unknown>,
    });
    return {
      status: 200,
      body: new Response(url === microsoftStoreCollectionsQueryUrl
        ? JSON.stringify({ items: [] })
        : JSON.stringify({
            itemId: collectionItemId,
            transactionId: 'consume-transaction-id',
            trackingId: '12345678-1234-5234-9234-123456789abc',
            newQuantity: 0,
          })).body,
    };
  },
});
await httpClient.queryProduct({ credentials, storeId, signal: new AbortController().signal });
await httpClient.consumeProduct({
  credentials,
  storeId,
  trackingId: '12345678-1234-5234-9234-123456789abc',
  signal: new AbortController().signal,
});
assert.equal(requests[0]?.url, microsoftStoreCollectionsQueryUrl);
assert.equal(requests[1]?.url, microsoftStoreCollectionsConsumeUrl);
assert.equal(requests[0]?.headers.authorization, 'Bearer entra-service-token');
assert.deepEqual(requests[0]?.body.beneficiaries, [
  {
    identityType: 'b2b',
    identityValue: 'server-resolved-user-store-id',
    localTicketReference: '',
  },
]);
assert.equal(
  (requests[1]?.body.beneficiary as Record<string, unknown> | undefined)?.identityValue,
  'server-resolved-user-store-id',
);
assert.equal(requests[1]?.body.skuId, undefined);
assert.equal(requests[1]?.body.removeQuantity, undefined);

assert.equal(requests[1]?.body.includeOrderIds, true);

const orderTransaction = {
  orderId: '8060A406-85C8-4D01-A105-FF11725499C9',
  orderLineItemId: 'CB054AA0-7392-4CC6-AF06-53B285E39259',
  quantityConsumed: 1,
};
function receiptResponse(trackingId: string, orderTransactions: unknown = [orderTransaction]) {
  return {
    productId: storeId,
    itemId: collectionItemId,
    trackingId,
    newQuantity: 0,
    orderTransactions,
  };
}

// Exercise the built-in HTTP client through verification and receipt persistence,
// including consume responses that omit the optional compatibility echo.
for (const scenario of [
  { name: 'omitted', response: {}, reason: undefined },
  { name: 'matching', response: { productId: storeId }, reason: undefined },
  {
    name: 'different',
    response: { productId: 'DIFFERENT-ID' },
    reason: 'MICROSOFT_STORE_CONSUMPTION_RECEIPT_INVALID',
  },
  {
    name: 'null',
    response: { productId: null },
    reason: 'MICROSOFT_STORE_CONSUMPTION_RECEIPT_INVALID',
  },
  {
    name: 'non-string',
    response: { productId: 123 },
    reason: 'MICROSOFT_STORE_CONSUMPTION_RECEIPT_INVALID',
  },
  {
    name: 'wrong-item',
    response: { itemId: 'other-item' },
    reason: 'MICROSOFT_STORE_CONSUME_RESPONSE_MISMATCH',
  },
  {
    name: 'wrong-tracking',
    response: { trackingId: 'other-tracking' },
    reason: 'MICROSOFT_STORE_CONSUME_RESPONSE_MISMATCH',
  },
]) {
  const events: string[] = [];
  const request = createRequest({ idempotencyKey: `http-receipt-${scenario.name}` });
  let storedReceipt: MicrosoftStoreConsumptionReceipt | undefined;
  const collectionsClient = createMicrosoftStoreCollectionsClient({
    fetch: async (url, init) => {
      const body = JSON.parse(init.body) as Record<string, unknown>;
      const response = url === microsoftStoreCollectionsQueryUrl
        ? new FixtureCollectionsClient([]).queryResponse
        : {
            itemId: collectionItemId,
            trackingId: body.trackingId,
            newQuantity: 0,
            orderTransactions: [orderTransaction],
            ...scenario.response,
          };
      if (url === microsoftStoreCollectionsConsumeUrl) {
        assert.equal(body.productId, storeId);
        assert.equal(body.includeOrderIds, true);
        events.push('http:consume');
      }
      return { status: 200, body: new Response(JSON.stringify(response)).body };
    },
  });
  const harness = createHarness({
    collectionsClient,
    events,
    async persistConsumptionReceipt(receipt) {
      storedReceipt = receipt;
      events.push('receipt:write');
    },
    onRelease: () => {
      events.push('ownership:release');
    },
  });
  const result = await harness.backend.purchases.verifyPurchase(request);
  assert.equal(result.verified, true);
  assert.equal(
    result.finalization?.status,
    scenario.reason === undefined ? 'completed' : 'pending',
    scenario.name,
  );
  assert.equal(result.finalization?.reason, scenario.reason, scenario.name);
  if (scenario.reason === undefined) {
    assert.equal(storedReceipt?.storeId, storeId);
    assert.equal(storedReceipt?.productId, request.productId);
    assert.equal(storedReceipt?.playerId, request.playerId);
    assert.equal(storedReceipt?.collectionItemId, collectionItemId);
    assert.equal(
      storedReceipt?.orderTransactions[0]?.orderId,
      orderTransaction.orderId.toLowerCase(),
    );
    assert.deepEqual(events, [
      `ledger:${request.idempotencyKey}`,
      'http:consume',
      'receipt:write',
      'ownership:release',
    ]);
  } else {
    assert.equal(storedReceipt, undefined);
    assert.deepEqual(events, [`ledger:${request.idempotencyKey}`, 'http:consume']);
  }
}

// A durable write (including retry lookup) must finish before ownership is released.
const receiptEvents: string[] = [];
let durableReceipt: MicrosoftStoreConsumptionReceipt | undefined;
let loseReceiptAcknowledgment = true;
const receiptHarness = createHarness({
  events: receiptEvents,
  onRelease: () => {
    receiptEvents.push('ownership:release');
  },
  async persistConsumptionReceipt(receipt, signal) {
    assert.equal(signal.aborted, false);
    assert.equal(Object.isFrozen(receipt), true);
    assert.equal(Object.isFrozen(receipt.orderTransactions), true);
    if (receipt.orderTransactions.length) {
      assert.equal(Object.isFrozen(receipt.orderTransactions[0]), true);
      durableReceipt = receipt;
      receiptEvents.push('receipt:write');
    } else {
      if (!durableReceipt) {
        throw new Error('Original consume order IDs are unavailable.');
      }
      assert.deepEqual(
        { ...receipt, orderTransactions: durableReceipt.orderTransactions },
        durableReceipt,
      );
      receiptEvents.push('receipt:recover');
    }
    if (loseReceiptAcknowledgment) {
      loseReceiptAcknowledgment = false;
      throw new Error('Persisted, but the response was lost.');
    }
  },
});
let receiptConsumeCalls = 0;
receiptHarness.client.consumeProduct = async ({ trackingId }) => {
  receiptHarness.client.consumeTrackingIds.push(trackingId);
  receiptConsumeCalls += 1;
  return receiptResponse(trackingId, receiptConsumeCalls === 1 ? [orderTransaction] : []);
};
const receiptRequest = createRequest({ idempotencyKey: 'receipt-recovery' });
const receiptPending = await receiptHarness.backend.purchases.verifyPurchase(receiptRequest);
assert.equal(receiptPending.finalization?.status, 'pending');
assert.equal(
  receiptPending.finalization?.reason,
  'MICROSOFT_STORE_CONSUMPTION_RECEIPT_UNAVAILABLE',
);
assert.equal(receiptEvents.includes('ownership:release'), false);
if (!durableReceipt) {
  throw new Error('Expected a persisted receipt.');
}
assert.deepEqual(Object.keys(durableReceipt).sort(), [
  'evidenceVerificationId', 'playerId', 'productId', 'storeId', 'collectionItemId', 'trackingId', 'orderTransactions',
].sort());
assert.equal(durableReceipt.playerId, receiptRequest.playerId);
assert.equal(durableReceipt.productId, receiptRequest.productId);
assert.equal(durableReceipt.storeId, storeId);
assert.equal(durableReceipt.collectionItemId, collectionItemId);
assert.deepEqual(durableReceipt.orderTransactions, [
  {
    orderId: orderTransaction.orderId.toLowerCase(),
    orderLineItemId: orderTransaction.orderLineItemId.toLowerCase(),
    quantityConsumed: 1,
  },
]);
const receiptRecovered = await receiptHarness.backend.purchases.verifyPurchase(receiptRequest);
assert.equal(receiptRecovered.finalization?.status, 'completed');
assert.deepEqual(receiptEvents, [
  `provider:query:${storeId}`,
  'ledger:receipt-recovery',
  'receipt:write',
  'receipt:recover',
  'ownership:release',
]);
assert.equal(new Set(receiptHarness.client.consumeTrackingIds).size, 1);

// If the original response never reached durable storage, missing retry IDs must
// remain pending. They cannot be synthesized from any other purchase identifier.
let missingReceiptCalls = 0;
let missingReceiptReleases = 0;
const missingReceiptHarness = createHarness({
  onRelease: () => {
    missingReceiptReleases += 1;
  },
  async persistConsumptionReceipt(receipt) {
    missingReceiptCalls += 1;
    assert.equal(receipt.orderTransactions.length, 0);
    throw new Error('No matching durable receipt.');
  },
});
const missingReceiptRequest = createRequest({ idempotencyKey: 'receipt-missing' });
for (let attempt = 0; attempt < 2; attempt += 1) {
  const result = await missingReceiptHarness.backend.purchases.verifyPurchase(
    missingReceiptRequest,
  );
  assert.equal(result.finalization?.reason, 'MICROSOFT_STORE_CONSUMPTION_RECEIPT_UNAVAILABLE');
}
assert.equal(missingReceiptCalls, 2);
assert.equal(missingReceiptReleases, 0);

const invalidOrders = [
  null,
  {},
  [null],
  [{ ...orderTransaction, orderId: 'client-token' }],
  [{ ...orderTransaction, orderLineItemId: '' }],
  [{ ...orderTransaction, quantityConsumed: 0 }],
  [{ ...orderTransaction, quantityConsumed: 2 }],
  [{ ...orderTransaction, quantityConsumed: 0.5 }],
  [orderTransaction, orderTransaction],
];
for (const invalidOrder of invalidOrders) {
  let writes = 0;
  let releases = 0;
  const invalidReceiptHarness = createHarness({
    async persistConsumptionReceipt() {
      writes += 1;
    },
    onRelease: () => {
      releases += 1;
    },
  });
  invalidReceiptHarness.client.consumeProduct =
    async ({ trackingId }) => receiptResponse(trackingId, invalidOrder);
  const result = await invalidReceiptHarness.backend.purchases.verifyPurchase(createRequest());
  assert.equal(result.finalization?.reason, 'MICROSOFT_STORE_CONSUMPTION_RECEIPT_INVALID');
  assert.equal(writes, 0);
  assert.equal(releases, 0);
}
const wrongReceiptProduct = createHarness({
  async persistConsumptionReceipt() {
    throw new Error('Must not be called.');
  },
});
wrongReceiptProduct.client.consumeProduct =
  async ({ trackingId }) => ({ ...receiptResponse(trackingId), productId: 'DIFFERENT-ID' });
assert.equal(
  (await wrongReceiptProduct.backend.purchases.verifyPurchase(createRequest())).finalization?.reason,
  'MICROSOFT_STORE_CONSUMPTION_RECEIPT_INVALID',
);

console.log('Microsoft Store purchase boundary tests passed.');
