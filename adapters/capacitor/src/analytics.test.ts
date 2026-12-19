import type { FirebaseAnalyticsPlugin } from '@capacitor-firebase/analytics';
import { describe, expect, it, vi } from 'vitest';

import {
  createCapacitorAnalyticsSink,
  toFirebaseAnalyticsEvent,
  type AnalyticsCollectionPreferenceStore,
  type CapacitorFirebaseAnalyticsPlugin,
} from './analytics.js';
import { createCapacitorPlatformGateway } from './index.js';

// The plugin's own declarations must satisfy the calls the sink makes.
const pluginShape: (plugin: FirebaseAnalyticsPlugin) => CapacitorFirebaseAnalyticsPlugin = (plugin) => plugin;
void pluginShape;

function createPlugin(overrides: Partial<CapacitorFirebaseAnalyticsPlugin> = {}) {
  const plugin = {
    logEvent: vi.fn<CapacitorFirebaseAnalyticsPlugin['logEvent']>(async () => {}),
    setEnabled: vi.fn<CapacitorFirebaseAnalyticsPlugin['setEnabled']>(async () => {}),
    resetAnalyticsData: vi.fn<CapacitorFirebaseAnalyticsPlugin['resetAnalyticsData']>(
      async () => {},
    ),
  };
  return Object.assign(plugin, overrides) as typeof plugin;
}

function memoryPreference(initial?: boolean): AnalyticsCollectionPreferenceStore & { readonly value: () => boolean | undefined } {
  let stored = initial;
  return {
    read: () => stored,
    write: (enabled) => {
      stored = enabled;
    },
    value: () => stored,
  };
}

function createSink(input: {
  readonly plugin?: ReturnType<typeof createPlugin>;
  readonly preference?: AnalyticsCollectionPreferenceStore;
} = {}) {
  const plugin = input.plugin ?? createPlugin();
  const preference = input.preference ?? memoryPreference();
  const sink = createCapacitorAnalyticsSink({
    isPluginAvailable: () => true,
    plugin,
    collectionPreference: preference,
  });
  return { sink, plugin, preference };
}

/** Lets the choice the sink applies at its start reach the plugin. */
async function started(plugin: ReturnType<typeof createPlugin>): Promise<void> {
  await vi.waitFor(() => expect(plugin.setEnabled).toHaveBeenCalled());
  await Promise.resolve();
}

const play = { logName: 'mygame_first_collect', logType: 'event' } as const;

