import {
  createBoundedZipDecoder,
  defaultArchiveWorkerLimits,
  ZipDecodeError,
  type ArchiveWorkerExpected,
  type ArchiveWorkerStatus,
  type ZipDecodeWorkerLike,
} from './archives.js';
import {
  assertPhaserPackPersistentCacheOptions,
  readPhaserPackArtifactWithCommit,
  snapshotPhaserPackPersistentCacheOptions,
  type PhaserPackPersistentCacheOptions,
} from './pack-cache.js';
import {
  cachedCopyBufferedBytes,
  type PhaserPackFileBudgets,
  type PhaserPackFileContext,
  type PhaserPackFileRequest,
  type PhaserPackFileRole,
  type PhaserPackOpenedFile,
} from './pack-file-source.js';
import {
  PHASER_PACK_DELIVERY_VERSION,
  validatePhaserPackDeliveryManifest,
  type PhaserPackDeliveryManifest,
  type PhaserPackDeliveryPack,
} from './pack-format.js';
import type {
  PhaserAssetPack,
  PhaserAssetPackLease,
  PhaserAssetPackLoader,
  PhaserPackAsset,
  PhaserPackFileBody,
  PhaserPackFileIntegrity,
  PhaserPackFileSource,
} from './packs.js';

/** Keep the cache public exports parallel with packs.ts. */
export { createPhaserPackCacheKey } from './pack-cache.js';

/**
 * Prepared pack delivery: turns a delivery manifest (the `mpgd assets
 * build-packs` output) into the loader catalog plus a file source, staging
 * ZIP packs through the bounded decoder (#191) and serving `files` packs
 * over plain HTTP. Creating a delivery performs no network request, spawns
 * no worker and arms no timer; those start with `prepare` and file reads.
 *
 * The intended lifecycle with the existing loader:
 *
 * ```ts
 * const delivery = createPhaserPackDelivery(manifest, options);
 * const loader = createPhaserAssetPackLoader(scene, delivery.catalog, {
 *   ...loaderOptions, fileSource: delivery.fileSource,
 * });
 * const prepared = await delivery.prepare(packId, { signal });
 * try {
 *   const lease = await loader.acquire(packId, { signal });
 *   // ... gameplay owns the lease ...
 * } finally {
 *   prepared.release(); // staging returns; textures survive via the lease
 * }
 * ```
 *
 * Requires a browser-like environment (fetch, Blob, crypto.subtle); the
 * worker itself is deployed by the application and supplied through
 * `createWorker`, never extracted from an asset archive.
 *
 * The whole-prepare budget is measured on one monotonic clock: it starts
 * once per prepare, is never restarted by a later archive, hands the
 * decoder only the unspent (floored) remainder, refuses to start new
 * work once spent, and refuses to certify a result that lands after it
 * is spent. The supported guarantee is elapsed-time enforcement and
 * result acceptance, not real-time termination of running work.
 */

/** Elapsed-time source for every delivery deadline and remaining-budget
 * computation: one monotonic clock, so a wall-clock correction mid-prepare
 * can neither extend nor shrink a budget. Display timestamps would stay on
 * `Date.now()`; budgets never touch it. Tests drive this through the
 * environment's `performance` (fake timers or a spy), not a public option. */
const monotonicNow = (): number => performance.now();

/** Per-operation observation state: one monotonic sequence and a
 * terminal-once latch, so a superseded operation's late progress can
 * never be mistaken for a live one and terminals never repeat. */
interface OperationTracker {
  nextEvent(
    phase: PhaserPackDeliveryEventPhase,
    fields: Omit<PhaserPackDeliveryEvent, 'operationId' | 'kind' | 'sequence' | 'phase'>,
  ): PhaserPackDeliveryEvent | undefined;
}

const createOperationTracker = (
  operationId: number,
  kind: 'prepare' | 'file-read',
  emit: (event: PhaserPackDeliveryEvent) => void,
): OperationTracker => {
  let sequence = 0;
  let done = false;
  return {
    nextEvent(phase, fields) {
      if (done) {
        return undefined;
      }
      if (phase === 'prepared' || phase === 'completed' || phase === 'failed'
        || phase === 'cancelled' || phase === 'disposed') {
        done = true;
      }
      sequence += 1;
      const event: PhaserPackDeliveryEvent = {
        operationId,
        kind,
        sequence,
        ...fields,
        phase,
      };
      emit(event);
      return event;
    },
  };
};

/** Failure categories a delivery operation can surface. Decoder statuses
 * and codes are preserved inside the message; the category stays stable for
 * programmatic handling. */
export type PhaserPackDeliveryErrorCode =
  | 'config'
  | 'not-prepared'
  | 'busy'
  | 'budget'
  | 'transport'
  | 'integrity'
  | 'cancelled'
  | 'deadline'
  | 'disposed';

/** Structured, serializable failure context. Only fields actually
 * observed at the failing execution point are set — absent means
 * unknown, never guessed. Values are primitives or absent optional
 * fields only: no URLs (queries may carry credentials), no Response
 * objects, no nested Error instances. Programs branch on `code` and
 * these details; `message` stays human-oriented. */
export interface PhaserPackDeliveryErrorDetails {
  /** Which prepare/file-read stage the failure was observed in. */
  readonly stage?: 'planning' | 'downloading' | 'decoding-and-verifying';
  /** Correlation id of the observing operation within this delivery. */
  readonly operationId?: number;
  /** Which kind of operation failed. */
  readonly kind?: 'prepare' | 'file-read';
  readonly packId?: string;
  readonly revision?: string;
  readonly assetKey?: string;
  readonly role?: string;
  /** HTTP status of a non-OK delivery response, when one was received. */
  readonly httpStatus?: number;
  /** Terminal #191 decoder status, when a decode job reported one;
   * `unsupported` and `worker-error` are the client-side terminal
   * statuses for environment and worker failures. */
  readonly decoderStatus?: ArchiveWorkerStatus | 'unsupported' | 'worker-error';
  /** The #191 core failure code, when the decoder surfaced one. */
  readonly decoderCode?: string;
  /** Manifest-declared bytes for the object whose size mismatched. */
  readonly expectedBytes?: number;
  /** Bytes actually observed for that object. */
  readonly receivedBytes?: number;
}

/** Every delivery failure carries one stable code; `details` keeps the
 * underlying cause (HTTP status, digest mismatch, decoder status/code)
 * as data instead of a parsed message. The constructor stays backward
 * compatible: existing two-argument calls keep working. */
export class PhaserPackDeliveryError extends Error {
  /** Stable failure category. */
  readonly code: PhaserPackDeliveryErrorCode;
  /** Safe structured context; programs read this and `code`, never
   * `message`. */
  readonly details: Readonly<PhaserPackDeliveryErrorDetails>;

  constructor(
    code: PhaserPackDeliveryErrorCode,
    message: string,
    details?: PhaserPackDeliveryErrorDetails,
  ) {
    super(message);
    // Keep the class name visible in stacks and error.name checks.
    this.name = 'PhaserPackDeliveryError';
    this.code = code;
    this.details = details ?? {};
  }

  /** A copy with extra details layered over the existing ones; used at
   * operation boundaries where the correlation id becomes known. */
  withDetails(extra: PhaserPackDeliveryErrorDetails): PhaserPackDeliveryError {
    return new PhaserPackDeliveryError(this.code, this.message, {
      ...this.details,
      ...extra,
    });
  }
}

/** Progress phases actually observed by the delivery. They describe
 * delivery work only: `prepared` means the ZIP staging completed, never
 * that the loader finished decoding images — combine with the loader's
 * own progress for that. Internal hashing and inflate percentages are
 * not observable through the #191 contract and are never fabricated. */
export type PhaserPackDeliveryEventPhase =
  | 'planning'
  | 'downloading'
  | 'decoding-and-verifying'
  | 'prepared'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'disposed';

/** Measured progress only. Every field is optional and absent when the
 * delivery has no observation for it (absent means unknown, never a
 * guess or a Content-Length-derived certainty); the values are kept
 * per-stage and are never merged into one synthetic 0-100 number. */
export interface PhaserPackDeliveryProgress {
  /** Body bytes the network stream actually delivered to the
   * application for the object being read (not wire-transfer bytes). */
  readonly bodyBytes?: number;
  /** The manifest's declared byte size of that object. */
  readonly expectedBodyBytes?: number;
  /** Expanded entry bytes the decoder verified so far this archive. */
  readonly entryBytes?: number;
  /** Entries verified so far this archive. */
  readonly entriesVerified?: number;
  /** Manifest entry count of the archive being decoded. */
  readonly expectedEntries?: number;
}

/** One observation about one delivery operation. Terminal phases
 * (`prepared`, `completed`, `failed`, `cancelled`, `disposed`) are
 * emitted exactly once per operation, and no further events follow
 * them for that operation. */
export interface PhaserPackDeliveryEvent {
  /** Correlation id, unique per operation within this delivery's
   * lifetime (a monotonic counter). It is not an idempotency key and
   * carries no meaning across deliveries. */
  readonly operationId: number;
  readonly kind: 'prepare' | 'file-read';
  /** 1-based order of this event within its operation. */
  readonly sequence: number;
  readonly packId: string;
  readonly revision: string;
  readonly phase: PhaserPackDeliveryEventPhase;
  readonly assetKey?: string;
  readonly role?: string;
  readonly progress?: Readonly<PhaserPackDeliveryProgress>;
  /** Present on `failed`, `cancelled` and `disposed` terminals: the
   * stable error code and its safe structured details. */
  readonly error?: {
    readonly code: PhaserPackDeliveryErrorCode;
    readonly details: Readonly<PhaserPackDeliveryErrorDetails>;
  };
}

/** Observation listener. Called synchronously; a throwing or rejecting
 * listener never changes delivery results — exceptions are contained
 * and rejected promises are handled, never awaited. */
export type PhaserPackDeliveryListener = (event: PhaserPackDeliveryEvent) => void;

/** One artifact this closure would download cold. A ZIP pack contributes
 * exactly one object — its archive; entries inside are not download
 * objects. Files packs contribute each file. Duplicate-content artifacts
 * at different paths stay separate: the manifest's own identity rules
 * decide duplication, never content-hash guessing. */
export interface PhaserPackPreparationArtifact {
  readonly packId: string;
  readonly revision: string;
  readonly delivery: 'files' | 'zip';
  readonly path: string;
  /** Manifest-declared body size of this artifact. */
  readonly bodyBytes: number;
}

/** Read-only preparation cost plan derived from the manifest snapshot and
 * the current staging state. `inspectPreparation` computes it without any
 * side effect: no prepare, handles, reservations, file reads, HTTP or
 * cache probes, workers or timers. An inspection is not a reservation —
 * `prepare` re-runs admission on live state, so a stale `fitsBudget`
 * never bypasses the real check. */
