import type {
  FinalizePurchaseGrantInput,
  GameServicesEvidenceVerifier,
  GameServicesPurchaseGrantFinalizer,
  VerifyPurchaseEvidenceInput,
} from './evidence-verification.js';
import type { EntitlementLedgerPayload, PurchaseGrantFinalization } from './types.js';
import { gameServicesRequestLimits } from './validation.js';

export const microsoftStoreDigitalGoodsEvidenceSchema =
  'mpgd.microsoft-store.digital-goods.v1' as const;
export const microsoftStoreCollectionsQueryUrl =
  'https://collections.mp.microsoft.com/v9.0/collections/publisherQuery' as const;
export const microsoftStoreCollectionsConsumeUrl =
  'https://collections.mp.microsoft.com/v8.0/collections/consume' as const;

export interface MicrosoftStoreCollectionsCredentials {
  /** Runtime-generated Microsoft Entra service access token. */
  readonly accessToken: string;
  /** Server-resolved User Store ID. Never accept this value from purchase evidence. */
  readonly userStoreId: string;
  /**
   * Stable opaque ID for the trusted player-to-Store-account link. It must survive User Store ID
   * renewal, resolve to the same value whenever the same Store account appears, and change only
   * when the player links a different Store account. Never use the User Store ID, a player-pair
   * identifier, or another renewable credential as this value.
   */
  readonly accountBindingId: string;
  /** Omit for RETAIL. Non-RETAIL developer-managed consume requires delegated XSTS. */
  readonly sandbox?: string;
}

export interface MicrosoftStoreCollectionsClient {
  queryProduct(input: {
    readonly credentials: MicrosoftStoreCollectionsCredentials;
    readonly storeId: string;
    readonly signal: AbortSignal;
  }): Promise<unknown>;
  consumeProduct(input: {
    readonly credentials: MicrosoftStoreCollectionsCredentials;
    readonly storeId: string;
    readonly trackingId: string;
    readonly signal: AbortSignal;
  }): Promise<unknown>;
}

export interface MicrosoftStoreFetchResponse {
  readonly status: number;
  readonly body: ReadableStream<Uint8Array> | null;
}

export type MicrosoftStoreFetch = (
  url: string,
  init: {
    readonly method: 'POST';
    readonly headers: Readonly<Record<string, string>>;
    readonly body: string;
    readonly signal: AbortSignal;
  },
) => Promise<MicrosoftStoreFetchResponse>;

export interface CreateMicrosoftStoreCollectionsClientInput {
  readonly fetch?: MicrosoftStoreFetch;
  readonly userAgent?: string;
  readonly maxResponseBytes?: number;
}

export interface CreateMicrosoftStorePurchaseBoundaryInput {
  readonly client: MicrosoftStoreCollectionsClient;
  /** Trusted logical-product to current Digital Goods Product ID mapping. */
  readonly inAppOfferTokens: Readonly<Record<string, string>>;
  readonly storeIds: Readonly<Record<string, string>>;
  /** Keep old Digital Goods token/Collections ID pairs until pending purchases are settled. */
  readonly historicalProductMappings?: Readonly<Record<
    string,
    readonly MicrosoftStoreHistoricalProductMapping[]
  >>;
  readonly resolveCredentials: (
    playerId: string,
    signal: AbortSignal,
  ) => Promise<MicrosoftStoreCollectionsCredentials> | MicrosoftStoreCollectionsCredentials;
  /**
   * Durable, atomic ownership registry. Browser storage is never an authorization source.
   * Production implementations must share this state across every game-service instance.
   */
  readonly recoveryOwnershipStore: MicrosoftStoreRecoveryOwnershipStore;
  /**
   * Persist validated consume/order attribution before releasing recovery ownership.
   * Must be durable and idempotent by evidenceVerificationId/trackingId. Throw to keep
   * finalization pending. On developer-managed retries, orderTransactions can be empty;
   * resolve only if an exact previously persisted receipt is available in that case.
   * This hook does not receive credentials and does not process Clawback events.
   */
  readonly persistConsumptionReceipt?: (
    receipt: MicrosoftStoreConsumptionReceipt,
    signal: AbortSignal,
  ) => Promise<void>;
  readonly now?: () => string;
}

export interface MicrosoftStoreConsumeOrderTransaction {
  readonly orderId: string;
  readonly orderLineItemId: string;
  readonly quantityConsumed: number;
}

/** Server-only attribution for subsequent provider refund reconciliation. */
export interface MicrosoftStoreConsumptionReceipt {
  readonly evidenceVerificationId: string;
  readonly playerId: string;
  /** Stable logical product, distinct from the provider Store ID. */
  readonly productId: string;
  readonly storeId: string;
  readonly collectionItemId: string;
  readonly trackingId: string;
  /** Empty when the provider omitted order IDs on a developer-managed retry. */
  readonly orderTransactions: readonly MicrosoftStoreConsumeOrderTransaction[];
}

export interface MicrosoftStoreHistoricalProductMapping {
  readonly inAppOfferToken: string;
  readonly storeId: string;
}

export interface MicrosoftStoreRecoveryOwnershipInput {
  readonly playerId: string;
  readonly productId: string;
  readonly inAppOfferToken: string;
  readonly purchaseToken: string;
  /** Stable checkout identity used as an opaque ownership generation. */
  readonly idempotencyKey?: string;
  readonly evidence: {
    readonly schema: string;
    readonly payload: Readonly<Record<string, unknown>>;
  };
  readonly signal: AbortSignal;
}

export interface MicrosoftStoreRecoveryOwnershipRecord {
  readonly accountBindingHash: string;
  readonly storeId: string;
  readonly playerId: string;
  readonly generation: string;
  /**
   * Identity of one Collections purchase. `transactionId` is preferred. When it
   * is absent, the id is the collection item id plus `modifiedDate`, so a later
   * purchase of the same item is distinct after the previous claim is released.
   * An unreleased claim keeps the id it was claimed with.
   */
  readonly providerPurchaseId: string;
}

export type MicrosoftStoreRecoveryOwnershipLookup =
  & Omit<MicrosoftStoreRecoveryOwnershipRecord, 'generation' | 'providerPurchaseId'>
  & {
    readonly generation?: string;
    readonly providerPurchaseId?: string;
  };

export type MicrosoftStoreRecoveryOwnershipResult =
  | { readonly status: 'granted'; readonly idempotencyKey: string }
  | { readonly status: 'denied' }
  | { readonly status: 'unavailable' };

export interface MicrosoftStoreRecoveryOwnershipStore {
  /**
   * Atomically claims an unconsumed Store product for one authenticated game player. An
   * existing unreleased claim remains unchanged: a retry cannot replace its generation, and a
   * different provider purchase cannot replace it until `release` runs after consume. Return
   * the effective record, or undefined when another player owns the Store product binding.
   */
  claim(input: MicrosoftStoreRecoveryOwnershipRecord):
    Promise<MicrosoftStoreRecoveryOwnershipRecord | undefined>;
  get(input: MicrosoftStoreRecoveryOwnershipLookup):
    Promise<MicrosoftStoreRecoveryOwnershipRecord | undefined>;
  /** Atomically releases only the exact player, generation, and provider purchase supplied. */
  release(input: MicrosoftStoreRecoveryOwnershipRecord): Promise<void>;
}

