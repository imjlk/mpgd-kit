import {
  isPlatformHapticEffect,
  type PlatformHapticEffect,
  type PlatformHapticsProvider,
} from '@mpgd/platform/haptics';

/** `PlatformHapticsStatus.provider` in a browser. */
export const browserHapticsProviderId = 'web-vibration';

/** `navigator.vibrate` patterns: milliseconds of vibration and of rest, in turn. */
const vibrationPatterns: Readonly<Record<PlatformHapticEffect, readonly number[]>> = Object.freeze({
  selection: [10],
  'impact-light': [20],
  'impact-medium': [40],
  'impact-heavy': [60],
  success: [35, 65, 20],
  warning: [30, 40, 30, 50, 60],
  error: [30, 45, 50],
});

/**
 * Whether this browser can make the device vibrate. Safari has no Vibration
 * API. Desktop browsers have it and answer as if a computer had vibrated, so a
 * device whose main pointer is not a finger counts as one that cannot.
 */
export function canBrowserVibrate(): boolean {
  try {
    return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function'
      && (typeof matchMedia !== 'function' || matchMedia('(pointer: coarse)').matches);
  } catch {
    return false;
  }
}

/** A `PlatformHapticsProvider` on the Vibration API. */
export function createBrowserHapticsProvider(): PlatformHapticsProvider {
  return {
    async getStatus() {
      return canBrowserVibrate()
        ? { provider: browserHapticsProviderId, state: 'available' }
        : { provider: 'none', state: 'unsupported' };
    },
    async play(effect) {
      if (!isPlatformHapticEffect(effect) || !canBrowserVibrate()) {
        return false;
      }
      try {
        // Before the first touch the browser refuses the call and logs an error for it.
        const { userActivation } = navigator as { readonly userActivation?: UserActivation };
        return userActivation?.hasBeenActive !== false
          && navigator.vibrate([...vibrationPatterns[effect]]);
      } catch {
        return false;
      }
    },
  };
}