describe('toFirebaseAnalyticsEvent', () => {
  it('keeps an event name and turns booleans into text', () => {
    expect(toFirebaseAnalyticsEvent({
      logName: 'mygame_return',
      logType: 'event',
      params: { capped: true, stage: 3, mode: 'daily' },
    })).toEqual({ name: 'mygame_return', params: { capped: 'true', stage: 3, mode: 'daily' } });
    expect(toFirebaseAnalyticsEvent(play)).toEqual({ name: 'mygame_first_collect', params: {} });
  });

  it('sends a screen as screen_view under the log name', () => {
    expect(toFirebaseAnalyticsEvent({ logName: 'mygame_shop_screen', logType: 'screen', params: { tab: 'gems' } }))
      .toEqual({ name: 'screen_view', params: { tab: 'gems', screen_name: 'mygame_shop_screen' } });
    // The log name is a parameter value here, so the 40-character limit of an event name does not apply.
    const long = `mygame_${'a'.repeat(50)}`;
    expect(toFirebaseAnalyticsEvent({ logName: long, logType: 'screen' }))
      .toEqual({ name: 'screen_view', params: { screen_name: long } });
  });

  it('marks clicks and impressions', () => {
    expect(toFirebaseAnalyticsEvent({ logName: 'mygame_shop_button', logType: 'click' }))
      .toEqual({ name: 'mygame_shop_button', params: { log_type: 'click' } });
    expect(toFirebaseAnalyticsEvent({ logName: 'mygame_offer_card', logType: 'impression', params: { slot: 2 } }))
      .toEqual({ name: 'mygame_offer_card', params: { slot: 2, log_type: 'impression' } });
  });

  it('refuses what Firebase would cut or reserve', () => {
    for (const log of [
      { logName: `mygame_${'a'.repeat(34)}`, logType: 'event' },
      { logName: 'firebase_campaign', logType: 'event' },
      { logName: 'google_play', logType: 'click' },
      { logName: 'ga_start', logType: 'impression' },
      { logName: 'mygame_play', logType: 'event', params: { firebase_screen: 'home' } },
      { logName: 'mygame_home', logType: 'screen', params: { screen_name: 'other' } },
      { logName: 'mygame_home', logType: 'screen', params: { screen_class: 'Other' } },
      { logName: 'mygame_play', logType: 'event', params: { user_id: 'abc' } },
      { logName: 'mygame_play', logType: 'popup' },
      undefined,
    ]) {
      expect(toFirebaseAnalyticsEvent(log)).toBeUndefined();
    }
    expect(toFirebaseAnalyticsEvent({ logName: `mygame_${'a'.repeat(33)}`, logType: 'event' })?.name).toHaveLength(40);
    // Only a screen log fills screen_name itself.
    expect(toFirebaseAnalyticsEvent({ logName: 'mygame_play', logType: 'event', params: { screen_name: 'home' } })?.params)
      .toEqual({ screen_name: 'home' });
  });
});