export interface MicrosoftStorePurchaseBoundary extends GameServicesPurchaseGrantFinalizer {
  claimRecoveryOwnership(
    input: MicrosoftStoreRecoveryOwnershipInput,
  ): Promise<MicrosoftStoreRecoveryOwnershipResult>;
  hasRecoveryOwnership(
    input: MicrosoftStoreRecoveryOwnershipInput,
  ): Promise<MicrosoftStoreRecoveryOwnershipResult>;
  verifyPurchase(
    input: VerifyPurchaseEvidenceInput,
  ): ReturnType<GameServicesEvidenceVerifier['verifyPurchase']>;
}

/** Process-local test/development store. Production requires durable atomic shared storage. */
export class InMemoryMicrosoftStoreRecoveryOwnershipStore
  implements MicrosoftStoreRecoveryOwnershipStore {
  private readonly owners = new Map<string, MicrosoftStoreRecoveryOwnershipRecord>();

  async claim(
    input: MicrosoftStoreRecoveryOwnershipRecord,
  ): Promise<MicrosoftStoreRecoveryOwnershipRecord | undefined> {
    const key = createRecoveryOwnershipKey(input);
    const owner = this.owners.get(key);
    if (owner !== undefined && owner.playerId !== input.playerId) {
      return undefined;
    }
    // A later Collections query can change modifiedDate or item id while quantity is still 1.
    // Replacing that unreleased claim would mint a second ledger identity for the same unit.
    if (owner !== undefined) {
      return Object.freeze({ ...owner });
    }
    this.owners.set(key, Object.freeze({ ...input }));
    return Object.freeze({ ...input });
  }

  async get(
    input: MicrosoftStoreRecoveryOwnershipLookup,
  ): Promise<MicrosoftStoreRecoveryOwnershipRecord | undefined> {
    const owner = this.owners.get(createRecoveryOwnershipKey(input));
    return owner === undefined ? undefined : Object.freeze({ ...owner });
  }

  async release(input: MicrosoftStoreRecoveryOwnershipRecord): Promise<void> {
    const key = createRecoveryOwnershipKey(input);
    const owner = this.owners.get(key);
    if (
      owner?.playerId === input.playerId
      && owner.generation === input.generation
      && owner.providerPurchaseId === input.providerPurchaseId
    ) {
      this.owners.delete(key);
    }
  }
}

export function createInMemoryMicrosoftStoreRecoveryOwnershipStore():
  MicrosoftStoreRecoveryOwnershipStore {
  return new InMemoryMicrosoftStoreRecoveryOwnershipStore();
}

export class MicrosoftStoreCollectionsUnavailableError extends Error {
  override readonly cause: unknown;

  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = 'MicrosoftStoreCollectionsUnavailableError';
    this.cause = cause;
  }
}

export function createMicrosoftStoreCollectionsClient(
  input: CreateMicrosoftStoreCollectionsClientInput = {},
): MicrosoftStoreCollectionsClient {
  const fetch = input.fetch ?? readGlobalFetch();
  const maxResponseBytes = positiveSafeInteger(
    input.maxResponseBytes ?? 128 * 1024,
    'maxResponseBytes',
  );
  const userAgent = optionalHeaderValue(input.userAgent);

  async function post(
    url: string,
    credentials: MicrosoftStoreCollectionsCredentials,
    body: Readonly<Record<string, unknown>>,
    signal: AbortSignal,
  ): Promise<unknown> {
    assertCredentials(credentials);
    const accessToken = credentials.accessToken;
    let response: MicrosoftStoreFetchResponse;

    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          authorization: `Bearer ${accessToken}`,
          'content-type': 'application/json',
          ...(userAgent === undefined ? {} : { 'user-agent': userAgent }),
        },
        body: JSON.stringify(body),
        signal,
      });
    } catch (error) {
      if (signal.aborted) {
        throw error;
      }
      throw new MicrosoftStoreCollectionsUnavailableError(
        'Microsoft Store Collections transport is unavailable.',
        error,
      );
    }

    if (response.status !== 200) {
      await cancelBody(response.body);
      throw new MicrosoftStoreCollectionsUnavailableError(
        `Microsoft Store Collections returned HTTP ${String(response.status)}.`,
      );
    }

    return readBoundedJson(response.body, maxResponseBytes, signal);
  }

  return {
    queryProduct({ credentials, storeId, signal }) {
      const normalizedStoreId = identifier(storeId, 'storeId');
      return post(
        microsoftStoreCollectionsQueryUrl,
        credentials,
        {
          beneficiaries: [beneficiary(credentials.userStoreId)],
          productSkuIds: [{ productId: normalizedStoreId }],
          excludeDuplicates: true,
          validityType: 'Valid',
          maxPageSize: 10,
          ...(credentials.sandbox === undefined ? {} : { sbx: credentials.sandbox }),
        },
        signal,
      );
    },
    consumeProduct({ credentials, storeId, trackingId, signal }) {
      return post(
        microsoftStoreCollectionsConsumeUrl,
        credentials,
        {
          beneficiary: beneficiary(credentials.userStoreId),
          // Developer-managed v8 consume has no skuId or removeQuantity. Those fields are
          // unsupported here or apply only to Store-managed consumables.
          productId: identifier(storeId, 'storeId'),
          trackingId: guid(trackingId, 'trackingId'),
          includeOrderIds: true,
          ...(credentials.sandbox === undefined ? {} : { sbx: credentials.sandbox }),
        },
        signal,
      );
    },
  };
}