export interface PhaserPackPreparationPlan {
  readonly packId: string;
  readonly revision: string;
  /** The dependency closure in dependency-first order — the order
   * `prepare` stages ZIP packs in. */
  readonly closure: readonly {
    readonly packId: string;
    readonly revision: string;
    readonly delivery: 'files' | 'zip';
  }[];
  /** Every artifact the closure references, assuming no HTTP or local
   * cache exists at all. */
  readonly coldArtifacts: readonly PhaserPackPreparationArtifact[];
  /** Cold download objects: one per ZIP archive, one per files-delivery
   * file. Not a request-success count. */
  readonly coldObjectCount: number;
  /** Sum of manifest-declared artifact body bytes, cold. Not wire bytes. */
  readonly coldBodyBytes: number;
  /** Sum of the closure ZIP packs' expanded original file bytes. */
  readonly zipExpandedBytes: number;
  /** ZIP packs whose staging already exists right now. */
  readonly stagedZipPacks: readonly { readonly packId: string; readonly revision: string }[];
  /** ZIP packs this prepare would have to stage. */
  readonly missingZipPacks: readonly { readonly packId: string; readonly revision: string }[];
  /** archive bytes + expanded file bytes of the missing packs — exactly
   * the reservation `prepare` would add under the current policy. */
  readonly additionalReservationBytes: number;
  readonly stagingUsedBytes: number;
  /** stagingUsedBytes + additionalReservationBytes. */
  readonly projectedStagingBytes: number;
  readonly stagingBudgetBytes: number;
  readonly fitsBudget: boolean;
  /** Whether another preparation is running right now. Informational;
   * new prepares join or queue internally. */
  readonly busy: boolean;
  /** Identifies the accounting model behind the reservation numbers:
   * per newly staged ZIP pack, archive bytes plus expanded file bytes.
   * It deliberately excludes transport snapshots/copies, transient Blob
   * conversions, WebCrypto/decoder-internal memory, decoded pixels and
   * GPU resources — the budget bounds staging, not total memory. */
  readonly accountingModel: 'archive-plus-expanded-v1';
}

export interface PhaserPackDeliveryOptions {
  /** Base URL manifest artifact paths resolve against. The delivery encodes
   * each path segment exactly once before resolving, so revisions and file
   * names carrying `#`, `?`, spaces or non-ASCII address the resource the
   * static host serves. The valid path character `@` stays literal so archive
   * names also work on hosts that look up raw request paths. Mutually exclusive with `resolveURL`. */
  readonly baseUrl?: string;
  /** Custom artifact URL resolver; receives the once-encoded path and the
   * pack context, and returns the final URL. Mutually exclusive with
   * `baseUrl`. */
  readonly resolveURL?: (path: string, context: {
    readonly packId: string;
    readonly revision: string;
  }) => string;
  /** Factory for the application-deployed module worker (#191 contract).
   * Required when the manifest contains zip-delivery packs; never called
   * for files-only manifests. */
  readonly createWorker?: () => ZipDecodeWorkerLike;
  /** Finite cap on simultaneously staged archive+expanded bytes.
   * Default: 64 MiB. Independent of the loader's own byte budget. */
  readonly stagingBudgetBytes?: number;
  /** Deadline for one whole prepare; stages never restart it and the
   * decoder receives only the unspent remainder. Default: 15 s. */
  readonly prepareTimeoutMs?: number;
  /** Per HTTP attempt deadline — each archive and files-delivery file; the
   * window ends with the body. Default: 10 s. */
  readonly requestTimeoutMs?: number;
  /** Per-file transport cap for files-delivery packs. Default: 32 MiB. */
  readonly maxFileBytes?: number;
  /** Browser HTTP cache policy for delivery requests. Default no-store;
   * use default for immutable artifact URLs. */
  readonly requestCache?: 'default' | 'no-store' | 'reload';
  /** Optional persistent storage for original files and ZIP archives. Cache
   * hits still pass through the delivery decoder and loader verification. */
  readonly persistentCache?: PhaserPackPersistentCacheOptions;
}

export type {
  PhaserPackCacheContext,
  PhaserPackCacheEvent,
  PhaserPackCacheEventOutcome,
  PhaserPackCacheKey,
  PhaserPackCacheUsage,
  PhaserPackPersistentCache,
  PhaserPackPersistentCacheOptions,
} from './pack-cache.js';

export interface PreparedPhaserPack {
  /** Return this preparation's stake in the staged packs. Bytes survive
   * while another handle or an open reader still references them;
   * registered textures are unaffected. Idempotent. */
  release(): void;
}

export interface PhaserPackDeliveryStaging {
  readonly packId: string;
  readonly revision: string;
  readonly handles: number;
  readonly openReaders: number;
  readonly reservationBytes: number;
}

export interface PhaserPackDeliverySnapshot {
  readonly stagingUsedBytes: number;
  readonly stagingBudgetBytes: number;
  /** Origin HTTP requests; cache hits are reported through PhaserPackCacheEvent. */
  readonly archiveRequests: number;
  /** Origin HTTP requests; cache hits are reported through PhaserPackCacheEvent. */
  readonly fileRequests: number;
  readonly staging: readonly PhaserPackDeliveryStaging[];
}

export interface PhaserPackReadFileOptions {
  readonly signal?: AbortSignal;
  /** Optional shared transfer/encoded-byte limits. Defaults to unlimited
   * permits; delivery transport/staging limits still apply. The returned
   * Blob belongs to the caller after all internal permits are returned. */
  readonly budgets?: PhaserPackFileBudgets;
}

export interface PhaserPackDelivery {
  /** Loader catalog derived once from the delivery manifest. */
  readonly catalog: readonly PhaserAssetPack[];
  /** The observation API: registers a listener for prepare and
   * files-delivery read work observed from this call onward. Returns an
   * idempotent unsubscribe. This is the single observation surface —
   * there is no separate onProgress callback. */
  subscribe(listener: PhaserPackDeliveryListener): () => void;
  /** Read-only preparation cost plan for a pack and its dependency
   * closure, derived from the manifest snapshot and the current staging
   * state. Starts nothing, reserves nothing, touches no network, cache,
   * worker or timer; `prepare` re-runs admission on live state. */
  inspectPreparation(packId: string): PhaserPackPreparationPlan;
  /** Supplies staged ZIP entries; files-delivery packs stay plain HTTP. */
  readonly fileSource: PhaserPackFileSource;
  /** Stage a pack and its dependency closure. Same-pack calls share staging
   * work; different packs run in FIFO order. Each caller receives its own
   * idempotent handle and cancellation only cancels that caller, unless no
   * callers remain. Rejections are evicted for retry. The prepare deadline
   * starts when the queued work begins. Files-only closures touch no network.
   * Promises/handles are deliberately distinct to preserve release ownership. */
  prepare(packId: string, options?: { readonly signal?: AbortSignal }): Promise<PreparedPhaserPack>;
  /** Read one verified encoded file without creating Phaser textures. Omitted
   * role selects audio for audio assets and texture otherwise. Automatically
   * prepares ZIP staging, then releases its body, reader and preparation before
   * returning the immutable Blob. Asset keys are resolved within this pack. */
  readFile(
    packId: string,
    assetKey: string,
    role?: PhaserPackFileRole,
    options?: PhaserPackReadFileOptions,
  ): Promise<Blob>;
  /** Stop everything: aborts an active prepare and drops all staging. */
  dispose(): void;
  snapshot(): PhaserPackDeliverySnapshot;
}

export interface AcquireDeliveredPackOptions {
  readonly delivery: Pick<PhaserPackDelivery, 'prepare'>;
  /** Use a loader created with this delivery's catalog and fileSource. */
  readonly loader: Pick<PhaserAssetPackLoader, 'acquire'>;
  readonly packId: string;
  readonly signal?: AbortSignal;
  /** Texture readiness only; observe staging with delivery.subscribe(). */
  readonly onTextureProgress?: (ready: number, total: number) => void;
}

/** Prepare a pack, acquire its textures, and always release the preparation.
 * The returned lease belongs to the caller: this helper does not release it,
 * dispose the loader/delivery, retry, or serialize level selections. */
export async function acquireDeliveredPack({
  delivery,
  loader,
  packId,
  signal,
  onTextureProgress,
}: AcquireDeliveredPackOptions): Promise<PhaserAssetPackLease> {
  const signalOptions = signal === undefined ? {} : { signal };
  const prepared = await delivery.prepare(packId, signalOptions);
  try {
    return await loader.acquire(packId, {
      ...signalOptions,
      ...(onTextureProgress === undefined ? {} : { onProgress: onTextureProgress }),
    });
  } finally {
    prepared.release();
  }
}

interface RoleFile {
  readonly mediaType: string;
  readonly path: string;
}

interface PackIndexEntry {
  readonly pack: PhaserPackDeliveryPack;
  /** `${assetKey}\u0000${role}` → media type and delivery file path. */
  readonly roles: ReadonlyMap<string, RoleFile>;
}

interface StagedPack {
  readonly pack: PhaserPackDeliveryPack;
  readonly files: ReadonlyMap<string, { readonly bytes: Uint8Array; readonly mediaType: string }>;
  readonly reservationBytes: number;
  handles: number;
  openReaders: number;
}

/** Combine two abort signals with first-abort-wins reason forwarding; a
 * manual bridge for environments without AbortSignal.any. */
const bridgeSignals = (
  primary: AbortSignal,
  secondary: AbortSignal,
): { readonly signal: AbortSignal; readonly dispose: () => void } => {
  if (typeof AbortSignal.any === 'function') {
    return { signal: AbortSignal.any([primary, secondary]), dispose: () => undefined };
  }
  const controller = new AbortController();
  const forward = (event: Event): void => {
    controller.abort((event.target as AbortSignal).reason);
  };
  if (primary.aborted) {
    controller.abort(primary.reason);
  } else if (secondary.aborted) {
    controller.abort(secondary.reason);
  } else {
    primary.addEventListener('abort', forward, { once: true });
    secondary.addEventListener('abort', forward, { once: true });
  }
  return {
    signal: controller.signal,
    dispose(): void {
      // A completed read must detach its bridge so the delivery-lifetime
      // shutdown signal never accumulates listeners across reads.
      primary.removeEventListener('abort', forward);
      secondary.removeEventListener('abort', forward);
    },
  };
};

/** Internal capped read keeping the declared-size error wording and the
 * already-acquired reader; the loop itself lives once, in the exported
 * helper. */
const readCapped = async (
  response: Response,
  reader: ReadableStreamDefaultReader<Uint8Array> | undefined,
  cap: number,
  declaredBytes?: number | undefined,
  onBodyBytes?: (received: number) => void,
): Promise<Uint8Array> => readCappedDeliveryBody(response, cap, {
  reader,
  describeOverrun: (): string => declaredError(declaredBytes, cap),
  ...(onBodyBytes === undefined ? {} : { onBodyBytes }),
});