describe('createCapacitorAnalyticsSink', () => {
  it('is unsupported without the native plugin', async () => {
    const plugin = createPlugin();
    const sink = createCapacitorAnalyticsSink({ isPluginAvailable: () => false, plugin });
    await expect(sink.getStatus()).resolves.toEqual({ provider: 'none', state: 'unsupported', logTypes: [] });
    await expect(sink.log(play)).resolves.toBe(false);
    expect(sink.setCollectionEnabled).toBeUndefined();
    expect(plugin.setEnabled).not.toHaveBeenCalled();
  });

  it('returns a sink the game supplies', () => {
    const own = createCapacitorAnalyticsSink({ isPluginAvailable: () => false });
    expect(createCapacitorAnalyticsSink({ sink: own, isPluginAvailable: () => true, plugin: createPlugin() })).toBe(own);
  });

  it('keeps Firebase off until the game turns collection on', async () => {
    const { sink, plugin, preference } = createSink();
    await started(plugin);
    expect(plugin.setEnabled.mock.calls).toEqual([[{ enabled: false }]]);
    await vi.waitFor(() => expect(plugin.resetAnalyticsData).toHaveBeenCalledTimes(1));
    await expect(sink.getStatus()).resolves.toEqual({
      provider: 'firebase-analytics',
      state: 'available',
      logTypes: ['screen', 'event', 'click', 'impression'],
      collectionEnabled: false,
      collectionConfirmed: true,
    });
    await expect(sink.log(play)).resolves.toBe(false);
    expect(plugin.logEvent).not.toHaveBeenCalled();

    await sink.setCollectionEnabled?.(true);
    expect(plugin.setEnabled).toHaveBeenLastCalledWith({ enabled: true });
    expect((preference as ReturnType<typeof memoryPreference>).value()).toBe(true);
    expect(await sink.getStatus()).toMatchObject({ collectionEnabled: true, collectionConfirmed: true });
    await expect(sink.log({ ...play, params: { first: true } })).resolves.toBe(true);
    expect(plugin.logEvent.mock.calls).toEqual([[{ name: 'mygame_first_collect', params: { first: 'true' } }]]);
    // Deleting happens only when collection goes off.
    expect(plugin.resetAnalyticsData).toHaveBeenCalledTimes(1);
  });

  it('restores a choice from an earlier launch without repeating the call', async () => {
    const { sink, plugin } = createSink({ preference: memoryPreference(true) });
    // A log sent before the start call finished waits for it.
    await expect(sink.log(play)).resolves.toBe(true);
    expect(plugin.setEnabled.mock.calls).toEqual([[{ enabled: true }]]);
    expect(plugin.resetAnalyticsData).not.toHaveBeenCalled();
    expect(plugin.logEvent).toHaveBeenCalledTimes(1);
  });

  it('turns collection off, deletes the data on the device, and drops later logs', async () => {
    const { sink, plugin, preference } = createSink({ preference: memoryPreference(true) });
    await started(plugin);
    await sink.setCollectionEnabled?.(false);
    expect(plugin.setEnabled).toHaveBeenLastCalledWith({ enabled: false });
    expect(plugin.resetAnalyticsData).toHaveBeenCalledTimes(1);
    expect((preference as ReturnType<typeof memoryPreference>).value()).toBe(false);
    await expect(sink.log(play)).resolves.toBe(false);
    expect(plugin.logEvent).not.toHaveBeenCalled();
    expect((await sink.getStatus()).collectionEnabled).toBe(false);
  });

  it('drops invalid logs and logs the SDK refuses', async () => {
    const plugin = createPlugin({
      logEvent: vi.fn<CapacitorFirebaseAnalyticsPlugin['logEvent']>(async () => {
        throw new Error('bridge');
      }),
    });
    const { sink } = createSink({ plugin, preference: memoryPreference(true) });
    await expect(sink.log({ logName: 'mygame_play', logType: 'event', params: { user_id: 'abc' } })).resolves.toBe(false);
    expect(plugin.logEvent).not.toHaveBeenCalled();
    await expect(sink.log(play)).resolves.toBe(false);
    expect(plugin.logEvent).toHaveBeenCalledTimes(1);
  });

  it('retries a choice the SDK did not take with the next log', async () => {
    const setEnabled = vi.fn<CapacitorFirebaseAnalyticsPlugin['setEnabled']>(async () => {});
    setEnabled.mockRejectedValueOnce(new Error('Firebase is not configured'));
    setEnabled.mockRejectedValueOnce(new Error('Firebase is not configured'));
    const { sink, plugin } = createSink({ plugin: createPlugin({ setEnabled }), preference: memoryPreference(true) });
    // The start call failed and so did the retry: the SDK is still off, so the log is dropped.
    await expect(sink.log(play)).resolves.toBe(false);
    expect(plugin.logEvent).not.toHaveBeenCalled();
    // The status keeps the game's choice apart from what the SDK took.
    expect(await sink.getStatus()).toMatchObject({ collectionEnabled: true, collectionConfirmed: false });
    await expect(sink.log(play)).resolves.toBe(true);
    expect(await sink.getStatus()).toMatchObject({ collectionEnabled: true, collectionConfirmed: true });
    expect(setEnabled).toHaveBeenCalledTimes(3);
    await expect(sink.log(play)).resolves.toBe(true);
    expect(setEnabled).toHaveBeenCalledTimes(3);
  });

  it('retries a refusal the SDK did not take with the next log', async () => {
    const setEnabled = vi.fn<CapacitorFirebaseAnalyticsPlugin['setEnabled']>(async () => {});
    setEnabled.mockRejectedValueOnce(new Error('bridge'));
    const { sink, plugin } = createSink({ plugin: createPlugin({ setEnabled }) });
    await started(plugin);
    expect(plugin.resetAnalyticsData).not.toHaveBeenCalled();
    // Off is the choice, but Firebase may still be collecting by its own default.
    await vi.waitFor(async () =>
      expect(await sink.getStatus()).toMatchObject({ collectionEnabled: false, collectionConfirmed: false }));
    await expect(sink.log(play)).resolves.toBe(false);
    expect(await sink.getStatus()).toMatchObject({ collectionEnabled: false, collectionConfirmed: true });
    expect(setEnabled.mock.calls).toEqual([[{ enabled: false }], [{ enabled: false }]]);
    expect(plugin.resetAnalyticsData).toHaveBeenCalledTimes(1);
    // Once the SDK took it, later logs are dropped without another call.
    await expect(sink.log(play)).resolves.toBe(false);
    expect(setEnabled).toHaveBeenCalledTimes(2);
    expect(plugin.logEvent).not.toHaveBeenCalled();
  });

  it('does not delete data when the game turns collection on again before the SDK answered', async () => {
    const { sink, plugin } = createSink({ preference: memoryPreference(true) });
    await started(plugin);
    let release = (): void => {};
    plugin.setEnabled.mockImplementationOnce(() => new Promise<void>((resolve) => {
      release = resolve;
    }));
    const off = sink.setCollectionEnabled?.(false);
    await vi.waitFor(() => expect(plugin.setEnabled).toHaveBeenCalledTimes(2));
    // The native call is on its way: the status answers without waiting for it.
    expect(await sink.getStatus()).toMatchObject({ collectionEnabled: false, collectionConfirmed: false });
    const on = sink.setCollectionEnabled?.(true);
    release();
    await Promise.all([off, on]);
    expect(plugin.setEnabled.mock.calls.map(([options]) => options.enabled)).toEqual([true, false, true]);
    expect(plugin.resetAnalyticsData).not.toHaveBeenCalled();
    await expect(sink.log(play)).resolves.toBe(true);
  });

  it('sends only the last of two choices made in a row', async () => {
    const { sink, plugin } = createSink({ preference: memoryPreference(true) });
    await started(plugin);
    await Promise.all([sink.setCollectionEnabled?.(false), sink.setCollectionEnabled?.(true)]);
    expect(plugin.setEnabled.mock.calls.map(([options]) => options.enabled)).toEqual([true, true]);
    expect(plugin.resetAnalyticsData).not.toHaveBeenCalled();
  });

  it('keeps working when the preference store throws', async () => {
    const plugin = createPlugin();
    const sink = createCapacitorAnalyticsSink({
      isPluginAvailable: () => true,
      plugin,
      collectionPreference: {
        read: () => {
          throw new Error('storage');
        },
        write: () => {
          throw new Error('storage');
        },
      },
    });
    expect((await sink.getStatus()).collectionEnabled).toBe(false);
    await sink.setCollectionEnabled?.(true);
    await expect(sink.log(play)).resolves.toBe(true);
  });
});