export function createMicrosoftStorePurchaseBoundary(
  input: CreateMicrosoftStorePurchaseBoundaryInput,
): MicrosoftStorePurchaseBoundary {
  const storeIds = normalizeStoreIds(input.storeIds);
  const inAppOfferTokens = normalizeInAppOfferTokens(input.inAppOfferTokens, storeIds);
  const historicalProductMappings = normalizeHistoricalProductMappings(
    input.historicalProductMappings ?? {},
    storeIds,
    inAppOfferTokens,
  );
  const now = input.now ?? (() => new Date().toISOString());
  const inFlightFinalizations = new Map<string, Promise<PurchaseGrantFinalization>>();

  async function resolveRecoveryOwnership(
    ownershipInput: MicrosoftStoreRecoveryOwnershipInput,
  ): Promise<
    | {
        readonly status: 'granted';
        readonly record: Omit<
          MicrosoftStoreRecoveryOwnershipRecord,
          'generation' | 'providerPurchaseId'
        >;
        readonly providerPurchaseId?: string;
        readonly item?: MicrosoftStoreCollectionItem;
        readonly requestedGeneration?: string;
      }
    | { readonly status: 'denied' }
    | { readonly status: 'unavailable' }
  > {
    const playerId = optionalIdentifier(ownershipInput.playerId);
    const productId = optionalIdentifier(ownershipInput.productId);
    const generation = optionalIdentifier(ownershipInput.idempotencyKey);
    const clientEvidence = readRecoveryOwnershipEvidence(ownershipInput);
    if (
      playerId === undefined
      || productId === undefined
      || clientEvidence === undefined
      || (ownershipInput.idempotencyKey !== undefined
        && (generation === undefined ||
          generation.length > gameServicesRequestLimits.maxStringLength))
    ) {
      return { status: 'denied' };
    }
    const currentInAppOfferToken = inAppOfferTokens.get(productId);
    if (
      currentInAppOfferToken === undefined
      || ownershipInput.inAppOfferToken !== currentInAppOfferToken
    ) {
      return { status: 'denied' };
    }
    const storeId = resolveMappedStoreId(
      productId,
      currentInAppOfferToken,
      clientEvidence.itemId,
      storeIds,
      historicalProductMappings,
    );
    if (storeId === undefined) {
      return { status: 'denied' };
    }

    let credentials: MicrosoftStoreCollectionsCredentials;
    try {
      credentials = await input.resolveCredentials(playerId, ownershipInput.signal);
      assertCredentials(credentials);
    } catch (error) {
      if (ownershipInput.signal.aborted) {
        throw error;
      }
      return { status: 'unavailable' };
    }
    if (credentials.sandbox !== undefined && credentials.sandbox !== 'RETAIL') {
      return { status: 'denied' };
    }

    let accountBindingHash: string;
    try {
      accountBindingHash = await createAccountBindingHash(credentials.accountBindingId);
    } catch {
      return { status: 'unavailable' };
    }

    let response: unknown;
    try {
      response = await input.client.queryProduct({
        credentials,
        storeId,
        signal: ownershipInput.signal,
      });
    } catch (error) {
      if (ownershipInput.signal.aborted) {
        throw error;
      }
      return { status: 'unavailable' };
    }
    const item = inspectPublisherQuery(response, storeId);
    if (item.status === 'rejected') {
      return { status: 'denied' };
    }

    return {
      status: 'granted',
      record: {
        accountBindingHash,
        storeId,
        playerId,
      },
      ...(item.status === 'verified'
        ? {
          providerPurchaseId: createVerificationId(item.item),
          item: item.item,
        }
        : {}),
      ...(generation === undefined ? {} : { requestedGeneration: generation }),
    };
  }

  return {
    async claimRecoveryOwnership(ownershipInput) {
      const ownership = await resolveRecoveryOwnership(ownershipInput);
      if (ownership.status !== 'granted') {
        return ownership;
      }
      if (ownership.requestedGeneration === undefined) {
        return { status: 'denied' };
      }
      if (ownership.providerPurchaseId === undefined || ownership.item === undefined) {
        return { status: 'unavailable' };
      }
      try {
        const existing = await input.recoveryOwnershipStore.get(ownership.record);
        if (existing !== undefined) {
          if (
            existing.playerId !== ownership.record.playerId
            || !sameUnconsumedPurchase(existing.providerPurchaseId, ownership.item)
            || existing.generation !== ownership.requestedGeneration
          ) {
            return { status: 'denied' };
          }
          // Keep the stored purchase id. Replacing it with a stable id would
          // make a later verify miss the ledger row already keyed by it.
          return { status: 'granted', idempotencyKey: existing.generation };
        }
        const effective = await input.recoveryOwnershipStore.claim({
          ...ownership.record,
          generation: ownership.requestedGeneration,
          providerPurchaseId: ownership.providerPurchaseId,
        });
        return effective?.playerId === ownership.record.playerId
          && effective.generation === ownership.requestedGeneration
          && effective.providerPurchaseId === ownership.providerPurchaseId
          ? { status: 'granted', idempotencyKey: effective.generation }
          : { status: 'denied' };
      } catch {
        return { status: 'unavailable' };
      }
    },

    async hasRecoveryOwnership(ownershipInput) {
      const ownership = await resolveRecoveryOwnership(ownershipInput);
      if (ownership.status !== 'granted') {
        return ownership;
      }
      try {
        const existing = await input.recoveryOwnershipStore.get(ownership.record);
        if (existing === undefined) {
          return { status: 'denied' };
        }
        if (existing.playerId !== ownership.record.playerId) {
          return { status: 'denied' };
        }
        if (ownership.providerPurchaseId === undefined || ownership.item === undefined) {
          // Collections stops listing an item after consume. Preserve only an exact durable
          // generation so its already-granted finalizer can retry a failed conditional release;
          // a generationless listing still cannot establish player ownership.
          if (ownership.requestedGeneration === undefined) {
            return { status: 'unavailable' };
          }
          return ownership.requestedGeneration === existing.generation
            ? { status: 'granted', idempotencyKey: existing.generation }
            : { status: 'denied' };
        }
        if (!sameUnconsumedPurchase(existing.providerPurchaseId, ownership.item)) {
          // A changed item or transaction id is not a new unit while this claim is
          // unreleased. Do not mint a generation. The exact generation may resume so
          // its finalizer can consume and release; every other query stays denied.
          return ownership.requestedGeneration === existing.generation
            ? { status: 'granted', idempotencyKey: existing.generation }
            : { status: 'denied' };
        }
        return (
            ownership.requestedGeneration === undefined
            || existing.generation === ownership.requestedGeneration
          )
          ? { status: 'granted', idempotencyKey: existing.generation }
          : { status: 'denied' };
      } catch {
        return { status: 'unavailable' };
      }
    },

    supportsPurchaseGrant(finalizationInput) {
      return finalizationInput.request.target === 'microsoft-store'
        && finalizationInput.product.type === 'consumable';
    },

    async verifyPurchase(verificationInput) {
      if (verificationInput.request.target !== 'microsoft-store') {
        return rejected('MICROSOFT_STORE_TARGET_REQUIRED');
      }
      if (verificationInput.product.type !== 'consumable') {
        return rejected('MICROSOFT_STORE_CONSUMABLE_REQUIRED');
      }

      const clientEvidence = readDigitalGoodsEvidence(verificationInput);
      if (clientEvidence === undefined) {
        return rejected('MICROSOFT_STORE_DIGITAL_GOODS_EVIDENCE_REQUIRED');
      }
      const currentStoreId = storeIds.get(verificationInput.product.id);
      if (currentStoreId === undefined) {
        return rejected('MICROSOFT_STORE_PRODUCT_MAPPING_REQUIRED');
      }
      const currentInAppOfferToken = inAppOfferTokens.get(verificationInput.product.id);
      if (
        currentInAppOfferToken === undefined
        || verificationInput.platformProductId !== currentInAppOfferToken
      ) {
        return rejected('MICROSOFT_STORE_PRODUCT_MAPPING_REQUIRED');
      }
      const storeId = resolveMappedStoreId(
        verificationInput.product.id,
        currentInAppOfferToken,
        clientEvidence.itemId,
        storeIds,
        historicalProductMappings,
      );
      if (storeId === undefined) {
        return rejected('MICROSOFT_STORE_DIGITAL_GOODS_EVIDENCE_REQUIRED');
      }

      let credentials: MicrosoftStoreCollectionsCredentials;
      try {
        credentials = await input.resolveCredentials(
          verificationInput.request.playerId,
          verificationInput.signal,
        );
      } catch (error) {
        if (verificationInput.signal.aborted) {
          throw error;
        }
        return pending('MICROSOFT_STORE_CREDENTIALS_UNAVAILABLE');
      }

      try {
        assertCredentials(credentials);
      } catch {
        return rejected('MICROSOFT_STORE_CREDENTIALS_INVALID');
      }
      if (credentials.sandbox !== undefined && credentials.sandbox !== 'RETAIL') {
        return pending('MICROSOFT_STORE_XSTS_REQUIRED_FOR_SANDBOX');
      }
      let accountBindingHash: string;
      try {
        accountBindingHash = await createAccountBindingHash(credentials.accountBindingId);
      } catch {
        return pending('MICROSOFT_STORE_ACCOUNT_BINDING_UNAVAILABLE');
      }
      let recoveryOwnership: MicrosoftStoreRecoveryOwnershipRecord | undefined;
      try {
        recoveryOwnership = await input.recoveryOwnershipStore.get({
          accountBindingHash,
          storeId,
          playerId: verificationInput.request.playerId,
          generation: verificationInput.request.idempotencyKey,
        });
      } catch {
        return pending('MICROSOFT_STORE_RECOVERY_OWNERSHIP_UNAVAILABLE');
      }
      if (
        recoveryOwnership === undefined
        || recoveryOwnership.playerId !== verificationInput.request.playerId
        || recoveryOwnership.generation !== verificationInput.request.idempotencyKey
      ) {
        return rejected('MICROSOFT_STORE_RECOVERY_OWNERSHIP_REQUIRED');
      }

      let response: unknown;
      try {
        response = await input.client.queryProduct({
          credentials,
          storeId,
          signal: verificationInput.signal,
        });
      } catch (error) {
        if (verificationInput.signal.aborted) {
          throw error;
        }
        return pending('MICROSOFT_STORE_COLLECTIONS_UNAVAILABLE');
      }

      const item = inspectPublisherQuery(response, storeId);
      if (item.status !== 'verified') {
        return item;
      }

      const verifiedAt = now();
      if (!validIsoDate(verifiedAt)) {
        return pending('MICROSOFT_STORE_VERIFIER_CLOCK_INVALID');
      }
      const verificationId = recoveryOwnership.providerPurchaseId;
      const currentItemMatches = sameUnconsumedPurchase(verificationId, item.item);
      const storedIdentity = currentItemMatches
        ? undefined
        : readStoredCollectionIdentity(verificationId, item.item.productId);
      if (!currentItemMatches && storedIdentity === undefined) {
        return rejected('MICROSOFT_STORE_RECOVERY_OWNERSHIP_REQUIRED');
      }
      // Keep the stored purchase id when Collections rotates the item. The ledger
      // dedupes on that id, and finalization resumes the existing grant instead of
      // writing a second one. The resume item id is only the consume echo.
      const collectionItemId = storedIdentity?.itemId ?? item.item.id;
      const transactionId = storedIdentity === undefined
        ? item.item.transactionId
        : storedIdentity.transactionId;
      const modifiedDate = storedIdentity?.modifiedDate ?? item.item.modifiedDate;
      const resumeCollectionItemId = storedIdentity !== undefined
        && item.item.id !== collectionItemId
        ? item.item.id
        : undefined;

      return {
        status: 'verified',
        verificationId,
        verifiedAt,
        // The client purchase token is the add-on product, not a transaction.
        // Publish the stored purchase id so the ledger's platform-transaction
        // index applies, including a re-verify that must keep the legacy key.
        platformEvidenceId: verificationId,
        payload: {
          microsoftStoreCollectionItemId: collectionItemId,
          microsoftStoreModifiedDate: modifiedDate,
          microsoftStoreProductId: item.item.productId,
          microsoftStoreProductKind: item.item.productKind,
          microsoftStoreQuantity: item.item.quantity,
          microsoftStoreStatus: item.item.status,
          microsoftStoreAccountBindingHash: accountBindingHash,
          microsoftStoreRecoveryOwnershipGeneration: recoveryOwnership.generation,
          ...(transactionId === undefined
            ? {}
            : { microsoftStoreTransactionId: transactionId }),
          ...(resumeCollectionItemId === undefined
            ? {}
            : { microsoftStoreResumeCollectionItemId: resumeCollectionItemId }),
          digitalGoodsItemId: clientEvidence.itemId,
        },
      };
    },

    async finalizePurchaseGrant(finalizationInput) {
      const context = readFinalizationContext(finalizationInput);
      if (context.status === 'pending') {
        return context.result;
      }

      const existing = inFlightFinalizations.get(finalizationInput.evidenceVerificationId);
      if (existing !== undefined) {
        return existing;
      }

      const finalization = consumeMicrosoftStorePurchase(input, finalizationInput, context);
      inFlightFinalizations.set(finalizationInput.evidenceVerificationId, finalization);
      try {
        return await finalization;
      } finally {
        if (inFlightFinalizations.get(finalizationInput.evidenceVerificationId) === finalization) {
          inFlightFinalizations.delete(finalizationInput.evidenceVerificationId);
        }
      }
    },
  };
}

