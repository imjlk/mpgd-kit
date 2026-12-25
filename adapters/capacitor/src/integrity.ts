import { Capacitor, registerPlugin } from '@capacitor/core';
import {
  createUnsupportedPlatformIntegrityProvider,
  isPlatformIntegrityRequestHash,
  readPlatformIntegrityTokenResult,
  type PlatformIntegrityFailure,
  type PlatformIntegrityFailureReason,
  type PlatformIntegrityProvider,
  type PlatformIntegrityStatus,
} from '@mpgd/platform/integrity';

// Google Play Integrity (Standard API requests) through the kit's native
// plugin `@mpgd/capacitor-play-integrity`, installed into the shell by
// `mpgd target init capacitor --providers play-integrity`. The game bundle
// never imports the npm package: the provider reaches the native plugin by
// its registered name, so a game whose shell lacks the plugin builds
// unchanged and gets an unsupported provider.

/** The name the native plugin registers with Capacitor. */
export const capacitorPlayIntegrityPluginName = 'CapacitorPlayIntegrity';
/** `PlatformIntegrityStatus.provider` and the token's `provider` on Android. */
export const capacitorIntegrityProvider = 'play-integrity';

/**
 * The calls the provider makes on `@mpgd/capacitor-play-integrity`
 * (`CapacitorPlayIntegrityPlugin`); the adapter's tests check that the
 * plugin's own declarations satisfy it. A rejection carries the plugin's
 * `PLAY_INTEGRITY_*` code as `code` and `data.retryable`.
 */
export interface CapacitorPlayIntegrityPlugin {
  prepare(options: { readonly cloudProjectNumber: string }): Promise<void>;
  requestToken(options: {
    readonly requestHash: string;
    readonly cloudProjectNumber?: string;
  }): Promise<{ readonly token: string }>;
}

export interface CapacitorIntegrityOptions {
  /** A provider to use instead of the Play Integrity one. */
  readonly provider?: PlatformIntegrityProvider;
  /**
   * The number of the Google Cloud project linked to the app in Play Console
   * (App integrity), as decimal digits. It is not a secret: it identifies the
   * project whose Play Integrity API decodes the tokens. Without it the
   * provider reports `not-configured` and asks Play for nothing.
   */
  readonly cloudProjectNumber?: string | number;
  /** Defaults to `Capacitor.isPluginAvailable`. */
  readonly isPluginAvailable?: (name: string) => boolean;
  /** Defaults to the plugin registered under `capacitorPlayIntegrityPluginName`. */
  readonly plugin?: CapacitorPlayIntegrityPlugin;
}

let registeredPlugin: CapacitorPlayIntegrityPlugin | undefined;

/**
 * The plugin by its registered name. Registered once: Capacitor answers a
 * second registration with the same object, but warns about it.
 */
function playIntegrityPlugin(): CapacitorPlayIntegrityPlugin {
  registeredPlugin ??=
    registerPlugin<CapacitorPlayIntegrityPlugin>(capacitorPlayIntegrityPluginName);
  return registeredPlugin;
}

const pluginCodePattern = /^PLAY_INTEGRITY_[A-Z0-9_]{1,48}$/u;
/** The plugin codes of a request Play would refuse however often it is sent. */
const invalidRequestCodes: readonly string[] = [
  'PLAY_INTEGRITY_INVALID_ARGUMENT',
  'PLAY_INTEGRITY_REQUEST_HASH_TOO_LONG',
];

/**
 * The cloud project number as the native plugin takes it, or `undefined` when
 * the value is not one: 1 to 19 decimal digits without a leading zero, within
 * a signed 64-bit integer. A number must be a safe integer.
 */
export function readCloudProjectNumber(value: unknown): string | undefined {
  const text = typeof value === 'number'
    ? Number.isSafeInteger(value)
      ? String(value)
      : ''
    : typeof value === 'string'
      ? value
      : '';
  return /^[1-9][0-9]{0,18}$/u.test(text) && BigInt(text) <= 9_223_372_036_854_775_807n
    ? text
    : undefined;
}

/**
 * What a rejected plugin call becomes: the plugin's code when it is one, and
 * `transient` only when the plugin says trying again later can help. A
 * rejection without a plugin code (a shell whose native build has no such
 * method) is `unavailable`.
 */
function failureOf(error: unknown): PlatformIntegrityFailure {
  let code: string | undefined;
  let retryable = false;
  try {
    if (typeof error === 'object' && error !== null) {
      const { code: rawCode, data } = error as { readonly code?: unknown; readonly data?: unknown };
      code = typeof rawCode === 'string' && pluginCodePattern.test(rawCode) ? rawCode : undefined;
      retryable = code !== undefined && typeof data === 'object' && data !== null
        && (data as { readonly retryable?: unknown }).retryable === true;
    }
  } catch {
    // A throwing getter is an unknown failure.
  }
  const reason: PlatformIntegrityFailureReason = code !== undefined && invalidRequestCodes.includes(code)
    ? 'invalid-request'
    : retryable
      ? 'transient'
      : 'unavailable';
  return {
    ok: false,
    provider: capacitorIntegrityProvider,
    reason,
    ...(code === undefined ? {} : { code }),
  };
}

