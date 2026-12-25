import type { PlatformEvidenceEnvelope } from '@mpgd/platform';
import type { PlatformIntegrityTokenResult } from '@mpgd/platform/integrity';

import {
  GoogleAccessTokenError,
  parseGoogleServiceAccount,
  type CreateGoogleAccessTokenSourceInput,
  type GoogleAccessTokenSource,
} from './google-access-token.js';
import { createAccessTokenSource, errorOptionsOf, retryAfterOf } from './google-oauth.js';
import {
  createPurchaseIntegrityRequestHash,
  defaultPurchaseIntegrityAction,
  readPurchaseIntegrityHeader,
  type PurchaseIntegrityBindingOptions,
} from './purchase-integrity.js';
import type { VerifyPurchaseRequest } from './types.js';

/**
 * Server-side Google Play Integrity verification
 * (`@mpgd/game-services/play-integrity`), for Cloudflare Workers and any
 * runtime with `fetch` and Web Crypto. Backend only.
 *
 * The game client asks Play for an integrity token bound to one request
 * (`gateway.integrity.requestToken(requestHash)`) and sends it along. Here
 * the token is decoded by Google
 * (`POST https://playintegrity.googleapis.com/v1/{packageName}:decodeIntegrityToken`,
 * with a service account of the Google Cloud project linked to the app), the
 * decoded verdict is checked against the request it claims to protect, and
 * the result is handed to the game's handler and to a log hook.
 *
 * **Observe-only by default.** A verification reports what it found
 * (`findings`) and blocks nothing: `allowed` is always `true` until the game
 * names the findings that refuse a request (`blockOn`). Nothing here grants,
 * bans, or decides anything on its own.
 */

const playIntegrityOrigin = 'https://playintegrity.googleapis.com';
/** The OAuth scope of the Play Integrity API. */
export const playIntegrityScope = 'https://www.googleapis.com/auth/playintegrity';
/** `PlatformIntegrityToken.provider` of a token this module verifies. */
export const playIntegrityProvider = 'play-integrity';

/** A decode answer is a few KiB; a larger body is not one. */
const maxDecodeResponseBytes = 256 * 1024;
/** Enough to read the `error.status` of a Google API error. */
const maxErrorResponseBytes = 16 * 1024;
/** Integrity tokens are a few KiB of printable text. */
const maxIntegrityTokenLength = 32_768;
const integrityTokenPattern = /^[\x21-\x7e]+$/u;
/** The longest `Retry-After` passed on, in seconds. */
const maxRetryAfterSeconds = 86_400;
/**
 * Google also answers HTTP 401 or 403 when the service account may not call
 * the API, which a new token does not fix: the token source drops a refused
 * token at most this often.
 */
const tokenInvalidationIntervalMs = 60_000;

/** `createGoogleAccessTokenSource` input without the scope, which is `playIntegrityScope`. */
export type CreatePlayIntegrityAccessTokenSourceInput = Omit<
  CreateGoogleAccessTokenSourceInput,
  'scope'
>;

/**
 * Access tokens for the Play Integrity API from a service account of the
 * Google Cloud project linked to the app: `createGoogleAccessTokenSource`
 * with `playIntegrityScope`. Its `get` is the client's `getAccessToken` and
 * its `invalidate` the client's `invalidateAccessToken`. Server side only,
 * one per isolate: the key and the token stay in its memory.
 *
 * ```ts
 * const tokens = createPlayIntegrityAccessTokenSource({
 *   serviceAccount: parseGoogleServiceAccount(env.PLAY_INTEGRITY_SERVICE_ACCOUNT),
 * });
 * const client = createPlayIntegrityClient({
 *   getAccessToken: tokens.get,
 *   invalidateAccessToken: tokens.invalidate,
 * });
 * ```
 */
export function createPlayIntegrityAccessTokenSource(
  input: CreatePlayIntegrityAccessTokenSourceInput,
): GoogleAccessTokenSource {
  const tokens = createAccessTokenSource(
    { ...input, scope: playIntegrityScope },
    {
      label: 'Google',
      errorOf: (failure) =>
        new GoogleAccessTokenError(
          failure.code,
          failure.retryable,
          failure.retryAfterSeconds,
          errorOptionsOf(failure),
        ),
    },
  );
  const now = input.now ?? Date.now;
  let droppedAt: number | undefined;
  return {
    get: tokens.get,
    invalidate(token) {
      const at = now();
      if (droppedAt !== undefined && at - droppedAt < tokenInvalidationIntervalMs) {
        return;
      }
      if (tokens.invalidate(token)) {
        droppedAt = at;
      }
    },
  };
}

/**
 * Why Google returned no verdict.
 *
 * - `PLAY_INTEGRITY_API_INVALID_TOKEN`: Google could not decode the token
 *   (HTTP 400): it is malformed, was issued for another app or another Cloud
 *   project, or is not an integrity token. Also a token this client refuses
 *   to send (empty, over 32 KiB, or with whitespace).
 * - `PLAY_INTEGRITY_API_UNAUTHORIZED`: Google refused the access token
 *   (HTTP 401).
 * - `PLAY_INTEGRITY_API_FORBIDDEN`: the service account may not decode for
 *   this app (HTTP 403): the Play Integrity API is not enabled in its
 *   project, or the project is not the one linked in Play Console.
 * - `PLAY_INTEGRITY_API_NOT_FOUND`: Google does not know the package (HTTP 404).
 * - `PLAY_INTEGRITY_API_QUOTA_EXCEEDED`: the daily decode quota is used up or
 *   the calls are throttled (HTTP 429, or `RESOURCE_EXHAUSTED`).
 * - `PLAY_INTEGRITY_API_UNAVAILABLE`: no answer (network, timeout) or a
 *   server error (HTTP 5xx).
 * - `PLAY_INTEGRITY_API_MALFORMED_RESPONSE`: an answer that is not a decoded
 *   payload, a redirect, or any other status.
 * - `PLAY_INTEGRITY_API_ACCESS_TOKEN_UNAVAILABLE`: no access token could be
 *   minted (`cause` is the token source's `GoogleAccessTokenError`, when
 *   that is what it rejected with).
 * - `PLAY_INTEGRITY_API_ABORTED`: the caller's signal ended the call.
 */
export type PlayIntegrityApiErrorCode =
  | 'PLAY_INTEGRITY_API_INVALID_TOKEN'
  | 'PLAY_INTEGRITY_API_UNAUTHORIZED'
  | 'PLAY_INTEGRITY_API_FORBIDDEN'
  | 'PLAY_INTEGRITY_API_NOT_FOUND'
  | 'PLAY_INTEGRITY_API_QUOTA_EXCEEDED'
  | 'PLAY_INTEGRITY_API_UNAVAILABLE'
  | 'PLAY_INTEGRITY_API_MALFORMED_RESPONSE'
  | 'PLAY_INTEGRITY_API_ACCESS_TOKEN_UNAVAILABLE'
  | 'PLAY_INTEGRITY_API_ABORTED';

/**
 * A decode call that returned no verdict. The message holds only the code:
 * never the integrity token, the access token, or Google's answer.
 */
export class PlayIntegrityApiError extends Error {
  override readonly name: string = 'PlayIntegrityApiError';
  readonly code: PlayIntegrityApiErrorCode;
  /** Whether the same call may work later. */
  readonly retryable: boolean;
  /** The HTTP status, when Google answered. */
  readonly status: number | undefined;
  /** Google's `Retry-After`, in seconds, when it sent one. */
  readonly retryAfterSeconds: number | undefined;

  constructor(
    code: PlayIntegrityApiErrorCode,
    retryable: boolean,
    details: {
      readonly status?: number;
      readonly retryAfterSeconds?: number;
      readonly cause?: unknown;
    } = {},
  ) {
    super(
      `Play Integrity decode failed: ${code}.`,
      details.cause === undefined ? undefined : { cause: details.cause },
    );
    this.code = code;
    this.retryable = retryable;
    this.status = details.status;
    this.retryAfterSeconds = details.retryAfterSeconds;
  }
}

