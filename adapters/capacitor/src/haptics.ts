import { Capacitor, registerPlugin } from '@capacitor/core';
import {
  createUnsupportedPlatformHapticsProvider,
  isPlatformHapticEffect,
  type PlatformHapticEffect,
  type PlatformHapticsProvider,
  type PlatformHapticsStatus,
} from '@mpgd/platform/haptics';

// Haptic feedback through the official plugin `@capacitor/haptics`, installed
// into the shell by `mpgd target init capacitor --providers haptics`. The game
// bundle never imports the npm package: the provider reaches the native plugin
// by its registered name, so a game whose shell lacks the plugin builds
// unchanged and gets an unsupported provider.

/** The name `@capacitor/haptics` registers with Capacitor. */
export const capacitorHapticsPluginName = 'Haptics';
/** `PlatformHapticsStatus.provider` on Android and iOS. */
export const capacitorHapticsProvider = 'capacitor-haptics';

/**
 * The calls the provider makes on `@capacitor/haptics`; the adapter's tests
 * check them against the plugin's own declarations.
 */
export interface CapacitorHapticsPlugin {
  impact(options: { readonly style: 'LIGHT' | 'MEDIUM' | 'HEAVY' }): Promise<void>;
  notification(options: { readonly type: 'SUCCESS' | 'WARNING' | 'ERROR' }): Promise<void>;
  selectionStart(): Promise<void>;
  selectionChanged(): Promise<void>;
}

export interface CapacitorHapticsOptions {
  /** Defaults to `Capacitor.isPluginAvailable`. */
  readonly isPluginAvailable?: (name: string) => boolean;
  /** Defaults to the plugin registered under `capacitorHapticsPluginName`. */
  readonly plugin?: CapacitorHapticsPlugin;
}

let registeredPlugin: CapacitorHapticsPlugin | undefined;

/**
 * The plugin by its registered name. Registered once: Capacitor answers a
 * second registration with the same object, but warns about it.
 */
function hapticsPlugin(): CapacitorHapticsPlugin {
  registeredPlugin ??= registerPlugin<CapacitorHapticsPlugin>(capacitorHapticsPluginName);
  return registeredPlugin;
}

/**
 * Whether the app runs on an iPad, which has no vibration motor; the plugin
 * plays nothing there and does not say so. The WebView names an iPad `iPad`,
 * or a Macintosh with a touch screen while it asks for desktop pages.
 */
function isIpad(): boolean {
  const { userAgent = '', maxTouchPoints = 0 } = (
    globalThis as { readonly navigator?: { readonly userAgent?: string; readonly maxTouchPoints?: number } }
  ).navigator ?? {};
  return /\biPad\b/u.test(userAgent) || (/\bMacintosh\b/u.test(userAgent) && maxTouchPoints > 1);
}

/**
 * A `PlatformHapticsProvider` backed by `@capacitor/haptics`. In a shell
 * without the plugin, and on an iPad, it is the unsupported provider. A failed
 * call is an answer, never a throw.
 */
export function createCapacitorHapticsProvider(input: {
  readonly target: 'android' | 'ios';
  readonly options?: CapacitorHapticsOptions;
}): PlatformHapticsProvider {
  const options = input.options ?? {};
  const isPluginAvailable = options.isPluginAvailable
    ?? ((name: string) => Capacitor.isPluginAvailable(name));
  let available = false;
  try {
    available =
      isPluginAvailable(capacitorHapticsPluginName) && !(input.target === 'ios' &&
      isIpad());
  } catch {
    // A runtime that cannot say is one without the plugin.
  }
  if (!available) {
    return createUnsupportedPlatformHapticsProvider();
  }
  const plugin = options.plugin ?? hapticsPlugin();
  const effects: Readonly<Record<PlatformHapticEffect, () => Promise<unknown>>> = {
    // On Android the plugin's selection is a 100 ms buzz, longer than its light
    // impact (50 ms), so the light impact stands in for it. On iOS a selection
    // is felt only after `selectionStart`; the bridge keeps the two in order.
    selection: input.target === 'android'
      ? () => plugin.impact({ style: 'LIGHT' })
      : () => Promise.all([plugin.selectionStart(), plugin.selectionChanged()]),
    'impact-light': () => plugin.impact({ style: 'LIGHT' }),
    'impact-medium': () => plugin.impact({ style: 'MEDIUM' }),
    'impact-heavy': () => plugin.impact({ style: 'HEAVY' }),
    success: () => plugin.notification({ type: 'SUCCESS' }),
    warning: () => plugin.notification({ type: 'WARNING' }),
    error: () => plugin.notification({ type: 'ERROR' }),
  };
  const status: PlatformHapticsStatus = { provider: capacitorHapticsProvider, state: 'available' };
  return {
    async getStatus() {
      return status;
    },
    async play(effect) {
      if (!isPlatformHapticEffect(effect)) {
        return false;
      }
      try {
        await effects[effect]();
        return true;
      } catch {
        return false;
      }
    },
  };
}