async function consumeMicrosoftStorePurchase(
  input: CreateMicrosoftStorePurchaseBoundaryInput,
  finalizationInput: FinalizePurchaseGrantInput,
  context: MicrosoftStoreFinalizationContext,
): Promise<PurchaseGrantFinalization> {
  let credentials: MicrosoftStoreCollectionsCredentials;
  try {
    credentials = await input.resolveCredentials(
      finalizationInput.request.playerId,
      finalizationInput.signal,
    );
  } catch (error) {
    if (finalizationInput.signal.aborted) {
      throw error;
    }
    return finalizationPending('MICROSOFT_STORE_CREDENTIALS_UNAVAILABLE');
  }

  try {
    assertCredentials(credentials);
  } catch {
    return finalizationPending('MICROSOFT_STORE_CREDENTIALS_INVALID');
  }
  if (credentials.sandbox !== undefined && credentials.sandbox !== 'RETAIL') {
    return finalizationPending('MICROSOFT_STORE_XSTS_REQUIRED_FOR_SANDBOX');
  }
  let accountBindingHash: string;
  try {
    accountBindingHash = await createAccountBindingHash(credentials.accountBindingId);
  } catch {
    return finalizationPending('MICROSOFT_STORE_ACCOUNT_BINDING_UNAVAILABLE');
  }
  if (accountBindingHash !== context.accountBindingHash) {
    return finalizationPending('MICROSOFT_STORE_ACCOUNT_BINDING_CHANGED');
  }

  try {
    const trackingId = await deterministicTrackingId(finalizationInput.evidenceVerificationId);
    const raw = await input.client.consumeProduct({
      credentials,
      storeId: context.storeId,
      trackingId,
      signal: finalizationInput.signal,
    });

    if (!isRecord(raw) || raw.trackingId !== trackingId) {
      return finalizationPending('MICROSOFT_STORE_CONSUME_RESPONSE_MISMATCH');
    }
    const orderTransactions = readConsumeOrderTransactions(raw.orderTransactions);
    const echoedItemId = optionalIdentifier(raw.itemId);
    const itemMatches = echoedItemId !== undefined
      && (
        echoedItemId === context.collectionItemId
        || echoedItemId === context.resumeCollectionItemId
      );
    // A reused tracking id is a confirmation, not a second consume. Microsoft
    // documents that retry as the current remaining balance with order ids
    // omitted. The echoed item must be the granted item or the item Collections
    // currently lists for this product. A missing balance, a malformed balance,
    // or an unrelated item keeps the claim.
    const currentBalance = readDocumentedCurrentBalance(raw.newQuantity);
    const echoedItemIsCurrent = !itemMatches
      && echoedItemId !== undefined
      && raw.orderTransactions === undefined
      && currentBalance !== undefined
      && currentBalance > 0
      && await echoedItemIsCurrentCollection(
        input,
        credentials,
        context.storeId,
        echoedItemId,
        finalizationInput.signal,
      );
    const priorFulfillmentConfirmed = raw.orderTransactions === undefined
      && currentBalance !== undefined
      && currentBalance > 0
      && (itemMatches || echoedItemIsCurrent);
    if (
      !priorFulfillmentConfirmed
      && (
        !itemMatches
        || currentBalance !== 0
      )
    ) {
      return finalizationPending('MICROSOFT_STORE_CONSUME_RESPONSE_MISMATCH');
    }
    if (input.persistConsumptionReceipt !== undefined) {
      // Some consume responses omit the product echo. Attribution comes from the
      // verified context and the item/tracking checks above; reject a conflicting echo.
      if ((raw.productId !== undefined && raw.productId !== context.storeId)
        || orderTransactions === undefined) {
        return finalizationPending('MICROSOFT_STORE_CONSUMPTION_RECEIPT_INVALID');
      }
      finalizationInput.signal.throwIfAborted();
      try {
        await input.persistConsumptionReceipt(
          Object.freeze({
            evidenceVerificationId: finalizationInput.evidenceVerificationId,
            playerId: finalizationInput.request.playerId,
            productId: finalizationInput.request.productId,
            storeId: context.storeId,
            collectionItemId: context.collectionItemId,
            trackingId,
            orderTransactions,
          }),
          finalizationInput.signal,
        );
      } catch (error) {
        if (finalizationInput.signal.aborted) {
          throw error;
        }
        return finalizationPending('MICROSOFT_STORE_CONSUMPTION_RECEIPT_UNAVAILABLE');
      }
      finalizationInput.signal.throwIfAborted();
    }

    try {
      await input.recoveryOwnershipStore.release({
        accountBindingHash,
        storeId: context.storeId,
        playerId: finalizationInput.request.playerId,
        generation: context.recoveryOwnershipGeneration,
        providerPurchaseId: finalizationInput.evidenceVerificationId,
      });
    } catch {
      return finalizationPending('MICROSOFT_STORE_RECOVERY_OWNERSHIP_RELEASE_UNAVAILABLE');
    }

    return {
      status: 'completed',
      action: 'consume',
      alreadyCompleted: false,
    };
  } catch (error) {
    if (finalizationInput.signal.aborted) {
      throw error;
    }
    return finalizationPending('MICROSOFT_STORE_CONSUME_UNAVAILABLE');
  }
}