export interface PlayIntegrityClientOptions {
  /** Supplies a `playIntegrityScope` OAuth access token for each call. */
  readonly getAccessToken: (signal: AbortSignal) => Promise<string> | string;
  /**
   * Called with the access token Google answered HTTP 401 for, so a caching
   * token source drops it and a later call gets a new one. The call still
   * fails. An error it throws is ignored.
   */
  readonly invalidateAccessToken?: (accessToken: string) => void;
  readonly fetch?: typeof fetch;
}

export interface PlayIntegrityDecodeInput {
  /** The app's package name (application id), as it is in Play Console. */
  readonly packageName: string;
  readonly integrityToken: string;
  readonly signal: AbortSignal;
}

export interface PlayIntegrityClient {
  /**
   * Has Google decode one integrity token and resolves the decoded payload
   * (`tokenPayloadExternal`), unvalidated: read it with
   * `readPlayIntegrityVerdict`. Rejects with a `PlayIntegrityApiError`.
   *
   * Decode each token once. Google clears the verdicts of a token it has
   * already decoded, and every call counts against the daily quota.
   */
  decodeIntegrityToken(input: PlayIntegrityDecodeInput): Promise<unknown>;
}

/**
 * The Play Integrity decode transport. The caller owns the service-account
 * credential and must never expose this client to the game.
 */
export function createPlayIntegrityClient(
  options: PlayIntegrityClientOptions,
): PlayIntegrityClient {
  const requestFetch = options.fetch ?? fetch;

  function forgetAccessToken(accessToken: string): void {
    try {
      options.invalidateAccessToken?.(accessToken);
    } catch {
      // A failing hook must not replace the HTTP failure.
    }
  }

  return {
    async decodeIntegrityToken({ packageName, integrityToken, signal }) {
      if (!isPackageName(packageName)) {
        throw new TypeError('Play Integrity package name is invalid.');
      }
      if (!isIntegrityToken(integrityToken)) {
        throw new PlayIntegrityApiError('PLAY_INTEGRITY_API_INVALID_TOKEN', false);
      }
      if (signal.aborted) {
        throw new PlayIntegrityApiError('PLAY_INTEGRITY_API_ABORTED', true);
      }
      let accessToken: string;
      try {
        // A token source that ignores the signal is still bounded by it.
        accessToken = await untilAborted(
          Promise.resolve().then(() => {
            // The caller may have aborted since the check above: a source
            // that ignores the signal must not start after that.
            signal.throwIfAborted();
            return options.getAccessToken(signal);
          }),
          signal,
        );
      } catch (error) {
        if (signal.aborted) {
          throw new PlayIntegrityApiError('PLAY_INTEGRITY_API_ABORTED', true);
        }
        throw new PlayIntegrityApiError(
          'PLAY_INTEGRITY_API_ACCESS_TOKEN_UNAVAILABLE',
          error instanceof GoogleAccessTokenError ? error.retryable : true,
          {
            ...(error instanceof GoogleAccessTokenError && error.retryAfterSeconds !== undefined
              ? { retryAfterSeconds: error.retryAfterSeconds }
              : {}),
            // Only the token source's own error is passed on: any other
            // rejection of an injected source could carry anything.
            ...(error instanceof GoogleAccessTokenError ? { cause: error } : {}),
          },
        );
      }
      if (typeof accessToken !== 'string' || accessToken.length === 0
        || /[\s\x00-\x1f\x7f]/u.test(accessToken)) {
        throw new PlayIntegrityApiError('PLAY_INTEGRITY_API_ACCESS_TOKEN_UNAVAILABLE', false);
      }
      // A fetch that ignores the signal is still bounded by it.
      const pending = Promise.resolve().then(() => {
        signal.throwIfAborted();
        return requestFetch(
          `${playIntegrityOrigin}/v1/${encodeURIComponent(packageName)}:decodeIntegrityToken`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ integrityToken }),
            // Workers reject redirect: 'error'; a manual 3xx is never ok and fails below.
            redirect: 'manual',
            signal,
          },
        );
      });
      let response: Response;
      try {
        response = await untilAborted(pending, signal);
      } catch {
        // A response that still arrives after the abort is dropped unread.
        void pending.then(discardBody).catch(() => undefined);
        // A fetch error can carry the request, which holds the integrity token.
        throw new PlayIntegrityApiError(
          signal.aborted ? 'PLAY_INTEGRITY_API_ABORTED' : 'PLAY_INTEGRITY_API_UNAVAILABLE',
          true,
        );
      }
      // Also refuse a redirect followed by an injected fetch that ignores redirect: 'manual'.
      if (response.redirected || (response.status >= 300 && response.status < 400)) {
        // Not awaited: a body whose cancel never settles must not hold the caller.
        void discardBody(response);
        throw new PlayIntegrityApiError('PLAY_INTEGRITY_API_MALFORMED_RESPONSE', false, {
          status: response.status,
        });
      }
      if (!response.ok) {
        const retryAfterSeconds = readRetryAfter(response, Date.now());
        // The refused access token is forgotten before the body is read: a
        // body that stalls must not leave it cached for the next call.
        if (response.status === 401) {
          forgetAccessToken(accessToken);
        }
        // Only Google's canonical status is read from the error body; the
        // body itself is never passed on.
        const googleStatus = await readGoogleErrorStatus(response, signal);
        if (googleStatus === undefined && signal.aborted) {
          // The error body stalled until the caller gave up.
          throw new PlayIntegrityApiError('PLAY_INTEGRITY_API_ABORTED', true);
        }
        throw apiErrorOf(response.status, googleStatus, retryAfterSeconds);
      }
      let body: unknown;
      try {
        body = await readBoundedJson(response, maxDecodeResponseBytes, signal);
      } catch {
        throw new PlayIntegrityApiError(
          signal.aborted ? 'PLAY_INTEGRITY_API_ABORTED' : 'PLAY_INTEGRITY_API_MALFORMED_RESPONSE',
          signal.aborted,
          { status: response.status },
        );
      }
      const payload = isRecord(body) ? body.tokenPayloadExternal : undefined;
      if (!isRecord(payload)) {
        throw new PlayIntegrityApiError('PLAY_INTEGRITY_API_MALFORMED_RESPONSE', false, {
          status: response.status,
        });
      }
      return payload;
    },
  };
}

function apiErrorOf(
  status: number,
  googleStatus: string | undefined,
  retryAfterSeconds: number | undefined,
): PlayIntegrityApiError {
  const details = { status, ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }) };
  if (status === 429 || googleStatus === 'RESOURCE_EXHAUSTED') {
    return new PlayIntegrityApiError('PLAY_INTEGRITY_API_QUOTA_EXCEEDED', true, details);
  }
  if (status === 400) {
    return new PlayIntegrityApiError('PLAY_INTEGRITY_API_INVALID_TOKEN', false, details);
  }
  if (status === 401) {
    return new PlayIntegrityApiError('PLAY_INTEGRITY_API_UNAUTHORIZED', true, details);
  }
  if (status === 403) {
    return new PlayIntegrityApiError('PLAY_INTEGRITY_API_FORBIDDEN', false, details);
  }
  if (status === 404) {
    return new PlayIntegrityApiError('PLAY_INTEGRITY_API_NOT_FOUND', false, details);
  }
  if (status >= 500) {
    return new PlayIntegrityApiError('PLAY_INTEGRITY_API_UNAVAILABLE', true, details);
  }
  return new PlayIntegrityApiError('PLAY_INTEGRITY_API_MALFORMED_RESPONSE', false, details);
}

