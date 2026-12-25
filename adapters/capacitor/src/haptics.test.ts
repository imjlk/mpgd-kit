import type { HapticsPlugin, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { platformHapticEffects, type PlatformHapticEffect } from '@mpgd/platform/haptics';

import {
  capacitorHapticsPluginName,
  createCapacitorHapticsProvider,
  type CapacitorHapticsPlugin,
} from './haptics.js';
import { createCapacitorPlatformGateway, type NativeBridge } from './index.js';

// The plugin's own declarations must have the calls the provider makes, with
// these values: its enums are the strings below.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type ImpactStyles = Parameters<CapacitorHapticsPlugin['impact']>[0]['style'];
type NotificationTypes = Parameters<CapacitorHapticsPlugin['notification']>[0]['type'];
const sameCalls: Exclude<keyof CapacitorHapticsPlugin, keyof HapticsPlugin> extends never ? true : false = true;
const sameImpactStyles: Same<ImpactStyles, `${ImpactStyle}`> = true;
const sameNotificationTypes: Same<NotificationTypes, `${NotificationType}`> = true;
void [sameCalls, sameImpactStyles, sameNotificationTypes];

type Call = readonly [method: keyof CapacitorHapticsPlugin, options?: unknown];

function createPlugin(fail?: () => never) {
  const calls: Call[] = [];
  const record = (method: keyof CapacitorHapticsPlugin) => async (
    options?: unknown,
  ): Promise<void> => {
    calls.push(options === undefined ? [method] : [method, options]);
    fail?.();
  };
  const plugin: CapacitorHapticsPlugin = {
    impact: record('impact'),
    notification: record('notification'),
    selectionStart: record('selectionStart'),
    selectionChanged: record('selectionChanged'),
  };
  return { plugin, calls };
}

const installed = (name: string): boolean => name === capacitorHapticsPluginName;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Capacitor haptics', () => {
  const impactsAndResults: readonly Call[] = [
    ['impact', { style: 'LIGHT' }],
    ['impact', { style: 'MEDIUM' }],
    ['impact', { style: 'HEAVY' }],
    ['notification', { type: 'SUCCESS' }],
    ['notification', { type: 'WARNING' }],
    ['notification', { type: 'ERROR' }],
  ];

  it.each([
    // A selection is felt on iOS only once it was started, in this order.
    ['ios', [['selectionStart'], ['selectionChanged']]],
    // Android's own selection lasts longer than its light impact.
    ['android', [['impact', { style: 'LIGHT' }]]],
  ] as const)('plays each effect on %s', async (target, selection) => {
    const { plugin, calls } = createPlugin();
    const provider = createCapacitorHapticsProvider({
      target,
      options: { isPluginAvailable: installed, plugin },
    });
    await expect(provider.getStatus())
      .resolves.toEqual({ provider: 'capacitor-haptics', state: 'available' });
    for (const effect of platformHapticEffects) {
      await expect(provider.play(effect)).resolves.toBe(true);
    }
    expect(calls).toEqual([...selection, ...impactsAndResults]);
  });

  it('is unsupported in a shell without the plugin', async () => {
    const { plugin, calls } = createPlugin();
    for (const isPluginAvailable of [
      () => false,
      () => {
        throw new Error('no native runtime');
      },
    ]) {
      const provider = createCapacitorHapticsProvider({
        target: 'android',
        options: { isPluginAvailable, plugin },
      });
      await expect(provider.getStatus()).resolves.toEqual({ provider: 'none', state: 'unsupported' });
      await expect(provider.play('success')).resolves.toBe(false);
    }
    expect(calls).toEqual([]);
  });

  it.each([
    ['an iPad', 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15', 5, 'unsupported'],
    ['an iPad asking for desktop pages', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15', 5, 'unsupported'],
    ['an iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15', 5, 'available'],
    ['an app with a user agent of its own', 'My Game/1.0', 5, 'available'],
  ] as const)('knows %s', async (_device, userAgent, maxTouchPoints, state) => {
    vi.stubGlobal('navigator', { userAgent, maxTouchPoints });
    const provider = createCapacitorHapticsProvider({
      target: 'ios',
      options: { isPluginAvailable: installed, plugin: createPlugin().plugin },
    });
    await expect(provider.getStatus()).resolves.toMatchObject({ state });
  });

  it('answers instead of throwing', async () => {
    const { plugin } = createPlugin(() => {
      throw new Error('not implemented');
    });
    const provider = createCapacitorHapticsProvider({
      target: 'ios',
      options: { isPluginAvailable: installed, plugin },
    });
    for (const effect of [...platformHapticEffects, 'buzz' as PlatformHapticEffect]) {
      await expect(provider.play(effect)).resolves.toBe(false);
    }
  });

  it('is on the gateway, whose capabilities follow it and not the shell', async () => {
    // The kit's native shell always answers `haptics: false`.
    const bridge: NativeBridge = {
      async request(input) {
        return { id: input.id, ok: true, data: { haptics: false } };
      },
    };
    for (const isPluginAvailable of [installed, () => false]) {
      const { plugin, calls } = createPlugin();
      const gateway = createCapacitorPlatformGateway({
        target: 'android',
        appVersion: '1.0.0',
        buildId: 'test',
        bridge,
        haptics: { isPluginAvailable, plugin },
      });
      const available = isPluginAvailable === installed;
      await expect(gateway.getCapabilities()).resolves.toMatchObject({ haptics: available });
      await expect(gateway.haptics?.play('impact-heavy')).resolves.toBe(available);
      expect(calls).toEqual(available ? [['impact', { style: 'HEAVY' }]] : []);
      await gateway.lifecycle.dispose?.();
    }
  });
});