async function echoedItemIsCurrentCollection(
  input: CreateMicrosoftStorePurchaseBoundaryInput,
  credentials: MicrosoftStoreCollectionsCredentials,
  storeId: string,
  itemId: string,
  signal: AbortSignal,
): Promise<boolean> {
  let response: unknown;
  try {
    response = await input.client.queryProduct({ credentials, storeId, signal });
  } catch (error) {
    if (signal.aborted) {
      throw error;
    }
    return false;
  }
  const item = inspectPublisherQuery(response, storeId);
  return item.status === 'verified' && item.item.id === itemId;
}

function readDocumentedCurrentBalance(value: unknown): number | undefined {
  // Consume documents newQuantity as an int: the remaining balance. A missing,
  // fractional, or negative value is not that balance.
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    return undefined;
  }
  return value;
}

function readConsumeOrderTransactions(
  value: unknown,
): readonly MicrosoftStoreConsumeOrderTransaction[] | undefined {
  // Microsoft documents omitted order IDs for developer-managed consume retries.
  // Never invent them from the collection item, client token, or tracking ID.
  if (value === undefined) {
    return Object.freeze([]);
  }
  if (!Array.isArray(value) || value.length > 1) {
    return undefined;
  }
  const transactions: MicrosoftStoreConsumeOrderTransaction[] = [];
  const guid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/iu;
  for (const item of value) {
    // This boundary only grants developer-managed consumables with quantity one.
    if (!isRecord(item) || typeof item.orderId !== 'string' || !guid.test(item.orderId)
      || typeof item.orderLineItemId !== 'string' || !guid.test(item.orderLineItemId)
      || item.quantityConsumed !== 1) {
      return undefined;
    }
    transactions.push(
      Object.freeze({
        orderId: item.orderId.toLowerCase(),
        orderLineItemId: item.orderLineItemId.toLowerCase(),
        quantityConsumed: 1,
      }),
    );
  }
  return Object.freeze(transactions);
}

interface MicrosoftStoreCollectionItem {
  readonly id: string;
  readonly modifiedDate: string;
  readonly productId: string;
  readonly productKind: 'UnmanagedConsumable';
  readonly quantity: number;
  readonly status: 'Active';
  readonly transactionId?: string;
}

type MicrosoftStoreItemInspection =
  | { readonly status: 'verified'; readonly item: MicrosoftStoreCollectionItem }
  | { readonly status: 'pending'; readonly reason: string }
  | { readonly status: 'rejected'; readonly reason: string };

interface MicrosoftStoreFinalizationContext {
  readonly collectionItemId: string;
  /** Collections item id observed while resuming an exact generation. Not a ledger identity. */
  readonly resumeCollectionItemId?: string;
  readonly storeId: string;
  readonly accountBindingHash: string;
  readonly recoveryOwnershipGeneration: string;
}

