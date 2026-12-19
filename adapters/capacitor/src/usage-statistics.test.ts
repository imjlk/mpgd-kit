import { describe, expect, it, vi } from 'vitest';

import {
  createUsageStatistics,
  createUsageStatisticsCollectionPreference,
  type UsageStatisticsChoice,
  type UsageStatisticsChoiceStore,
  type UsageStatisticsRequestOptions,
} from '@mpgd/platform/usage-statistics';

import {
  createCapacitorAnalyticsSink,
  type AnalyticsCollectionPreferenceStore,
  type CapacitorAnalyticsOptions,
  type CapacitorFirebaseAnalyticsPlugin,
} from './analytics.js';
import { createCapacitorPlatformGateway } from './index.js';

// `@mpgd/platform/usage-statistics` driving the real Firebase sink of this
// adapter, with the native plugin replaced.

function createPlugin() {
  return {
    logEvent: vi.fn<CapacitorFirebaseAnalyticsPlugin['logEvent']>(async () => {}),
    setEnabled: vi.fn<CapacitorFirebaseAnalyticsPlugin['setEnabled']>(async () => {}),
    resetAnalyticsData: vi.fn<CapacitorFirebaseAnalyticsPlugin['resetAnalyticsData']>(
      async () => {},
    ),
  };
}

function memoryPreference(initial?: boolean): AnalyticsCollectionPreferenceStore & {
  readonly value: () => boolean | undefined;
} {
  let stored = initial;
  return {
    read: () => stored,
    write: (enabled) => {
      stored = enabled;
    },
    value: () => stored,
  };
}

function memoryStore(initial?: UsageStatisticsChoice): UsageStatisticsChoiceStore {
  let stored = initial;
  return {
    read: () => stored,
    write: (choice) => {
      stored = choice;
    },
  };
}

function firebase(input: { readonly preference?: boolean } = {}) {
  const plugin = createPlugin();
  const preference = memoryPreference(input.preference);
  const sink = createCapacitorAnalyticsSink({
    isPluginAvailable: () => true,
    plugin,
    collectionPreference: preference,
  });
  return { sink, plugin, preference };
}

const log = { logName: 'mygame_stage_clear', logType: 'event' } as const;

