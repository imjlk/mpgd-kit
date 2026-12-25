import { describe, expect, it, vi } from 'vitest';

import type { BridgeRequest, BridgeResponse } from '@mpgd/bridge';
import { platformHapticEffects, type PlatformHapticEffect } from '@mpgd/platform/haptics';

import type { AitHapticsSdk } from './haptics';
import { createAitHostBridge } from './host';
import { createAitPlatformGateway, createAitSandboxBridge, type GamePlatformBridge } from './index';
import { Device as localDevice } from './local-mock';

const createSdk = (triggerHaptic: AitHapticsSdk['triggerHaptic'] = async () => {}) => ({
  triggerHaptic: vi.fn<AitHapticsSdk['triggerHaptic']>(triggerHaptic),
});

const createGateway = (bridge: GamePlatformBridge) =>
  createAitPlatformGateway({ appVersion: '1.0.0', buildId: 'test', bridge });

function hostAnswering(answer: (input: BridgeRequest) => BridgeResponse): GamePlatformBridge {
  return {
    async request(input) {
      return answer(input);
    },
  };
}

describe('Apps in Toss haptics', () => {
  it('plays each effect through Device.triggerHaptic', async () => {
    const sdk = createSdk();
    const gateway = createGateway(createAitHostBridge({ dependencies: { haptics: sdk } }));

    await expect(gateway.haptics?.getStatus())
      .resolves.toEqual({ provider: 'apps-in-toss', state: 'available' });
    await expect(gateway.getCapabilities()).resolves.toMatchObject({ haptics: true });
    for (const effect of platformHapticEffects) {
      await expect(gateway.haptics?.play(effect)).resolves.toBe(true);
    }
    expect(sdk.triggerHaptic.mock.calls.map(([options]) => options)).toEqual([
      { type: 'tickWeak' },
      { type: 'tap' },
      { type: 'tickMedium' },
      { type: 'basicMedium' },
      { type: 'success' },
      { type: 'wiggle' },
      { type: 'error' },
    ]);
  });

  it('checks the effect on both sides of the bridge', async () => {
    const sdk = createSdk();
    const bridge = createAitHostBridge({ dependencies: { haptics: sdk } });
    for (
      const payload of
      [undefined, null, 'success', {}, { effect: 'wiggle' }, { type: 'success' }]
    ) {
      await expect(bridge.request({
        id: 'haptics-play',
        method: 'haptics.play',
        payload,
        meta: { target: 'ait', appVersion: '1.0.0', buildId: 'test', sentAt: '2026-12-24T00:00:00.000Z' },
      })).resolves.toEqual({ id: 'haptics-play', ok: true, data: { played: false } });
    }
    expect(sdk.triggerHaptic).not.toHaveBeenCalled();

    const request = vi.fn<GamePlatformBridge['request']>();
    await expect(createGateway({ request }).haptics?.play('buzz' as PlatformHapticEffect))
      .resolves.toBe(false);
    expect(request).not.toHaveBeenCalled();
  });

  it('loses the effect, never the game, when the SDK fails', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const throwing = createSdk(() => {
        throw new Error('native bridge missing');
      });
      await expect(createGateway(createAitHostBridge({ dependencies: { haptics: throwing } }))
        .haptics?.play('success')).resolves.toBe(false);

      const rejecting = createSdk(async () => Promise.reject(new Error('unknown haptic')));
      await expect(createGateway(createAitHostBridge({ dependencies: { haptics: rejecting } }))
        .haptics?.play('success')).resolves.toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('reads an older host and a failing one as unsupported', async () => {
    const olderHost = hostAnswering((input) => ({
      id: input.id,
      ok: false,
      error: { code: 'UNSUPPORTED_METHOD', message: `Unsupported AIT bridge method: ${input.method}`, retryable: false },
    }));
    const failingHost: GamePlatformBridge = {
      async request() {
        throw new Error('bridge torn down');
      },
    };
    const malformedHost = hostAnswering((input) => ({ id: input.id, ok: true, data: { state: 'ready' } }));
    for (const bridge of [olderHost, failingHost, malformedHost]) {
      const { haptics } = createGateway(bridge);
      await expect(haptics?.getStatus()).resolves.toEqual({ provider: 'none', state: 'unsupported' });
      await expect(haptics?.play('success')).resolves.toBe(false);
    }
  });

  it('answers in the sandbox as the host does', async () => {
    const gateway = createGateway(createAitSandboxBridge());
    await expect(gateway.getCapabilities()).resolves.toMatchObject({ haptics: true });
    await expect(gateway.haptics?.getStatus())
      .resolves.toEqual({ provider: 'apps-in-toss', state: 'available' });
    await expect(gateway.haptics?.play('success')).resolves.toBe(true);
  });

  it('keeps the local SDK mock in parity with the haptics surface', async () => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    try {
      const sdk: AitHapticsSdk = localDevice;
      await expect(sdk.triggerHaptic({ type: 'tap' })).resolves.toBeUndefined();
      expect(debug).toHaveBeenCalledTimes(1);
    } finally {
      debug.mockRestore();
    }
  });
});