function inspectPublisherQuery(
  raw: unknown,
  expectedStoreId: string,
): MicrosoftStoreItemInspection {
  if (!isRecord(raw)) {
    return rejected('MICROSOFT_STORE_COLLECTIONS_RESPONSE_INVALID');
  }

  // Collections v9 omits `items` when there are no matching entitlements. Treat that
  // provider-defined empty result like an empty list so a just-completed purchase can retry.
  if (raw.items === undefined) {
    return pending('MICROSOFT_STORE_PURCHASE_NOT_PROPAGATED');
  }
  if (!Array.isArray(raw.items)) {
    return rejected('MICROSOFT_STORE_COLLECTIONS_RESPONSE_INVALID');
  }

  const candidates = raw.items.filter((candidate): candidate is Record<string, unknown> => (
    isRecord(candidate) && candidate.productId === expectedStoreId
  ));
  if (candidates.length === 0) {
    return pending('MICROSOFT_STORE_PURCHASE_NOT_PROPAGATED');
  }

  const active = candidates.find((candidate) => candidate.status === 'Active');
  if (active === undefined) {
    return rejected('MICROSOFT_STORE_PURCHASE_NOT_ACTIVE');
  }
  if (active.productKind !== 'UnmanagedConsumable') {
    return rejected('MICROSOFT_STORE_PRODUCT_KIND_MISMATCH');
  }
  if (!Number.isSafeInteger(active.quantity) || Number(active.quantity) < 1) {
    return pending('MICROSOFT_STORE_PURCHASE_ALREADY_CONSUMED');
  }
  if (Number(active.quantity) !== 1) {
    return rejected('MICROSOFT_STORE_PURCHASE_QUANTITY_MISMATCH');
  }

  const id = optionalIdentifier(active.id);
  const modifiedDate = optionalIdentifier(active.modifiedDate);
  const transactionId = optionalIdentifier(active.transactionId);
  if (id === undefined || modifiedDate === undefined || !validIsoDate(modifiedDate)) {
    return rejected('MICROSOFT_STORE_COLLECTIONS_RESPONSE_INVALID');
  }

  return {
    status: 'verified',
    item: {
      id,
      modifiedDate,
      productId: expectedStoreId,
      productKind: 'UnmanagedConsumable',
      quantity: Number(active.quantity),
      status: 'Active',
      ...(transactionId === undefined ? {} : { transactionId }),
    },
  };
}

function readDigitalGoodsEvidence(input: VerifyPurchaseEvidenceInput): {
  readonly itemId: string;
} | undefined {
  const evidence = input.request.evidence;
  if (evidence?.schema !== microsoftStoreDigitalGoodsEvidenceSchema) {
    return undefined;
  }
  const itemId = optionalIdentifier(evidence.payload.itemId);
  const purchaseToken = optionalIdentifier(evidence.payload.purchaseToken);
  if (
    itemId === undefined
    || purchaseToken === undefined
    || itemId !== purchaseToken
    || input.request.platformTransactionId !== purchaseToken
  ) {
    return undefined;
  }
  return { itemId };
}

function readRecoveryOwnershipEvidence(input: MicrosoftStoreRecoveryOwnershipInput): {
  readonly itemId: string;
} | undefined {
  if (input.evidence.schema !== microsoftStoreDigitalGoodsEvidenceSchema) {
    return undefined;
  }
  const itemId = optionalIdentifier(input.evidence.payload.itemId);
  const purchaseToken = optionalIdentifier(input.evidence.payload.purchaseToken);
  if (
    itemId === undefined
    || purchaseToken === undefined
    || itemId !== purchaseToken
    || input.purchaseToken !== purchaseToken
  ) {
    return undefined;
  }
  return { itemId };
}

function resolveMappedStoreId(
  productId: string,
  currentInAppOfferToken: string,
  purchasedInAppOfferToken: string,
  storeIds: ReadonlyMap<string, string>,
  historicalProductMappings: ReadonlyMap<string, ReadonlyMap<string, string>>,
): string | undefined {
  const currentStoreId = storeIds.get(productId);
  if (currentStoreId === undefined) {
    return undefined;
  }
  return purchasedInAppOfferToken === currentInAppOfferToken
    ? currentStoreId
    : historicalProductMappings.get(productId)?.get(purchasedInAppOfferToken);
}

function createRecoveryOwnershipKey(input: {
  readonly accountBindingHash: string;
  readonly storeId: string;
}): string {
  return JSON.stringify([input.accountBindingHash, input.storeId]);
}

function readFinalizationContext(
  input: FinalizePurchaseGrantInput,
):
  | {
      readonly status: 'verified';
      readonly collectionItemId: string;
      readonly resumeCollectionItemId?: string;
      readonly storeId: string;
      readonly accountBindingHash: string;
      readonly recoveryOwnershipGeneration: string;
    }
  | { readonly status: 'pending'; readonly result: PurchaseGrantFinalization } {
  if (input.request.target !== 'microsoft-store' || input.product.type !== 'consumable') {
    return { status: 'pending', result: finalizationPending('MICROSOFT_STORE_TARGET_REQUIRED') };
  }
  const payloadStoreId = optionalIdentifier(input.evidencePayload?.microsoftStoreProductId);
  const collectionItemId = optionalIdentifier(
    input.evidencePayload?.microsoftStoreCollectionItemId,
  );
  const modifiedDate = optionalIdentifier(input.evidencePayload?.microsoftStoreModifiedDate);
  const accountBindingHash = optionalIdentifier(
    input.evidencePayload?.microsoftStoreAccountBindingHash,
  );
  const recoveryOwnershipGeneration = optionalIdentifier(
    input.evidencePayload?.microsoftStoreRecoveryOwnershipGeneration,
  );
  const transactionId = optionalIdentifier(input.evidencePayload?.microsoftStoreTransactionId);
  const resumeCollectionItemId = optionalIdentifier(
    input.evidencePayload?.microsoftStoreResumeCollectionItemId,
  );
  // The binding and this verifier ship together in the first Store release. Missing bindings are
  // therefore malformed evidence, not legacy evidence, and must fail closed to prevent an account
  // switch between verification and consumption. A grant already keyed by the modifiedDate id is
  // not malformed: finalization must still accept that stored key.
  if (
    payloadStoreId === undefined
    || collectionItemId === undefined
    || modifiedDate === undefined
    || accountBindingHash === undefined
    || recoveryOwnershipGeneration === undefined
    || recoveryOwnershipGeneration !== input.request.idempotencyKey
    || !sameUnconsumedPurchase(input.evidenceVerificationId, {
      id: collectionItemId,
      modifiedDate,
      productId: payloadStoreId,
      ...(transactionId === undefined ? {} : { transactionId }),
    })
  ) {
    return {
      status: 'pending',
      result: finalizationPending('MICROSOFT_STORE_FINALIZATION_EVIDENCE_MISMATCH'),
    };
  }
  // The provider identity is bound into the durable verification ID. Reuse it for retries so a
  // later catalog migration cannot strand an already-granted, still-unconsumed purchase.
  return {
    status: 'verified',
    collectionItemId,
    ...(resumeCollectionItemId === undefined ? {} : { resumeCollectionItemId }),
    storeId: payloadStoreId,
    accountBindingHash,
    recoveryOwnershipGeneration,
  };
}

