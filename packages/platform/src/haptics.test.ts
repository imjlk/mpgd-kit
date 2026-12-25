import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createHaptics,
  createUnsupportedPlatformHapticsProvider,
  hapticsMinimumIntervalMs,
  isPlatformHapticEffect,
  platformHapticEffects,
  readPlatformHapticsStatus,
  type PlatformHapticEffect,
  type PlatformHapticsProvider,
} from './haptics.js';

function createProvider(overrides: Partial<PlatformHapticsProvider> = {}) {
  return {
    getStatus: vi.fn<PlatformHapticsProvider['getStatus']>(
      overrides.getStatus ?? (async () => ({ provider: 'test', state: 'available' })),
    ),
    play: vi.fn<PlatformHapticsProvider['play']>(overrides.play ?? (async () => true)),
  };
}

const playedBy = (provider: ReturnType<typeof createProvider>): readonly PlatformHapticEffect[] =>
  provider.play.mock.calls.map(([effect]) => effect);

describe('platform haptics port', () => {
  it('names seven effects', () => {
    expect(platformHapticEffects).toEqual([
      'selection',
      'impact-light',
      'impact-medium',
      'impact-heavy',
      'success',
      'warning',
      'error',
    ]);
    expect(platformHapticEffects.every(isPlatformHapticEffect)).toBe(true);
    for (const other of ['buzz', 'IMPACT-LIGHT', '', undefined, null, 3, ['success']]) {
      expect(isPlatformHapticEffect(other)).toBe(false);
    }
  });

  it('copies a status and refuses what is not one', () => {
    const answer = { provider: 'apps-in-toss', state: 'available', extra: 1 };
    const status = readPlatformHapticsStatus(answer);
    expect(status).toEqual({ provider: 'apps-in-toss', state: 'available' });
    expect(status).not.toBe(answer);
    for (const other of [
      undefined,
      null,
      'available',
      {},
      { provider: 'apps-in-toss' },
      { provider: 'apps-in-toss', state: 'ready' },
      { provider: 'Apps in Toss', state: 'available' },
      { provider: 7, state: 'available' },
    ]) {
      expect(readPlatformHapticsStatus(other)).toBeUndefined();
    }
  });

  it('has a provider for targets without vibration', async () => {
    const provider = createUnsupportedPlatformHapticsProvider();
    await expect(provider.getStatus()).resolves.toEqual({ provider: 'none', state: 'unsupported' });
    await expect(provider.play('success')).resolves.toBe(false);
  });
});

describe('createHaptics', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000 });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('hands effects to the provider', () => {
    const provider = createProvider();
    const haptics = createHaptics({ provider });
    for (const effect of platformHapticEffects) {
      haptics.play(effect);
      vi.advanceTimersByTime(hapticsMinimumIntervalMs);
    }
    expect(playedBy(provider)).toEqual(platformHapticEffects);
  });

  it('follows the player’s setting and changes it at once', () => {
    const provider = createProvider();
    const off = createHaptics({ provider, enabled: false });
    expect(off.enabled).toBe(false);
    off.play('success');
    expect(provider.play).not.toHaveBeenCalled();
    off.setEnabled(true);
    expect(off.enabled).toBe(true);
    off.play('selection');
    off.setEnabled(false);
    vi.advanceTimersByTime(1_000);
    off.play('success');
    expect(playedBy(provider)).toEqual(['selection']);
  });

  it('is on for a player who has not chosen', () => {
    // An older save has no such setting.
    const stored: { readonly vibration?: boolean } = {};
    expect(createHaptics({ provider: undefined, enabled: stored.vibration }).enabled).toBe(true);
    expect(createHaptics({ provider: undefined }).enabled).toBe(true);
  });

  it('plays one of many equal or weaker effects in a burst', () => {
    const provider = createProvider();
    const haptics = createHaptics({ provider });
    for (let hit = 0; hit < 100; hit += 1) {
      haptics.play('impact-medium');
      haptics.play('impact-light');
      haptics.play('selection');
    }
    expect(playedBy(provider)).toEqual(['impact-medium']);
    vi.advanceTimersByTime(hapticsMinimumIntervalMs - 1);
    haptics.play('impact-medium');
    expect(provider.play).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    haptics.play('selection');
    expect(playedBy(provider)).toEqual(['impact-medium', 'selection']);
  });

  it('lets a stronger effect through a burst, once for each step up', () => {
    const provider = createProvider();
    const haptics = createHaptics({ provider });
    haptics.play('impact-light');
    haptics.play('impact-heavy');
    haptics.play('success');
    // The three results rank the same, so one does not cut off another.
    haptics.play('error');
    haptics.play('warning');
    haptics.play('impact-heavy');
    expect(playedBy(provider)).toEqual(['impact-light', 'impact-heavy', 'success']);
  });

  it('does not fall silent when the clock is set back', () => {
    const provider = createProvider();
    const haptics = createHaptics({ provider });
    haptics.play('impact-light');
    vi.setSystemTime(0);
    haptics.play('impact-light');
    expect(provider.play).toHaveBeenCalledTimes(2);
  });

  it('does nothing without a provider or for an unknown effect', () => {
    const provider = createProvider();
    expect(() => createHaptics({ provider: undefined }).play('success')).not.toThrow();
    const haptics = createHaptics({ provider });
    haptics.play('buzz' as PlatformHapticEffect);
    expect(provider.play).not.toHaveBeenCalled();
    // An unknown name does not hold the next effect back either.
    haptics.play('selection');
    expect(playedBy(provider)).toEqual(['selection']);
  });

  it('never throws or leaves a rejection behind', async () => {
    vi.useRealTimers();
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const throwing = createProvider({
        play: () => {
          throw new Error('bridge torn down');
        },
      });
      const rejecting = createProvider({ play: async () => Promise.reject(new Error('offline')) });
      for (const provider of [throwing, rejecting]) {
        expect(() => createHaptics({ provider }).play('success')).not.toThrow();
        expect(provider.play).toHaveBeenCalledTimes(1);
      }
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('says whether the target can vibrate, whatever the setting is', async () => {
    vi.useRealTimers();
    await expect(createHaptics({ provider: createProvider(), enabled: false }).isAvailable())
      .resolves.toBe(true);
    const others: readonly (PlatformHapticsProvider | undefined)[] = [
      undefined,
      createUnsupportedPlatformHapticsProvider(),
      createProvider({ getStatus: async () => Promise.reject(new Error('bridge torn down')) }),
      createProvider({
        getStatus: async () => ({ provider: 'test', state: 'ready' as 'available' }),
      }),
    ];
    for (const provider of others) {
      await expect(createHaptics({ provider }).isAvailable()).resolves.toBe(false);
    }
  });
});
