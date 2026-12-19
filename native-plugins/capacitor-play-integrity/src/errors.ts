/**
 * The codes a `CapacitorPlayIntegrity` call rejects with. The first group is
 * the plugin's own; the second is one code per `StandardIntegrityErrorCode` of
 * Play Integrity 1.7.0 (the native `PlayIntegrityPolicy` maps them, and the
 * tests check both lists agree).
 */
export const playIntegrityErrorCodes = [
  /** The cloud project number or the request hash is not one Play accepts. */
  'PLAY_INTEGRITY_INVALID_ARGUMENT',
  /** `requestToken` before any `prepare` gave the project number. */
  'PLAY_INTEGRITY_NOT_PREPARED',
  /** No native implementation (iOS, web, a shell without the plugin), or it could not start. */
  'PLAY_INTEGRITY_UNAVAILABLE',
  /** Play did not answer within one minute. */
  'PLAY_INTEGRITY_TIMEOUT',
  /** The app closed, or another `prepare` changed the project, before Play answered. */
  'PLAY_INTEGRITY_INTERRUPTED',
  /** A failure without a known error code. */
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
  /** The token provider expired and a new one could not serve the request either. */
  'PLAY_INTEGRITY_TOKEN_PROVIDER_INVALID',
  'PLAY_INTEGRITY_INTERNAL_ERROR',
] as const;

export type PlayIntegrityErrorCode = (typeof playIntegrityErrorCodes)[number];

/**
 * The codes worth trying again later, with a backoff (the Play Integrity
 * guide suggests 5, 10, then 20 seconds, and giving up after three tries).
 * The others need the player or the developer to change something first.
 */
export const playIntegrityRetryableErrorCodes: readonly PlayIntegrityErrorCode[] = [
  'PLAY_INTEGRITY_TIMEOUT',
  'PLAY_INTEGRITY_INTERRUPTED',
  'PLAY_INTEGRITY_NETWORK_ERROR',
  'PLAY_INTEGRITY_TOO_MANY_REQUESTS',
  'PLAY_INTEGRITY_GOOGLE_SERVER_UNAVAILABLE',
  'PLAY_INTEGRITY_CLIENT_TRANSIENT_ERROR',
  'PLAY_INTEGRITY_TOKEN_PROVIDER_INVALID',
  'PLAY_INTEGRITY_INTERNAL_ERROR',
];

/** Play refuses a longer request hash. */
export const playIntegrityRequestHashMaxBytes = 500;

export interface PlayIntegrityPluginError {
  readonly code: PlayIntegrityErrorCode;
  readonly retryable: boolean;
}

/** Capacitor's own codes for a plugin or a method the platform does not implement. */
const unimplementedCodes: readonly string[] = ['UNIMPLEMENTED', 'UNAVAILABLE'];

function isPlayIntegrityErrorCode(value: unknown): value is PlayIntegrityErrorCode {
  return typeof value === 'string' && (playIntegrityErrorCodes as readonly string[]).includes(value);
}

/**
 * The code and retry answer of a rejected `CapacitorPlayIntegrity` call.
 * Capacitor's `UNIMPLEMENTED` (iOS, web, a shell without the plugin) reads as
 * `PLAY_INTEGRITY_UNAVAILABLE`; anything else that is not a plugin code reads
 * as `PLAY_INTEGRITY_UNKNOWN_ERROR`. Never throws.
 */
export function readPlayIntegrityError(error: unknown): PlayIntegrityPluginError {
  let code: unknown;
  try {
    code = typeof error === 'object' && error !== null
      ? (error as { readonly code?: unknown }).code
      : undefined;
  } catch {
    code = undefined;
  }
  if (isPlayIntegrityErrorCode(code)) {
    return { code, retryable: playIntegrityRetryableErrorCodes.includes(code) };
  }
  return {
    code: typeof code === 'string' && unimplementedCodes.includes(code)
      ? 'PLAY_INTEGRITY_UNAVAILABLE'
      : 'PLAY_INTEGRITY_UNKNOWN_ERROR',
    retryable: false,
  };
}

/** Whether `value` is a cloud project number the plugin takes: 1 to 19 digits, no leading zero. */
export function isPlayIntegrityCloudProjectNumber(value: unknown): value is string {
  return typeof value === 'string'
    && /^[1-9][0-9]{0,18}$/u.test(value)
    && BigInt(value) <= 9_223_372_036_854_775_807n;
}

/** Whether `value` is a request hash Play accepts: not empty, at most 500 bytes of UTF-8. */
export function isPlayIntegrityRequestHash(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0
    && new TextEncoder().encode(value).byteLength <= playIntegrityRequestHashMaxBytes;
}
