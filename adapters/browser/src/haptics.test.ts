import { afterEach, describe, expect, it, vi } from 'vitest';

import { platformHapticEffects, type PlatformHapticEffect } from '@mpgd/platform/haptics';

import { createCrazyGamesPlatformGateway } from './crazygames.js';
import { createBrowserHapticsProvider } from './haptics.js';
import { createBrowserPlatformGateway } from './index.js';
import { createOnePlayPlatformGateway } from './oneplay.js';

interface Device {
  /** `undefined` for a browser without the Vibration API, such as Safari. */
  readonly vibrate?: ((pattern: VibratePattern) => boolean) | undefined;
  readonly mainPointer?: 'coarse' | 'fine';
  readonly touched?: boolean;
}

function useDevice(device: Device): void {
  vi.stubGlobal('navigator', {
    ...(device.vibrate === undefined ? {} : { vibrate: device.vibrate }),
    ...(device.touched === undefined ? {} : { userActivation: { hasBeenActive: device.touched } }),
  });
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === `(pointer: ${device.mainPointer ?? 'coarse'})`,
  }));
}

const createVibrate = () => vi.fn<(pattern: VibratePattern) => boolean>(() => true);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('browser haptics', () => {
  it('plays each effect as its own pattern on a phone', async () => {
    const vibrate = createVibrate();
    useDevice({ vibrate, touched: true });
    const provider = createBrowserHapticsProvider();
    await expect(provider.getStatus()).resolves.toEqual({
      provider: 'web-vibration',
      state: 'available',
    });
    for (const effect of platformHapticEffects) {
      await expect(provider.play(effect)).resolves.toBe(true);
    }
    expect(vibrate.mock.calls.map(([pattern]) => pattern)).toEqual([
      [10],
      [20],
      [40],
      [60],
      [35, 65, 20],
      [30, 40, 30, 50, 60],
      [30, 45, 50],
    ]);
  });

  it('plays without the activation state, which older browsers lack', async () => {
    const vibrate = createVibrate();
    useDevice({ vibrate });
    await expect(createBrowserHapticsProvider().play('selection')).resolves.toBe(true);
    expect(vibrate).toHaveBeenCalledTimes(1);
  });

  it('waits for the first touch, before which the browser refuses', async () => {
    const vibrate = createVibrate();
    useDevice({ vibrate, touched: false });
    const provider = createBrowserHapticsProvider();
    await expect(provider.play('success')).resolves.toBe(false);
    expect(vibrate).not.toHaveBeenCalled();
    // The device can vibrate all the same, so the game keeps its switch.
    await expect(provider.getStatus()).resolves.toMatchObject({ state: 'available' });
  });

  it('is unsupported on a computer, without the API, and outside a browser', async () => {
    const vibrate = createVibrate();
    for (const device of [{ vibrate, mainPointer: 'fine' }, { vibrate: undefined }] as const) {
      useDevice(device);
      const provider = createBrowserHapticsProvider();
      await expect(provider.getStatus()).resolves.toEqual({ provider: 'none', state: 'unsupported' });
      await expect(provider.play('success')).resolves.toBe(false);
    }
    vi.stubGlobal('navigator', undefined);
    await expect(createBrowserHapticsProvider().getStatus())
      .resolves.toEqual({ provider: 'none', state: 'unsupported' });
    expect(vibrate).not.toHaveBeenCalled();
  });

  it('answers instead of throwing', async () => {
    useDevice({
      vibrate: () => {
        throw new Error('blocked by the embedding page');
      },
    });
    const provider = createBrowserHapticsProvider();
    await expect(provider.play('success')).resolves.toBe(false);
    await expect(provider.play('buzz' as PlatformHapticEffect)).resolves.toBe(false);
    vi.stubGlobal('matchMedia', () => {
      throw new Error('no media queries here');
    });
    await expect(provider.getStatus()).resolves.toMatchObject({ state: 'unsupported' });
  });

  it('says the same in the capabilities of every web gateway', async () => {
    // Without their SDKs, both hosts run on the browser gateway's own parts.
    const loadSdk = async () => Promise.reject(new Error('no SDK here'));
    const createGateways = async () => [
      createBrowserPlatformGateway(),
      await createCrazyGamesPlatformGateway({ loadSdk }),
      await createOnePlayPlatformGateway({ loadSdk }),
    ];
    for (const [device, haptics] of [
      [{ vibrate: createVibrate(), touched: true }, true],
      [{ vibrate: createVibrate(), mainPointer: 'fine' }, false],
      [{ vibrate: undefined }, false],
    ] as const) {
      useDevice(device);
      for (const gateway of await createGateways()) {
        await expect(gateway.getCapabilities()).resolves.toMatchObject({ haptics });
        await expect(gateway.haptics?.getStatus())
          .resolves.toMatchObject({ state: haptics ? 'available' : 'unsupported' });
        await expect(gateway.haptics?.play('impact-light')).resolves.toBe(haptics);
      }
    }
  });
});