/** `PLAY_RECOGNIZED`, `UNRECOGNIZED_VERSION`, or `UNEVALUATED`; `UNKNOWN` for a missing or new value. */
export type PlayAppRecognitionVerdict =
  | 'PLAY_RECOGNIZED'
  | 'UNRECOGNIZED_VERSION'
  | 'UNEVALUATED'
  | 'UNKNOWN';

/** `LICENSED`, `UNLICENSED`, or `UNEVALUATED`; `UNKNOWN` for a missing or new value. */
export type PlayAppLicensingVerdict = 'LICENSED' | 'UNLICENSED' | 'UNEVALUATED' | 'UNKNOWN';

/** The device recognition labels Play documents; a verdict may carry several, or none. */
export const playDeviceRecognitionLabels = Object.freeze([
  'MEETS_BASIC_INTEGRITY',
  'MEETS_DEVICE_INTEGRITY',
  'MEETS_STRONG_INTEGRITY',
  'MEETS_VIRTUAL_INTEGRITY',
] as const);

/**
 * A decoded integrity verdict, normalized. Google marks few fields as always
 * present and adds new ones over time, so every section is read tolerantly:
 * a missing or malformed field is left out, a missing verdict reads as
 * `UNKNOWN`, and a missing label list reads as empty. Nothing here says
 * whether the verdict belongs to the request at hand; `PlayIntegrityVerifier`
 * checks that.
 */
export interface PlayIntegrityVerdict {
  readonly requestDetails: {
    /** The package the token was requested for. Not proof of the caller: check `appIntegrity`. */
    readonly requestPackageName?: string;
    /** The request hash of a Standard API request. */
    readonly requestHash?: string;
    /** The nonce of a classic request; this kit makes none. */
    readonly nonce?: string;
    /** When the token was requested, in milliseconds since the epoch. */
    readonly timestampMillis?: number;
  };
  readonly appIntegrity: {
    readonly appRecognitionVerdict: PlayAppRecognitionVerdict;
    /** Present unless the verdict is `UNEVALUATED`. */
    readonly packageName?: string;
    /** The signing certificates' SHA-256, base64url; empty when `UNEVALUATED`. */
    readonly certificateSha256Digest: readonly string[];
    /** The version code as decimal text (an int64); absent when `UNEVALUATED`. */
    readonly versionCode?: string;
  };
  readonly deviceIntegrity: {
    /**
     * The labels the device meets, as Play sent them: `MEETS_DEVICE_INTEGRITY`
     * by default, others when the app opted in. Empty when Play sent none (a
     * rooted or emulated device, or one it could not evaluate).
     */
    readonly deviceRecognitionVerdict: readonly string[];
    /** `LEVEL_1` to `LEVEL_4` or `UNEVALUATED`, when the app opted in. */
    readonly recentDeviceActivityLevel?: string;
    /** The device's Android SDK version, when the app opted in and Play evaluated it. */
    readonly sdkVersion?: number;
  };
  readonly accountDetails: {
    readonly appLicensingVerdict: PlayAppLicensingVerdict;
  };
  /** Present only when the app opted in to environment details in Play Console. */
  readonly environmentDetails?: {
    readonly playProtectVerdict?: string;
    readonly appsDetected?: readonly string[];
  };
  /** A test response configured in Play Console for a tester, not a real verdict. */
  readonly testing: boolean;
}

const enumPattern = /^[A-Z][A-Z0-9_]{0,63}$/u;

/**
 * The normalized verdict of a decoded payload (`tokenPayloadExternal`), or
 * `undefined` when the value is not an object. Never throws.
 */
export function readPlayIntegrityVerdict(payload: unknown): PlayIntegrityVerdict | undefined {
  try {
    if (!isRecord(payload)) {
      return undefined;
    }
    const request = recordOf(payload.requestDetails);
    const app = recordOf(payload.appIntegrity);
    const device = recordOf(payload.deviceIntegrity);
    const account = recordOf(payload.accountDetails);
    const environment = isRecord(payload.environmentDetails)
      ? payload.environmentDetails
      : undefined;
    const timestampMillis = readTimestampMillis(request.timestampMillis);
    const appRecognitionVerdict = readEnum(app.appRecognitionVerdict, [
      'PLAY_RECOGNIZED',
      'UNRECOGNIZED_VERSION',
      'UNEVALUATED',
    ] as const);
    const versionCode = readInt64Text(app.versionCode);
    const recentDeviceActivityLevel = readEnumText(
      recordOf(device.recentDeviceActivity).deviceActivityLevel,
    );
    const sdkVersion = recordOf(device.deviceAttributes).sdkVersion;
    const playProtectVerdict = readEnumText(environment?.playProtectVerdict);
    const appsDetected = environment === undefined
      ? undefined
      : recordOf(environment.appAccessRiskVerdict).appsDetected;
    return {
      requestDetails: {
        ...optionalText('requestPackageName', request.requestPackageName),
        ...optionalText('requestHash', request.requestHash),
        ...optionalText('nonce', request.nonce),
        ...(timestampMillis === undefined ? {} : { timestampMillis }),
      },
      appIntegrity: {
        appRecognitionVerdict,
        ...optionalText('packageName', app.packageName),
        certificateSha256Digest: readTextList(app.certificateSha256Digest),
        ...(versionCode === undefined ? {} : { versionCode }),
      },
      deviceIntegrity: {
        deviceRecognitionVerdict: readEnumList(device.deviceRecognitionVerdict),
        ...(recentDeviceActivityLevel === undefined ? {} : { recentDeviceActivityLevel }),
        ...(typeof sdkVersion === 'number' && Number.isSafeInteger(sdkVersion) && sdkVersion > 0
          ? { sdkVersion }
          : {}),
      },
      accountDetails: {
        appLicensingVerdict: readEnum(account.appLicensingVerdict, [
          'LICENSED',
          'UNLICENSED',
          'UNEVALUATED',
        ] as const),
      },
      ...(environment === undefined
        ? {}
        : {
            environmentDetails: {
              ...(playProtectVerdict === undefined ? {} : { playProtectVerdict }),
              ...(Array.isArray(appsDetected) ? { appsDetected: readEnumList(appsDetected) } : {}),
            },
          }),
      testing: recordOf(payload.testingDetails).isTestingResponse === true,
    };
  } catch {
    // A throwing getter or proxy is no verdict.
    return undefined;
  }
}

/**
 * What a verification found. A finding describes; it refuses nothing unless
 * the game lists it in `blockOn`.
 *
 * No verdict:
 * - `TOKEN_MISSING`: the client sent no Play Integrity token (an older build,
 *   another platform, or a failed request on the device; see `clientFailure`).
 * - `DECODE_FAILED`: Google returned no verdict (see `error`): an invalid
 *   token, a quota or permission problem, or an outage.
 * - `MALFORMED_VERDICT`: Google's answer was not a verdict.
 *
 * The verdict does not belong to this request (`requestBound` is `false`):
 * - `PACKAGE_NAME_MISMATCH`: the token was requested for, or by, another package.
 * - `REQUEST_HASH_MISMATCH`: the token is bound to another request hash, or to none.
 * - `TOKEN_TIMESTAMP_INVALID`: the token has no timestamp, or one in the future.
 * - `TOKEN_STALE`: the token is older than `maxTokenAgeMs`.
 * - `TOKEN_REPLAYED`: the replay store has seen this token before.
 * - `REPLAY_CHECK_UNAVAILABLE`: the replay store failed, so reuse is unknown.
 *
 * The verdict itself:
 * - `APP_NOT_RECOGNIZED`: the app is not `PLAY_RECOGNIZED` (a modified or
 *   re-signed build, a version Play does not know, or not evaluated).
 * - `DEVICE_INTEGRITY_NOT_MET`: the device has none of the accepted labels.
 * - `APP_NOT_LICENSED`: the account is not `LICENSED` (sideloaded, or not
 *   evaluated).
 */
