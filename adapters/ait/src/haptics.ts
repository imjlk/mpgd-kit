import type { BridgeHapticsMethod } from '@mpgd/bridge';
import {
  createUnsupportedPlatformHapticsProvider,
  isPlatformHapticEffect,
  readPlatformHapticsStatus,
  type PlatformHapticEffect,
  type PlatformHapticsProvider,
  type PlatformHapticsStatus,
} from '@mpgd/platform/haptics';

/**
 * Apps in Toss haptic feedback. The game's gateway names an effect over the
 * host bridge (`haptics.play`); the wrapper's host bridge checks it again and
 * calls `Device.triggerHaptic` from `@apps-in-toss/web-framework`, so the game
 * bundle never imports the SDK. This module imports no SDK either: the host
 * passes the SDK in.
 */
export const aitHapticsProviderId = 'apps-in-toss';

/** The Toss haptic each effect plays. Toss publishes the names, not how each one feels. */
export const aitHapticTypes = Object.freeze({
  selection: 'tickWeak',
  'impact-light': 'tap',
  'impact-medium': 'tickMedium',
  'impact-heavy': 'basicMedium',
  success: 'success',
  warning: 'wiggle',
  error: 'error',
} as const satisfies Readonly<Record<PlatformHapticEffect, string>>);

export type AitHapticType = (typeof aitHapticTypes)[PlatformHapticEffect];

/** The part of the SDK's `Device` the host calls. */
export interface AitHapticsSdk {
  readonly triggerHaptic: (options: { type: AitHapticType }) => Promise<void>;
}

export interface AitHapticsHost {
  getStatus(): PlatformHapticsStatus;
  /** Checks an untrusted `{ effect }` and calls the SDK. Never throws. */
  play(payload: unknown): boolean;
}

/**
 * Host side. An effect is handed to the SDK without waiting for it, and an SDK
 * failure, thrown or rejected, only loses the effect. The SDK has no support
 * check for this call, and Toss plays nothing while the player has vibration
 * off in the Toss app's settings.
 */
export function createAitHapticsHost(sdk: AitHapticsSdk): AitHapticsHost {
  return {
    getStatus() {
      return { provider: aitHapticsProviderId, state: 'available' };
    },
    play(payload) {
      const effect = typeof payload === 'object' && payload !== null
        ? (payload as { readonly effect?: unknown }).effect
        : undefined;
      if (!isPlatformHapticEffect(effect)) {
        return false;
      }
      try {
        void Promise.resolve(sdk.triggerHaptic({ type: aitHapticTypes[effect] })).catch(() => {});
        return true;
      } catch {
        return false;
      }
    },
  };
}

/**
 * Game side: the gateway's `haptics`. A host bridge published before haptic
 * feedback answers `UNSUPPORTED_METHOD` (or rejects the method name), which
 * reads as `unsupported`; every failure resolves, never throws.
 */
export function createAitBridgeHapticsProvider(
  request: (method: BridgeHapticsMethod, payload: unknown) => Promise<unknown>,
): PlatformHapticsProvider {
  const unsupported = createUnsupportedPlatformHapticsProvider();
  return {
    async getStatus() {
      try {
        return readPlatformHapticsStatus(await request('haptics.getStatus', {}))
          ?? await unsupported.getStatus();
      } catch {
        return await unsupported.getStatus();
      }
    },
    async play(effect) {
      if (!isPlatformHapticEffect(effect)) {
        return false;
      }
      try {
        const data = await request('haptics.play', { effect });
        return typeof data === 'object' && data !== null
          && (data as { readonly played?: unknown }).played === true;
      } catch {
        return false;
      }
    },
  };
}
