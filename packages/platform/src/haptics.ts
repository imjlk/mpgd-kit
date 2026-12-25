/**
 * Haptic feedback port (`@mpgd/platform/haptics`).
 *
 * A game names what happened (`selection`, `impact-light`, `success`) and each
 * target plays its own closest vibration: Apps in Toss through its SDK,
 * Android and iOS through `@capacitor/haptics`, a phone's browser through the
 * Vibration API. A `PlatformHapticsProvider` (`gateway.haptics`) is that
 * mapping. Games use it through `createHaptics`, which adds the player's
 * setting and a limit on rapid calls, and does nothing where a target has no
 * provider.
 *
 * Vibration is decoration. A device without a motor, a tablet, or a player who
 * turned vibration off in the system settings plays none, and nobody is told,
 * so a game must show the same thing on screen or in sound too.
 *
 * Everything here is SDK-free and DOM-free; adapters implement the port.
 */

/**
 * What a game can play, from the lightest to the most noticeable.
 *
 * - `selection`: a value or a focus moved (a wheel, a tile under the finger).
 * - `impact-light`, `impact-medium`, `impact-heavy`: something hit something.
 * - `success`, `warning`, `error`: how an action or a stage ended.
 */
export type PlatformHapticEffect =
  | 'selection'
  | 'impact-light'
  | 'impact-medium'
  | 'impact-heavy'
  | 'success'
  | 'warning'
  | 'error';

export const platformHapticEffects: readonly PlatformHapticEffect[] = Object.freeze([
  'selection',
  'impact-light',
  'impact-medium',
  'impact-heavy',
  'success',
  'warning',
  'error',
]);

export function isPlatformHapticEffect(value: unknown): value is PlatformHapticEffect {
  return (platformHapticEffects as readonly unknown[]).includes(value);
}

/**
 * `available`: the target can be asked to vibrate. The device may still stay
 * still: it has no motor, or the player turned vibration off in the system
 * settings, and neither is reported.
 * `unsupported`: the target has no vibration, or the shell ships without it.
 */
export type PlatformHapticsState = 'available' | 'unsupported';

export interface PlatformHapticsStatus {
  /** What plays the effects, for example `apps-in-toss`; `none` when there is nothing. */
  readonly provider: string;
  readonly state: PlatformHapticsState;
}

/**
 * Haptic feedback as an adapter implements it (`PlatformGateway.haptics`).
 * Every method resolves; a provider never throws into game code. A target
 * without vibration leaves the provider out or answers `unsupported`.
 */
export interface PlatformHapticsProvider {
  getStatus(): Promise<PlatformHapticsStatus>;
  /**
   * Hand one effect to the platform. Resolves `true` when it was handed over,
   * which does not say that the device vibrated, and `false` when it was not.
   */
  play(effect: PlatformHapticEffect): Promise<boolean>;
}

const providerPattern = /^[a-z][a-z0-9-]{0,63}$/u;

/** A status an adapter or a host answered, copied, or `undefined` when it is not one. */
export function readPlatformHapticsStatus(value: unknown): PlatformHapticsStatus | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const { provider, state } = value as { readonly provider?: unknown; readonly state?: unknown };
  return typeof provider === 'string' && providerPattern.test(provider)
    && (state === 'available' || state === 'unsupported')
    ? { provider, state }
    : undefined;
}

/** The provider of a target without vibration: it plays nothing. */
export function createUnsupportedPlatformHapticsProvider(): PlatformHapticsProvider {
  return {
    async getStatus() {
      return { provider: 'none', state: 'unsupported' };
    },
    async play() {
      return false;
    },
  };
}

/**
 * The shortest time between two effects, in milliseconds. A second effect that
 * comes sooner plays only when it is a stronger one than the last: a hit that
 * also clears the stage is felt as `success`, and a hundred hits in one frame
 * are felt as one.
 */
export const hapticsMinimumIntervalMs = 50;

/** How noticeable an effect is; the three results share one rank. */
const effectRanks: Readonly<Record<PlatformHapticEffect, number>> = Object.freeze({
  selection: 0,
  'impact-light': 1,
  'impact-medium': 2,
  'impact-heavy': 3,
  success: 4,
  warning: 4,
  error: 4,
});

export interface HapticsOptions {
  /** The gateway's provider (`gateway.haptics`), which some targets do not have. */
  readonly provider: PlatformHapticsProvider | undefined;
  /**
   * The player's vibration setting, as the game stored it with its other
   * settings. On unless it is `false`.
   */
  readonly enabled?: boolean | undefined;
}

export interface Haptics {
  /** The player's vibration setting. */
  readonly enabled: boolean;
  /**
   * Turn vibration on or off for the player. The game stores the setting; an
   * effect played right after turning it on lets the player feel it.
   */
  setEnabled(enabled: boolean): void;
  /**
   * Play an effect, or do nothing: vibration is off, the target has none, or
   * an effect at least as strong played less than `hapticsMinimumIntervalMs`
   * ago. Returns at once and never throws, so it can be called from a game
   * loop as it is.
   */
  play(effect: PlatformHapticEffect): void;
  /**
   * Whether this target can vibrate, whatever the player's setting is: show a
   * vibration switch in the game's settings only when it can.
   */
  isAvailable(): Promise<boolean>;
}

/** Haptic feedback for a game: a provider, the player's setting and a limit on rapid calls. */
export function createHaptics(options: HapticsOptions): Haptics {
  const { provider } = options;
  let enabled = options.enabled !== false;
  let lastPlayedAt = Number.NEGATIVE_INFINITY;
  let lastRank = 0;
  return {
    get enabled() {
      return enabled;
    },
    setEnabled(next) {
      enabled = next;
    },
    play(effect) {
      if (!enabled || provider === undefined || !isPlatformHapticEffect(effect)) {
        return;
      }
      const now = Date.now();
      const elapsed = now - lastPlayedAt;
      const rank = effectRanks[effect];
      // A clock set back leaves a negative time, which holds nothing back.
      if (elapsed >= 0 && elapsed < hapticsMinimumIntervalMs && rank <= lastRank) {
        return;
      }
      lastPlayedAt = now;
      lastRank = rank;
      try {
        void Promise.resolve(provider.play(effect)).catch(() => {});
      } catch {
        // A provider that fails loses the effect, never the frame.
      }
    },
    async isAvailable() {
      if (provider === undefined) {
        return false;
      }
      try {
        return readPlatformHapticsStatus(await provider.getStatus())?.state === 'available';
      } catch {
        return false;
      }
    },
  };
}
