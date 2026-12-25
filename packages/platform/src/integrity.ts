/**
 * Integrity attestation port (`@mpgd/platform/integrity`).
 *
 * Some platforms can vouch for the app and the device a request comes from:
 * Google Play does on Android (the Play Integrity API). A
 * `PlatformIntegrityProvider` asks the platform for an integrity token bound
 * to one request, and the game sends that token to its server with the
 * request. The token is opaque here: only the game's server can have it
 * decoded and judged (`@mpgd/game-services/play-integrity`). Nothing on the
 * client grants, blocks, or decides anything from it.
 *
 * The port is not tied to one service. `provider` names the service that
 * issued a token (`play-integrity`), so a server picks the matching verifier
 * and another service (iOS App Attest) can be added behind the same calls.
 *
 * Everything here is SDK-free and DOM-free; adapters implement the port.
 */

/**
 * `available`: the target has an integrity service and it is configured.
 * `not-configured`: the service is installed but the game gave no
 * configuration (for Play Integrity, the Google Cloud project number).
 * `unsupported`: the target has no integrity service, or the shell ships
 * without it.
 */
export type PlatformIntegrityState = 'available' | 'not-configured' | 'unsupported';

export interface PlatformIntegrityStatus {
  /** The integrity service, for example `play-integrity`; `none` when there is none. */
  readonly provider: string;
  readonly state: PlatformIntegrityState;
}

/**
 * Why no token came back.
 *
 * - `unsupported`: there is no configured integrity service; nothing was asked.
 * - `invalid-request`: the request hash is not one the port accepts
 *   (`isPlatformIntegrityRequestHash`).
 * - `transient`: the service could not answer now (no network, throttled, a
 *   server error, a timeout); the same request may work later.
 * - `unavailable`: the service cannot answer on this device or with this
 *   configuration until something changes (no Play Store, an outdated Play
 *   Store, a wrong project number).
 */
export type PlatformIntegrityFailureReason =
  | 'unsupported'
  | 'invalid-request'
  | 'transient'
  | 'unavailable';

export const platformIntegrityFailureReasons: readonly PlatformIntegrityFailureReason[] = Object.freeze(
  ['unsupported', 'invalid-request', 'transient', 'unavailable'],
);

export interface PlatformIntegrityToken {
  readonly ok: true;
  /** The service that issued the token; the server verifies with the matching verifier. */
  readonly provider: string;
  /** Opaque to the client: send it to the game's server with the request it protects. */
  readonly token: string;
}

export interface PlatformIntegrityFailure {
  readonly ok: false;
  /** The service that was asked; `none` when there was none. */
  readonly provider: string;
  readonly reason: PlatformIntegrityFailureReason;
  /**
   * The service's own code, for diagnostics and for the server's records,
   * for example `PLAY_INTEGRITY_NETWORK_ERROR`. Never an input to game logic.
   */
  readonly code?: string;
}

export type PlatformIntegrityTokenResult = PlatformIntegrityToken | PlatformIntegrityFailure;

/**
 * Integrity attestation as games see it (`PlatformGateway.integrity`). Every
 * method resolves; a provider never throws into game code, so a game may call
 * `await gateway.integrity?.requestToken(hash)` and send whatever came back.
 * A target without an integrity service leaves the provider out or answers
 * `unsupported`.
 *
 * A token says nothing by itself. The game's server decodes it, checks that it
 * belongs to this request (the request hash) and that it is fresh, and only
 * then reads the verdict. A missing token is not proof of tampering: old
 * devices, sideloaded builds, and outages all produce none.
 */