const fail = (
  code: PhaserPackDeliveryErrorCode,
  message: string,
  details?: PhaserPackDeliveryErrorDetails,
): never => {
  throw new PhaserPackDeliveryError(code, message, details);
};

const archiveFor = (pack: PhaserPackDeliveryPack) =>
  pack.archive ?? fail('config', `Missing ZIP metadata for pack ${pack.packId}`);

/** The Blob constructor copies exactly the view's span by spec, so staged
 * bytes need no extra pre-copy; the cast carries the ArrayBufferLike
 * typing of Node's DOM lib. */
const toBlob = (bytes: Uint8Array, mediaType: string): Blob =>
  new Blob([bytes as unknown as BlobPart], { type: mediaType });

/** Return an ArrayBuffer covering exactly the supplied byte view. */
const exactArrayBuffer = (bytes: Uint8Array): ArrayBuffer => {
  if (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) {
    return bytes.buffer as ArrayBuffer;
  }
  return bytes.slice().buffer;
};

/** Reject non-positive or unsafe integer delivery limits. */
const positiveInteger = (value: number, label: string): void => {
  if (!Number.isSafeInteger(value) || value <= 0) {
    fail('config', `Delivery ${label} must be a positive integer`);
  }
};

/** Timeouts feed platform timers: delays beyond 2^31-1 clamp or wrap into
 * firing immediately, so oversized values must fail validation instead of
 * producing instant, misleading deadline errors. */
const timerRangeInteger = (value: number, label: string): void => {
  positiveInteger(value, label);
  if (value > 2 ** 31 - 1) {
    fail('config', `Delivery ${label} exceeds the platform timer range`);
  }
};

/** Distinguish a lying manifest declaration from a transport-cap trip so
 * operators can tell which contract the response violated. */
const declaredError = (declaredBytes: number | undefined, cap: number): string => {
  if (declaredBytes !== undefined && declaredBytes > 0 && declaredBytes <= cap) {
    return 'Delivery response exceeds its declared size';
  }
  return `Delivery response exceeds the transport byte cap (${cap})`;
};

/** Marks the whole-prepare deadline abort so error classification never
 * depends on parsing messages. */
class DeliveryDeadlineAbort extends Error {}

/** Marks a dispose()-caused abort so classification distinguishes it from a
 * caller cancellation without parsing messages. */
class DeliveryDisposedAbort extends Error {}

/** Carries the HTTP status of a non-OK delivery response so catch sites
 * read it as data instead of parsing it out of the message. */
class DeliveryHttpStatusError extends Error {
  constructor(
    message: string,
    readonly httpStatus: number,
  ) {
    super(message);
  }
}

/** Marks the per-request timeout abort so a race with a later outer-signal
 * abort still classifies the timeout as the first cause. */
class DeliveryRequestTimeout extends Error {
  constructor() {
    super('Delivery request timed out');
  }
}

/** Classify an aborted delivery operation from its abort reason: the
 * deadline sentinel maps to 'deadline', anything else to 'cancelled'. */
const abortCategory = (reason: unknown, contextLabel: string): PhaserPackDeliveryError => {
  if (reason instanceof DeliveryDeadlineAbort) {
    return new PhaserPackDeliveryError('deadline', reason.message);
  }
  if (reason instanceof DeliveryDisposedAbort) {
    return new PhaserPackDeliveryError('disposed', 'Phaser pack delivery is disposed');
  }
  return new PhaserPackDeliveryError('cancelled', `Delivery ${contextLabel} was cancelled`);
};

/** Map the per-request timeout sentinel to its transport delivery
 * error with the resource noun already embedded. */
const requestTimeoutError = (noun: string, id: string): PhaserPackDeliveryError =>
  new PhaserPackDeliveryError('transport', `Delivery ${noun} for ${id} timed out`);

/** Normalize archive/file origin failures into the public delivery taxonomy. */
const mapDeliveryFetchError = (
  error: unknown,
  options: {
    readonly noun: 'archive' | 'file';
    readonly timeoutNoun: string;
    readonly packId: string;
    readonly signal: AbortSignal;
    readonly details: PhaserPackDeliveryErrorDetails;
  },
): never => {
  if (error instanceof PhaserPackDeliveryError) {
    throw error.withDetails(options.details);
  }
  if (error instanceof DeliveryRequestTimeout) {
    throw requestTimeoutError(options.timeoutNoun, options.packId).withDetails(options.details);
  }
  if (options.signal.aborted) {
    throw abortCategory(options.signal.reason, `${options.noun} request for ${options.packId}`)
      .withDetails(options.details);
  }
  if (error instanceof DeliveryHttpStatusError) {
    throw new PhaserPackDeliveryError('transport', error.message, {
      ...options.details,
      httpStatus: error.httpStatus,
    });
  }
  throw new PhaserPackDeliveryError(
    'transport',
    `Could not fetch the delivery ${options.noun} for ${options.packId}: ${error instanceof Error ? error.message : String(error)}`,
    options.details,
  );
};

/** Classify a prepare failure: delivery errors pass through, an aborted
 * controller maps to its deadline/cancelled category, and anything else is
 * a transport-stage failure. */
const classifyPrepareFailure = (
  thrown: unknown,
  signal: AbortSignal,
  packId: string,
): PhaserPackDeliveryError => {
  if (thrown instanceof PhaserPackDeliveryError) {
    return thrown;
  }
  if (signal.aborted) {
    return abortCategory(signal.reason, `preparation for ${packId}`);
  }
  return new PhaserPackDeliveryError(
    'transport',
    thrown instanceof Error ? thrown.message : String(thrown),
  );
};

/** Read a response body under an explicit byte cap, cancelling the
 * stream as soon as the cap or any failure ends the read; exported for
 * consumers that fetch their own manifest under the same discipline. */
export const readCappedDeliveryBody = async (
  response: Response,
  cap: number,
  options?: {
    readonly reader?: ReadableStreamDefaultReader<Uint8Array> | undefined;
    readonly describeOverrun?: () => string;
    /** Observation hook: called with the cumulative body bytes the
     * stream delivered to the application, once per network chunk —
     * chunks are already network-sized, so no additional coalescing
     * interval exists. Purely observational. */
    readonly onBodyBytes?: (received: number) => void;
  },
): Promise<Uint8Array> => {
  positiveInteger(cap, 'response cap');
  const overrun = options?.describeOverrun ??
    ((): string => `Delivery response exceeds ${cap} bytes`);
  // Key-presence check: an explicit reader: undefined selects the
  // no-stream path, unlike an omitted option which acquires the body's
  // own reader.
  const reader = 'reader' in (options ?? {}) ? options?.reader : response.body?.getReader();
  if (reader === undefined) {
    // No stream available: the cap is only enforceable against an honest
    // Content-Length, so fail closed when the header is missing or already
    // over the cap rather than buffering an unbounded body first.
    // A missing header reads as null; map it to NaN so the guard fires
    // instead of Number('') === 0 slipping through.
    const header = response.headers.get('Content-Length');
    const declaredLength = header === null ? Number.NaN : Number(header);
    if (!Number.isFinite(declaredLength) || declaredLength < 0 || declaredLength > cap) {
      throw new Error(overrun());
    }
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > cap) {
      throw new Error(overrun());
    }
    return new Uint8Array(buffer);
  }
  const chunks: Uint8Array[] = [];
  let received = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      received += value.byteLength;
      if (received > cap) {
        throw new Error(overrun());
      }
      chunks.push(value);
      options?.onBodyBytes?.(received);
    }
  } catch (error) {
    // Every failure path cancels the stream so its connection returns to
    // the pool instead of waiting for GC.
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
  const whole = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    whole.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return whole;
};

/** One HTTP GET whose window ends with the body, not the headers: the
 * attempt controller stays armed while the body streams, an abort cancels
 * the reader, and an undrained error response is cancelled so its
 * connection returns to the pool. */
const fetchWithin = (
  url: string,
  timeoutMs: number,
  signal: AbortSignal,
  requestCache: 'default' | 'no-store' | 'reload',
): {
  readonly response: Promise<Response>;
  readonly body: (
    cap: number,
    declaredBytes?: number | undefined,
    onBodyBytes?: (received: number) => void,
  ) => Promise<Uint8Array>;
  readonly settle: () => void;
} => {
  const controller = new AbortController();
  const timer = setTimeout((): void => controller.abort(new DeliveryRequestTimeout()), timeoutMs);
  // Forward the outer abort's reason (caller cancel, whole-prepare deadline,
  // delivery shutdown) instead of degrading it to a generic AbortError.
  const forward = (): void => controller.abort(signal.reason);
  // A listener attached to an already-aborted signal never fires: an abort
  // that landed while the caller was suspended between awaits must cancel
  // this attempt immediately instead of letting it stream to its timeout.
  if (signal.aborted) {
    forward();
  } else {
    signal.addEventListener('abort', forward, { once: true });
  }
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  const attempt = fetch(url, { signal: controller.signal, cache: requestCache, credentials: 'omit' }).then(
    (response) => {
      reader = response.body?.getReader();
      return response;
    },
    (error) => {
      // The attempt controller's reason remembers which abort fired
      // first, even when the outer signal aborted later in the same turn.
      const attemptReason = controller.signal.aborted ? controller.signal.reason : undefined;
      if (attemptReason instanceof DeliveryRequestTimeout) {
        throw attemptReason;
      }
      if (signal.aborted) {
        throw error;
      }
      // Keep the underlying transport failure visible when neither abort
      // fired first.
      throw new Error(`Delivery request failed: ${error instanceof Error ? error.message : String(error)}`);
    },
  );
  const settle = (): void => {
    clearTimeout(timer);
    signal.removeEventListener('abort', forward);
    void reader?.cancel().catch(() => undefined);
  };
  return {
    response: attempt,
    body: async (
      cap: number,
      declaredBytes?: number | undefined,
      onBodyBytes?: (received: number) => void,
    ) => {
      try {
        const response = await attempt;
        return await readCapped(response, reader, cap, declaredBytes, onBodyBytes);
      } catch (error) {
        // A timeout firing mid-body rejects reader.read() with a raw abort
        // on platforms that do not forward reasons into streams; the
        // attempt controller's reason keeps the first-cause ordering.
        if (controller.signal.reason instanceof DeliveryRequestTimeout) {
          throw controller.signal.reason;
        }
        throw error;
      } finally {
        settle();
      }
    },
    settle,
  };
};

/** Headers, capped stream and settle semantics in one place for every
 * delivery call site. */
const fetchDeliveryBytes = async (
  url: string,
  timeoutMs: number,
  signal: AbortSignal,
  requestCache: 'default' | 'no-store' | 'reload',
  cap: number,
  describeFailure: (status: number) => string,
  declaredBytes?: number | undefined,
  onBodyBytes?: (received: number) => void,
): Promise<Uint8Array> => {
  const attempt = fetchWithin(url, timeoutMs, signal, requestCache);
  try {
    const response = await attempt.response;
    if (!response.ok) {
      throw new DeliveryHttpStatusError(describeFailure(response.status), response.status);
    }
    return await attempt.body(cap, declaredBytes, onBodyBytes);
  } finally {
    attempt.settle();
  }
};