function createVerificationId(
  item: Pick<
    MicrosoftStoreCollectionItem,
    'id' | 'modifiedDate' | 'productId' | 'transactionId'
  >,
): string {
  // transactionId names the purchase. When Collections omits it, modifiedDate
  // is the documented per-purchase discriminator. An unreleased claim is not
  // replaced with that new id; see sameUnconsumedPurchase.
  return item.transactionId === undefined
    ? `microsoft-store:${item.productId}:${item.id}:${item.modifiedDate}`
    : `microsoft-store:${item.productId}:${item.id}:${item.transactionId}`;
}

/**
 * Parses a verification id this boundary wrote. Item ids are not expected to
 * contain `:`; a date suffix may, so only the first separator is split.
 */
function readStoredCollectionIdentity(
  verificationId: string,
  storeId: string,
): {
  readonly itemId: string;
  readonly modifiedDate?: string;
  readonly transactionId?: string;
} | undefined {
  const prefix = `microsoft-store:${storeId}:`;
  if (!verificationId.startsWith(prefix) || verificationId.length <= prefix.length) {
    return undefined;
  }
  const rest = verificationId.slice(prefix.length);
  const separator = rest.indexOf(':');
  if (separator === -1) {
    return optionalIdentifier(rest) === undefined ? undefined : { itemId: rest };
  }
  const itemId = rest.slice(0, separator);
  const suffix = rest.slice(separator + 1);
  if (optionalIdentifier(itemId) === undefined || optionalIdentifier(suffix) === undefined) {
    return undefined;
  }
  return validIsoDate(suffix)
    ? { itemId, modifiedDate: suffix }
    : { itemId, transactionId: suffix };
}

/** Ledger key written when a purchase omits transactionId, including older rows. */
function createLegacyVerificationId(
  item: Pick<MicrosoftStoreCollectionItem, 'id' | 'modifiedDate' | 'productId'>,
): string {
  return `microsoft-store:${item.productId}:${item.id}:${item.modifiedDate}`;
}

/**
 * True when a stored purchase id still names this unconsumed Collections item.
 * A changed `modifiedDate` still matches, so that query resumes the stored
 * claim instead of minting another id. A stored `transactionId` still matches
 * if the collection item id changed. After release, a new modifiedDate is a
 * new id because no stored claim remains to match.
 */
function sameUnconsumedPurchase(
  storedId: string,
  item: Pick<MicrosoftStoreCollectionItem, 'id' | 'modifiedDate' | 'productId' | 'transactionId'>,
): boolean {
  if (
    storedId === createVerificationId(item)
    || storedId === createLegacyVerificationId(item)
    || storedId === `microsoft-store:${item.productId}:${item.id}`
  ) {
    return true;
  }
  const itemPrefix = `microsoft-store:${item.productId}:${item.id}:`;
  if (storedId.startsWith(itemPrefix)) {
    const suffix = storedId.slice(itemPrefix.length);
    if (validIsoDate(suffix)) {
      return true;
    }
    return item.transactionId === undefined || item.transactionId === suffix;
  }
  if (item.transactionId !== undefined && !validIsoDate(item.transactionId)) {
    const productPrefix = `microsoft-store:${item.productId}:`;
    const transactionSuffix = `:${item.transactionId}`;
    return storedId.startsWith(productPrefix)
      && storedId.endsWith(transactionSuffix)
      && storedId.length > productPrefix.length + transactionSuffix.length;
  }
  return false;
}