describe('createCapacitorPlatformGateway analytics', () => {
  const base = { target: 'android', appVersion: '1.2.3', buildId: 'build-1' } as const;
  const bridge = { request: async () => ({ ok: true as const, data: {} }) } as never;

  it('uses Firebase when the shell has the plugin', async () => {
    const plugin = createPlugin();
    const gateway = createCapacitorPlatformGateway({
      ...base,
      bridge,
      crashReporting: false,
      analytics: {
        isPluginAvailable: () => true,
        plugin,
        collectionPreference: memoryPreference(true),
      },
    });
    expect((await gateway.analytics?.getStatus())?.provider).toBe('firebase-analytics');
    await expect(gateway.analytics?.log(play)).resolves.toBe(true);
    expect(plugin.logEvent).toHaveBeenCalledTimes(1);
  });

  it('drops every log without the plugin or when turned off', async () => {
    const plugin = createPlugin();
    const without = createCapacitorPlatformGateway({ ...base, bridge, crashReporting: false });
    await expect(without.analytics?.getStatus()).resolves.toEqual({ provider: 'none', state: 'unsupported', logTypes: [] });
    const off = createCapacitorPlatformGateway({
      ...base,
      bridge,
      crashReporting: false,
      analytics: false,
    });
    await expect(off.analytics?.log(play)).resolves.toBe(false);
    expect(off.analytics?.setCollectionEnabled).toBeUndefined();
    expect(plugin.setEnabled).not.toHaveBeenCalled();
  });
});