describe('usage statistics over the Capacitor Firebase sink', () => {
  it('keeps Firebase off until the player grants, then confirms and sends', async () => {
    const { sink, plugin } = firebase();
    const usage = createUsageStatistics({ sinks: [sink], store: memoryStore(), mode: 'production' });
    expect(usage.switchable).toBe(true);
    await vi.waitFor(async () => expect((await usage.getStatus()).confirmed).toBe(true));
    // Only the sink's own start-up call: the handle found it already off.
    expect(plugin.setEnabled.mock.calls).toEqual([[{ enabled: false }]]);
    expect(await usage.log(log)).toBe(false);
    expect(plugin.logEvent).not.toHaveBeenCalled();

    await usage.setChoice('granted');
    expect(plugin.setEnabled).toHaveBeenLastCalledWith({ enabled: true });
    expect(await usage.getStatus()).toMatchObject({
      choice: 'granted',
      requested: true,
      confirmed: true,
      sinks: [{ provider: 'firebase-analytics', collectionEnabled: true, collectionConfirmed: true }],
    });
    expect(await usage.log(log)).toBe(true);
    expect(plugin.logEvent).toHaveBeenCalledExactlyOnceWith({ name: 'mygame_stage_clear', params: {} });

    await usage.setChoice('denied');
    expect(plugin.setEnabled).toHaveBeenLastCalledWith({ enabled: false });
    expect(plugin.resetAnalyticsData).toHaveBeenCalledTimes(2);
    expect(await usage.log(log)).toBe(false);
  });

  it('restores a grant the gateway forgot', async () => {
    const { sink, plugin, preference } = firebase();
    const usage = createUsageStatistics({ sinks: [sink], store: memoryStore('granted'), mode: 'production' });
    await vi.waitFor(async () => expect((await usage.getStatus()).confirmed).toBe(true));
    expect(plugin.setEnabled).toHaveBeenLastCalledWith({ enabled: true });
    expect(preference.value()).toBe(true);
    expect(await usage.log(log)).toBe(true);
  });

  it("starts Firebase from the helper's request when the gateway takes its preference", async () => {
    const requests: readonly [UsageStatisticsRequestOptions, boolean][] = [
      [{ store: memoryStore('granted'), mode: 'staging' }, false],
      [{ store: memoryStore('granted'), mode: 'production', eligible: false }, false],
      [{ store: memoryStore('denied'), mode: 'production' }, false],
      [{ store: memoryStore('granted'), mode: 'production' }, true],
    ];
    for (const [request, enabled] of requests) {
      const plugin = createPlugin();
      const sink = createCapacitorAnalyticsSink({
        isPluginAvailable: () => true,
        plugin,
        collectionPreference: createUsageStatisticsCollectionPreference(request),
      });
      const usage = createUsageStatistics({ ...request, sinks: [sink] });
      await vi.waitFor(async () => expect((await usage.getStatus()).confirmed).toBe(true));
      // The gateway applied the gated request itself: a closed gate or a
      // refusal never turns Firebase on, and the helper had nothing to change.
      expect(plugin.setEnabled.mock.calls, request.mode).toEqual([[{ enabled }]]);
      expect(await usage.log(log)).toBe(enabled);
      expect(plugin.logEvent).toHaveBeenCalledTimes(enabled ? 1 : 0);
    }
  });

  it('turns Firebase off in a staging build after a production grant kept by the gateway', async () => {
    const { sink, plugin, preference } = firebase({ preference: true });
    const usage = createUsageStatistics({ sinks: [sink], store: memoryStore('granted'), mode: 'staging' });
    await vi.waitFor(() => expect(plugin.setEnabled).toHaveBeenLastCalledWith({ enabled: false }));
    await vi.waitFor(() => expect(plugin.resetAnalyticsData).toHaveBeenCalled());
    expect(preference.value()).toBe(false);
    expect(await usage.log(log)).toBe(false);
    expect(plugin.logEvent).not.toHaveBeenCalled();
    expect(await usage.getStatus()).toMatchObject({ gate: 'non-production', choice: 'granted', requested: false });
  });

  it('reports a choice Firebase did not take as unconfirmed', async () => {
    const { sink, plugin } = firebase();
    plugin.setEnabled.mockRejectedValue(new Error('Firebase is not configured'));
    const usage = createUsageStatistics({ sinks: [sink], store: memoryStore(), mode: 'production' });
    await expect(usage.setChoice('granted')).resolves.toBeUndefined();
    expect(await usage.getStatus()).toMatchObject({
      choice: 'granted',
      requested: true,
      confirmed: false,
      sinks: [{ collectionEnabled: true, collectionConfirmed: false }],
    });
    expect(await usage.log(log)).toBe(false);
  });

  it('has nothing to switch on a gateway without the plugin or with analytics turned off', async () => {
    const plugin = createPlugin();
    const gateway = (analytics: CapacitorAnalyticsOptions | false) =>
      createCapacitorPlatformGateway({
        target: 'android',
        appVersion: '1.2.3',
        buildId: 'build-1',
        bridge: { request: async () => ({ ok: true as const, data: {} }) } as never,
        crashReporting: false,
        analytics,
      });
    for (const analytics of [{ isPluginAvailable: () => false, plugin }, false] as const) {
      const usage = createUsageStatistics({
        sinks: [gateway(analytics).analytics],
        store: memoryStore('granted'),
        mode: 'production',
      });
      expect(usage.switchable, String(analytics)).toBe(false);
      await usage.setChoice('granted');
      expect(await usage.getStatus()).toMatchObject({
        switchable: false,
        confirmed: false,
        sinks: [{ provider: 'none', state: 'unsupported' }],
      });
      expect(await usage.log(log)).toBe(false);
    }
    expect(plugin.setEnabled).not.toHaveBeenCalled();
  });
});