async function deterministicTrackingId(value: string): Promise<string> {
  const subtle = readGlobalSubtleCrypto();
  const encoded = new TextEncoder().encode(value);
  const digest = new Uint8Array(await subtle.digest('SHA-256', encoded));
  digest[6] = ((digest.at(6) ?? 0) & 0x0f) | 0x50;
  digest[8] = ((digest.at(8) ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(digest.slice(0, 16), (byte) => byte.toString(16).padStart(2, '0'))
    .join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

async function createAccountBindingHash(accountBindingId: string): Promise<string> {
  const subtle = readGlobalSubtleCrypto();
  const encoded = new TextEncoder().encode(
    `mpgd-microsoft-store-account-v1\0${identifier(accountBindingId, 'accountBindingId')}`,
  );
  const digest = new Uint8Array(await subtle.digest('SHA-256', encoded));
  return `sha256:${Array.from(
    digest,
    (byte) => byte.toString(16).padStart(2, '0'),
  ).join('')}`;
}

function normalizeStoreIds(input: Readonly<Record<string, string>>): ReadonlyMap<string, string> {
  const output = new Map<string, string>();
  const mappedStoreIds = new Set<string>();
  for (const [logicalProductId, storeId] of Object.entries(input)) {
    const normalizedLogicalProductId = identifier(logicalProductId, 'logicalProductId');
    const normalizedStoreId = identifier(storeId, 'storeId');
    if (mappedStoreIds.has(normalizedStoreId)) {
      throw new TypeError(`Duplicate Microsoft Store product mapping: ${normalizedStoreId}`);
    }
    mappedStoreIds.add(normalizedStoreId);
    output.set(normalizedLogicalProductId, normalizedStoreId);
  }
  if (output.size === 0) {
    throw new TypeError('storeIds must contain at least one product mapping.');
  }
  return output;
}

function normalizeInAppOfferTokens(
  input: Readonly<Record<string, string>>,
  storeIds: ReadonlyMap<string, string>,
): ReadonlyMap<string, string> {
  const output = new Map<string, string>();
  const mappedTokens = new Set<string>();
  for (const [logicalProductId, inAppOfferToken] of Object.entries(input)) {
    const normalizedLogicalProductId = identifier(logicalProductId, 'logicalProductId');
    const normalizedInAppOfferToken = identifier(inAppOfferToken, 'inAppOfferToken');
    if (!storeIds.has(normalizedLogicalProductId)) {
      throw new TypeError(
        `Microsoft Store Digital Goods mapping requires a Store ID: ${normalizedLogicalProductId}`,
      );
    }
    if (mappedTokens.has(normalizedInAppOfferToken)) {
      throw new TypeError(
        `Duplicate Microsoft Store Digital Goods mapping: ${normalizedInAppOfferToken}`,
      );
    }
    mappedTokens.add(normalizedInAppOfferToken);
    output.set(normalizedLogicalProductId, normalizedInAppOfferToken);
  }
  for (const logicalProductId of storeIds.keys()) {
    if (!output.has(logicalProductId)) {
      throw new TypeError(
        `Microsoft Store Store ID mapping requires a Digital Goods token: ${logicalProductId}`,
      );
    }
  }
  return output;
}

function normalizeHistoricalProductMappings(
  input: Readonly<Record<string, readonly MicrosoftStoreHistoricalProductMapping[]>>,
  currentStoreIds: ReadonlyMap<string, string>,
  currentInAppOfferTokens: ReadonlyMap<string, string>,
): ReadonlyMap<string, ReadonlyMap<string, string>> {
  const output = new Map<string, ReadonlyMap<string, string>>();
  const storeIdOwners = new Map<string, string>();
  const inAppOfferTokens = new Set<string>();
  for (const [logicalProductId, storeId] of currentStoreIds) {
    storeIdOwners.set(storeId, logicalProductId);
  }
  for (const inAppOfferToken of currentInAppOfferTokens.values()) {
    inAppOfferTokens.add(inAppOfferToken);
  }

  for (const [rawLogicalProductId, rawMappings] of Object.entries(input)) {
    const logicalProductId = identifier(rawLogicalProductId, 'logicalProductId');
    if (!currentStoreIds.has(logicalProductId)) {
      throw new TypeError(
        `Historical Microsoft Store mapping requires a current product: ${logicalProductId}`,
      );
    }
    if (!Array.isArray(rawMappings)) {
      throw new TypeError(
        `Historical Microsoft Store mappings must be an array: ${logicalProductId}`,
      );
    }

    const mappings = new Map<string, string>();
    for (const rawMapping of rawMappings) {
      const inAppOfferToken = identifier(rawMapping.inAppOfferToken, 'historical inAppOfferToken');
      const storeId = identifier(rawMapping.storeId, 'historical storeId');
      if (mappings.has(inAppOfferToken)) {
        throw new TypeError(`Duplicate historical Microsoft Store token: ${inAppOfferToken}`);
      }
      if (inAppOfferTokens.has(inAppOfferToken)) {
        throw new TypeError(`Duplicate Microsoft Store Digital Goods mapping: ${inAppOfferToken}`);
      }
      const owner = storeIdOwners.get(storeId);
      if (owner !== undefined && owner !== logicalProductId) {
        throw new TypeError(`Duplicate Microsoft Store product mapping: ${storeId}`);
      }
      inAppOfferTokens.add(inAppOfferToken);
      storeIdOwners.set(storeId, logicalProductId);
      mappings.set(inAppOfferToken, storeId);
    }
    output.set(logicalProductId, mappings);
  }

  return output;
}

function assertCredentials(input: MicrosoftStoreCollectionsCredentials): void {
  authorizationValue(input.accessToken, 'accessToken');
  identifier(input.userStoreId, 'userStoreId');
  identifier(input.accountBindingId, 'accountBindingId');
  if (input.sandbox !== undefined) {
    identifier(input.sandbox, 'sandbox');
  }
}

function beneficiary(userStoreId: string): Readonly<Record<string, string>> {
  return {
    identityType: 'b2b',
    identityValue: identifier(userStoreId, 'userStoreId'),
    localTicketReference: '',
  };
}

function identifier(input: unknown, label: string): string {
  const value = optionalIdentifier(input);
  if (value === undefined) {
    throw new TypeError(`${label} must be a non-empty identifier.`);
  }
  return value;
}

function optionalIdentifier(input: unknown): string | undefined {
  return typeof input === 'string'
    && input.length > 0
    && input.trim() === input
    && input.length <= 4096
    && !/[\p{Cc}\p{Cf}]/u.test(input)
    ? input
    : undefined;
}

function authorizationValue(input: unknown, label: string): string {
  const value = identifier(input, label);
  if (/\s/u.test(value)) {
    throw new TypeError(`${label} must not contain whitespace.`);
  }
  return value;
}

function optionalHeaderValue(input: string | undefined): string | undefined {
  if (input === undefined) {
    return undefined;
  }
  if (input.length === 0 || /[\r\n]/u.test(input)) {
    throw new TypeError('userAgent must be a non-empty single-line string.');
  }
  return input;
}

function guid(input: unknown, label: string): string {
  const value = identifier(input, label);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value)) {
    throw new TypeError(`${label} must be a GUID.`);
  }
  return value;
}

function positiveSafeInteger(input: unknown, label: string): number {
  if (!Number.isSafeInteger(input) || Number(input) <= 0) {
    throw new TypeError(`${label} must be a positive safe integer.`);
  }
  return Number(input);
}

function validIsoDate(input: string): boolean {
  // Collections datetime fields commonly use an explicit `+00:00` offset rather than `Z`.
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/u.test(input)
    && Number.isFinite(Date.parse(input));
}

function readGlobalSubtleCrypto(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;

  if (subtle === undefined) {
    throw new Error(
      'globalThis.crypto.subtle is unavailable. Provide a Web Crypto SubtleCrypto implementation.',
    );
  }

  return subtle;
}

function isRecord(input: unknown): input is Record<string, unknown> {
  return typeof input === 'object' && input !== null && !Array.isArray(input);
}

function rejected(reason: string): { readonly status: 'rejected'; readonly reason: string } {
  return { status: 'rejected', reason };
}

function pending(reason: string): { readonly status: 'pending'; readonly reason: string } {
  return { status: 'pending', reason };
}

function finalizationPending(reason: string): PurchaseGrantFinalization {
  return { status: 'pending', action: 'consume', alreadyCompleted: false, reason };
}

function readGlobalFetch(): MicrosoftStoreFetch {
  return async (url, init) => {
    const response = await fetch(url, init);
    return { status: response.status, body: response.body };
  };
}

async function readBoundedJson(
  body: ReadableStream<Uint8Array> | null,
  maximumBytes: number,
  signal: AbortSignal,
): Promise<unknown> {
  if (body === null) {
    throw new MicrosoftStoreCollectionsUnavailableError(
      'Microsoft Store Collections returned an empty response.',
    );
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      if (signal.aborted) {
        throw signal.reason;
      }
      const chunk = await reader.read();
      if (chunk.done) {
        break;
      }
      size += chunk.value.byteLength;
      if (size > maximumBytes) {
        throw new MicrosoftStoreCollectionsUnavailableError(
          'Microsoft Store Collections response exceeded maxResponseBytes.',
        );
      }
      chunks.push(chunk.value);
    }
  } catch (error) {
    try {
      await reader.cancel(error);
    } catch {
      // Preserve the bounded-read or abort error that made the response unusable.
    }
    throw error;
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch (error) {
    throw new MicrosoftStoreCollectionsUnavailableError(
      'Microsoft Store Collections returned invalid JSON.',
      error,
    );
  }
}

async function cancelBody(body: ReadableStream<Uint8Array> | null): Promise<void> {
  try {
    await body?.cancel();
  } catch {
    // The HTTP status already determines the fail-closed result.
  }
}
