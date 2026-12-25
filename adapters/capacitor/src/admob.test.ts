import { MaxAdContentRating, RewardAdPluginEvents } from '@capacitor-community/admob';
import type { BridgeRequest } from '@mpgd/bridge';
import { decodeAdMobSsvCustomData } from '@mpgd/game-services/admob-ssv';
import { describe, expect, it, vi } from 'vitest';
import { createGameExecutionController } from '@mpgd/game-runtime';
import { createFullScreenPresentationScope } from '@mpgd/game-runtime/presentation';
import { createCoordinatedAdProvider } from '@mpgd/game-runtime/ads';
import type { AdPresentationEvent } from '@mpgd/platform/ads';

import { createCapacitorAdMobRewardedProvider, type AdMobAudience } from './admob.js';
import { createCapacitorPlatformGateway } from './index.js';
import { createAdMobSdkFixture as createSdk } from '../test/admob-sdk-fixture.js';

const unit = 'ca-app-pub-1234567890123456/1234567890';

function bridgeRequest(
  method: 'ads.preload' | 'ads.showRewarded',
  payload: unknown,
): BridgeRequest {
  return {
    id: 'request-1',
    method,
    payload,
    meta: {
      target: 'android',
      appVersion: '1',
      buildId: 'test',
      sentAt: '2026-09-27T00:00:00Z',
    },
  };
}

/** Lets pending promise continuations run. */
async function turns(): Promise<void> {
  for (let index = 0; index < 64; index += 1) {
    await Promise.resolve();
  }
}

async function settleShow(emit: (event: RewardAdPluginEvents) => void): Promise<void> {
  for (let index = 0; index < 64; index += 1) {
    await Promise.resolve();
  }
  emit(RewardAdPluginEvents.Rewarded);
  emit(RewardAdPluginEvents.Dismissed);
}