/** Uncompressed file bytes of a pack: the single source for the staging
 * reservation, the pre-network budget check and the decoder's total
 * expanded limit, so the three can never drift apart. */
const expandedBytesOf = (pack: PhaserPackDeliveryPack): number => pack.assets
  .flatMap((asset) => asset.files)
  .reduce((sum, file) => sum + file.bytes, 0);

/** Overflow-checked sum: a manifest whose byte totals exceed the safe
 * integer range is a configuration problem, never a small-looking cost. */
const safeSumBytes = (values: readonly number[], label: string): number => {
  let total = 0;
  for (const value of values) {
    if (total > Number.MAX_SAFE_INTEGER - value) {
      fail('config', `Delivery ${label} exceeds the safe integer range`);
    }
    total += value;
  }
  return total;
};

/** Pure planning core shared by `inspectPreparation` and `prepare`'s
 * admission check, so the two can never drift. Inputs are the closure
 * (dependency-first), which ZIP packs are already staged, the current
 * staging usage and the budget — nothing else is read: no scene, DOM,
 * fetch, worker, cache or timer. */
const planPackPreparation = (
  closure: readonly PhaserPackDeliveryPack[],
  stagedPackIds: ReadonlySet<string>,
  stagingUsedBytes: number,
  stagingBudgetBytes: number,
  busy: boolean,
): Omit<PhaserPackPreparationPlan, 'packId' | 'revision'> => {
  const stagedZipPacks: { packId: string; revision: string }[] = [];
  const missingZipPacks: { packId: string; revision: string }[] = [];
  const coldArtifacts: PhaserPackPreparationArtifact[] = [];
  const expandedPerMissingPack: number[] = [];
  for (const pack of closure) {
    if (pack.delivery === 'zip') {
      const archive = archiveFor(pack);
      coldArtifacts.push({
        packId: pack.packId,
        revision: pack.revision,
        delivery: 'zip',
        path: archive.path,
        bodyBytes: archive.bytes,
      });
      const reservation = safeSumBytes(
        [archive.bytes, expandedBytesOf(pack)],
        'staging reservation',
      );
      if (stagedPackIds.has(pack.packId)) {
        stagedZipPacks.push({ packId: pack.packId, revision: pack.revision });
      } else {
        missingZipPacks.push({ packId: pack.packId, revision: pack.revision });
        expandedPerMissingPack.push(reservation);
      }
    } else {
      for (const asset of pack.assets) {
        for (const file of asset.files) {
          coldArtifacts.push({
            packId: pack.packId,
            revision: pack.revision,
            delivery: 'files',
            path: file.path,
            bodyBytes: file.bytes,
          });
        }
      }
    }
  }
  const additionalReservationBytes = safeSumBytes(expandedPerMissingPack, 'staging reservation');
  const projectedStagingBytes = safeSumBytes(
    [stagingUsedBytes, additionalReservationBytes],
    'projected staging',
  );
  return {
    closure: closure.map((pack) => ({
      packId: pack.packId,
      revision: pack.revision,
      delivery: pack.delivery,
    })),
    coldArtifacts,
    coldObjectCount: coldArtifacts.length,
    coldBodyBytes: safeSumBytes(
      coldArtifacts.map((artifact) => artifact.bodyBytes),
      'cold artifact bytes',
    ),
    zipExpandedBytes: safeSumBytes(
      closure.filter((pack) => pack.delivery === 'zip').map((pack) => expandedBytesOf(pack)),
      'expanded zip bytes',
    ),
    stagedZipPacks,
    missingZipPacks,
    additionalReservationBytes,
    stagingUsedBytes,
    projectedStagingBytes,
    stagingBudgetBytes,
    fitsBudget: projectedStagingBytes <= stagingBudgetBytes,
    busy,
    accountingModel: 'archive-plus-expanded-v1',
  };
};

const integrityOf = (
  file: { readonly bytes: number; readonly sha256: string },
): PhaserPackFileIntegrity => ({
  bytes: file.bytes,
  sha256: file.sha256,
});

const loaderAsset = (
  pack: PhaserPackDeliveryPack,
  asset: PhaserPackDeliveryPack['assets'][number],
): PhaserPackAsset => {
  // The validated snapshot guarantees the role pairing per asset kind.
  const fileFor = (role: 'texture' | 'atlas' | 'audio') => asset.files.find(
    (candidate) => candidate.role === role,
  ) ?? fail('config', `Missing ${role} file for ${asset.assetKey}`);
  if (asset.kind === 'audio') {
    const audio = fileFor('audio');
    return {
      kind: 'audio',
      key: asset.assetKey,
      url: audio.path,
      mediaType: audio.mediaType,
      integrity: { audio: integrityOf(audio) },
    };
  }
  const texture = fileFor('texture');
  if (asset.kind === 'atlas') {
    const atlas = fileFor('atlas');
    return {
      kind: 'atlas',
      key: asset.assetKey,
      textureUrl: texture.path,
      atlasUrl: atlas.path,
      textureMediaType: texture.mediaType,
      atlasMediaType: atlas.mediaType,
      integrity: { texture: integrityOf(texture), atlas: integrityOf(atlas) },
    };
  }
  if (asset.kind === 'spritesheet') {
    const config = asset.frameConfig ??
      fail('config', `Missing frame config for ${asset.assetKey}`);
    return {
      kind: 'spritesheet',
      key: asset.assetKey,
      url: texture.path,
      mediaType: texture.mediaType,
      frameConfig: {
        frameWidth: config.frameWidth,
        frameHeight: config.frameHeight,
        ...(config.startFrame === undefined ? {} : { startFrame: config.startFrame }),
        ...(config.endFrame === undefined ? {} : { endFrame: config.endFrame }),
        ...(config.margin === undefined ? {} : { margin: config.margin }),
        ...(config.spacing === undefined ? {} : { spacing: config.spacing }),
      },
      integrity: { texture: integrityOf(texture) },
    };
  }
  return {
    kind: 'image',
    key: asset.assetKey,
    url: texture.path,
    mediaType: texture.mediaType,
    integrity: { texture: integrityOf(texture) },
  };
};

/** Expected description handed to the #191 decoder: entries in manifest
 * order, which is the deterministic writer's archive order. */
const expectedFor = (
  pack: PhaserPackDeliveryPack,
  archive: ArchiveWorkerExpected['archive'],
): ArchiveWorkerExpected => ({
  formatVersion: PHASER_PACK_DELIVERY_VERSION,
  archive: {
    bytes: archive.bytes,
    sha256: archive.sha256,
  },
  entries: pack.assets.flatMap((asset) =>
    asset.files.map((file) => ({
      path: file.path,
      method: file.method ?? fail('config', `Missing ZIP method for ${file.path}`),
      bytes: file.bytes,
      sha256: file.sha256,
    })),
  ),
});

/** Create a delivery over a validated manifest snapshot. The manifest and
 * options are validated and frozen before anything asynchronous can run;
 * later caller mutation cannot change an in-flight delivery's catalog,
 * verification basis or limits. */
