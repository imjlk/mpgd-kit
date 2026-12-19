export interface PlayIntegrityPrepareOptions {
  /**
   * The number of the Google Cloud project linked to the app in Play Console
   * (App integrity), as a string of decimal digits. It is not a secret.
   */
  readonly cloudProjectNumber: string;
  /**
   * Replace a token provider that is already there. Without it, `prepare`
   * answers at once when the provider for this project is ready. Each new
   * provider counts against the app's daily Play Integrity quota.
   */
  readonly refresh?: boolean;
}

export interface PlayIntegrityTokenRequest {
  /**
   * Binds the token to one request: a digest of a server-issued nonce or of
   * the request the token protects, never plain player data. 1 to 500 bytes.
   */
  readonly requestHash: string;
}

export interface PlayIntegrityTokenResponse {
  /** The encrypted integrity token. Only Google's servers can decode it. */
  readonly token: string;
}

/**
 * Play Integrity Standard API requests (Android only). Every rejection
 * carries one of `playIntegrityErrorCodes` as `code` and `data.retryable`;
 * `readPlayIntegrityError` reads both.
 */
export interface CapacitorPlayIntegrityPlugin {
  /**
   * Warms up the token provider (`StandardIntegrityManager.prepareIntegrityToken`),
   * a network call that takes a few seconds. Call it ahead of the first
   * token request, not on every launch: preparations count against the daily
   * quota.
   */
  prepare(options: PlayIntegrityPrepareOptions): Promise<void>;
  /**
   * Requests an integrity token (`StandardIntegrityTokenProvider.request`).
   * Needs one earlier `prepare` call for the project number. A provider that
   * is missing is prepared first, and one that Play reports as expired is
   * prepared again once. Rejects with `PLAY_INTEGRITY_TIMEOUT` after one
   * minute.
   */
  requestToken(options: PlayIntegrityTokenRequest): Promise<PlayIntegrityTokenResponse>;
}