export type PlayIntegrityFinding =
  | 'TOKEN_MISSING'
  | 'DECODE_FAILED'
  | 'MALFORMED_VERDICT'
  | 'PACKAGE_NAME_MISMATCH'
  | 'REQUEST_HASH_MISMATCH'
  | 'TOKEN_TIMESTAMP_INVALID'
  | 'TOKEN_STALE'
  | 'TOKEN_REPLAYED'
  | 'REPLAY_CHECK_UNAVAILABLE'
  | 'APP_NOT_RECOGNIZED'
  | 'DEVICE_INTEGRITY_NOT_MET'
  | 'APP_NOT_LICENSED';

/**
 * The failure codes the kit's Android plugin (`@mpgd/capacitor-play-integrity`)
 * reports when it has no token (its `playIntegrityErrorCodes`; the plugin's
 * tests check both lists agree). The log event carries a client's code only
 * when it is one of these. The game's handler still gets whatever well-formed
 * code the client sent, in `clientFailure`.
 */
export const playIntegrityClientFailureCodes: readonly string[] = Object.freeze([
  'PLAY_INTEGRITY_INVALID_ARGUMENT',
  'PLAY_INTEGRITY_NOT_PREPARED',
  'PLAY_INTEGRITY_UNAVAILABLE',
  'PLAY_INTEGRITY_TIMEOUT',
  'PLAY_INTEGRITY_INTERRUPTED',
  'PLAY_INTEGRITY_UNKNOWN_ERROR',
  'PLAY_INTEGRITY_API_NOT_AVAILABLE',
  'PLAY_INTEGRITY_PLAY_STORE_NOT_FOUND',
  'PLAY_INTEGRITY_NETWORK_ERROR',
  'PLAY_INTEGRITY_APP_NOT_INSTALLED',
  'PLAY_INTEGRITY_PLAY_SERVICES_NOT_FOUND',
  'PLAY_INTEGRITY_APP_UID_MISMATCH',
  'PLAY_INTEGRITY_TOO_MANY_REQUESTS',
  'PLAY_INTEGRITY_CANNOT_BIND_TO_SERVICE',
  'PLAY_INTEGRITY_GOOGLE_SERVER_UNAVAILABLE',
  'PLAY_INTEGRITY_PLAY_STORE_VERSION_OUTDATED',
  'PLAY_INTEGRITY_PLAY_SERVICES_VERSION_OUTDATED',
  'PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER_IS_INVALID',
  'PLAY_INTEGRITY_REQUEST_HASH_TOO_LONG',
  'PLAY_INTEGRITY_CLIENT_TRANSIENT_ERROR',
  'PLAY_INTEGRITY_TOKEN_PROVIDER_INVALID',
  'PLAY_INTEGRITY_INTERNAL_ERROR',
]);

export const playIntegrityFindings: readonly PlayIntegrityFinding[] = Object.freeze([
  'TOKEN_MISSING',
  'DECODE_FAILED',
  'MALFORMED_VERDICT',
  'PACKAGE_NAME_MISMATCH',
  'REQUEST_HASH_MISMATCH',
  'TOKEN_TIMESTAMP_INVALID',
  'TOKEN_STALE',
  'TOKEN_REPLAYED',
  'REPLAY_CHECK_UNAVAILABLE',
  'APP_NOT_RECOGNIZED',
  'DEVICE_INTEGRITY_NOT_MET',
  'APP_NOT_LICENSED',
]);

/**
 * The findings that mean a decoded verdict does not belong to the request at
 * hand. A game that starts enforcing usually starts with these: they refuse a
 * token that was copied, replayed, or made for another request, and never a
 * player whose device merely could not produce a token.
 */
export const playIntegrityRequestBindingFindings: readonly PlayIntegrityFinding[] = Object.freeze([
  'MALFORMED_VERDICT',
  'PACKAGE_NAME_MISMATCH',
  'REQUEST_HASH_MISMATCH',
  'TOKEN_TIMESTAMP_INVALID',
  'TOKEN_STALE',
  'TOKEN_REPLAYED',
]);

/**
 * Remembers which tokens were used, so one token serves one request. Back it
 * with storage every isolate shares (a Durable Object, D1, or KV with its
 * consistency in mind). Not needed when the request hash is bound to a nonce
 * the server issues once and consumes itself.
 */
export interface PlayIntegrityReplayStore {
  /**
   * Record `key` for at least `ttlSeconds` and resolve `true`, or resolve
   * `false` when it is already recorded. `key` is a digest of the token,
   * never the token. A claim that takes longer than the verifier's
   * `timeoutMs` counts as a failed check (`REPLAY_CHECK_UNAVAILABLE`).
   */
  claim(key: string, ttlSeconds: number): Promise<boolean>;
}

export interface PlayIntegrityVerifyInput {
  /**
   * What the client sent: the result of `gateway.integrity.requestToken`,
   * read with `readPlatformIntegrityTokenResult`, or `undefined` when it sent
   * nothing.
   */
  readonly result: PlatformIntegrityTokenResult | undefined;
  /**
   * The request hash the server expects for this request, recomputed here
   * from the nonce it issued or from the request it received
   * (`createPlatformIntegrityRequestHash`). Never the hash the client claims.
   */
  readonly requestHash: string;
  /** A short name of the protected action, passed to the log hook (`claim-reward`). */
  readonly action?: string;
  /** Ends the decode call early; the verification then reports `DECODE_FAILED`. */
  readonly signal?: AbortSignal;
}

export interface PlayIntegrityVerification {
  readonly provider: typeof playIntegrityProvider;
  /**
   * `passed`: decoded, bound to this request, and the app, the device, and
   * the license are all good. `flagged`: decoded, with findings.
   * `unavailable`: there is no verdict (no token, or the decode failed).
   */
  readonly outcome: 'passed' | 'flagged' | 'unavailable';
  /** Everything the verification found, in a fixed order; empty when `passed`. */
  readonly findings: readonly PlayIntegrityFinding[];
  /** `observe` unless the game configured `blockOn`. */
  readonly mode: 'observe' | 'enforce';
  /**
   * Whether the game should go on with the request. Always `true` in
   * `observe` mode; in `enforce` mode `false` when a finding is in `blockOn`.
   */
  readonly allowed: boolean;
  /** The findings that are in `blockOn`; empty in `observe` mode. */
  readonly blockedBy: readonly PlayIntegrityFinding[];
  /**
   * Whether the decoded verdict belongs to this request: the package, the
   * request hash, the timestamp, and the replay check all hold. Read the
   * verdict's content only when it does.
   */
  readonly requestBound: boolean;
  /** The decoded verdict; absent when `unavailable`. */
  readonly verdict?: PlayIntegrityVerdict;
  /** The token's age when it was verified, in milliseconds. */
  readonly tokenAgeMs?: number;
  /** Why the decode failed, with `DECODE_FAILED`. */
  readonly error?: {
    readonly code: PlayIntegrityApiErrorCode;
    readonly retryable: boolean;
    readonly retryAfterSeconds?: number;
  };
  /** What the client reported instead of a token, with `TOKEN_MISSING`. */
  readonly clientFailure?: {
    readonly provider: string;
    readonly reason: string;
    readonly code?: string;
  };
}

/**
 * What the log hook receives: the verification without anything that ties it
 * to a player or a request. It carries no token, no request hash, and no
 * certificate digest, and its arrays are its own: a hook that edits them does
 * not change what `verify` returns. `clientFailureCode` is present only for
 * a code in `playIntegrityClientFailureCodes`, because a client names its
 * own code.
 */