export interface PlatformIntegrityProvider {
  getStatus(): Promise<PlatformIntegrityStatus>;
  /**
   * Warm up the service ahead of the first token request, where the service
   * has such a step (Play Integrity prepares a token provider over the
   * network, a few seconds). Resolves `true` when the service is ready, and
   * `false` when it is not or there is nothing to warm up. Optional to call:
   * `requestToken` prepares on demand. A warm-up may count against a service
   * quota, so call it before a protected action, not on every launch.
   */
  prepare(): Promise<boolean>;
  /**
   * Ask for an integrity token bound to `requestHash`: a digest of a
   * server-issued nonce or of the request the token protects
   * (`createPlatformIntegrityRequestHash`), never plain player data. The
   * service and the platform owner both see the hash.
   */
  requestToken(requestHash: string): Promise<PlatformIntegrityTokenResult>;
}

/** Shortest and longest request hash the port accepts, in characters. */
export const platformIntegrityRequestHashMinLength = 16;
export const platformIntegrityRequestHashMaxLength = 128;
/** The longest token `readPlatformIntegrityTokenResult` keeps, in characters. */
export const platformIntegrityTokenMaxLength = 32_768;

const requestHashPattern = /^[A-Za-z0-9+/_=-]+$/u;
const providerPattern = /^[a-z][a-z0-9-]{0,63}$/u;
const codePattern = /^[A-Z][A-Z0-9_]{0,63}$/u;
/** Tokens are base64 or JWT-like text: no whitespace and no control characters. */
const tokenPattern = /^[\x21-\x7e]+$/u;

/**
 * Whether `value` has the shape of a request hash the port accepts: 16 to 128
 * characters of hex, base64, or base64url, which is what a digest looks like.
 *
 * It checks the shape, not the content. What is plainly not a digest (an
 * e-mail address, a JSON body, an id with punctuation) is refused, but a plain
 * alphanumeric id of that length passes and would reach the platform as
 * written: hash the nonce or the request first
 * (`createPlatformIntegrityRequestHash`).
 */
export function isPlatformIntegrityRequestHash(value: unknown): value is string {
  return typeof value === 'string'
    && value.length >= platformIntegrityRequestHashMinLength
    && value.length <= platformIntegrityRequestHashMaxLength
    && requestHashPattern.test(value);
}

/**
 * The request hash of `parts`: SHA-256 over the parts, each prefixed with its
 * UTF-8 byte length so that no two different lists share a serialization,
 * as unpadded base64url (43 characters). The game and its server call it with
 * the same parts, and the server compares the result with the hash in the
 * decoded token.
 *
 * Two ways to bind a request:
 *
 * - a nonce the server issued for this action:
 *   `createPlatformIntegrityRequestHash(['claim-reward', nonce])`; the server
 *   accepts each nonce once, which also stops a replayed token;
 * - the request itself:
 *   `createPlatformIntegrityRequestHash(['submit-score', playerId, body])`
 *   with `body` the exact text sent; the server then needs its own replay
 *   check (see docs/PLAY_INTEGRITY.md).
 *
 * Needs Web Crypto (`crypto.subtle`), which browsers, WebViews, Node, and
 * Cloudflare Workers provide. Rejects without it, with an empty list, and with
 * a part that is missing, not a string, or not well-formed Unicode: an
 * unpaired surrogate is encoded as U+FFFD, so two different parts would share
 * a hash. A server that hashes text a client sent treats that rejection as a
 * request it cannot bind.
 */
export async function createPlatformIntegrityRequestHash(
  parts: readonly string[],
): Promise<string> {
  if (!Array.isArray(parts) || parts.length === 0) {
    throw new TypeError('An integrity request hash needs at least one string part.');
  }
  // The iterator also visits the holes of a sparse array, as `undefined`.
  for (const part of parts as readonly unknown[]) {
    if (typeof part !== 'string') {
      throw new TypeError('Every part of an integrity request hash must be a string.');
    }
    if (!isWellFormedText(part)) {
      throw new TypeError('Every part of an integrity request hash must be well-formed Unicode.');
    }
  }
  const { subtle, encoder } = readWebCrypto();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (const part of parts) {
    const bytes = encoder.encode(part);
    const prefix = encoder.encode(`${bytes.byteLength}:`);
    chunks.push(prefix, bytes);
    size += prefix.byteLength + bytes.byteLength;
  }
  const input = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    input.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return toBase64Url(new Uint8Array(await subtle.digest('SHA-256', input)));
}

