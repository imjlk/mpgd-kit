import type {
  CommerceServiceCapabilities,
  CommerceServiceIntegrityCapability,
  StoreId,
} from '@mpgd/platform/commerce';
import {
  createPlatformIntegrityRequestHash,
  readPlatformIntegrityTokenResult,
  type PlatformIntegrityProvider,
  type PlatformIntegrityTokenResult,
} from '@mpgd/platform/integrity';

import { resolveCommerceStoreId } from './commerce-evidence-registry.js';
import type { VerifyPurchaseRequest } from './types.js';

/**
 * An integrity token sent with a purchase verification
 * (`@mpgd/game-services/purchase-integrity`): what the game client and its
 * server share. No Google client code lives here, so the client may import it.
 *
 * A backend that reads the token for a store's purchase verifications
 * publishes `integrity` on that store's capabilities row
 * (`withCommerceStoreIntegrity`). A client created with
 * `createGameServicesHttpBackendApi({ integrity })` then asks for a token bound
 * to each verify request of that store (`createPurchaseIntegrityRequestHash`)
 * and sends it in the `purchaseIntegrityHeader` header. The server checks it
 * with `observePurchaseIntegrity` from `@mpgd/game-services/play-integrity`.
 *
 * Observe-only by default: a token, a failure, or no token never changes a
 * verification unless the server's verifier names findings in `blockOn`.
 */

/** The request header that carries the token result, as the client sends it. */
export const purchaseIntegrityHeader = 'x-mpgd-purchase-integrity';
/** The longest header value sent or read, in characters. A longer result is not sent. */
export const purchaseIntegrityHeaderMaxLength = 8192;
/** The first part of the request hash, unless the game names its own action. */
export const defaultPurchaseIntegrityAction = 'mpgd-purchase-verify-v1';
/** How long a verification waits for a token, in milliseconds, by default. */
export const defaultPurchaseIntegrityWaitMs = 1500;

/**
 * The request fields a token is bound to, in order, or `undefined` when the
 * request lacks one and cannot be bound. The client and the server must use
 * the same function and the same action.
 */
export type PurchaseIntegrityRequestHashParts = (
  request: VerifyPurchaseRequest,
) => readonly string[] | undefined;

/**
 * The default binding: the store, the player, the product, the store
 * transaction, and the idempotency key of the verify request. The store is
 * `store`, or for a request without one the store its `target` names
 * (`resolveCommerceStoreId`: `android` is `google-play`). `undefined` when any
 * of them is missing or empty.
 */
export const defaultPurchaseIntegrityRequestHashParts: PurchaseIntegrityRequestHashParts = (
  request,
) => {
  const parts = [
    resolveCommerceStoreId(request),
    request.playerId,
    request.productId,
    request.platformTransactionId,
    request.idempotencyKey,
  ];
  return parts.every(isPart) ? parts : undefined;
};

/** What a token is bound to. Both ends must pass the same values. */
export interface PurchaseIntegrityBindingOptions {
  /** The first part of the hash; `defaultPurchaseIntegrityAction` by default. */
  readonly action?: string;
  /** The request fields after it; `defaultPurchaseIntegrityRequestHashParts` by default. */
  readonly requestHashParts?: PurchaseIntegrityRequestHashParts;
}

/** `createGameServicesHttpBackendApi`'s `integrity` option. */
export interface PurchaseIntegrityClientOptions extends PurchaseIntegrityBindingOptions {
  /** The integrity service, usually `gateway.integrity`. */
  readonly provider: PlatformIntegrityProvider;
  /**
   * How long a verification waits for a token, in milliseconds;
   * `defaultPurchaseIntegrityWaitMs` by default. Past it the verification is
   * sent with a `PLAY_INTEGRITY_TIMEOUT` failure in the header.
   */
  readonly waitMs?: number;
}

/**
 * The request hash a token for this verify request is bound to:
 * `createPlatformIntegrityRequestHash` over the action and the parts.
 * Resolves `undefined` when the parts function answers `undefined`, and
 * rejects like `createPlatformIntegrityRequestHash` for an action or a part
 * that is not well-formed text.
 */
export async function createPurchaseIntegrityRequestHash(
  request: VerifyPurchaseRequest,
  options: PurchaseIntegrityBindingOptions = {},
): Promise<string | undefined> {
  const parts = (options.requestHashParts ?? defaultPurchaseIntegrityRequestHashParts)(request);
  if (parts === undefined) {
    return undefined;
  }
  return createPlatformIntegrityRequestHash([
    options.action ?? defaultPurchaseIntegrityAction,
    ...parts,
  ]);
}

/**
 * The header value for a token result: its JSON, or `undefined` when it is
 * not a token result or the JSON is longer than
 * `purchaseIntegrityHeaderMaxLength`. The result is read with
 * `readPlatformIntegrityTokenResult` first, so the value is printable ASCII
 * and holds only the result's own fields.
 */
export function encodePurchaseIntegrityHeader(
  result: PlatformIntegrityTokenResult,
): string | undefined {
  const read = readPlatformIntegrityTokenResult(result);
  if (read === undefined) {
    return undefined;
  }
  const value = JSON.stringify(read);
  return value.length <= purchaseIntegrityHeaderMaxLength ? value : undefined;
}

/**
 * The token result a header value carries, or `undefined` when there is none:
 * no value, one longer than `purchaseIntegrityHeaderMaxLength`, text that is
 * not JSON, or JSON that is not a token result. Never throws.
 */
export function readPurchaseIntegrityHeader(
  value: string | null | undefined,
): PlatformIntegrityTokenResult | undefined {
  if (typeof value !== 'string' || value.length === 0
    || value.length > purchaseIntegrityHeaderMaxLength) {
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return undefined;
  }
  return readPlatformIntegrityTokenResult(parsed);
}

/**
 * The capabilities with `integrity` on the row of `store`: how a server says
 * it reads the token with that store's purchase verifications. Publish it
 * only once the server observes the header and allows it from other origins
 * (`Access-Control-Allow-Headers`). The input is not changed; capabilities
 * without a row for `store` come back as they are.
 *
 * ```ts
 * const published = withCommerceStoreIntegrity(registry.getCapabilities(), 'google-play', {
 *   provider: 'play-integrity',
 *   mode: 'observe',
 * });
 * ```
 */
export function withCommerceStoreIntegrity(
  capabilities: CommerceServiceCapabilities,
  store: StoreId,
  capability: CommerceServiceIntegrityCapability,
): CommerceServiceCapabilities {
  if (!capabilities.stores.some((row) => row.store === store)) {
    return capabilities;
  }
  const integrity: CommerceServiceIntegrityCapability = {
    provider: capability.provider,
    mode: capability.mode,
  };
  return {
    ...capabilities,
    stores: capabilities.stores.map((row) => (row.store === store ? { ...row, integrity } : row)),
  };
}

function isPart(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}