export interface PlayIntegrityVerificationEvent {
  readonly provider: typeof playIntegrityProvider;
  readonly packageName: string;
  readonly action?: string;
  readonly outcome: PlayIntegrityVerification['outcome'];
  readonly findings: readonly PlayIntegrityFinding[];
  readonly mode: PlayIntegrityVerification['mode'];
  readonly allowed: boolean;
  readonly blockedBy: readonly PlayIntegrityFinding[];
  readonly requestBound: boolean;
  readonly appRecognitionVerdict?: PlayAppRecognitionVerdict;
  readonly deviceRecognitionVerdict?: readonly string[];
  readonly appLicensingVerdict?: PlayAppLicensingVerdict;
  readonly versionCode?: string;
  readonly sdkVersion?: number;
  readonly recentDeviceActivityLevel?: string;
  readonly playProtectVerdict?: string;
  readonly testing?: boolean;
  readonly tokenAgeMs?: number;
  readonly errorCode?: PlayIntegrityApiErrorCode;
  readonly clientFailureReason?: string;
  readonly clientFailureCode?: string;
}

/** A token is accepted for two minutes after Play issued it, by default. */
export const defaultPlayIntegrityMaxTokenAgeMs = 120_000;
/** A timestamp up to this far ahead of the server's clock is accepted, by default. */
export const defaultPlayIntegrityClockToleranceMs = 30_000;
/** One decode call, one replay-store claim, or one log-hook call is given this long, by default. */
export const defaultPlayIntegrityTimeoutMs = 10_000;
/**
 * A replay-store entry outlives the token's acceptance window by this much, so
 * a store whose clock or expiry is a little off still refuses the last replay.
 */
export const playIntegrityReplayTtlMarginSeconds = 60;

export interface CreatePlayIntegrityVerifierInput {
  /** The app's package name (application id), as it is in Play Console. */
  readonly packageName: string;
  readonly client: PlayIntegrityClient;
  /**
   * The findings that refuse a request. Leave it out, or empty, to observe
   * only: every verification then answers `allowed: true`. Blocking is the
   * game's explicit choice; `playIntegrityRequestBindingFindings` is a
   * conservative start. Blocking on `TOKEN_MISSING` or `DECODE_FAILED`
   * refuses every player during an outage, on a used-up quota, and on
   * devices that cannot produce a token.
   */
  readonly blockOn?: readonly PlayIntegrityFinding[];
  /**
   * The labels of which the device needs at least one;
   * `['MEETS_DEVICE_INTEGRITY']` by default.
   */
  readonly acceptedDeviceLabels?: readonly string[];
  /**
   * How old a token may be; `defaultPlayIntegrityMaxTokenAgeMs` by default.
   * The age is read once, when the decoded verdict is checked and before the
   * replay store is asked, so a slow store does not turn a fresh token stale
   * after its single use is recorded.
   */
  readonly maxTokenAgeMs?: number;
  /** How far ahead of this server's clock a timestamp may be. */
  readonly clockToleranceMs?: number;
  /**
   * Bounds each decode call, each replay-store claim, and each log-hook call;
   * `defaultPlayIntegrityTimeoutMs` by default.
   */
  readonly timeoutMs?: number;
  /** One token, one request. Without it, bind the request hash to a single-use nonce. */
  readonly replayStore?: PlayIntegrityReplayStore;
  /**
   * The log hook: called once per verification, before `verify` resolves,
   * with an event that holds no token and no player data. Use it for a
   * structured log line or an analytics data point. It is awaited for at
   * most `timeoutMs`, so keep it quick or hand slow work to
   * `ctx.waitUntil`; an error it throws is ignored.
   */
  readonly onVerification?: (event: PlayIntegrityVerificationEvent) => void | Promise<void>;
  readonly now?: () => number;
  /** Web Crypto, for the replay key; the global `crypto.subtle` by default. */
  readonly subtle?: SubtleCrypto;
}

export interface PlayIntegrityVerifier {
  /**
   * Verifies what the client sent for one request. Always resolves: a
   * missing token, a failed decode, and a bad verdict are findings, not
   * errors. Call it once per token.
   */
  verify(input: PlayIntegrityVerifyInput): Promise<PlayIntegrityVerification>;
}

const findingOrder = new Map(playIntegrityFindings.map((finding, index) => [finding, index]));

/**
 * Builds the verifier a game's request handler calls. Observe-only unless
 * `blockOn` names findings.
 *
 * ```ts
 * const verifier = createPlayIntegrityVerifier({
 *   packageName: 'com.example.game',
 *   client,
 *   onVerification: (event) => console.info(JSON.stringify({ type: 'play-integrity', ...event })),
 * });
 *
 * // In the handler of a protected request:
 * const verification = await verifier.verify({
 *   result: readPlatformIntegrityTokenResult(body.integrity),
 *   requestHash: await createPlatformIntegrityRequestHash(['claim-reward', nonce]),
 *   action: 'claim-reward',
 * });
 * if (!verification.allowed) {
 *   return new Response(null, { status: 403 });
 * }
 * ```
 */