/** Whether `text` has no unpaired surrogate, as `String.prototype.isWellFormed` answers. */
function isWellFormedText(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = text.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) {
        return false;
      }
      index += 1;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      return false;
    }
  }
  return true;
}

const unsupportedStatus: PlatformIntegrityStatus = Object.freeze({
  provider: 'none',
  state: 'unsupported',
});
const unsupportedFailure: PlatformIntegrityFailure = Object.freeze({
  ok: false,
  provider: 'none',
  reason: 'unsupported',
});

/** A provider for targets without an integrity service: no token, ever. */
export function createUnsupportedPlatformIntegrityProvider(): PlatformIntegrityProvider {
  return {
    async getStatus() {
      return unsupportedStatus;
    },
    async prepare() {
      return false;
    },
    async requestToken() {
      return unsupportedFailure;
    },
  };
}

/**
 * A token result read from an untrusted value (what a game client sent to its
 * server, or a host bridge answered), or `undefined` when it is not one. A
 * token is kept only as printable text of at most 32,768 characters, a
 * provider only as a lowercase name, a failure code only as an upper-case
 * identifier. The result is a fresh frozen copy.
 */
export function readPlatformIntegrityTokenResult(
  value: unknown,
): PlatformIntegrityTokenResult | undefined {
  try {
    if (!isPlainRecord(value)) {
      return undefined;
    }
    const { ok, provider, token, reason, code } = value;
    if (typeof provider !== 'string' || !providerPattern.test(provider)) {
      return undefined;
    }
    if (ok === true) {
      return typeof token === 'string' && token.length <= platformIntegrityTokenMaxLength
        && tokenPattern.test(token) && provider !== 'none'
        ? Object.freeze({ ok, provider, token })
        : undefined;
    }
    if (ok !== false || !isFailureReason(reason)) {
      return undefined;
    }
    return Object.freeze({
      ok,
      provider,
      reason,
      ...(typeof code === 'string' && codePattern.test(code) ? { code } : {}),
    });
  } catch {
    // A throwing getter or proxy is no result.
    return undefined;
  }
}

function isFailureReason(value: unknown): value is PlatformIntegrityFailureReason {
  return typeof value === 'string' &&
    (platformIntegrityFailureReasons as readonly string[]).includes(value);
}

function isPlainRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

const base64UrlAlphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function toBase64Url(bytes: Uint8Array): string {
  let text = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index] ?? 0;
    const second = bytes[index + 1];
    const third = bytes[index + 2];
    const triple = (first << 16) | ((second ?? 0) << 8) | (third ?? 0);
    text +=
      base64UrlAlphabet.charAt((triple >> 18) & 63) + base64UrlAlphabet.charAt((triple >> 12) & 63);
    if (second !== undefined) {
      text += base64UrlAlphabet.charAt((triple >> 6) & 63);
    }
    if (third !== undefined) {
      text += base64UrlAlphabet.charAt(triple & 63);
    }
  }
  return text;
}

// Resolved through globalThis so this module compiles without the DOM lib;
// Node, browsers, WebViews, and Workers all expose both globals.
interface WebCryptoSubtle {
  digest(algorithm: 'SHA-256', data: Uint8Array): Promise<ArrayBuffer>;
}

interface Utf8Encoder {
  encode(input: string): Uint8Array;
}

function readWebCrypto(): { readonly subtle: WebCryptoSubtle; readonly encoder: Utf8Encoder } {
  const globals = globalThis as {
    readonly crypto?: { readonly subtle?: WebCryptoSubtle };
    readonly TextEncoder?: new () => Utf8Encoder;
  };
  const subtle = globals.crypto?.subtle;
  if (subtle === undefined || globals.TextEncoder === undefined) {
    throw new Error('Web Crypto is required to hash an integrity request.');
  }
  return { subtle, encoder: new globals.TextEncoder() };
}