/**
 * A `PlatformIntegrityProvider` backed by Google Play Integrity.
 *
 * - On iOS, and in an Android shell without `@mpgd/capacitor-play-integrity`,
 *   it is the unsupported provider: there is no integrity service to ask.
 * - With the plugin but no valid `cloudProjectNumber` it reports
 *   `not-configured` and asks Play for nothing.
 * - Otherwise it is `available`: `prepare` warms up Play's token provider and
 *   `requestToken` returns Play's encrypted token for the game's server
 *   (`@mpgd/game-services/play-integrity`).
 *
 * Nothing is asked of Play until the game calls `prepare` or `requestToken`:
 * each new token provider counts against the app's daily Play Integrity
 * quota, so a launch that needs no token costs none. A failure is an answer,
 * never a throw, and is not remembered: the next call asks again.
 */
export function createCapacitorIntegrityProvider(input: {
  readonly target: 'android' | 'ios';
  readonly options?: CapacitorIntegrityOptions;
}): PlatformIntegrityProvider {
  const options = input.options ?? {};
  if (options.provider !== undefined) {
    return options.provider;
  }
  const isPluginAvailable = options.isPluginAvailable
    ?? ((name: string) => Capacitor.isPluginAvailable(name));
  let pluginAvailable = false;
  try {
    pluginAvailable =
      input.target === 'android' && isPluginAvailable(capacitorPlayIntegrityPluginName);
  } catch {
    // A runtime that cannot say is one without the plugin.
  }
  if (!pluginAvailable) {
    return createUnsupportedPlatformIntegrityProvider();
  }
  const cloudProjectNumber = readCloudProjectNumber(options.cloudProjectNumber);
  if (cloudProjectNumber === undefined) {
    const status: PlatformIntegrityStatus = {
      provider: capacitorIntegrityProvider,
      state: 'not-configured',
    };
    const failure: PlatformIntegrityFailure = {
      ok: false,
      provider: capacitorIntegrityProvider,
      reason: 'unsupported',
    };
    return {
      async getStatus() {
        return status;
      },
      async prepare() {
        return false;
      },
      async requestToken() {
        return failure;
      },
    };
  }
  const plugin = options.plugin ?? playIntegrityPlugin();
  const status: PlatformIntegrityStatus = {
    provider: capacitorIntegrityProvider,
    state: 'available',
  };
  // `prepared` says this provider has warmed the native plugin up for its
  // project, so a token request need not wait for a preparation first. It is
  // a hint only: the plugin is shared, and every token request names the
  // project, so the plugin itself replaces a provider that someone else
  // prepared for another project in between. One native preparation at a
  // time; a failure is not kept, so the next call tries again.
  let prepared = false;
  let preparing: Promise<PlatformIntegrityFailure | undefined> | undefined;
  const prepareNow = (): Promise<PlatformIntegrityFailure | undefined> => {
    if (preparing !== undefined) {
      return preparing;
    }
    const attempt = (async () => {
      try {
        await plugin.prepare({ cloudProjectNumber });
        prepared = true;
        return undefined;
      } catch (error) {
        prepared = false;
        return failureOf(error);
      }
    })();
    preparing = attempt;
    // Cleared once the attempt has settled, not inside it: a plugin that
    // throws before it returns a promise settles the attempt before
    // `preparing` is assigned, and the failure would be kept for good.
    void attempt.then(() => {
      if (preparing === attempt) {
        preparing = undefined;
      }
    });
    return attempt;
  };
  const ensurePrepared = (): Promise<PlatformIntegrityFailure | undefined> =>
    prepared ? Promise.resolve(undefined) : prepareNow();

  return {
    async getStatus() {
      return status;
    },
    async prepare() {
      // Always asked of the plugin, which answers at once while its provider
      // is ready. After an expired provider could not be replaced there is
      // none, and `true` has to mean a request can be served.
      return (await prepareNow()) === undefined;
    },
    async requestToken(requestHash) {
      if (!isPlatformIntegrityRequestHash(requestHash)) {
        return { ok: false, provider: capacitorIntegrityProvider, reason: 'invalid-request' };
      }
      const notPrepared = await ensurePrepared();
      if (notPrepared !== undefined) {
        return notPrepared;
      }
      try {
        const answer: unknown = await plugin.requestToken({ requestHash, cloudProjectNumber });
        const token = typeof answer === 'object' && answer !== null
          ? (answer as { readonly token?: unknown }).token
          : undefined;
        // The same rule the server applies to what the game sends it: a token
        // it would discard (empty, or with white space) is no success here.
        const result = readPlatformIntegrityTokenResult({
          ok: true,
          provider: capacitorIntegrityProvider,
          token,
        });
        if (result === undefined) {
          // A native build that answers without a usable token cannot serve requests.
          return { ok: false, provider: capacitorIntegrityProvider, reason: 'unavailable' };
        }
        return result;
      } catch (error) {
        const failure = failureOf(error);
        if (failure.code === 'PLAY_INTEGRITY_NOT_PREPARED') {
          // The native side lost the project number (a new plugin instance
          // under a WebView that kept its state): give it again next time.
          prepared = false;
          return { ...failure, reason: 'transient' };
        }
        return failure;
      }
    },
  };
}