export function createPlayIntegrityVerifier(
  input: CreatePlayIntegrityVerifierInput,
): PlayIntegrityVerifier {
  if (!isPackageName(input.packageName)) {
    throw new TypeError('Play Integrity package name is invalid.');
  }
  const blockOn = new Set<PlayIntegrityFinding>();
  for (const finding of input.blockOn ?? []) {
    if (!findingOrder.has(finding)) {
      throw new TypeError(`Unknown Play Integrity finding in blockOn: ${String(finding)}.`);
    }
    blockOn.add(finding);
  }
  const acceptedDeviceLabels = input.acceptedDeviceLabels ?? ['MEETS_DEVICE_INTEGRITY'];
  if (acceptedDeviceLabels.length === 0
    || acceptedDeviceLabels.some((label) => typeof label !== 'string' || !enumPattern.test(label))) {
    throw new TypeError('Play Integrity acceptedDeviceLabels must name at least one label.');
  }
  const maxTokenAgeMs = readDuration(
    input.maxTokenAgeMs,
    defaultPlayIntegrityMaxTokenAgeMs,
    'maxTokenAgeMs',
  );
  const clockToleranceMs = readDuration(
    input.clockToleranceMs,
    defaultPlayIntegrityClockToleranceMs,
    'clockToleranceMs',
    true,
  );
  const timeoutMs = readDuration(input.timeoutMs, defaultPlayIntegrityTimeoutMs, 'timeoutMs');
  const now = input.now ?? Date.now;
  const mode = blockOn.size === 0 ? 'observe' : 'enforce';
  const { packageName, client, replayStore } = input;

  async function decode(
    integrityToken: string,
    signal: AbortSignal | undefined,
  ): Promise<{ readonly payload: unknown } | { readonly error: PlayIntegrityApiError }> {
    // Read through a function: the signal can abort between the two reads.
    const callerAborted = (): boolean => signal?.aborted === true;
    if (callerAborted()) {
      return { error: new PlayIntegrityApiError('PLAY_INTEGRITY_API_ABORTED', true) };
    }
    const controller = new AbortController();
    const abort = (): void => controller.abort();
    const timer = setTimeout(abort, timeoutMs);
    signal?.addEventListener('abort', abort, { once: true });
    try {
      // A client that ignores the signal, or throws on the spot, is still bounded.
      return {
        payload: await untilAborted(
          Promise.resolve().then(() => {
            // Not started for a caller that aborted before the turn came.
            controller.signal.throwIfAborted();
            return client.decodeIntegrityToken({ packageName, integrityToken, signal: controller.signal });
          }),
          controller.signal,
        ),
      };
    } catch (error) {
      if (controller.signal.aborted) {
        // The caller's own abort is an abort; running out of time is an outage.
        return {
          error: new PlayIntegrityApiError(
            callerAborted() ? 'PLAY_INTEGRITY_API_ABORTED' : 'PLAY_INTEGRITY_API_UNAVAILABLE',
            true,
          ),
        };
      }
      if (error instanceof PlayIntegrityApiError) {
        return { error };
      }
      // A client that throws anything else is treated as an outage.
      return { error: new PlayIntegrityApiError('PLAY_INTEGRITY_API_UNAVAILABLE', true) };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
  }

  async function inspect(
    verifyInput: PlayIntegrityVerifyInput,
  ): Promise<Omit<PlayIntegrityVerification, 'provider' | 'mode' | 'allowed' | 'blockedBy' | 'outcome' | 'findings'> & {
    readonly findings: PlayIntegrityFinding[];
  }> {
    const { result } = verifyInput;
    if (result === undefined || !result.ok || result.provider !== playIntegrityProvider) {
      return {
        findings: ['TOKEN_MISSING'],
        requestBound: false,
        ...(result !== undefined && !result.ok
          ? {
              clientFailure: {
                provider: result.provider,
                reason: result.reason,
                ...(result.code === undefined ? {} : { code: result.code }),
              },
            }
          : {}),
      };
    }
    // Read once: the token whose verdict is judged is the one recorded
    // below, also for a caller that passes an object it changes meanwhile.
    const integrityToken = result.token;
    const decoded = await decode(integrityToken, verifyInput.signal);
    if ('error' in decoded) {
      const { code, retryable, retryAfterSeconds } = decoded.error;
      return {
        findings: ['DECODE_FAILED'],
        requestBound: false,
        error: {
          code,
          retryable,
          ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
        },
      };
    }
    const verdict = readPlayIntegrityVerdict(decoded.payload);
    if (verdict === undefined) {
      return { findings: ['MALFORMED_VERDICT'], requestBound: false };
    }
    const findings: PlayIntegrityFinding[] = [];
    const { requestDetails, appIntegrity } = verdict;
    if (requestDetails.requestPackageName !== packageName
      || (appIntegrity.packageName !== undefined && appIntegrity.packageName !== packageName)) {
      findings.push('PACKAGE_NAME_MISMATCH');
    }
    if (typeof verifyInput.requestHash !== 'string' || verifyInput.requestHash.length === 0
      || requestDetails.requestHash !== verifyInput.requestHash) {
      findings.push('REQUEST_HASH_MISMATCH');
    }
    const at = now();
    const tokenAgeMs = requestDetails.timestampMillis === undefined
      ? undefined
      : at - requestDetails.timestampMillis;
    if (tokenAgeMs === undefined || tokenAgeMs < -clockToleranceMs) {
      findings.push('TOKEN_TIMESTAMP_INVALID');
    } else if (tokenAgeMs > maxTokenAgeMs) {
      findings.push('TOKEN_STALE');
    }
    // Only a token that is otherwise this request's is recorded: junk never
    // fills the store, and a stale token needs no entry.
    if (findings.length === 0 && replayStore !== undefined) {
      try {
        // The entry outlives the acceptance window by a margin, and a store
        // that does not answer in time is a failed check, not a wait.
        const ttlSeconds = Math.ceil((maxTokenAgeMs + clockToleranceMs) / 1000)
          + playIntegrityReplayTtlMarginSeconds;
        const claimed = await withinTime(async (timedOut) => {
          const key = `play-integrity-token-sha256:${await sha256Hex(integrityToken, input.subtle)}`;
          // A claim that would start after the check was already reported
          // as failed is not made: it would record a use nobody was told of.
          if (timedOut()) {
            throw new Error('Play Integrity replay check started too late.');
          }
          return replayStore.claim(key, ttlSeconds);
        }, timeoutMs);
        if (!claimed) {
          findings.push('TOKEN_REPLAYED');
        }
      } catch {
        findings.push('REPLAY_CHECK_UNAVAILABLE');
      }
    }
    const requestBound = findings.length === 0;
    if (appIntegrity.appRecognitionVerdict !== 'PLAY_RECOGNIZED') {
      findings.push('APP_NOT_RECOGNIZED');
    }
    if (!verdict.deviceIntegrity.deviceRecognitionVerdict.some((label) =>
      acceptedDeviceLabels.includes(label),
    )) {
      findings.push('DEVICE_INTEGRITY_NOT_MET');
    }
    if (verdict.accountDetails.appLicensingVerdict !== 'LICENSED') {
      findings.push('APP_NOT_LICENSED');
    }
    return {
      findings,
      requestBound,
      verdict,
      ...(tokenAgeMs === undefined ? {} : { tokenAgeMs }),
    };
  }

  return {
    async verify(verifyInput) {
      let inspected: Awaited<ReturnType<typeof inspect>>;
      try {
        inspected = await inspect(verifyInput);
      } catch {
        // Nothing above is expected to throw; if it does, there is no verdict.
        inspected = {
          findings: ['DECODE_FAILED'],
          requestBound: false,
          error: { code: 'PLAY_INTEGRITY_API_UNAVAILABLE', retryable: true },
        };
      }
      const findings = [...inspected.findings]
        .sort((left, right) => (findingOrder.get(left) ?? 0) - (findingOrder.get(right) ?? 0));
      const blockedBy = findings.filter((finding) => blockOn.has(finding));
      const verification: PlayIntegrityVerification = {
        provider: playIntegrityProvider,
        outcome: inspected.verdict === undefined ? 'unavailable' : findings.length === 0 ? 'passed' : 'flagged',
        findings,
        mode,
        allowed: blockedBy.length === 0,
        blockedBy,
        requestBound: inspected.requestBound,
        ...(inspected.verdict === undefined ? {} : { verdict: inspected.verdict }),
        ...(inspected.tokenAgeMs === undefined ? {} : { tokenAgeMs: inspected.tokenAgeMs }),
        ...(inspected.error === undefined ? {} : { error: inspected.error }),
        ...(inspected.clientFailure === undefined ? {} : { clientFailure: inspected.clientFailure }),
      };
      const { onVerification } = input;
      if (onVerification !== undefined) {
        try {
          await withinTime(
            () => onVerification(eventOf(verification, packageName, verifyInput.action)),
            timeoutMs,
          );
        } catch {
          // The log hook never changes the answer, and never holds it up for long.
        }
      }
      return verification;
    },
  };
}

function eventOf(
  verification: PlayIntegrityVerification,
  packageName: string,
  action: string | undefined,
): PlayIntegrityVerificationEvent {
  const { verdict, error, clientFailure } = verification;
  return {
    provider: verification.provider,
    packageName,
    ...(typeof action === 'string' && /^[a-z][a-z0-9_.:-]{0,63}$/u.test(action) ? { action } : {}),
    outcome: verification.outcome,
    findings: [...verification.findings],
    mode: verification.mode,
    allowed: verification.allowed,
    blockedBy: [...verification.blockedBy],
    requestBound: verification.requestBound,
    ...(verdict === undefined
      ? {}
      : {
          appRecognitionVerdict: verdict.appIntegrity.appRecognitionVerdict,
          deviceRecognitionVerdict: [...verdict.deviceIntegrity.deviceRecognitionVerdict],
          appLicensingVerdict: verdict.accountDetails.appLicensingVerdict,
          ...(verdict.appIntegrity.versionCode === undefined
            ? {}
            : { versionCode: verdict.appIntegrity.versionCode }),
          ...(verdict.deviceIntegrity.sdkVersion === undefined
            ? {}
            : { sdkVersion: verdict.deviceIntegrity.sdkVersion }),
          ...(verdict.deviceIntegrity.recentDeviceActivityLevel === undefined
            ? {}
            : { recentDeviceActivityLevel: verdict.deviceIntegrity.recentDeviceActivityLevel }),
          ...(verdict.environmentDetails?.playProtectVerdict === undefined
            ? {}
            : { playProtectVerdict: verdict.environmentDetails.playProtectVerdict }),
          testing: verdict.testing,
        }),
    ...(verification.tokenAgeMs === undefined ? {} : { tokenAgeMs: verification.tokenAgeMs }),
    ...(error === undefined ? {} : { errorCode: error.code }),
    ...(clientFailure === undefined
      ? {}
      : {
          clientFailureReason: clientFailure.reason,
          ...(clientFailure.code !== undefined
            && playIntegrityClientFailureCodes.includes(clientFailure.code)
            ? { clientFailureCode: clientFailure.code }
            : {}),
        }),
  };
}

/**
 * A replay store in this isolate's memory, for tests and local development.
 * Another isolate does not see it, so a deployed Worker needs shared storage.
 */
export function createMemoryPlayIntegrityReplayStore(
  options: { readonly now?: () => number } = {},
): PlayIntegrityReplayStore {
  const now = options.now ?? Date.now;
  const expiry = new Map<string, number>();
  return {
    async claim(key, ttlSeconds) {
      const at = now();
      for (const [recorded, until] of expiry) {
        if (until <= at) {
          expiry.delete(recorded);
        }
      }
      if (expiry.has(key)) {
        return false;
      }
      expiry.set(key, at + ttlSeconds * 1000);
      return true;
    },
  };
}

export interface ObservePurchaseIntegrityInput extends PurchaseIntegrityBindingOptions {
  /** The player the request authenticated; a verify request that names another is not observed. */
  readonly playerId: string;
  /** The verify request body, as the server received it. */
  readonly request: unknown;
  /** The request's `purchaseIntegrityHeader` value: `request.headers.get(purchaseIntegrityHeader)`. */
  readonly header: string | null | undefined;
}

/**
 * Verifies the integrity token a client sent with a purchase verification
 * (`@mpgd/game-services/purchase-integrity`) against the request as the
 * client bound it: pass the client's `action` and `requestHashParts` when it
 * names its own. A request without the header verifies as `TOKEN_MISSING`.
 * Resolves `undefined` without decoding when the request names another
 * player than `playerId` or lacks a bound field, and when anything fails.
 * Never rejects.
 *
 * Observing changes nothing. Call it only for a purchase this request
 * granted, never for a retry or an answer with `alreadyProcessed`: that
 * purchase was observed when it was granted, and each decode counts against
 * the quota. Hand the promise to `ctx.waitUntil` so the answer does not wait
 * for Google. A game that enforces (`blockOn`) awaits it before granting
 * instead, and refuses when it resolves `undefined` (the token was never
 * checked) or `allowed` is `false`.
 *
 * ```ts
 * const verified = await backend.purchases.verifyPurchase(body);
 * const verifier = verified.verified && !verified.alreadyProcessed
 *   ? integrity.get(env.PLAY_INTEGRITY_SERVICE_ACCOUNT)
 *   : undefined;
 * if (verifier !== undefined) {
 *   ctx.waitUntil(observePurchaseIntegrity(verifier, {
 *     playerId: session.playerId,
 *     request: body,
 *     header: request.headers.get(purchaseIntegrityHeader),
 *   }));
 * }
 * ```
 */
export async function observePurchaseIntegrity(
  verifier: PlayIntegrityVerifier,
  input: ObservePurchaseIntegrityInput,
): Promise<PlayIntegrityVerification | undefined> {
  try {
    const request = readVerifyPurchaseRequest(input.request);
    if (request === undefined || typeof input.playerId !== 'string' || input.playerId.length === 0
      || request.playerId !== input.playerId) {
      return undefined;
    }
    const action = input.action ?? defaultPurchaseIntegrityAction;
    const requestHash = await createPurchaseIntegrityRequestHash(request, {
      action,
      ...(input.requestHashParts === undefined ? {} : { requestHashParts: input.requestHashParts }),
    });
    if (requestHash === undefined) {
      return undefined;
    }
    return await verifier.verify({
      result: readPurchaseIntegrityHeader(input.header),
      requestHash,
      action,
    });
  } catch {
    return undefined;
  }
}

/** The longest service account key `createPlayIntegrityVerifierSource` reads by default, in characters. */
export const defaultPlayIntegrityServiceAccountMaxLength = 16_384;

export interface CreatePlayIntegrityVerifierSourceInput extends Omit<
  CreatePlayIntegrityVerifierInput,
  'client'
> {
  /**
   * The `project_id` the key must name: the Google Cloud project linked to the
   * app in Play Console. A key of another project gets no verifier.
   */
  readonly expectedProjectId: string;
  /** For the token and decode calls, read at each call; the global `fetch` by default. */
  readonly fetch?: typeof fetch;
  /** The longest key read, in characters; `defaultPlayIntegrityServiceAccountMaxLength` by default. */
  readonly maxKeyLength?: number;
}

export interface PlayIntegrityVerifierSource {
  /**
   * The verifier for a service account key in JSON (a Worker secret), or
   * `undefined` when there is none to use: no key, an empty one, one longer
   * than `maxKeyLength`, text that is not JSON or not a service account key,
   * a key of another project than `expectedProjectId`, or options the
   * verifier refuses (a package name, a finding in `blockOn`). The answer for
   * the last key is kept, `undefined` included, so each request may pass the
   * secret again. Never throws, and reports nothing of the key.
   */
  get(serviceAccountJson: string | undefined): PlayIntegrityVerifier | undefined;
}

/**
 * Verifiers from a service account key kept as a secret: the access token
 * source, the decode client, and `createPlayIntegrityVerifier` with these
 * options, for a key of the expected project. Create one per isolate; the key
 * and the access token stay in its memory.
 *
 * ```ts
 * const integrity = createPlayIntegrityVerifierSource({
 *   expectedProjectId: 'example-project',
 *   packageName: 'com.example.game',
 *   onVerification: (event) => console.info(JSON.stringify({ type: 'play-integrity', ...event })),
 * });
 * ```
 */
export function createPlayIntegrityVerifierSource(
  input: CreatePlayIntegrityVerifierSourceInput,
): PlayIntegrityVerifierSource {
  const maxKeyLength = input.maxKeyLength ?? defaultPlayIntegrityServiceAccountMaxLength;
  // Read at each call, so the fetch in place when a request runs is the one used.
  const requestFetch = (resource: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const fetcher = input.fetch ?? globalThis.fetch;
    return fetcher(resource, init);
  };
  let last: { readonly key: string; readonly verifier: PlayIntegrityVerifier | undefined } | undefined;

  function verifierFor(key: string): PlayIntegrityVerifier | undefined {
    if (!Number.isSafeInteger(maxKeyLength) || maxKeyLength <= 0 || key.length > maxKeyLength) {
      return undefined;
    }
    try {
      const parsed: unknown = JSON.parse(key);
      if (!isRecord(parsed) || typeof input.expectedProjectId !== 'string'
        || input.expectedProjectId.length === 0 || parsed.project_id !== input.expectedProjectId) {
        return undefined;
      }
      const tokens = createPlayIntegrityAccessTokenSource({
        serviceAccount: parseGoogleServiceAccount(parsed),
        fetch: requestFetch,
        ...(input.now === undefined ? {} : { now: input.now }),
        ...(input.subtle === undefined ? {} : { subtle: input.subtle }),
      });
      return createPlayIntegrityVerifier({
        ...input,
        client: createPlayIntegrityClient({
          getAccessToken: tokens.get,
          invalidateAccessToken: tokens.invalidate,
          fetch: requestFetch,
        }),
      });
    } catch {
      // Not passed on: an error about the key could quote it.
      return undefined;
    }
  }

  return {
    get(serviceAccountJson) {
      if (typeof serviceAccountJson !== 'string' || serviceAccountJson.length === 0) {
        return undefined;
      }
      if (last?.key !== serviceAccountJson) {
        last = { key: serviceAccountJson, verifier: verifierFor(serviceAccountJson) };
      }
      return last.verifier;
    },
  };
}

/**
 * The verify request a server received, as a typed copy, or `undefined` when
 * a field has the wrong type. Lengths and formats are the backend's to check.
 */
function readVerifyPurchaseRequest(value: unknown): VerifyPurchaseRequest | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const {
    target,
    store,
    deploymentTarget,
    playerId,
    productId,
    platformTransactionId,
    idempotencyKey,
    purchasedAt,
    evidence,
    intent,
  } = value;
  if (typeof target !== 'string' || typeof playerId !== 'string' || typeof productId !== 'string'
    || typeof platformTransactionId !== 'string' || typeof idempotencyKey !== 'string'
    || typeof purchasedAt !== 'string'
    || (store !== undefined && typeof store !== 'string')
    || (deploymentTarget !== undefined && typeof deploymentTarget !== 'string')
    || (intent !== undefined && intent !== 'purchase' && intent !== 'restore')) {
    return undefined;
  }
  const envelope = evidence === undefined ? undefined : readEvidenceEnvelope(evidence);
  if (evidence !== undefined && envelope === undefined) {
    return undefined;
  }
  return {
    target,
    playerId,
    productId,
    platformTransactionId,
    idempotencyKey,
    purchasedAt,
    ...(store === undefined ? {} : { store }),
    ...(deploymentTarget === undefined ? {} : { deploymentTarget }),
    ...(envelope === undefined ? {} : { evidence: envelope }),
    ...(intent === undefined ? {} : { intent }),
  };
}