describe('Capacitor AdMob rewarded provider', () => {
  it('binds late earned promises to their original invocation and ignores unscoped global reward events', async () => {
    const fake = createSdk();
    let firstReward!: (value: { type: string; amount: number }) => void;
    let secondReward!: (value: { type: string; amount: number }) => void;
    fake.show.mockImplementationOnce(() => new Promise((resolve) => { firstReward = resolve; }));
    fake.show.mockImplementationOnce(() => new Promise((resolve) => { secondReward = resolve; }));
    const provider = createCapacitorAdMobRewardedProvider({ sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1' });
    await provider.requestConsent();
    const events: AdPresentationEvent[] = [];
    provider.adProvider.subscribe((event) => { events.push(event); });
    const first = provider.adProvider.show({ placementId: 'CONTINUE', format: 'rewarded', invocationId: 'a', idempotencyKey: 'a' });
    for (let i = 0; i < 64; i += 1) { await Promise.resolve(); }
    fake.emit(RewardAdPluginEvents.Showed);
    fake.emit(RewardAdPluginEvents.Dismissed);
    expect(await first).toMatchObject({ presentation: 'closed', eligibility: 'unknown' });
    const second = provider.adProvider.show({ placementId: 'CONTINUE', format: 'rewarded', invocationId: 'b', idempotencyKey: 'b' });
    for (let i = 0; i < 64; i += 1) { await Promise.resolve(); }
    fake.emit(RewardAdPluginEvents.Showed);
    fake.emit(RewardAdPluginEvents.Rewarded);
    firstReward({ type: 'coin', amount: 1 });
    await Promise.resolve();
    expect(events.filter((event) => event.type === 'reward-earned').map((event) => event.invocationId)).toEqual(['a']);
    secondReward({ type: 'coin', amount: 1 });
    fake.emit(RewardAdPluginEvents.Dismissed);
    expect(await second).toMatchObject({ presentation: 'closed', eligibility: 'eligible' });
  });
  it('exposes the actual provider through the installed gateway and prepares without an unbound SDK load', async () => {
    const fake = createSdk();
    const provider = createCapacitorAdMobRewardedProvider({ sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1' });
    const gateway = createCapacitorPlatformGateway({ target: 'android', appVersion: 'test', buildId: 'test', providers: [provider], visibility: null });
    try {
      expect(gateway.ads.provider).toBe(provider.adProvider);
      expect(await provider.adProvider.getAvailability({ placementId: 'CONTINUE', format: 'rewarded' })).toMatchObject({ reason: 'action-required' });
      await provider.requestConsent();
      expect(await provider.adProvider.preload({ placementId: 'CONTINUE', format: 'rewarded' })).toEqual({ status: 'deferred' });
      expect(await provider.adProvider.show({ placementId: 'CONTINUE', format: 'interstitial', invocationId: 'interstitial', idempotencyKey: 'interstitial' })).toMatchObject({ outcome: 'unavailable', reason: 'unsupported', presentation: 'not-started', eligibility: 'not-applicable' });
      expect(await provider.adProvider.getAvailability({ placementId: 'UNKNOWN', format: 'rewarded' })).toMatchObject({ reason: 'configuration-required' });
      expect(fake.prepare).not.toHaveBeenCalled();
      expect(fake.show).not.toHaveBeenCalled();
    } finally { await gateway.lifecycle.dispose?.(); }
  });
  it('keeps an earned reward pending while native UI remains uncertain and observes late closure', async () => {
    const fake = createSdk();
    const provider = createCapacitorAdMobRewardedProvider({ sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1', showTimeoutMs: 1000 });
    await provider.requestConsent();
    const events: AdPresentationEvent[] = [];
    provider.adProvider.subscribe((event) => { events.push(event); });
    vi.useFakeTimers();
    try {
      const result = provider.bridge.request(bridgeRequest('ads.showRewarded', { placementId: 'CONTINUE', idempotencyKey: 'earned-timeout' }));
      await vi.advanceTimersByTimeAsync(1000);
      expect(await result).toMatchObject({ data: { status: 'pending', rewardGranted: false } });
      expect(events.some((event) => event.type === 'reward-earned')).toBe(true);
      expect(events.some((event) => event.type === 'closed')).toBe(false);
      expect(fake.listenerCount()).toBeGreaterThan(0);
      fake.emit(RewardAdPluginEvents.Dismissed);
      await vi.advanceTimersByTimeAsync(0);
      expect(events.at(-1)?.type).toBe('closed');
      expect((await provider.getAvailability()).rewardedAds).toBe('available');
      expect(fake.listenerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });
  it('preserves SSV journal identity through a common deadline and view disposal', async () => {
    const fake = createSdk();
    fake.show.mockImplementation(() => new Promise(() => {}));
    const provider = createCapacitorAdMobRewardedProvider({ sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1' });
    await provider.requestConsent();
    const execution = createGameExecutionController();
    const presentation = createFullScreenPresentationScope({ execution });
    const background = execution.acquireBlock({ reason: 'background', channels: ['simulation', 'gameplay-input', 'audio'] });
    const ads = createCoordinatedAdProvider({ provider: provider.adProvider, presentation, deadline: { milliseconds: 30, schedule(
      callback,
      milliseconds,
    ) { const timer = setTimeout(callback, milliseconds); return () => clearTimeout(timer); } } });
    vi.useFakeTimers();
    try {
      const result = ads.show({ placementId: 'CONTINUE', format: 'rewarded', invocationId: 'native-instance', idempotencyKey: 'original-journal-key' });
      await vi.advanceTimersByTimeAsync(30);
      expect(await result).toMatchObject({ outcome: 'pending', presentation: 'unknown', eligibility: 'unknown', claimEvidence: { schema: 'mpgd.admob.client-reward.v1', payload: { adUnitId: unit } } });
      const options = fake.prepare.mock.calls[0]?.[0] as { ssv: { customData: string } };
      expect(decodeAdMobSsvCustomData(options.ssv.customData)?.idempotencyKey).toBe('original-journal-key');
      ads.dispose();
      fake.emit(RewardAdPluginEvents.Dismissed);
      await vi.advanceTimersByTimeAsync(0);
      expect(presentation.getSnapshot().owner).toBeUndefined();
      expect(execution.getSnapshot().blocks).toEqual([background.info]);
      expect(fake.listenerCount()).toBe(0);
    } finally { background.release(); vi.useRealTimers(); }
  });
  it.each([{ target: 'android', code: 3 }, { target: 'android', code: 9 }, { target: 'ios', code: 1 }] as const)('distinguishes native no-fill from a display deadline without calling show ($target/$code)', async (
    { target, code },
  ) => {
    const fake = createSdk();
    fake.prepare.mockImplementation(async () => { fake.emit(RewardAdPluginEvents.FailedToLoad, { code, message: 'No fill' }); throw new Error('no fill'); });
    const provider = createCapacitorAdMobRewardedProvider({ sdk: fake.sdk, target, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1' });
    await provider.requestConsent();
    expect(await provider.adProvider.show({ placementId: 'CONTINUE', format: 'rewarded', invocationId: 'no-fill', idempotencyKey: 'no-fill' })).toMatchObject({ outcome: 'failed', presentation: 'not-started', eligibility: 'not-earned', reason: 'no-fill' });
    expect(fake.show).not.toHaveBeenCalled();
    expect(fake.listenerCount()).toBe(0);
  });
  it('releases a timed-out load quarantine only when that original preparation settles', async () => {
    const fake = createSdk();
    let finish!: (result: { adUnitId: string }) => void;
    fake.prepare.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const provider = createCapacitorAdMobRewardedProvider({ sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1' });
    await provider.requestConsent();
    vi.useFakeTimers();
    try {
      const result = provider.adProvider.show({ placementId: 'CONTINUE', format: 'rewarded', invocationId: 'load-timeout', idempotencyKey: 'load-timeout' });
      await vi.advanceTimersByTimeAsync(30000);
      expect(await result).toMatchObject({ presentation: 'not-started', outcome: 'failed' });
      expect((await provider.getAvailability()).rewardedAds).toBe('action-required');
      finish({ adUnitId: unit });
      await vi.advanceTimersByTimeAsync(0);
      expect((await provider.getAvailability()).rewardedAds).toBe('available');
      expect(fake.show).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });
  it('requires consent and binds a fresh ad load to the backend operation', async () => {
    const fake = createSdk();
    fake.setConsent(true, true);
    const provider = createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1',
    });
    expect((await provider.getAvailability()).rewardedAds).toBe('action-required');
    expect(await provider.requestConsent()).toBe(true);
    expect((await provider.getAvailability()).rewardedAds).toBe('available');

    const preload = await provider.bridge.request(bridgeRequest('ads.preload', {
      placementId: 'CONTINUE', format: 'rewarded',
    }));
    expect(preload.ok).toBe(true);
    expect(await provider.bridge.request(bridgeRequest('ads.preload', {
      placementId: 'CONTINUE',
    }))).toMatchObject({ ok: true });
    expect(fake.prepare).not.toHaveBeenCalled();

    const result = provider.bridge.request(bridgeRequest('ads.showRewarded', {
      placementId: 'CONTINUE', idempotencyKey: 'operation-1',
    }));
    await settleShow(fake.emit);
    expect(await result).toMatchObject({
      ok: true, data: { status: 'completed', rewardGranted: false },
    });
    expect(fake.prepare).toHaveBeenCalledOnce();
    const options = fake.prepare.mock.calls[0]?.[0] as {
      adId: string; ssv: { userId: string; customData: string };
    };
    expect(options.adId).toBe(unit);
    expect(options.ssv.userId).toBe('player-1');
    expect(decodeAdMobSsvCustomData(options.ssv.customData)).toEqual({
      playerId: 'player-1', placementId: 'CONTINUE', idempotencyKey: 'operation-1',
    });
    expect(fake.show).toHaveBeenCalledWith({ adId: unit });
    expect(fake.listenerCount()).toBe(0);
  });

  it('does not treat dismissal, denied consent, or missing player identity as a grant', async () => {
    const fake = createSdk();
    fake.setConsent(false, true);
    const provider = createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1',
    });
    expect(await provider.requestConsent()).toBe(false);
    expect((await provider.getAvailability()).rewardedAds).toBe('action-required');
    expect(fake.prepare).not.toHaveBeenCalled();

    fake.setConsent(true);
    await provider.requestConsent();
    fake.show.mockImplementation(() => new Promise(() => {}));
    const result = provider.bridge.request(bridgeRequest('ads.showRewarded', {
      placementId: 'CONTINUE', idempotencyKey: 'operation-2',
    }));
    for (let index = 0; index < 64; index += 1) {
      await Promise.resolve();
    }
    fake.emit(RewardAdPluginEvents.Dismissed);
    expect(await result).toMatchObject({
      ok: true, data: { status: 'pending', rewardGranted: false },
    });

    const anonymous = createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => '',
    });
    await anonymous.requestConsent();
    expect(await anonymous.bridge.request(bridgeRequest('ads.showRewarded', {
      placementId: 'CONTINUE', idempotencyKey: 'operation-3',
    }))).toMatchObject({ ok: true, data: { status: 'failed', rewardGranted: false } });
    expect(fake.prepare).toHaveBeenCalledTimes(1);
  });

  it('rejects overlapping shows and leaves only one bound operation in flight', async () => {
    const fake = createSdk();
    const provider = createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1',
    });
    await provider.requestConsent();
    const first = provider.bridge.request(bridgeRequest('ads.showRewarded', {
      placementId: 'CONTINUE', idempotencyKey: 'first',
    }));
    expect((await provider.getAvailability()).rewardedAds).toBe('temporarily-unavailable');
    expect(await provider.bridge.request(bridgeRequest('ads.showRewarded', {
      placementId: 'CONTINUE', idempotencyKey: 'second',
    }))).toMatchObject({ ok: true, data: { status: 'unavailable' } });
    await settleShow(fake.emit);
    await first;
    expect(fake.prepare).toHaveBeenCalledTimes(1);
    expect(fake.listenerCount()).toBe(0);
  });

  it('rejects invalid placements and keeps test-mode SSV explicitly non-authoritative', async () => {
    const fake = createSdk();
    expect(() => createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: 'not-an-ad-unit' }, getPlayerId: () => 'player-1',
    })).toThrow();
    const provider = createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1',
      isTesting: true,
    });
    await provider.requestConsent();
    const demoUnit = 'ca-app-pub-3940256099942544/5224354917';
    fake.prepare.mockResolvedValueOnce({ adUnitId: demoUnit });
    expect(await provider.bridge.request(bridgeRequest('ads.preload', {
      placementId: 'UNKNOWN', format: 'rewarded',
    }))).toMatchObject({ ok: false, error: { code: 'ADMOB_PLACEMENT_INVALID' } });
    const result = provider.bridge.request(bridgeRequest('ads.showRewarded', {
      placementId: 'CONTINUE', idempotencyKey: 'test',
    }));
    await settleShow(fake.emit);
    await result;
    expect(fake.prepare.mock.calls[0]?.[0]).toMatchObject({ isTesting: true });
    expect(fake.show).toHaveBeenCalledWith({ adId: demoUnit });
  });

  it('does not accept a malformed native reward item as earned', async () => {
    const fake = createSdk();
    fake.show.mockResolvedValueOnce({ type: '', amount: 0 });
    const provider = createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1',
    });
    await provider.requestConsent();
    const result = provider.bridge.request(bridgeRequest('ads.showRewarded', {
      placementId: 'CONTINUE', idempotencyKey: 'invalid-item',
    }));
    for (let index = 0; index < 64; index += 1) {
      await Promise.resolve();
    }
    fake.emit(RewardAdPluginEvents.Rewarded, { type: '', amount: 0 });
    fake.emit(RewardAdPluginEvents.Dismissed);
    expect(await result).toMatchObject({
      ok: true, data: { status: 'pending', rewardGranted: false },
    });
  });

  it('keeps an unconfirmed dismissal pending for later SSV reconciliation', async () => {
    const fake = createSdk();
    fake.show.mockImplementation(() => new Promise(() => {}));
    const provider = createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1',
    });
    await provider.requestConsent();
    const result = provider.bridge.request(bridgeRequest('ads.showRewarded', {
      placementId: 'CONTINUE', idempotencyKey: 'late-reward',
    }));
    for (let index = 0; index < 64; index += 1) {
      await Promise.resolve();
    }
    fake.emit(RewardAdPluginEvents.Dismissed);
    expect(await result).toMatchObject({
      ok: true, data: { status: 'pending', rewardGranted: false,
        evidence: { schema: 'mpgd.admob.client-reward.v1' } },
    });
  });

  it('opens privacy options only when UMP requires them and restores consent after errors', async () => {
    const fake = createSdk();
    const provider = createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1',
    });
    await provider.requestConsent();
    await provider.showPrivacyOptions();
    expect(fake.sdk.showPrivacyOptionsForm).not.toHaveBeenCalled();
    fake.setPrivacyRequired(true);
    await provider.requestConsent();
    vi.mocked(fake.sdk.showPrivacyOptionsForm).mockRejectedValueOnce(new Error('native form failed'));
    await expect(provider.showPrivacyOptions()).rejects.toThrow('native form failed');
    expect((await provider.getAvailability()).rewardedAds).toBe('available');
  });

  it('sends no audience tag unless the game names an audience', async () => {
    const fake = createSdk();
    const provider = createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1',
    });
    expect(provider.privacyOptionsRequired()).toBe(false);
    await provider.requestConsent();
    expect(fake.sdk.initialize).toHaveBeenCalledExactlyOnceWith();
    expect(fake.sdk.requestConsentInfo).toHaveBeenCalledExactlyOnceWith();
    const result = provider.bridge.request(bridgeRequest('ads.showRewarded', {
      placementId: 'CONTINUE', idempotencyKey: 'operation-1',
    }));
    await settleShow(fake.emit);
    await result;
    expect(fake.prepare.mock.calls[0]?.[0]).not.toHaveProperty('npa');

    const rated = createSdk();
    await createCapacitorAdMobRewardedProvider({
      sdk: rated.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1',
      maxAdContentRating: MaxAdContentRating.Teen,
    }).requestConsent();
    expect(rated.sdk.initialize).toHaveBeenCalledExactlyOnceWith({ maxAdContentRating: 'Teen' });
    expect(rated.sdk.requestConsentInfo).toHaveBeenCalledExactlyOnceWith();
  });

  it.each([
    {
      audience: 'child' as const,
      initialization: {
        tagForChildDirectedTreatment: true, tagForUnderAgeOfConsent: false, maxAdContentRating: 'General',
      },
      underAge: true,
      nonPersonalized: true,
    },
    {
      audience: 'under-age-of-consent' as const,
      initialization: {
        tagForChildDirectedTreatment: false, tagForUnderAgeOfConsent: true, maxAdContentRating: 'Teen',
      },
      underAge: true,
      nonPersonalized: true,
    },
    {
      audience: 'general' as const,
      initialization: {
        tagForChildDirectedTreatment: false, tagForUnderAgeOfConsent: false, maxAdContentRating: 'Teen',
      },
      underAge: false,
      nonPersonalized: false,
    },
  ])('tags consent, configuration and the ad request for a $audience audience', async (
    expected,
  ) => {
    const fake = createSdk();
    const provider = createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1',
      audience: () => expected.audience,
      maxAdContentRating: MaxAdContentRating.Teen,
    });
    expect(await provider.requestConsent()).toBe(true);
    expect(fake.sdk.initialize).toHaveBeenCalledExactlyOnceWith(expected.initialization);
    expect(fake.sdk.requestConsentInfo).toHaveBeenCalledExactlyOnceWith({
      tagForUnderAgeOfConsent: expected.underAge,
    });
    const result = provider.bridge.request(bridgeRequest('ads.showRewarded', {
      placementId: 'CONTINUE', idempotencyKey: 'operation-1',
    }));
    await settleShow(fake.emit);
    expect(await result).toMatchObject({ ok: true, data: { status: 'completed' } });
    const options = fake.prepare.mock.calls[0]?.[0] as { npa?: boolean };
    expect(options.npa).toBe(expected.nonPersonalized ? true : undefined);
  });

  it('asks for consent again before an ad for a different audience', async () => {
    const fake = createSdk();
    let audience: AdMobAudience = 'under-age-of-consent';
    const provider = createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1',
      audience: () => audience,
    });
    await provider.requestConsent();
    expect((await provider.getAvailability()).rewardedAds).toBe('available');

    // The player answers the game's age question as an adult.
    audience = 'general';
    expect((await provider.getAvailability()).rewardedAds).toBe('action-required');
    expect(await provider.adProvider.getAvailability({ placementId: 'CONTINUE', format: 'rewarded' }))
      .toMatchObject({ state: 'action-required' });
    expect(await provider.bridge.request(bridgeRequest('ads.showRewarded', {
      placementId: 'CONTINUE', idempotencyKey: 'operation-1',
    }))).toMatchObject({ ok: true, data: { status: 'unavailable', rewardGranted: false } });
    expect(fake.prepare).not.toHaveBeenCalled();

    await provider.requestConsent();
    expect(fake.sdk.initialize).toHaveBeenLastCalledWith({
      tagForChildDirectedTreatment: false, tagForUnderAgeOfConsent: false,
    });
    expect(fake.sdk.requestConsentInfo).toHaveBeenLastCalledWith({ tagForUnderAgeOfConsent: false });
    expect(fake.sdk.initialize).toHaveBeenCalledTimes(2);
    const result = provider.bridge.request(bridgeRequest('ads.showRewarded', {
      placementId: 'CONTINUE', idempotencyKey: 'operation-2',
    }));
    await settleShow(fake.emit);
    await result;
    expect(fake.prepare.mock.calls[0]?.[0]).not.toHaveProperty('npa');

    // Turning personalization off again restricts the very next ad.
    audience = 'under-age-of-consent';
    expect((await provider.getAvailability()).rewardedAds).toBe('action-required');
    await provider.requestConsent();
    expect(fake.sdk.initialize).toHaveBeenCalledTimes(3);
    // An unchanged audience does not configure the SDK again.
    await provider.requestConsent();
    expect(fake.sdk.initialize).toHaveBeenCalledTimes(3);
    const restricted = provider.bridge.request(bridgeRequest('ads.showRewarded', {
      placementId: 'CONTINUE', idempotencyKey: 'operation-3',
    }));
    await settleShow(fake.emit);
    await restricted;
    expect(fake.prepare.mock.calls[1]?.[0]).toMatchObject({ npa: true });
  });

  it('configures the SDK again after a failed start for the same audience', async () => {
    const fake = createSdk();
    vi.mocked(fake.sdk.initialize).mockRejectedValueOnce(new Error('native start failed'));
    const provider = createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1',
      audience: () => 'general',
    });
    await expect(provider.requestConsent()).rejects.toThrow('native start failed');
    expect((await provider.getAvailability()).rewardedAds).toBe('action-required');
    expect(await provider.requestConsent()).toBe(true);
    expect(fake.sdk.initialize).toHaveBeenCalledTimes(2);
  });

  it('asks again when the answer changes while consent is being requested', async () => {
    const fake = createSdk();
    let audience: AdMobAudience = 'under-age-of-consent';
    let release = (): void => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    const answer = vi.mocked(fake.sdk.requestConsentInfo).getMockImplementation();
    vi.mocked(fake.sdk.requestConsentInfo).mockImplementationOnce(async (options) => {
      await held;
      return answer!(options);
    });
    const provider = createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1',
      audience: () => audience,
    });
    const first = provider.requestConsent();
    await turns();
    audience = 'general';
    const joined = provider.requestConsent();
    release();
    // Neither caller is told ads are ready for an answer the game no longer gives.
    expect(await first).toBe(true);
    expect(await joined).toBe(true);
    expect(fake.sdk.initialize).toHaveBeenLastCalledWith({
      tagForChildDirectedTreatment: false, tagForUnderAgeOfConsent: false,
    });
    expect(fake.sdk.requestConsentInfo).toHaveBeenLastCalledWith({ tagForUnderAgeOfConsent: false });
    expect((await provider.getAvailability()).rewardedAds).toBe('available');
  });

  it('asks for the current answer when the request it joined was refused for an earlier one', async () => {
    const fake = createSdk();
    let audience: AdMobAudience = 'general';
    let release = (): void => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    const answer = vi.mocked(fake.sdk.requestConsentInfo).getMockImplementation();
    vi.mocked(fake.sdk.requestConsentInfo).mockImplementationOnce(async (options) => {
      await held;
      return { ...await answer!(options), canRequestAds: false };
    });
    const provider = createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1',
      audience: () => audience,
    });
    const first = provider.requestConsent();
    await turns();
    audience = 'under-age-of-consent';
    const joined = provider.requestConsent();
    release();
    expect(await first).toBe(true);
    expect(await joined).toBe(true);
    expect(fake.sdk.requestConsentInfo).toHaveBeenCalledTimes(2);
    expect(fake.sdk.requestConsentInfo).toHaveBeenLastCalledWith({ tagForUnderAgeOfConsent: true });

    // A refusal for the audience the game still names is not asked twice.
    fake.setConsent(false);
    expect(await provider.requestConsent()).toBe(false);
    expect(fake.sdk.requestConsentInfo).toHaveBeenCalledTimes(3);
  });

  it('loads no ad when the answer changes while a show is getting ready', async () => {
    const fake = createSdk();
    let audience: AdMobAudience = 'general';
    let identify = (_playerId: string): void => {};
    const provider = createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: unit },
      getPlayerId: () => new Promise<string>((resolve) => { identify = resolve; }),
      audience: () => audience,
    });
    await provider.requestConsent();
    const shown = provider.bridge.request(bridgeRequest('ads.showRewarded', {
      placementId: 'CONTINUE', idempotencyKey: 'operation-1',
    }));
    await turns();
    // The player turns personalized ads off, and the game asks for consent again, before the ad is requested.
    audience = 'under-age-of-consent';
    await provider.requestConsent();
    identify('player-1');
    expect(await shown).toMatchObject({ ok: true, data: { status: 'unavailable', rewardGranted: false } });
    expect(fake.prepare).not.toHaveBeenCalled();
    expect(fake.listenerCount()).toBe(0);

    const next = provider.bridge.request(bridgeRequest('ads.showRewarded', {
      placementId: 'CONTINUE', idempotencyKey: 'operation-2',
    }));
    await turns();
    identify('player-1');
    await settleShow(fake.emit);
    expect(await next).toMatchObject({ ok: true, data: { status: 'completed' } });
    expect(fake.prepare.mock.calls[0]?.[0]).toMatchObject({ npa: true });
  });

  it('presents no ad when the answer changes while the ad is loading', async () => {
    const fake = createSdk();
    let audience: AdMobAudience = 'general';
    let load = (): void => {};
    fake.prepare.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => { load = resolve; });
      return { adUnitId: unit };
    });
    const provider = createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1',
      audience: () => audience,
    });
    await provider.requestConsent();
    const shown = provider.bridge.request(bridgeRequest('ads.showRewarded', {
      placementId: 'CONTINUE', idempotencyKey: 'operation-1',
    }));
    await turns();
    expect(fake.prepare).toHaveBeenCalledOnce();
    // The game learns it is talking to a child before the general-audience ad arrives.
    audience = 'child';
    load();
    expect(await shown).toMatchObject({ ok: true, data: { status: 'unavailable', rewardGranted: false } });
    expect(fake.show).not.toHaveBeenCalled();
    expect(fake.listenerCount()).toBe(0);
    expect((await provider.getAvailability()).rewardedAds).toBe('action-required');
  });

  it.each([
    ['throws', (): AdMobAudience => {
      throw new Error('storage unavailable');
    }],
    // An untyped game may return nothing, or a value this provider does not know.
    ['is not an audience', (): AdMobAudience => JSON.parse('"adult"') as AdMobAudience],
  ])('treats an answer that %s as restricted', async (_case, audience) => {
    const fake = createSdk();
    const provider = createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1', audience,
    });
    expect(await provider.requestConsent()).toBe(true);
    expect(fake.sdk.initialize).toHaveBeenCalledExactlyOnceWith({
      tagForChildDirectedTreatment: false, tagForUnderAgeOfConsent: true,
    });
    expect(fake.sdk.requestConsentInfo).toHaveBeenCalledExactlyOnceWith({ tagForUnderAgeOfConsent: true });
    const result = provider.bridge.request(bridgeRequest('ads.showRewarded', {
      placementId: 'CONTINUE', idempotencyKey: 'operation-1',
    }));
    await settleShow(fake.emit);
    expect(await result).toMatchObject({ ok: true, data: { status: 'completed' } });
    expect(fake.prepare.mock.calls[0]?.[0]).toMatchObject({ npa: true });
  });

  it('keeps the SDK configuration with the consent request that privacy options interrupt', async () => {
    const fake = createSdk();
    fake.setPrivacyRequired(true);
    let audience: AdMobAudience = 'general';
    const provider = createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1',
      audience: () => audience,
    });
    await provider.requestConsent();
    let release = (): void => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    const answer = vi.mocked(fake.sdk.requestConsentInfo).getMockImplementation();
    vi.mocked(fake.sdk.requestConsentInfo).mockImplementationOnce(async (options) => {
      await held;
      return answer!(options);
    });
    audience = 'child';
    const consent = provider.requestConsent();
    await turns();
    // Settings open the privacy message for another answer while that request waits.
    audience = 'general';
    const options = provider.showPrivacyOptions();
    await turns();
    expect(fake.sdk.showPrivacyOptionsForm).not.toHaveBeenCalled();
    audience = 'child';
    release();
    await consent;
    await options;
    expect(fake.sdk.showPrivacyOptionsForm).toHaveBeenCalledOnce();
    // Ads are ready only with the SDK configured for the audience consent was answered for.
    expect((await provider.getAvailability()).rewardedAds).toBe('available');
    expect(fake.sdk.initialize).toHaveBeenLastCalledWith({
      tagForChildDirectedTreatment: true, tagForUnderAgeOfConsent: false, maxAdContentRating: 'General',
    });
    expect(fake.sdk.requestConsentInfo).toHaveBeenLastCalledWith({ tagForUnderAgeOfConsent: true });
  });

  it('asks again after another provider configured the same SDK for its own audience', async () => {
    const fake = createSdk();
    const child = createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1', audience: () => 'child',
    });
    const general = createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1', audience: () => 'general',
    });
    await child.requestConsent();
    await general.requestConsent();
    // The SDK now carries the general configuration, so the child provider has nothing to show yet.
    expect((await child.getAvailability()).rewardedAds).toBe('action-required');
    const refused = await child.bridge.request(bridgeRequest('ads.showRewarded', {
      placementId: 'CONTINUE', idempotencyKey: 'operation-1',
    }));
    expect(refused).toMatchObject({ ok: true, data: { status: 'unavailable', rewardGranted: false } });
    expect(fake.prepare).not.toHaveBeenCalled();

    expect(await child.requestConsent()).toBe(true);
    expect(fake.sdk.initialize).toHaveBeenLastCalledWith({
      tagForChildDirectedTreatment: true, tagForUnderAgeOfConsent: false, maxAdContentRating: 'General',
    });
    expect((await general.getAvailability()).rewardedAds).toBe('action-required');
    const result = child.bridge.request(bridgeRequest('ads.showRewarded', {
      placementId: 'CONTINUE', idempotencyKey: 'operation-2',
    }));
    await settleShow(fake.emit);
    expect(await result).toMatchObject({ ok: true, data: { status: 'completed' } });
    expect(fake.prepare.mock.calls[0]?.[0]).toMatchObject({ npa: true });
  });

  it('reports whether the privacy message must stay reachable', async () => {
    const fake = createSdk();
    const provider = createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1',
      audience: () => 'general',
    });
    expect(provider.privacyOptionsRequired()).toBe(false);
    fake.setPrivacyRequired(true);
    await provider.requestConsent();
    expect(provider.privacyOptionsRequired()).toBe(true);
    await provider.showPrivacyOptions();
    expect(fake.sdk.showPrivacyOptionsForm).toHaveBeenCalledOnce();
    fake.setPrivacyRequired(false);
    await provider.requestConsent();
    expect(provider.privacyOptionsRequired()).toBe(false);
  });

  it('asks the privacy message without starting the SDK, and starts it before the first load', async () => {
    const fake = createSdk();
    const provider = createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1',
      audience: () => 'under-age-of-consent', maxAdContentRating: MaxAdContentRating.General,
      sdkStart: 'before-load',
    });
    expect(await provider.requestConsent()).toBe(true);
    expect(fake.sdk.requestConsentInfo).toHaveBeenCalledExactlyOnceWith({ tagForUnderAgeOfConsent: true });
    expect(fake.sdk.initialize).not.toHaveBeenCalled();
    expect((await provider.getAvailability()).rewardedAds).toBe('available');
    // A preload loads nothing, so it starts nothing either.
    await provider.bridge.request(bridgeRequest('ads.preload', { placementId: 'CONTINUE' }));
    expect(fake.sdk.initialize).not.toHaveBeenCalled();

    const first = provider.bridge.request(bridgeRequest('ads.showRewarded', {
      placementId: 'CONTINUE', idempotencyKey: 'operation-1',
    }));
    await settleShow(fake.emit);
    expect(await first).toMatchObject({ ok: true, data: { status: 'completed' } });
    expect(fake.sdk.initialize).toHaveBeenCalledExactlyOnceWith({
      tagForChildDirectedTreatment: false, tagForUnderAgeOfConsent: true, maxAdContentRating: 'General',
    });
    expect(vi.mocked(fake.sdk.initialize).mock.invocationCallOrder[0])
      .toBeLessThan(fake.prepare.mock.invocationCallOrder[0] ?? 0);
    expect(fake.prepare.mock.calls[0]?.[0]).toMatchObject({ npa: true });

    // The same audience does not start it again, at consent or at the next load.
    await provider.requestConsent();
    const second = provider.bridge.request(bridgeRequest('ads.showRewarded', {
      placementId: 'CONTINUE', idempotencyKey: 'operation-2',
    }));
    await settleShow(fake.emit);
    expect(await second).toMatchObject({ ok: true, data: { status: 'completed' } });
    expect(fake.sdk.initialize).toHaveBeenCalledTimes(1);
  });

  it('configures a late-started SDK for the new audience before the next load, not at consent', async () => {
    const fake = createSdk();
    let audience: AdMobAudience = 'under-age-of-consent';
    const provider = createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1',
      audience: () => audience, sdkStart: 'before-load',
    });
    await provider.requestConsent();
    const restricted = provider.bridge.request(bridgeRequest('ads.showRewarded', {
      placementId: 'CONTINUE', idempotencyKey: 'operation-1',
    }));
    await settleShow(fake.emit);
    await restricted;
    expect(fake.sdk.initialize).toHaveBeenLastCalledWith({
      tagForChildDirectedTreatment: false, tagForUnderAgeOfConsent: true,
    });

    // The player answers the game's age question as an adult.
    audience = 'general';
    expect((await provider.getAvailability()).rewardedAds).toBe('action-required');
    expect(await provider.bridge.request(bridgeRequest('ads.showRewarded', {
      placementId: 'CONTINUE', idempotencyKey: 'operation-2',
    }))).toMatchObject({ ok: true, data: { status: 'unavailable', rewardGranted: false } });
    await provider.requestConsent();
    expect(fake.sdk.requestConsentInfo).toHaveBeenLastCalledWith({ tagForUnderAgeOfConsent: false });
    // Asking again configures nothing by itself.
    expect(fake.sdk.initialize).toHaveBeenCalledTimes(1);
    expect((await provider.getAvailability()).rewardedAds).toBe('available');

    const general = provider.bridge.request(bridgeRequest('ads.showRewarded', {
      placementId: 'CONTINUE', idempotencyKey: 'operation-3',
    }));
    await settleShow(fake.emit);
    await general;
    expect(fake.sdk.initialize).toHaveBeenCalledTimes(2);
    expect(fake.sdk.initialize).toHaveBeenLastCalledWith({
      tagForChildDirectedTreatment: false, tagForUnderAgeOfConsent: false,
    });
    expect(fake.prepare).toHaveBeenCalledTimes(2);
    expect(fake.prepare.mock.calls[1]?.[0]).not.toHaveProperty('npa');
  });

  it('ends a show whose late SDK start failed, and starts it again for the next', async () => {
    const fake = createSdk();
    vi.mocked(fake.sdk.initialize).mockRejectedValueOnce(new Error('native start failed'));
    const provider = createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1',
      audience: () => 'general', sdkStart: 'before-load',
    });
    // Consent does not depend on the ad SDK.
    expect(await provider.requestConsent()).toBe(true);
    expect(await showOnce(provider, 'failed-start')).toMatchObject({
      outcome: 'failed', presentation: 'not-started', eligibility: 'not-earned', reason: 'transient-failure',
    });
    expect(fake.prepare).not.toHaveBeenCalled();
    expect(fake.listenerCount()).toBe(0);
    expect((await provider.getAvailability()).rewardedAds).toBe('available');

    const retried = provider.bridge.request(bridgeRequest('ads.showRewarded', {
      placementId: 'CONTINUE', idempotencyKey: 'operation-2',
    }));
    await settleShow(fake.emit);
    expect(await retried).toMatchObject({ ok: true, data: { status: 'completed' } });
    expect(fake.sdk.initialize).toHaveBeenCalledTimes(2);
  });

  it('loads no ad when the answer changes while a late SDK start is running', async () => {
    const fake = createSdk();
    let audience: AdMobAudience = 'under-age-of-consent';
    let started = (): void => {};
    vi.mocked(fake.sdk.initialize).mockImplementationOnce(
      () => new Promise<void>((resolve) => { started = resolve; }),
    );
    const provider = createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1',
      audience: () => audience, sdkStart: 'before-load',
    });
    await provider.requestConsent();
    const shown = provider.bridge.request(bridgeRequest('ads.showRewarded', {
      placementId: 'CONTINUE', idempotencyKey: 'operation-1',
    }));
    await turns();
    expect(fake.sdk.initialize).toHaveBeenCalledOnce();
    // The player turns personalized ads on while the SDK is still starting for the restricted audience.
    audience = 'general';
    started();
    expect(await shown).toMatchObject({ ok: true, data: { status: 'unavailable', rewardGranted: false } });
    expect(fake.prepare).not.toHaveBeenCalled();
    expect(fake.listenerCount()).toBe(0);
  });

  it('loads no ad when another provider configures the SDK while a late start is running', async () => {
    const fake = createSdk();
    let started = (): void => {};
    vi.mocked(fake.sdk.initialize).mockImplementationOnce(
      () => new Promise<void>((resolve) => { started = resolve; }),
    );
    const late = createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1',
      audience: () => 'child', sdkStart: 'before-load',
    });
    const other = createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1', audience: () => 'general',
    });
    await late.requestConsent();
    const shown = late.bridge.request(bridgeRequest('ads.showRewarded', {
      placementId: 'CONTINUE', idempotencyKey: 'operation-1',
    }));
    await turns();
    expect(fake.sdk.initialize).toHaveBeenCalledOnce();
    // The other provider asks for consent now: its own configuration waits behind the start in flight.
    const asking = other.requestConsent();
    started();
    // The child audience's answer still stands; only the SDK's configuration is no longer its own.
    expect(await shown).toMatchObject({ ok: true, data: { status: 'unavailable', rewardGranted: false } });
    expect(await asking).toBe(true);
    expect(fake.prepare).not.toHaveBeenCalled();
    expect(fake.listenerCount()).toBe(0);
    expect(fake.sdk.initialize).toHaveBeenLastCalledWith({
      tagForChildDirectedTreatment: false, tagForUnderAgeOfConsent: false,
    });

    // Its next show configures the SDK for the child audience again and loads.
    const next = late.bridge.request(bridgeRequest('ads.showRewarded', {
      placementId: 'CONTINUE', idempotencyKey: 'operation-2',
    }));
    await settleShow(fake.emit);
    expect(await next).toMatchObject({ ok: true, data: { status: 'completed' } });
    expect(fake.sdk.initialize).toHaveBeenLastCalledWith({
      tagForChildDirectedTreatment: true, tagForUnderAgeOfConsent: false, maxAdContentRating: 'General',
    });
    expect(fake.prepare.mock.calls[0]?.[0]).toMatchObject({ npa: true });
  });

  it('fails a show whose late SDK start does not finish in time, and starts the SDK again for the next', async () => {
    const fake = createSdk();
    let answerLate = (): void => {};
    vi.mocked(fake.sdk.initialize).mockImplementationOnce(
      () => new Promise<void>((resolve) => { answerLate = resolve; }),
    );
    let audience: AdMobAudience = 'child';
    const provider = createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1',
      audience: () => audience, sdkStart: 'before-load',
    });
    await provider.requestConsent();
    vi.useFakeTimers();
    try {
      const result = showOnce(provider, 'stalled-start');
      await vi.advanceTimersByTimeAsync(29_000);
      expect(fake.listenerCount()).toBeGreaterThan(0);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(await result).toMatchObject({
        outcome: 'failed', presentation: 'not-started', eligibility: 'not-earned', reason: 'transient-failure',
      });
      expect(fake.prepare).not.toHaveBeenCalled();
      expect(fake.listenerCount()).toBe(0);
      expect((await provider.getAvailability()).rewardedAds).toBe('available');

      // The call that never answered has left the queue: the next show, now
      // for another audience, calls the SDK again and loads.
      audience = 'general';
      await provider.requestConsent();
      const next = provider.bridge.request(bridgeRequest('ads.showRewarded', {
        placementId: 'CONTINUE', idempotencyKey: 'operation-2',
      }));
      await settleShow(fake.emit);
      expect(await next).toMatchObject({ ok: true, data: { status: 'completed' } });
      expect(fake.sdk.initialize).toHaveBeenCalledTimes(2);
      expect(fake.prepare).toHaveBeenCalledOnce();
      expect(fake.prepare.mock.calls[0]?.[0]).not.toHaveProperty('npa');

      // The call that was given up answers after all. The SDK may now carry
      // the child configuration again, so the next show configures it anew.
      answerLate();
      const third = provider.bridge.request(bridgeRequest('ads.showRewarded', {
        placementId: 'CONTINUE', idempotencyKey: 'operation-3',
      }));
      await settleShow(fake.emit);
      expect(await third).toMatchObject({ ok: true, data: { status: 'completed' } });
      expect(fake.sdk.initialize).toHaveBeenCalledTimes(3);
      expect(fake.sdk.initialize).toHaveBeenLastCalledWith({
        tagForChildDirectedTreatment: false, tagForUnderAgeOfConsent: false,
      });

      // With nothing answering late, the same audience is not configured again.
      const fourth = provider.bridge.request(bridgeRequest('ads.showRewarded', {
        placementId: 'CONTINUE', idempotencyKey: 'operation-4',
      }));
      await settleShow(fake.emit);
      expect(await fourth).toMatchObject({ ok: true, data: { status: 'completed' } });
      expect(fake.sdk.initialize).toHaveBeenCalledTimes(3);
    } finally { vi.useRealTimers(); }
  });

  it('loads no ad when a start that was given up answers while the next one is running', async () => {
    const fake = createSdk();
    let answerLate = (): void => {};
    let finishSecond = (): void => {};
    vi.mocked(fake.sdk.initialize)
      .mockImplementationOnce(() => new Promise<void>((resolve) => { answerLate = resolve; }))
      .mockImplementationOnce(() => new Promise<void>((resolve) => { finishSecond = resolve; }));
    let audience: AdMobAudience = 'general';
    const provider = createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1',
      audience: () => audience, sdkStart: 'before-load',
    });
    await provider.requestConsent();
    vi.useFakeTimers();
    try {
      const stalled = showOnce(provider, 'stalled-start');
      await vi.advanceTimersByTimeAsync(30_000);
      expect(await stalled).toMatchObject({ outcome: 'failed', presentation: 'not-started' });

      audience = 'child';
      await provider.requestConsent();
      const second = provider.bridge.request(bridgeRequest('ads.showRewarded', {
        placementId: 'CONTINUE', idempotencyKey: 'operation-2',
      }));
      await turns();
      expect(fake.sdk.initialize).toHaveBeenCalledTimes(2);
      // The general start answers while the child one is still running: either may be what the SDK ends up with.
      answerLate();
      await turns();
      finishSecond();
      expect(await second).toMatchObject({ ok: true, data: { status: 'unavailable', rewardGranted: false } });
      expect(fake.prepare).not.toHaveBeenCalled();
      expect(fake.listenerCount()).toBe(0);

      // The next show configures the SDK for the child audience once more, and only then loads.
      const third = provider.bridge.request(bridgeRequest('ads.showRewarded', {
        placementId: 'CONTINUE', idempotencyKey: 'operation-3',
      }));
      await settleShow(fake.emit);
      expect(await third).toMatchObject({ ok: true, data: { status: 'completed' } });
      expect(fake.sdk.initialize).toHaveBeenCalledTimes(3);
      expect(fake.sdk.initialize).toHaveBeenLastCalledWith({
        tagForChildDirectedTreatment: true, tagForUnderAgeOfConsent: false, maxAdContentRating: 'General',
      });
      expect(fake.prepare.mock.calls[0]?.[0]).toMatchObject({ npa: true });
    } finally { vi.useRealTimers(); }
  });

  it('gives up a late start that never answers without failing the default order of another provider', async () => {
    const fake = createSdk();
    vi.mocked(fake.sdk.initialize).mockImplementationOnce(() => new Promise<void>(() => {}));
    const late = createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1',
      audience: () => 'general', sdkStart: 'before-load',
    });
    const other = createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1', audience: () => 'child',
    });
    await late.requestConsent();
    vi.useFakeTimers();
    try {
      const result = showOnce(late, 'stalled-start');
      await vi.advanceTimersByTimeAsync(1_000);
      // The other provider's consent waits behind the start that will never answer.
      const asking = other.requestConsent();
      await vi.advanceTimersByTimeAsync(29_000);
      expect(await result).toMatchObject({ outcome: 'failed', presentation: 'not-started' });
      // Once that start is given up, the other provider's own configuration runs.
      expect(await asking).toBe(true);
      expect(fake.sdk.initialize).toHaveBeenLastCalledWith({
        tagForChildDirectedTreatment: true, tagForUnderAgeOfConsent: false, maxAdContentRating: 'General',
      });
      expect((await other.getAvailability()).rewardedAds).toBe('available');
    } finally { vi.useRealTimers(); }
  });

  it('opens privacy options and sends no configuration without an ad to load', async () => {
    const fake = createSdk();
    fake.setPrivacyRequired(true);
    const provider = createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1', sdkStart: 'before-load',
    });
    await provider.requestConsent();
    await provider.showPrivacyOptions();
    expect(fake.sdk.showPrivacyOptionsForm).toHaveBeenCalledOnce();
    expect(fake.sdk.initialize).not.toHaveBeenCalled();
    expect((await provider.getAvailability()).rewardedAds).toBe('available');

    // No audience and no rating: the SDK starts with its defaults, once, before the load.
    const result = provider.bridge.request(bridgeRequest('ads.showRewarded', {
      placementId: 'CONTINUE', idempotencyKey: 'operation-1',
    }));
    await settleShow(fake.emit);
    expect(await result).toMatchObject({ ok: true, data: { status: 'completed' } });
    expect(fake.sdk.initialize).toHaveBeenCalledExactlyOnceWith();
    expect(fake.prepare.mock.calls[0]?.[0]).not.toHaveProperty('npa');
  });

  it('lets two late-starting providers over one SDK each configure it before their own load', async () => {
    const fake = createSdk();
    const child = createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1',
      audience: () => 'child', sdkStart: 'before-load',
    });
    const general = createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1',
      audience: () => 'general', sdkStart: 'before-load',
    });
    await child.requestConsent();
    await general.requestConsent();
    // Neither waits on the other's configuration: each applies its own right before its load.
    expect((await child.getAvailability()).rewardedAds).toBe('available');
    expect((await general.getAvailability()).rewardedAds).toBe('available');

    const first = child.bridge.request(bridgeRequest('ads.showRewarded', {
      placementId: 'CONTINUE', idempotencyKey: 'operation-1',
    }));
    await settleShow(fake.emit);
    expect(await first).toMatchObject({ ok: true, data: { status: 'completed' } });
    expect(fake.sdk.initialize).toHaveBeenLastCalledWith({
      tagForChildDirectedTreatment: true, tagForUnderAgeOfConsent: false, maxAdContentRating: 'General',
    });
    expect(fake.prepare.mock.calls[0]?.[0]).toMatchObject({ npa: true });

    const second = general.bridge.request(bridgeRequest('ads.showRewarded', {
      placementId: 'CONTINUE', idempotencyKey: 'operation-2',
    }));
    await settleShow(fake.emit);
    expect(await second).toMatchObject({ ok: true, data: { status: 'completed' } });
    expect(fake.sdk.initialize).toHaveBeenLastCalledWith({
      tagForChildDirectedTreatment: false, tagForUnderAgeOfConsent: false,
    });
    expect(fake.prepare.mock.calls[1]?.[0]).not.toHaveProperty('npa');

    const third = child.bridge.request(bridgeRequest('ads.showRewarded', {
      placementId: 'CONTINUE', idempotencyKey: 'operation-3',
    }));
    await settleShow(fake.emit);
    expect(await third).toMatchObject({ ok: true, data: { status: 'completed' } });
    expect(fake.sdk.initialize).toHaveBeenCalledTimes(3);
    expect(fake.prepare.mock.calls[2]?.[0]).toMatchObject({ npa: true });
  });

  it('bounds player identity lookup before touching the native SDK', async () => {
    const fake = createSdk();
    const provider = createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: unit },
      getPlayerId: () => new Promise<string>(() => {}),
    });
    await provider.requestConsent();
    vi.useFakeTimers();
    try {
      const result = provider.bridge.request(bridgeRequest('ads.showRewarded', {
        placementId: 'CONTINUE', idempotencyKey: 'stuck-identity',
      }));
      await vi.advanceTimersByTimeAsync(10_000);
      expect(await result).toMatchObject({
        ok: true, data: { status: 'failed', rewardGranted: false },
      });
      expect(fake.prepare).not.toHaveBeenCalled();
      expect((await provider.getAvailability()).rewardedAds).toBe('available');
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejects SSV fields that the receiver cannot accept before loading an ad', async () => {
    const fake = createSdk();
    const provider = createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1',
    });
    await provider.requestConsent();
    expect(await provider.bridge.request(bridgeRequest('ads.showRewarded', {
      placementId: 'CONTINUE', idempotencyKey: 'x'.repeat(257),
    }))).toMatchObject({ ok: true, data: { status: 'failed' } });
    const badPlayer = createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'x'.repeat(257),
    });
    await badPlayer.requestConsent();
    expect(await badPlayer.bridge.request(bridgeRequest('ads.showRewarded', {
      placementId: 'CONTINUE', idempotencyKey: 'valid',
    }))).toMatchObject({ ok: true, data: { status: 'failed' } });
    expect(fake.prepare).not.toHaveBeenCalled();
  });

  it('bounds listener cleanup and quarantines an uncertain native SDK', async () => {
    const fake = createSdk();
    fake.setRemoveStuck(true);
    const provider = createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1',
    });
    await provider.requestConsent();
    vi.useFakeTimers();
    try {
      const result = provider.bridge.request(bridgeRequest('ads.showRewarded', {
        placementId: 'CONTINUE', idempotencyKey: 'cleanup-stuck',
      }));
      await settleShow(fake.emit);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(await result).toMatchObject({ ok: true, data: { status: 'completed' } });
      expect((await provider.getAvailability()).rewardedAds).toBe('action-required');
    } finally {
      vi.useRealTimers();
    }
  });

  it('leaves an unobserved native presentation pending and blocks another show', async () => {
    const fake = createSdk();
    fake.show.mockImplementation(() => new Promise(() => {}));
    const provider = createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1',
      showTimeoutMs: 1_000,
    });
    await provider.requestConsent();
    vi.useFakeTimers();
    try {
      const result = provider.bridge.request(bridgeRequest('ads.showRewarded', {
        placementId: 'CONTINUE', idempotencyKey: 'timed-out',
      }));
      for (let index = 0; index < 64; index += 1) {
        await Promise.resolve();
      }
      await vi.advanceTimersByTimeAsync(1_000);
      expect(await result).toMatchObject({
        ok: true, data: { status: 'pending', rewardGranted: false },
      });
      expect((await provider.getAvailability()).rewardedAds).toBe('action-required');
      expect(fake.listenerCount()).toBeGreaterThan(0);
      const recreated = createCapacitorAdMobRewardedProvider({
        sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1',
      });
      await recreated.requestConsent();
      expect((await recreated.getAvailability()).rewardedAds).toBe('action-required');
    } finally {
      vi.useRealTimers();
    }
  });

  // Plugin 8.3.2+ settles an unrewarded or failed show by rejecting the show
  // promise just before it emits Dismissed or FailedToShow.
  function rejectingShow(
    fake: ReturnType<typeof createSdk>,
    code: string | undefined,
    then: 'dismissed' | 'failed' | 'none',
  ) {
    fake.show.mockImplementation(() => new Promise((_resolve, reject) => {
      setTimeout(() => {
        reject(Object.assign(new Error(code ?? 'No ad prepared'), code === undefined ? {} : { code }));
        if (then === 'dismissed') {
          setTimeout(() => fake.emit(RewardAdPluginEvents.Dismissed), 0);
        } else if (then === 'failed') {
          setTimeout(() => fake.emit(RewardAdPluginEvents.FailedToShow, { code: 0, message: 'failed' }), 0);
        }
      }, 10);
    }));
  }
  async function showOnce(
    provider: ReturnType<typeof createCapacitorAdMobRewardedProvider>,
    idempotencyKey: string,
  ) {
    return provider.adProvider.show({ placementId: 'CONTINUE', format: 'rewarded', invocationId: idempotencyKey, idempotencyKey });
  }

  it('reports an early close that the plugin rejects as REWARDED_AD_CANCELLED as a closed show', async () => {
    const fake = createSdk();
    rejectingShow(fake, 'REWARDED_AD_CANCELLED', 'dismissed');
    const provider = createCapacitorAdMobRewardedProvider({ sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1' });
    await provider.requestConsent();
    const events: AdPresentationEvent[] = [];
    provider.adProvider.subscribe((event) => { events.push(event); });
    vi.useFakeTimers();
    try {
      const result = showOnce(provider, 'early-close');
      for (let index = 0; index < 64; index += 1) {
        await Promise.resolve();
      }
      fake.emit(RewardAdPluginEvents.Showed);
      await vi.advanceTimersByTimeAsync(20);
      expect(await result).toMatchObject({ outcome: 'shown', presentation: 'closed', eligibility: 'unknown' });
      expect(events.map((event) => event.type)).toEqual(['requested', 'started', 'closed']);
      expect((await provider.getAvailability()).rewardedAds).toBe('available');
      expect(fake.listenerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });

  it('reports a presentation failure that the plugin rejects first as a no-start', async () => {
    const fake = createSdk();
    rejectingShow(fake, 'REWARDED_AD_SHOW_FAILED', 'failed');
    const provider = createCapacitorAdMobRewardedProvider({ sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1' });
    await provider.requestConsent();
    vi.useFakeTimers();
    try {
      const result = showOnce(provider, 'failed-present');
      await vi.advanceTimersByTimeAsync(20);
      expect(await result).toMatchObject({ outcome: 'failed', presentation: 'not-started', eligibility: 'not-earned', reason: 'transient-failure' });
      expect((await provider.getAvailability()).rewardedAds).toBe('available');
      expect(fake.listenerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });

  it('keeps a show rejection with no native close pending after the grace window', async () => {
    const fake = createSdk();
    rejectingShow(fake, undefined, 'none');
    const provider = createCapacitorAdMobRewardedProvider({ sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1' });
    await provider.requestConsent();
    const events: AdPresentationEvent[] = [];
    provider.adProvider.subscribe((event) => { events.push(event); });
    vi.useFakeTimers();
    try {
      const result = showOnce(provider, 'no-close');
      await vi.advanceTimersByTimeAsync(1_000);
      expect(events.map((event) => event.type)).toEqual(['requested']);
      await vi.advanceTimersByTimeAsync(1_100);
      expect(await result).toMatchObject({ outcome: 'pending', presentation: 'unknown', reason: 'outcome-unknown' });
      expect(events.map((event) => event.type)).toEqual(['requested', 'unknown']);
      expect((await provider.getAvailability()).rewardedAds).toBe('action-required');
      fake.emit(RewardAdPluginEvents.Dismissed);
      await vi.advanceTimersByTimeAsync(0);
      expect(events.map((event) => event.type)).toEqual(['requested', 'unknown', 'closed']);
      expect((await provider.getAvailability()).rewardedAds).toBe('available');
    } finally { vi.useRealTimers(); }
  });

  it('does not wait for a close event when the plugin reports another ad already showing', async () => {
    const fake = createSdk();
    rejectingShow(fake, 'REWARDED_AD_ALREADY_SHOWING', 'none');
    const provider = createCapacitorAdMobRewardedProvider({ sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1' });
    await provider.requestConsent();
    vi.useFakeTimers();
    try {
      const result = showOnce(provider, 'already-showing');
      await vi.advanceTimersByTimeAsync(20);
      expect(await result).toMatchObject({ outcome: 'pending', presentation: 'unknown', reason: 'outcome-unknown' });
      expect((await provider.getAvailability()).rewardedAds).toBe('action-required');
    } finally { vi.useRealTimers(); }
  });

  it('does not report a second unknown when the plugin rejects after the display deadline', async () => {
    const fake = createSdk();
    let rejectShow!: (error: unknown) => void;
    fake.show.mockImplementation(() => new Promise((_resolve, reject) => { rejectShow = reject; }));
    const provider = createCapacitorAdMobRewardedProvider({ sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1', showTimeoutMs: 1_000 });
    await provider.requestConsent();
    const events: AdPresentationEvent[] = [];
    provider.adProvider.subscribe((event) => { events.push(event); });
    vi.useFakeTimers();
    try {
      const result = showOnce(provider, 'late-reject');
      await vi.advanceTimersByTimeAsync(1_000);
      expect(await result).toMatchObject({ outcome: 'pending', presentation: 'unknown' });
      rejectShow(Object.assign(new Error('cancelled'), { code: 'REWARDED_AD_CANCELLED' }));
      await vi.advanceTimersByTimeAsync(3_000);
      expect(events.map((event) => event.type)).toEqual(['requested', 'unknown']);
      fake.emit(RewardAdPluginEvents.Dismissed);
      await vi.advanceTimersByTimeAsync(0);
      expect(events.map((event) => event.type)).toEqual(['requested', 'unknown', 'closed']);
    } finally { vi.useRealTimers(); }
  });

  it('times out a stuck native load without opening an unbound ad later', async () => {
    const fake = createSdk();
    fake.prepare.mockImplementation(() => new Promise(() => {}));
    const provider = createCapacitorAdMobRewardedProvider({
      sdk: fake.sdk, adUnits: { CONTINUE: unit }, getPlayerId: () => 'player-1',
    });
    await provider.requestConsent();
    vi.useFakeTimers();
    try {
      const result = provider.bridge.request(bridgeRequest('ads.showRewarded', {
        placementId: 'CONTINUE', idempotencyKey: 'stuck-load',
      }));
      await vi.advanceTimersByTimeAsync(30_000);
      expect(await result).toMatchObject({
        ok: true, data: { status: 'failed', rewardGranted: false },
      });
      expect(fake.show).not.toHaveBeenCalled();
      expect((await provider.getAvailability()).rewardedAds).toBe('action-required');
      expect(fake.listenerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