export function createPhaserPackDelivery(
  manifest: unknown,
  options: PhaserPackDeliveryOptions,
): PhaserPackDelivery {
  const stagingBudgetBytes = options.stagingBudgetBytes ?? 64 * 1024 * 1024;
  const prepareTimeoutMs = options.prepareTimeoutMs ?? 15_000;
  const requestTimeoutMs = options.requestTimeoutMs ?? 10_000;
  const maxFileBytes = options.maxFileBytes ?? 32 * 1024 * 1024;
  const requestCache = options.requestCache ?? 'no-store';
  const configuredPersistentCache = options.persistentCache;
  positiveInteger(stagingBudgetBytes, 'staging budget');
  timerRangeInteger(prepareTimeoutMs, 'prepare timeout');
  timerRangeInteger(requestTimeoutMs, 'request timeout');
  positiveInteger(maxFileBytes, 'file byte cap');
  if (!['default', 'no-store', 'reload'].includes(requestCache)) {
    fail('config', 'Delivery HTTP cache policy must be default, no-store or reload');
  }
  try {
    assertPhaserPackPersistentCacheOptions(
      configuredPersistentCache,
      'Delivery persistent cache is invalid',
    );
  } catch (error) {
    fail('config', error instanceof Error ? error.message : 'Delivery persistent cache is invalid');
  }
  const persistentCache = snapshotPhaserPackPersistentCacheOptions(configuredPersistentCache);
  if ((options.baseUrl === undefined) === (options.resolveURL === undefined)) {
    fail('config', 'Delivery requires exactly one of baseUrl or resolveURL');
  }
  if (options.resolveURL !== undefined && typeof options.resolveURL !== 'function') {
    fail('config', 'Delivery resolveURL must be a function');
  }
  const resolveURLOption = options.resolveURL;
  let base: URL | undefined;
  if (options.baseUrl !== undefined) {
    try {
      base = new URL(options.baseUrl, globalThis.location?.href ?? 'file:///');
    } catch {
      fail('config', 'Delivery baseUrl is not a valid URL');
    }
  }
  // The manifest is validated and cloned once: it is the single source of
  // catalog, staging and verification truth for the delivery's lifetime.
  let snapshot: PhaserPackDeliveryManifest;
  try {
    snapshot = validatePhaserPackDeliveryManifest(structuredClone(manifest));
  } catch (error) {
    throw new PhaserPackDeliveryError(
      'config',
      `Invalid delivery manifest: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const hasZipPacks = snapshot.packs.some((pack) => pack.delivery === 'zip');
  const createWorker = options.createWorker;
  if (hasZipPacks && typeof createWorker !== 'function') {
    fail('config', 'Delivery requires a createWorker factory for zip-delivery packs');
  }
  // Every derived asset carries SHA-256 integrity — the loader verifies it
  // for files packs and the decoder verifies zip archives — so WebCrypto is
  // required for any non-empty manifest: fail fast with the right category
  // on insecure origins instead of a raw TypeError or loader error later.
  const totalFiles = snapshot.packs.reduce(
    (sum, pack) => sum + pack.assets.reduce((n, asset) => n + asset.files.length, 0),
    0,
  );
  if (totalFiles > 0 && globalThis.crypto?.subtle === undefined) {
    fail('config', 'Delivery requires WebCrypto (HTTPS or localhost) to verify pack integrity');
  }

  // Manifest paths are archive/disk paths, not URLs: encode each segment
  // exactly once, so revisions or file names carrying '#', '?' or spaces
  // address the resource the static host actually serves. Preserve literal
  // @ for archive names on static hosts that do not decode paths. A custom
  // resolver receives the once-encoded path and owns only the location.
  const encodePath = (path: string): string => path
    .split('/')
    .map((segment) => encodeURIComponent(segment).replace(/%40/gu, '@'))
    .join('/');
  const resolveArtifact = (path: string, context: {
    readonly packId: string;
    readonly revision: string;
  }): string => {
    if (resolveURLOption !== undefined) {
      try {
        return resolveURLOption(encodePath(path), context);
      } catch (error) {
        // A resolver that deliberately throws a delivery error keeps its
        // category; anything else is a configuration failure, shared by
        // the files and zip call sites alike.
        if (error instanceof PhaserPackDeliveryError) {
          throw error;
        }
        throw new PhaserPackDeliveryError(
          'config',
          `Delivery URL resolver failed for ${context.packId}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    return new URL(encodePath(path), base).href;
  };

  const packIndex = new Map<string, PackIndexEntry>();
  for (const pack of snapshot.packs) {
    const roles = new Map<string, RoleFile>();
    for (const asset of pack.assets) {
      for (const file of asset.files) {
        roles.set(`${asset.assetKey}\u0000${file.role}`, {
          mediaType: file.mediaType,
          path: file.path,
        });
      }
    }
    packIndex.set(pack.packId, { pack, roles });
  }
  const catalog: PhaserAssetPack[] = snapshot.packs.map((pack) => ({
    id: pack.packId,
    revision: pack.revision,
    dependsOn: pack.dependencies.map((dependency) => dependency.packId),
    assets: pack.assets.map((asset) => loaderAsset(pack, asset)),
  }));

  // Observation: one subscription set for the delivery's lifetime.
  // Registration sees only events from that point on (no replay); a
  // throwing or rejecting listener is contained and never awaited; the
  // unsubscribe closure is idempotent. Unsubscribed listeners are
  // dropped immediately — no references are retained for closed UI.
  const listeners = new Set<PhaserPackDeliveryListener>();
  const emitEvent = (event: PhaserPackDeliveryEvent): void => {
    for (const listener of [...listeners]) {
      try {
        const observed = listener(event) as unknown;
        if (
          observed !== null && observed !== undefined
          && typeof observed === 'object'
          && typeof (observed as PromiseLike<unknown>).then === 'function'
        ) {
          // Async observers never block delivery work and their
          // rejections are handled, never left floating.
          void (observed as PromiseLike<unknown>).then(undefined, () => undefined);
        }
      } catch {
        // Observational only: a broken observer changes nothing.
      }
    }
  };
  const subscribe = (listener: PhaserPackDeliveryListener): (() => void) => {
    listeners.add(listener);
    return (): void => {
      listeners.delete(listener);
    };
  };
  let operationCounter = 0;
  const nextOperationId = (): number => ++operationCounter;
  const revisionOf = (packId: string): string => packIndex.get(packId)?.pack.revision ?? '';

  const staged = new Map<string, StagedPack>();
  let stagingUsedBytes = 0;
  let archiveRequests = 0;
  let fileRequests = 0;
  let disposed = false;
  let activePrepare = false;
  // The decoder closure is created lazily: a files-only delivery never
  // touches the ZIP machinery at all.
  let decoder: ReturnType<typeof createBoundedZipDecoder> | undefined;
  const decoderFor = () => {
    if (!createWorker) {
      return fail('config', 'ZIP delivery requires a worker factory');
    }
    return decoder ??= createBoundedZipDecoder({ createWorker });
  };
  const shutdown = new AbortController();

  const assertLive = (): void => {
    if (disposed) {
      fail('disposed', 'Phaser pack delivery is disposed');
    }
  };

  const closureOf = (packId: string): PhaserPackDeliveryPack[] => {
    const ordered: PhaserPackDeliveryPack[] = [];
    const visited = new Set<string>();
    const visit = (id: string): void => {
      if (visited.has(id)) {
        return;
      }
      visited.add(id);
      const entry = packIndex.get(id);
      if (entry === undefined) {
        throw new PhaserPackDeliveryError('config', `Unknown delivery pack: ${id}`);
      }
      for (const dependency of entry.pack.dependencies) {
        visit(dependency.packId);
      }
      ordered.push(entry.pack);
    };
    visit(packId);
    return ordered;
  };

  const unstage = (pack: StagedPack): void => {
    if (pack.handles > 0 || pack.openReaders > 0) {
      return;
    }
    // Identity guards the accounting: a newer prepare may have restaged the
    // same pack id, and a dispose may have cleared the map entirely —
    // neither may drive the mirror counter for this older instance.
    if (staged.get(pack.pack.packId) !== pack) {
      return;
    }
    staged.delete(pack.pack.packId);
    stagingUsedBytes -= pack.reservationBytes;
  };

  const stagePack = async (
    pack: PhaserPackDeliveryPack,
    deadlineAt: number,
    signal: AbortSignal,
    tracker?: OperationTracker,
  ): Promise<StagedPack> => {
    const archive = archiveFor(pack);
    const packContext = { packId: pack.packId, revision: pack.revision };
    const emit = (
      phase: 'downloading' | 'decoding-and-verifying',
      progress: PhaserPackDeliveryProgress,
    ): void => {
      tracker?.nextEvent(phase, { ...packContext, progress });
    };
    // Keep this initial gate before cache access as well as origin access.
    // URL resolution itself is deferred into fetchOrigin below so a valid
    // cache hit never needs a live origin URL or signing state.
    if (deadlineAt - monotonicNow() <= 0) {
      fail('deadline', 'Delivery preparation exceeded its deadline');
    }
    const archiveRead = await readPhaserPackArtifactWithCommit({
      persistentCache,
      integrity: archive,
      artifact: { kind: 'archive', ...packContext },
      signal,
      fetchOrigin: async (): Promise<ArrayBuffer> => {
        const url = resolveArtifact(archive.path, packContext);
        // URL resolution runs synchronous user code; the budget gate sits
        // immediately before the request it guards, after that code, so no
        // archive request can start on a budget spent inside the resolver.
        if (deadlineAt - monotonicNow() <= 0) {
          fail('deadline', 'Delivery preparation exceeded its deadline');
        }
        archiveRequests++;
        // Emitted once the body starts: the first observation reports zero
        // delivered bytes against the manifest's declared size, and every
        // network chunk updates the measured count. Content-Length alone
        // never decides success or total size.
        emit('downloading', { bodyBytes: 0, expectedBodyBytes: archive.bytes });
        const fetched = await fetchDeliveryBytes(
          url,
          requestTimeoutMs,
          signal,
          requestCache,
          archive.bytes,
          (status): string => `Delivery archive request failed with HTTP ${status} (${pack.packId})`,
          archive.bytes,
          (received): void => {
            emit('downloading', { bodyBytes: received, expectedBodyBytes: archive.bytes });
          },
        ).catch((error: unknown) => mapDeliveryFetchError(error, {
          noun: 'archive',
          timeoutNoun: 'archive request',
          packId: pack.packId,
          signal,
          details: { stage: 'downloading', ...packContext },
        }));
        return exactArrayBuffer(fetched);
      },
    });
    const bytes = new Uint8Array(archiveRead.bytes);
    if (bytes.byteLength !== archive.bytes) {
      fail(
        'integrity',
        `Delivery archive size mismatch for ${pack.packId}: ${bytes.byteLength} of ${archive.bytes}`,
        {
          stage: 'decoding-and-verifying',
          ...packContext,
          expectedBytes: archive.bytes,
          receivedBytes: bytes.byteLength,
        },
      );
    }
    // The archive digest is verified once, inside the #191 decoder, against
    // the same manifest value; a client-side pre-hash would only double the
    // hashing cost and the prepare-deadline budget consumption.
    const expected = expectedFor(pack, archive);
    // The path bound is pack-local: only this job's ZIP entry names feed
    // it, so an unrelated files pack's long path cannot loosen the cutoff
    // for zip decodes. A loop keeps untrusted data out of spread limits.
    let maxPathLength = defaultArchiveWorkerLimits().maxPathLength;
    for (const entry of expected.entries) {
      if (entry.path.length > maxPathLength) {
        maxPathLength = entry.path.length;
      }
    }
    const expandedBytes = expandedBytesOf(pack);
    // The whole-prepare deadline is never restarted; the decoder only ever
    // receives the unspent remainder, exactly as #191 prescribes. Both the
    // deadline and this remainder read the same monotonic clock, and the
    // spent check runs before the flooring so rounding can never mint
    // budget: a fractional remainder floors to the decoder's integer
    // contract without ever rounding up into fresh time.
    const remainingMs = deadlineAt - monotonicNow();
    if (remainingMs <= 0) {
      fail('deadline', 'Delivery preparation exceeded its deadline', {
        stage: 'decoding-and-verifying',
        ...packContext,
      });
    }
    const job = decoderFor().decode({
      archive: bytes,
      expected,
      limits: {
        archiveBytes: archive.bytes,
        entryBytes: expected.entries.reduce((max, entry) => Math.max(max, entry.bytes), 0),
        totalExpandedBytes: expandedBytes,
        entryCount: expected.entries.length,
        // The builder permits ZIP names beyond the decoder's conservative
        // default; the bound follows the manifest's longest validated path
        // so a legal generated pack is never rejected on path length.
        maxPathLength,
        decodeDeadlineMs: Math.floor(remainingMs),
      },
    });
    const mediaByPath = new Map(
      pack.assets.flatMap((asset) =>
        asset.files.map((file) => [file.path, file.mediaType] as const),
      ),
    );
    const files = new Map<string, { readonly bytes: Uint8Array; readonly mediaType: string }>();
    // While the loop pends on the next worker entry, an abort must cancel
    // the job immediately instead of waiting for the decode deadline: a
    // cancelled transition would otherwise block its serialized successor
    // for the whole remaining budget.
    const cancelWithJob = (): void => {
      void job.cancel().catch(() => undefined);
    };
    // An AbortSignal never fires for listeners attached after the abort: a
    // cancel that landed during the digest-verification window must cancel
    // the job immediately instead of waiting for the first entry.
    if (signal.aborted) {
      cancelWithJob();
    } else {
      signal.addEventListener('abort', cancelWithJob, { once: true });
    }
    // One observation before the first entry: verification has begun
    // with nothing verified yet. Internal hashing/inflate percentages
    // are not observable through the #191 contract and are not
    // fabricated.
    let verifiedEntryBytes = 0;
    emit('decoding-and-verifying', {
      entriesVerified: 0,
      entryBytes: 0,
      expectedEntries: expected.entries.length,
    });
    try {
      for await (const entry of job.entries) {
        // Caller cancel and dispose() stop the decode promptly: without this
        // check the worker keeps burning CPU until the unspent decode
        // deadline, and a superseded prepare delays its successor by that
        // much.
        if (signal.aborted) {
          throw abortCategory(signal.reason, `preparation for ${pack.packId}`);
        }
        const mediaType = mediaByPath.get(entry.path);
        if (mediaType === undefined) {
          return fail(
            'integrity',
            `Delivery archive ${pack.packId} delivered an unlisted entry: ${entry.path}`,
            { stage: 'decoding-and-verifying', ...packContext },
          );
        }
        files.set(entry.path, { bytes: entry.bytes, mediaType });
        verifiedEntryBytes += entry.bytes.byteLength;
        emit('decoding-and-verifying', {
          entriesVerified: files.size,
          entryBytes: verifiedEntryBytes,
          expectedEntries: expected.entries.length,
        });
      }
      const status = await job.result;
      if (status.status !== 'completed') {
        // Decoder statuses and codes stay visible; the category follows the
        // status so a decode deadline or cancel is not misreported as an
        // integrity failure.
        let code: PhaserPackDeliveryErrorCode = 'integrity';
        if (signal.aborted) {
          // The abort reason knows whether this was the deadline, a caller
          // cancel or a dispose — the status alone cannot.
          const classified = abortCategory(signal.reason, `preparation for ${pack.packId}`);
          if (classified.code !== 'cancelled' || status.status === 'cancelled') {
            code = classified.code;
          }
        } else if (status.status === 'deadline') {
          code = 'deadline';
        }
        throw new PhaserPackDeliveryError(
          code,
          `Delivery archive ${pack.packId} did not decode completely: ${status.status}${status.code === undefined ? '' : ` (${status.code})`}`,
          {
            stage: 'decoding-and-verifying',
            ...packContext,
            ...(status.code === undefined ? {} : { decoderCode: status.code }),
            decoderStatus: status.status,
          },
        );
      }
      if (files.size !== expected.entries.length) {
        fail(
          'integrity',
          `Delivery archive ${pack.packId} staged ${files.size} of ${expected.entries.length} entries`,
          { stage: 'decoding-and-verifying', ...packContext },
        );
      }
      // A completed decoder job already proves the whole-archive digest: it
      // hashes the submitted bytes in every transport mode and rejects
      // completion unless it matches expected.archive.sha256.
      await archiveRead.commit?.(true, { transferOwnership: true });
    } catch (error) {
      void job.cancel().catch(() => undefined);
      // Mid-stream decode failures (entry digest mismatch, corrupt interior,
      // worker error) are integrity failures, not transport ones; an aborted
      // signal keeps its deadline/cancelled/disposed category.
      if (!(error instanceof PhaserPackDeliveryError)) {
        if (signal.aborted) {
          throw abortCategory(signal.reason, `preparation for ${pack.packId}`);
        }
        // The entries iterator rejects with the decoder's failure before
        // job.result can settle, so worker-environment failures land here:
        // a worker factory throwing under CSP/no-worker conditions is a
        // configuration failure, not a corrupt archive.
        if (error instanceof ZipDecodeError && error.code === 'unsupported') {
          throw new PhaserPackDeliveryError(
            'config',
            `Delivery archive ${pack.packId} could not use its worker: ${error.message}`,
            {
              stage: 'decoding-and-verifying',
              ...packContext,
              decoderStatus: 'unsupported',
              decoderCode: error.code,
            },
          );
        }
        if (error instanceof ZipDecodeError && error.code === 'deadline') {
          // The decoder observed its own deadline before the outer prepare
          // timer aborted: the category stays 'deadline', not 'integrity'.
          throw new PhaserPackDeliveryError(
            'deadline',
            `Delivery archive ${pack.packId}: ${error.message}`,
            {
              stage: 'decoding-and-verifying',
              ...packContext,
              decoderStatus: 'deadline',
              decoderCode: error.code,
            },
          );
        }
        throw new PhaserPackDeliveryError(
          'integrity',
          `Delivery archive ${pack.packId} failed to decode: ${error instanceof Error ? error.message : String(error)}`,
          {
            stage: 'decoding-and-verifying',
            ...packContext,
            ...(error instanceof ZipDecodeError ? { decoderCode: error.code } : {}),
            ...(error instanceof ZipDecodeError && error.code === 'worker-error'
              ? { decoderStatus: 'worker-error' as const }
              : {}),
          },
        );
      }
      throw error;
    } finally {
      signal.removeEventListener('abort', cancelWithJob);
    }
    const stagedPack: StagedPack = {
      pack,
      files,
      reservationBytes: archive.bytes + expandedBytes,
      handles: 0,
      openReaders: 0,
    };
    staged.set(pack.packId, stagedPack);
    stagingUsedBytes += stagedPack.reservationBytes;
    return stagedPack;
  };

  const readOperations = new WeakMap<PhaserPackFileContext, {
    readonly operationId: number;
    readonly tracker: OperationTracker;
  }>();
  const fileSource: PhaserPackFileSource = {
    additionalBufferedBytes(request): number {
      const entry = packIndex.get(request.packId);
      return entry?.pack.delivery === 'files'
        ? cachedCopyBufferedBytes(persistentCache, request.integrity, maxFileBytes)
        : 0;
    },
    async open(request, context) {
      assertLive();
      const entry = packIndex.get(request.packId);
      if (entry === undefined) {
        throw new PhaserPackDeliveryError('config', `Unknown delivery pack: ${request.packId}`);
      }
      if (request.revision !== entry.pack.revision) {
        throw new PhaserPackDeliveryError(
          'config',
          `Delivery pack revision mismatch for ${request.packId}: ${request.revision}`,
        );
      }
      const role = entry.roles.get(`${request.assetKey}\u0000${request.role}`);
      if (role === undefined) {
        throw new PhaserPackDeliveryError(
          'config',
          `Delivery pack ${request.packId} has no ${request.role} file for ${request.assetKey}`,
        );
      }
      if (entry.pack.delivery === 'files') {
        let readOnce = false;
        return {
          async read(): Promise<PhaserPackFileBody> {
            if (readOnce) {
              fail('config', 'Delivery file body was already read');
            }
            readOnce = true;
            // One observed operation per files-delivery body read. Staged
            // zip entries are local bytes, not origin downloads, and emit
            // nothing.
            const ownedOperation = readOperations.get(context);
            const operationId = ownedOperation?.operationId ?? nextOperationId();
            const tracker = ownedOperation?.tracker ?? createOperationTracker(operationId, 'file-read', emitEvent);
            const requestContext = {
              kind: 'file-read' as const,
              operationId,
              packId: request.packId,
              revision: request.revision,
              assetKey: request.assetKey,
              role: request.role,
            };
            // dispose() stops in-flight file reads too: combine the
            // loader's signal with the delivery shutdown so a disposed
            // delivery cannot keep streaming under a live loader permit.
            // Environments without AbortSignal.any get a manual bridge
            // with the same first-abort-wins semantics. Declared before the
            // try so the finally can dispose it.
            const bridge = bridgeSignals(context.signal, shutdown.signal);
            const combined = bridge.signal;
            // A cache miss returns a deferred commit that runs after this
            // read() promise settles. Keep a separate bridge alive through
            // that later write so delivery.dispose() still aborts it.
            const commitBridge = bridgeSignals(context.signal, shutdown.signal);
            let commitStarted = false;
            let commitPending = false;
            let released = false;
            const mapReadAbort = (error: unknown): never => {
              if (error instanceof PhaserPackDeliveryError) {
                throw error;
              }
              if (combined.aborted) {
                if (context.signal.aborted && combined.reason === context.signal.reason) {
                  throw new PhaserPackDeliveryError(
                    'cancelled',
                    `Delivery file request for ${request.packId} was cancelled`,
                    requestContext,
                  );
                }
                throw abortCategory(combined.reason, `file request for ${request.packId}`)
                  .withDetails(requestContext);
              }
              throw error;
            };
            try {
              // The loader reserves only the declared size in the shared
              // budget, so the streaming cap is the declared bytes (when
              // known) rather than the transport maximum, and the failure
              // distinguishes a lying manifest from a transport-cap trip.
              const declared = request.integrity?.bytes;
              const cap = declared === undefined || declared <= 0
                ? maxFileBytes
                : Math.min(declared, maxFileBytes);
              const cacheForRead = declared !== undefined && declared > maxFileBytes
                ? undefined
                : persistentCache;
              const fileRead = await readPhaserPackArtifactWithCommit({
                persistentCache: cacheForRead,
                integrity: request.integrity,
                artifact: {
                  kind: 'file',
                  packId: request.packId,
                  revision: request.revision,
                  assetKey: request.assetKey,
                  role: request.role,
                },
                signal: combined,
                commitSignal: commitBridge.signal,
                fetchOrigin: async (): Promise<ArrayBuffer> => {
                  // Only an origin fetch consumes the transfer permit; cache
                  // hits are bounded by the byte budget and do not use it.
                  const releaseTransfer = await context.budgets.transfers.acquire(combined).catch(mapReadAbort);
                  try {
                    combined.throwIfAborted();
                    const url = resolveArtifact(role.path, {
                      packId: request.packId, revision: request.revision,
                    });
                    combined.throwIfAborted();
                    tracker.nextEvent('downloading', {
                      packId: request.packId,
                      revision: request.revision,
                      assetKey: request.assetKey,
                      role: request.role,
                      ...(declared === undefined ? {} : { progress: { bodyBytes: 0, expectedBodyBytes: declared } }),
                    });
                    fileRequests++;
                    const fetched = await fetchDeliveryBytes(
                      url,
                      requestTimeoutMs,
                      combined,
                      requestCache,
                      cap,
                      (status): string => `Delivery file request failed with HTTP ${status} (${request.packId})`,
                      declared,
                      (received): void => {
                        tracker.nextEvent('downloading', {
                          packId: request.packId,
                          revision: request.revision,
                          assetKey: request.assetKey,
                          role: request.role,
                          ...(declared === undefined
                            ? { progress: { bodyBytes: received } }
                            : { progress: { bodyBytes: received, expectedBodyBytes: declared } }),
                        });
                      },
                    ).catch((error: unknown) => mapDeliveryFetchError(error, {
                      noun: 'file',
                      timeoutNoun: 'file request',
                      packId: request.packId,
                      signal: combined,
                      details: { ...requestContext, stage: 'downloading' },
                    }));
                    return exactArrayBuffer(fetched);
                  } finally {
                    releaseTransfer();
                  }
                },
              }).catch(mapReadAbort);
              const bytes = new Uint8Array(fileRead.bytes);
              if (ownedOperation === undefined) {
                tracker.nextEvent('completed', {
                  packId: request.packId,
                  revision: request.revision,
                  assetKey: request.assetKey,
                  role: request.role,
                  ...(declared === undefined
                    ? { progress: { bodyBytes: bytes.byteLength } }
                    : { progress: { bodyBytes: bytes.byteLength, expectedBodyBytes: declared } }),
                });
              }
              const commit = fileRead.commit;
              const commitCache = commit === undefined
                ? undefined
                : async (): Promise<void> => {
                  if (released || commitStarted) {
                    return;
                  }
                  commitStarted = true;
                  try {
                    await commit.call(fileRead, true, { transferOwnership: true });
                  } catch (error) {
                    if (commitBridge.signal.aborted) {
                      throw abortCategory(
                        commitBridge.signal.reason,
                        `file cache commit for ${request.packId}`,
                      ).withDetails(requestContext);
                    }
                    throw error;
                  } finally {
                    commitBridge.dispose();
                  }
                };
              if (commitCache === undefined) {
                commitStarted = true;
                commitBridge.dispose();
              } else {
                commitPending = true;
              }
              return {
                bytes: toBlob(bytes, role.mediaType),
                ...(commitCache === undefined ? {} : { commitCache }),
                release(): void {
                  released = true;
                  if (!commitStarted) {
                    commitStarted = true;
                    commitBridge.dispose();
                  }
                },
              };
            } catch (error) {
              readOnce = false;
              // The files-read operation ends exactly once with the
              // classified failure; already-terminal trackers (early
              // cancelled/disposed paths above) stay silent.
              if (error instanceof PhaserPackDeliveryError && ownedOperation === undefined) {
                const enriched = error.withDetails(requestContext);
                tracker.nextEvent(
                  enriched.code === 'cancelled' ? 'cancelled'
                    : enriched.code === 'disposed' ? 'disposed' : 'failed',
                  {
                    packId: request.packId,
                    revision: request.revision,
                    assetKey: request.assetKey,
                    role: request.role,
                    error: { code: enriched.code, details: enriched.details },
                  },
                );
              }
              throw error;
            } finally {
              if (!commitPending) {
                commitBridge.dispose();
              }
              bridge.dispose();
            }
          },
          close(): void {
          },
        };
      }
      const stagedPack = staged.get(request.packId);
      if (stagedPack === undefined) {
        throw new PhaserPackDeliveryError(
          'not-prepared',
          `Zip delivery pack is not prepared: ${request.packId}`,
        );
      }
      const stagedFile = stagedPack.files.get(role.path);
      if (stagedFile === undefined) {
        throw new PhaserPackDeliveryError(
          'integrity',
          `Zip delivery pack ${request.packId} is missing staged entry ${role.path}`,
        );
      }
      // One reader claim per open; the claim returns when the loader closes
      // the file, whether or not the body was read. Open bodies keep the
      // staged bytes alive even after every prepare handle was released.
      stagedPack.openReaders++;
      let readOnce = false;
      let closed = false;
      return {
        async read(): Promise<PhaserPackFileBody> {
          if (closed) {
            fail('config', 'Delivery file was already closed');
          }
          if (readOnce) {
            fail('config', 'Delivery file body was already read');
          }
          assertLive();
          readOnce = true;
          return {
            bytes: toBlob(stagedFile.bytes, stagedFile.mediaType),
            release(): void {
            },
          };
        },
        close(): void {
          if (closed) {
            return;
          }
          closed = true;
          if (disposed) {
            return;
          }
          stagedPack.openReaders--;
          unstage(stagedPack);
        },
      };
    },
  };

  /** Take one handle per zip pack in the closure; the returned release
   * drops exactly those instances so a newer restage keeps its own staging. */
  const acquireHandles = (packs: readonly PhaserPackDeliveryPack[]): {
    readonly acquired: readonly StagedPack[];
    readonly release: () => void;
  } => {
    const acquired: StagedPack[] = [];
    for (const pack of packs) {
      const stagedPack = staged.get(pack.packId);
      if (stagedPack === undefined) {
        for (const taken of acquired) {
          taken.handles--;
          unstage(taken);
        }
        throw new PhaserPackDeliveryError(
          'not-prepared',
          `Zip delivery pack lost its staging: ${pack.packId}`,
        );
      }
      stagedPack.handles++;
      acquired.push(stagedPack);
    }
    let released = false;
    return {
      acquired,
      release(): void {
        if (released) {
          return;
        }
        released = true;
        // dispose() zeroed the counters and cleared the map: a release
        // landing afterwards must not drive them negative.
        if (disposed) {
          return;
        }
        for (const stagedPack of acquired) {
          stagedPack.handles--;
          unstage(stagedPack);
        }
      },
    };
  };

  const runPreparation = async (
    packId: string,
    prepareOptions: { readonly signal?: AbortSignal },
    beforeFailure: () => void,
  ): Promise<PreparedPhaserPack> => {
    assertLive();
    if (activePrepare) {
      fail('busy', 'Another delivery preparation is already running');
    }
    const closure = closureOf(packId);
    const zipPacks = closure.filter((pack) => pack.delivery === 'zip');
    const missing = zipPacks.filter((pack) => !staged.has(pack.packId));
      // Admission runs through the same pure planner `inspectPreparation`
      // exposes, on live state: an inspection result is never a
      // reservation, and an oversized prepare is rejected without a
      // single request.
    const admission = planPackPreparation(
      closure,
      new Set(staged.keys()),
      stagingUsedBytes,
      stagingBudgetBytes,
      false,
    );
    if (!admission.fitsBudget) {
      fail(
          'budget',
          `Delivery staging budget exceeded: preparing ${packId} needs `
            + `${admission.additionalReservationBytes} bytes with ${stagingUsedBytes} staged, `
            + `over the ${stagingBudgetBytes} byte budget`,
          { kind: 'prepare', packId, revision: revisionOf(packId) },
        );
    }
    const operationId = nextOperationId();
    const tracker = createOperationTracker(operationId, 'prepare', (event) => {
      // A terminal observer may synchronously retry this pack. Retire the old
      // job first so that retry cannot subscribe to work already failing.
      if (event.phase === 'failed' || event.phase === 'cancelled' || event.phase === 'disposed') {
        beforeFailure();
      }
      emitEvent(event);
    });
    const requestedRevision = revisionOf(packId);
    if (missing.length === 0) {
        // Everything is already staged (or the closure is files-only): just
        // take handles, with no timer, worker or network work at all — but
        // an already-aborted caller still gets the same 'cancelled' answer
        // the staging path would give. The prepared event describes staging
        // only: a files-only closure never downloads an image here, so
        // "prepared" must not be rendered as images loaded.
      tracker.nextEvent('planning', { packId, revision: requestedRevision });
      if (prepareOptions.signal?.aborted) {
        const cancelled = new PhaserPackDeliveryError(
          'cancelled',
          'Delivery preparation was cancelled',
          { kind: 'prepare', operationId, packId, revision: requestedRevision },
        );
        tracker.nextEvent('cancelled', {
          packId,
          revision: requestedRevision,
          error: { code: cancelled.code, details: cancelled.details },
        });
        throw cancelled;
      }
      const handles = acquireHandles(zipPacks);
      tracker.nextEvent('prepared', { packId, revision: requestedRevision });
      return { release: handles.release };
    }
      // A previous caller may return its final handle/reader while we await
      // another archive. Pin resident dependencies until our complete closure
      // has its own handles, so that late cleanup cannot evict our inputs.
    const residentHandles = acquireHandles(zipPacks.filter((pack) => staged.has(pack.packId)));
    activePrepare = true;
    const controller = new AbortController();
    const deadlineAt = monotonicNow() + prepareTimeoutMs;
    const timer = setTimeout(
      (): void =>
        controller.abort(new DeliveryDeadlineAbort('Delivery preparation exceeded its deadline')),
      prepareTimeoutMs,
    );
      // Caller cancel and delivery shutdown forward the triggering signal's
      // own reason (the event target is whichever of the two fired), so the
      // surfaced message stays the intended one; the deadline passes its
      // reason directly through the timer abort above.
    const forward = (event: Event): void => {
      const reason = (event.target as AbortSignal).reason;
      controller.abort(
        reason instanceof Error ? reason : new Error('Delivery preparation was cancelled'),
      );
    };
    prepareOptions.signal?.addEventListener('abort', forward, { once: true });
      // dispose() stops an in-flight prepare too, not just future calls.
    shutdown.signal.addEventListener('abort', forward, { once: true });
    const newlyStaged: StagedPack[] = [];
    try {
      tracker.nextEvent('planning', { packId, revision: requestedRevision });
      if (prepareOptions.signal?.aborted) {
        fail('cancelled', 'Delivery preparation was cancelled');
      }
        // Staging is deliberately sequential: the serialized budget,
        // the one shared never-restarting deadline and the bounded
        // archive+expanded memory all depend on one stage at a time.
      const assertBudgetLeft = (): void => {
          // The abort timer's callback can lag the clock: no new archive
          // request, and no successful return, may start or land on a
          // budget the monotonic clock has already spent. The thrown
          // reason is classified by the catch below like any abort.
        if (deadlineAt - monotonicNow() <= 0) {
          fail('deadline', 'Delivery preparation exceeded its deadline');
        }
      };
      for (const pack of missing) {
        assertBudgetLeft();
        const stagedPack = await stagePack(pack, deadlineAt, controller.signal, tracker);
          // dispose() during an await drops everything: a late stagePack
          // result must not repopulate a cleared delivery.
        if (disposed) {
          unstage(stagedPack);
          fail('disposed', 'Phaser pack delivery was disposed during preparation');
        }
        newlyStaged.push(stagedPack);
      }
        // Final success gate: a decode that resolved after the budget was
        // spent — with the abort callback still queued — must not certify
        // the preparation or hand out staging handles.
      assertBudgetLeft();
      const handles = acquireHandles(zipPacks);
      tracker.nextEvent('prepared', { packId, revision: requestedRevision });
      return { release: handles.release };
    } catch (thrown) {
      const classified = classifyPrepareFailure(thrown, controller.signal, packId);
        // Correlation fields merge in unconditionally, but identity the
        // failing site already recorded wins: a dependency archive's
        // failure keeps naming that dependency, not the requested pack.
      const error = classified.withDetails({
          kind: 'prepare',
          operationId,
          ...(classified.details.packId === undefined
            ? { packId, revision: requestedRevision }
            : {}),
        });
        // acquireHandles rolls its own handles back on failure, so the only
        // staged bytes to reclaim here are the ones this prepare staged.
      for (const stagedPack of newlyStaged) {
        unstage(stagedPack);
      }
      tracker.nextEvent(
          error.code === 'cancelled'
            ? 'cancelled'
            : error.code === 'disposed'
              ? 'disposed'
              : 'failed',
          {
            packId,
            revision: requestedRevision,
            error: { code: error.code, details: error.details },
          },
        );
      throw error;
    } finally {
      residentHandles.release();
      clearTimeout(timer);
      prepareOptions.signal?.removeEventListener('abort', forward);
      shutdown.signal.removeEventListener('abort', forward);
      activePrepare = false;
    }
  };

  interface PreparationSubscriber {
    readonly resolve: (value: PreparedPhaserPack) => void;
    readonly reject: (error: unknown) => void;
    readonly signal: AbortSignal | undefined;
    readonly detach: () => void;
  }
  interface PreparationJob {
    readonly packId: string;
    readonly controller: AbortController;
    readonly subscribers: Set<PreparationSubscriber>;
    started: boolean;
  }
  const pendingPreparations = new Map<string, PreparationJob>();
  const preparationQueue: PreparationJob[] = [];
  let currentPreparation: PreparationJob | undefined;

  const forgetJob = (job: PreparationJob): void => {
    if (pendingPreparations.get(job.packId) === job) {
      pendingPreparations.delete(job.packId);
    }
  };
  const rejectJob = (job: PreparationJob, error: unknown): void => {
    forgetJob(job);
    for (const subscriber of job.subscribers) {
      subscriber.detach();
      subscriber.reject(error);
    }
    job.subscribers.clear();
  };
  const startNextPreparation = (): void => {
    if (currentPreparation !== undefined || disposed) {
      return;
    }
    const job = preparationQueue.shift();
    if (job === undefined) {
      return;
    }
    currentPreparation = job;
    job.started = true;
    // Register the job and its subscribers before entering the planner; progress
    // listeners may synchronously request the same pack or cancel their caller.
    void runPreparation(job.packId, { signal: job.controller.signal }, () => forgetJob(job)).then((
      pin,
    ) => {
      forgetJob(job);
      try {
        const zipPacks = closureOf(job.packId).filter((pack) => pack.delivery === 'zip');
        for (const subscriber of job.subscribers) {
          subscriber.detach();
          if (disposed) {
            subscriber.reject(new PhaserPackDeliveryError('disposed', 'Phaser pack delivery is disposed'));
          } else if (subscriber.signal?.aborted) {
            subscriber.reject(new PhaserPackDeliveryError('cancelled', 'Delivery preparation was cancelled'));
          } else {
            // Every caller has its own idempotent lifetime. The temporary pin
            // holds the closure until all handles have been distributed.
            subscriber.resolve({ release: acquireHandles(zipPacks).release });
          }
        }
        job.subscribers.clear();
      } finally {
        pin.release();
      }
    }).catch((error: unknown) => rejectJob(job, error)).finally(() => {
      currentPreparation = undefined;
      startNextPreparation();
    });
  };
  const enqueuePreparation = (
    packId: string,
    prepareOptions: { readonly signal?: AbortSignal } = {},
  ): Promise<PreparedPhaserPack> => {
    return new Promise((resolve, reject) => {
      assertLive();
      closureOf(packId); // Validate identity before occupying a queue slot.
      let job = pendingPreparations.get(packId);
      if (job === undefined) {
        job = { packId, controller: new AbortController(), subscribers: new Set(), started: false };
        pendingPreparations.set(packId, job);
        preparationQueue.push(job);
      }
      const ownedJob = job;
      const signal = prepareOptions.signal;
      const detach = (): void => signal?.removeEventListener('abort', onAbort);
      const subscriber: PreparationSubscriber = { resolve, reject, signal, detach };
      const onAbort = (): void => {
        // A sole active caller waits for rollback and the terminal event before
        // rejection, preserving prepare's cleanup-on-settlement guarantee.
        if (ownedJob.started && ownedJob.subscribers.size === 1) {
          forgetJob(ownedJob);
          ownedJob.controller.abort(signal?.reason);
          return;
        }
        ownedJob.subscribers.delete(subscriber);
        detach();
        reject(new PhaserPackDeliveryError('cancelled', 'Delivery preparation was cancelled'));
        if (ownedJob.subscribers.size === 0) {
          forgetJob(ownedJob);
          ownedJob.controller.abort(signal?.reason);
          const index = preparationQueue.indexOf(ownedJob);
          if (index >= 0) { preparationQueue.splice(index, 1); }
        }
      };
      ownedJob.subscribers.add(subscriber);
      signal?.addEventListener('abort', onAbort, { once: true });
      if (signal?.aborted) { onAbort(); }
      startNextPreparation();
    });
  };

  const readFile = async (
    packId: string,
    assetKey: string,
    role?: PhaserPackFileRole,
    readOptions: PhaserPackReadFileOptions = {},
  ): Promise<Blob> => {
    assertLive();
    const entry = packIndex.get(packId);
    const asset = entry?.pack.assets.find((candidate) => candidate.assetKey === assetKey);
    const selectedRole = role ?? (asset?.kind === 'audio' ? 'audio' : 'texture');
    const file = asset?.files.find((candidate) => candidate.role === selectedRole);
    if (entry === undefined || file === undefined) {
      throw new PhaserPackDeliveryError(
        'config',
        `Delivery pack ${packId} has no ${selectedRole} file for ${assetKey}`,
      );
    }
    const operationId = nextOperationId();
    const details = {
      operationId,
      kind: 'file-read' as const,
      packId,
      revision: entry.pack.revision,
      assetKey,
      role: selectedRole,
    };
    if (file.bytes > maxFileBytes) {
      fail('budget', 'Delivery file exceeds its byte limit', {
        ...details,
        expectedBytes: file.bytes,
      });
    }
    const request: PhaserPackFileRequest = {
      packId,
      revision: entry.pack.revision,
      assetKey,
      role: selectedRole,
      url: file.path,
      mediaType: file.mediaType,
      integrity: integrityOf(file),
    };
    const reservation = safeSumBytes(
      [file.bytes, fileSource.additionalBufferedBytes?.(request) ?? 0],
      'file read reservation',
    );
    const callerSignal = readOptions.signal ?? new AbortController().signal;
    const bridge = bridgeSignals(callerSignal, shutdown.signal);
    const signal = bridge.signal;
    const unlimited = async (): Promise<() => void> => {
      signal.throwIfAborted();
      return () => undefined;
    };
    const budgets = readOptions.budgets ??
      { transfers: { acquire: unlimited }, bytes: { acquire: unlimited } };
    const budgetFailure = (error: unknown): never => {
      if (signal.aborted) {
        throw abortCategory(signal.reason, `file read for ${packId}`).withDetails(details);
      }
      if (error instanceof PhaserPackDeliveryError) {
        throw error.withDetails(details);
      }
      throw new PhaserPackDeliveryError('budget', 'Delivery file budget denied admission', details);
    };
    const ownedBudgets: PhaserPackFileBudgets = {
      transfers: {
        async acquire(transferSignal) {
          try {
            return await budgets.transfers.acquire(transferSignal);
          } catch (error) {
            return budgetFailure(error);
          }
        },
      },
      bytes: {
        async acquire(weight, byteSignal) {
          try {
            return await budgets.bytes.acquire(weight, byteSignal);
          } catch (error) {
            return budgetFailure(error);
          }
        },
      },
    };
    const tracker = createOperationTracker(operationId, 'file-read', emitEvent);
    const context: PhaserPackFileContext = { signal, budgets: ownedBudgets };
    // Reuse transport progress, but let readFile certify its own terminal after
    // integrity/cache acceptance and cleanup. Advanced source reads retain
    // their transport-only observation contract.
    readOperations.set(context, { operationId, tracker });
    let prepared: PreparedPhaserPack | undefined;
    let opened: PhaserPackOpenedFile | undefined;
    let body: PhaserPackFileBody | undefined;
    let releaseBytes: (() => void) | undefined;
    try {
      let result: Blob;
      try {
        tracker.nextEvent('planning', details);
        signal.throwIfAborted();
        prepared = await enqueuePreparation(packId, { signal });
        signal.throwIfAborted();
        opened = await fileSource.open(request, context);
        releaseBytes = await ownedBudgets.bytes.acquire(reservation, signal);
        signal.throwIfAborted();
        body = await opened.read();
        signal.throwIfAborted();
        if (body.bytes.size !== file.bytes) {
          fail('integrity', 'Delivery file size mismatch', {
            ...details,
            expectedBytes: file.bytes,
            receivedBytes: body.bytes.size,
          });
        }
        const digest = new Uint8Array(
          await crypto.subtle.digest('SHA-256', await body.bytes.arrayBuffer()),
        );
        signal.throwIfAborted();
        const hex = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
        if (hex !== file.sha256.toLowerCase()) {
          fail('integrity', 'Delivery file digest mismatch', details);
        }
        await body.commitCache?.();
        signal.throwIfAborted();
        result = body.bytes;
      } finally {
        try {
          body?.release();
        } finally {
          try {
            opened?.close();
          } finally {
            try {
              releaseBytes?.();
            } finally {
              prepared?.release();
              readOperations.delete(context);
              bridge.dispose();
            }
          }
        }
      }
      tracker.nextEvent('completed', details);
      return result;
    } catch (error) {
      let failure: PhaserPackDeliveryError;
      if (signal.aborted) {
        failure = abortCategory(signal.reason, `file read for ${packId}`).withDetails(details);
      } else if (error instanceof PhaserPackDeliveryError) {
        failure = error.withDetails({ kind: 'file-read', operationId });
      } else {
        failure =
          new PhaserPackDeliveryError('transport', 'Could not read the delivery file', details);
      }
      let phase: 'cancelled' | 'disposed' | 'failed' = 'failed';
      if (failure.code === 'cancelled') {
        phase = 'cancelled';
      }
      if (failure.code === 'disposed') {
        phase = 'disposed';
      }
      tracker.nextEvent(phase, {
        ...details,
        error: { code: failure.code, details: failure.details },
      });
      throw failure;
    }
  };
  return {
    catalog,
    /** Observation entry point (the only one): listeners receive events
     * for operations observed after registration — no replay — and the
     * returned unsubscribe is idempotent. */
    subscribe,
    inspectPreparation(packId: string): PhaserPackPreparationPlan {
      assertLive();
      const closure = closureOf(packId);
      return {
        packId,
        revision: revisionOf(packId),
        ...planPackPreparation(
          closure,
          new Set(staged.keys()),
          stagingUsedBytes,
          stagingBudgetBytes,
          activePrepare,
        ),
      };
    },
    fileSource,
    prepare: enqueuePreparation,
    readFile,
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      // The sentinel makes dispose-caused aborts classify as 'disposed'
      // everywhere the reason propagates, not just at explicit checks.
      shutdown.abort(new DeliveryDisposedAbort('Phaser pack delivery is disposed'));
      for (const job of preparationQueue) {
        rejectJob(job, new PhaserPackDeliveryError('disposed', 'Phaser pack delivery is disposed'));
      }
      preparationQueue.length = 0;
      for (const stagedPack of staged.values()) {
        stagedPack.handles = 0;
        stagedPack.openReaders = 0;
      }
      staged.clear();
      stagingUsedBytes = 0;
    },
    snapshot(): PhaserPackDeliverySnapshot {
      return {
        stagingUsedBytes,
        stagingBudgetBytes,
        archiveRequests,
        fileRequests,
        staging: [...staged.values()].map((stagedPack) => ({
          packId: stagedPack.pack.packId,
          revision: stagedPack.pack.revision,
          handles: stagedPack.handles,
          openReaders: stagedPack.openReaders,
          reservationBytes: stagedPack.reservationBytes,
        })),
      };
    },
  };
}