function readEvidenceEnvelope(value: unknown): PlatformEvidenceEnvelope | undefined {
  if (!isRecord(value) || typeof value.schema !== 'string' || !isRecord(value.payload)) {
    return undefined;
  }
  const entries: Array<readonly [string, string | number | boolean]> = [];
  for (const [key, item] of Object.entries(value.payload)) {
    if (typeof item !== 'string' && typeof item !== 'number' && typeof item !== 'boolean') {
      return undefined;
    }
    entries.push([key, item]);
  }
  // Own properties for every key, `__proto__` included.
  return { schema: value.schema, payload: Object.fromEntries(entries) };
}

/** The longest delay a timer takes; a longer one fires at once. */
const maxTimerDelayMs = 2_147_483_647;

function readDuration(
  value: number | undefined,
  fallback: number,
  label: string,
  allowZero = false,
): number {
  if (value === undefined) {
    return fallback;
  }
  if (
    !Number.isFinite(value) ||
    value < 0 ||
    (value === 0 &&
    !allowZero) ||
    value > maxTimerDelayMs
  ) {
    throw new RangeError(
      `Play Integrity ${label} must be a ${allowZero ? 'non-negative' : 'positive'} number of `
        + `milliseconds, at most ${maxTimerDelayMs}.`,
    );
  }
  return value;
}

/**
 * The result of `work`, or a rejection once it has taken longer than
 * `timeoutMs`. `work` runs inside the chain, so one that throws on the spot
 * rejects too, and one that settles after the bound is ignored.
 */
/**
 * `work` bounded by `timeoutMs`. The work goes on after the bound; it gets
 * `timedOut` to ask whether its result can still be used.
 */
function withinTime<T>(
  work: (timedOut: () => boolean) => T | Promise<T>,
  timeoutMs: number,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let expired = false;
    const timer = setTimeout(() => {
      expired = true;
      reject(new Error('Play Integrity step timed out.'));
    }, timeoutMs);
    Promise.resolve().then(() => work(() => expired)).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function recordOf(value: unknown): Readonly<Record<string, unknown>> {
  return isRecord(value) ? value : {};
}

function optionalText<Key extends string>(key: Key, value: unknown): Partial<Record<Key, string>> {
  return typeof value === 'string' && value.length > 0 && value.length <= 1024
    ? { [key]: value } as Record<Key, string>
    : {};
}

function readTextList(value: unknown): readonly string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string' && item.length > 0 && item.length <= 1024)
      .slice(0, 32)
    : [];
}

function readEnumText(value: unknown): string | undefined {
  return typeof value === 'string' && enumPattern.test(value) ? value : undefined;
}

function readEnumList(value: unknown): readonly string[] {
  return Array.isArray(value)
    ? [...new Set(value.filter((item): item is string => typeof item === 'string' && enumPattern.test(item)))]
      .slice(0, 32)
    : [];
}

function readEnum<const Values extends readonly string[]>(
  value: unknown,
  values: Values,
): Values[number] | 'UNKNOWN' {
  return typeof value === 'string' && values.includes(value) ? value : 'UNKNOWN';
}

/** An int64 as Google's JSON sends it: decimal text, or a number from a lenient encoder. */
function readInt64Text(value: unknown): string | undefined {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0 ? String(value) : undefined;
  }
  if (typeof value !== 'string' || !/^(?:0|[1-9][0-9]{0,18})$/u.test(value)) {
    return undefined;
  }
  // 19 digits can still be past the largest int64; equal lengths compare as numbers.
  return value.length < 19 || value <= '9223372036854775807' ? value : undefined;
}

function readTimestampMillis(value: unknown): number | undefined {
  const text = readInt64Text(value);
  if (text === undefined) {
    return undefined;
  }
  const millis = Number(text);
  return Number.isSafeInteger(millis) && millis > 0 ? millis : undefined;
}

function isPackageName(value: unknown): value is string {
  return typeof value === 'string'
    && value.length <= 255
    && /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/u.test(value);
}

function isIntegrityToken(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= maxIntegrityTokenLength
    && integrityTokenPattern.test(value);
}

/** `Retry-After` in seconds, from a number (zero included) or an HTTP date, at most a day. */
function readRetryAfter(response: Response, now: number): number | undefined {
  const header = response.headers.get('Retry-After')?.trim() ?? '';
  return /^[0-9]{1,9}$/u.test(header)
    ? Math.min(Number(header), maxRetryAfterSeconds)
    : retryAfterOf(response, now);
}

async function readGoogleErrorStatus(
  response: Response,
  signal: AbortSignal,
): Promise<string | undefined> {
  try {
    const body = await readBoundedJson(response, maxErrorResponseBytes, signal);
    const status = recordOf(recordOf(body).error).status;
    return typeof status === 'string' && enumPattern.test(status) ? status : undefined;
  } catch {
    return undefined;
  }
}

async function sha256Hex(text: string, subtle: SubtleCrypto | undefined): Promise<string> {
  const digest = new Uint8Array(
    await (subtle ?? crypto.subtle).digest('SHA-256', new TextEncoder().encode(text)),
  );
  return [...digest].map((value) => value.toString(16).padStart(2, '0')).join('');
}

async function discardBody(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => undefined);
}

/**
 * The response body as JSON, at most `maxBytes` of it. Each read is bounded
 * by `signal`: a body that stalls after the headers arrived rejects when the
 * signal aborts, and is cancelled without waiting for the cancel to settle.
 */
async function readBoundedJson(
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
): Promise<unknown> {
  const body = response.body;
  if (body === null) {
    throw new Error('Missing Play Integrity response body.');
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const next = await untilAborted(reader.read(), signal);
      if (next.done) {
        break;
      }
      size += next.value.byteLength;
      if (size > maxBytes) {
        throw new Error('Play Integrity response exceeds maximum size.');
      }
      chunks.push(next.value);
    }
  } catch (error) {
    // Cancelling settles a read that is still pending, so the lock can go.
    void reader.cancel().catch(() => undefined);
    try {
      reader.releaseLock();
    } catch {
      // A runtime that keeps the lock while a read is pending.
    }
    throw error;
  }
  reader.releaseLock();
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown;
}

/** The promise, or a rejection as soon as the signal aborts, whichever comes first. */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    void promise.catch(() => undefined);
    return Promise.reject(new DOMException('Play Integrity request was cancelled.', 'AbortError'));
  }
  return new Promise<T>((resolve, reject) => {
    const abort = (): void => {
      void promise.catch(() => undefined);
      reject(new DOMException('Play Integrity request was cancelled.', 'AbortError'));
    };
    signal.addEventListener('abort', abort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', abort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', abort);
        reject(error);
      },
    );
  });
}
