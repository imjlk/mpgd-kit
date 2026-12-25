import {
  AdMob,
  AdmobConsentStatus,
  MaxAdContentRating,
  RewardAdPluginEvents,
  type AdMobInitializationOptions,
  type AdMobPlugin,
} from '@capacitor-community/admob';
import { Capacitor } from '@capacitor/core';
import type { BridgeRequest, BridgeResponse } from '@mpgd/bridge';
import { admobClientRewardEvidenceSchema } from '@mpgd/game-services/admob-client-reward';
import {
  admobSsvMaximumBindingFieldLength,
  encodeAdMobSsvCustomData,
} from '@mpgd/game-services/admob-ssv';
import type { RewardedAdResult } from '@mpgd/platform';
import {
  adProtocol,
  adProtocolVersion,
  assertAdPresentationEvent,
  assertAdShowInput,
  assertAdShowResult,
  toAdAdapter,
  type AdAvailability,
  type AdPlacementInput,
  type AdPresentationEvent,
  type AdProvider,
  type AdReason,
  type AdShowInput,
  type AdShowResult,
} from '@mpgd/platform/ads';

import type { CapacitorServiceProvider } from './providers.js';

/** Only the AdMob subpath imports the optional native SDK. */
export type RewardedAdMobSdk = Pick<AdMobPlugin,
  | 'initialize'
  | 'requestConsentInfo'
  | 'showConsentForm'
  | 'showPrivacyOptionsForm'
  | 'prepareRewardVideoAd'
  | 'showRewardVideoAd'
  | 'addListener'
>;

/**
 * Who the next ad is for, as the game knows it. The provider asks the player
 * nothing; the game decides, for example from an age question, and may answer
 * differently later.
 *
 * - `child`: child-directed treatment. Ads are not personalized, no
 *   advertising ID is sent, and ads are held to the General content rating.
 *   The privacy message treats the player as under the age of consent.
 * - `under-age-of-consent`: for a player who is not known to be old enough to
 *   consent, which is also the answer while the game has not asked. Ads are not
 *   personalized and no advertising ID is sent.
 * - `general`: neither tag. Whether ads are personalized follows the consent
 *   that Google's privacy message collects.
 */
export type AdMobAudience = 'child' | 'under-age-of-consent' | 'general';

export interface CreateCapacitorAdMobRewardedProviderInput {
  /** Logical placement IDs mapped to target-specific, game-owned AdMob ad units. */
  readonly adUnits: Readonly<Record<string, string>>;
  /**
   * The audience of the next ad. Read whenever consent is requested and again
   * before an ad is shown: after a different answer rewarded ads are
   * `action-required` until `requestConsent()` runs for it. Any answer other
   * than `general` is treated as restricted. Omit it to send no audience tag,
   * as before this option existed.
   */
  readonly audience?: () => AdMobAudience;
  /** Ads rated above this are excluded. A `child` audience is always held to General. */
  readonly maxAdContentRating?: MaxAdContentRating;
  /**
   * When Google Mobile Ads itself is started. `'with-consent'`, the default,
   * starts and configures it inside `requestConsent()`, before the privacy
   * message is asked. `'before-load'` leaves it alone until an ad is about to
   * load: the privacy message is asked first, and a player who never watches
   * an ad never starts the ad SDK. A start that fails, or does not finish in
   * the time a load is given, ends that show as `failed`, and the next show
   * calls the SDK's start again.
   *
   * On iOS `'before-load'` needs `@capacitor-community/admob` 8.2.0 or newer.
   * An earlier plugin can present the privacy message only after the SDK was
   * started, so until then `requestConsent()` and `showPrivacyOptions()`
   * reject where a message is due. Android has no such limit.
   */
  readonly sdkStart?: 'with-consent' | 'before-load';
  /** Must resolve to the same authenticated player ID used by GameServicesClient. */
  readonly getPlayerId: () => Promise<string> | string;
  /** Test ads do not send Google SSV callbacks; server grants remain pending. */
  readonly isTesting?: boolean;
  readonly sdk?: RewardedAdMobSdk;
  readonly showTimeoutMs?: number;
  /** Used for native no-fill error codes; defaults to Capacitor's platform. */
  readonly target?: 'android' | 'ios';
}

export interface CapacitorAdMobRewardedProvider extends CapacitorServiceProvider {
  readonly adProvider: AdProvider;
  /** Present UMP when required. Call before the gateway advertises ad readiness. */
  requestConsent(): Promise<boolean>;
  /**
   * Whether the last consent answer requires the game to offer a way back to
   * the privacy message. False until `requestConsent()` has answered.
   */
  privacyOptionsRequired(): boolean;
  /** Game settings should expose this when the privacy message requires it. */
  showPrivacyOptions(): Promise<void>;
}

const unitPattern = /^ca-app-pub-\d+\/\d+$/u;
const defaultShowTimeoutMs = 180_000;
const loadTimeoutMs = 30_000;
const preflightTimeoutMs = 10_000;
const listenerCleanupTimeoutMs = 1_000;
// From plugin 8.3.2 a show that ends without a reward rejects just before the
// Dismissed or FailedToShow event that confirms it. Wait this long for that event.
const showRejectionCloseGraceMs = 2_000;
const maximumCustomDataBytes = 1_024;
// The native plugin's rewarded event stream and prepared-ad table are global.
// Coordinate Kit providers sharing one SDK instance, even across gateways.
const activeSdk = new WeakSet<object>();
const uncertainSdk = new WeakSet<object>();
const pendingLoadSdk = new WeakSet<object>();

/**
 * How an SDK's request configuration was last set. It belongs to the SDK, not
 * to a provider: every provider over the same SDK reads and changes this one.
 */
interface SdkConfiguration {
  /** One configuration at a time: each waits for the one before it. */
  queue: Promise<void>;
  /**
   * The options of the last configuration that finished. `undefined` before
   * the first, while one is in flight, after one failed, and after a call
   * that was given up answered late.
   */
  applied: string | undefined;
  /**
   * Answers from native calls that were given up. Each may have changed the
   * configuration after a later call did, so what the SDK carries is unknown.
   */
  lateAnswers: number;
}
const sdkConfigurations = new WeakMap<object, SdkConfiguration>();
type AdEventBody<T = AdPresentationEvent> = T extends AdPresentationEvent
  ? Omit<T, 'providerId' | 'invocationId' | 'sequence'> : never;

function response(input: BridgeRequest, result: RewardedAdResult | undefined): BridgeResponse {
  return { id: input.id, ok: true, data: result };
}

function failure(input: BridgeRequest, code: string, retryable = false): BridgeResponse {
  return { id: input.id, ok: false, error: { code, message: code, retryable } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isRewardItem(value: unknown): boolean {
  return isRecord(value)
    && typeof value.type === 'string'
    && value.type.length > 0
    && typeof value.amount === 'number'
    && Number.isFinite(value.amount)
    && value.amount > 0;
}

class PreflightTimeoutError extends Error {}

async function withTimeout<T>(
  promise: Promise<T>,
  milliseconds: number,
  onLate?: (value: T) => Promise<void> | void,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let expired = false;
  const watched = promise.then((value) => {
    if (expired && onLate !== undefined) {
      void Promise.resolve().then(() => onLate(value)).catch(() => undefined);
    }
    return value;
  });
  try {
    return await Promise.race([
      watched,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          expired = true;
          reject(new PreflightTimeoutError('AdMob preflight timed out.'));
        }, milliseconds);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

/**
 * Opt-in rewarded-only provider. The SDK's SSV options are attached when an
 * operation is shown, never to an earlier unbound preload. A local reward
 * callback is only a signal to ask the backend; it is not a ledger grant.
 */
export function createCapacitorAdMobRewardedProvider(
  input: CreateCapacitorAdMobRewardedProviderInput,
): CapacitorAdMobRewardedProvider {
  const sdk = input.sdk ?? AdMob;
  const showTimeoutMs = input.showTimeoutMs ?? defaultShowTimeoutMs;
  if (!Number.isSafeInteger(showTimeoutMs) || showTimeoutMs < 1_000 || showTimeoutMs > 300_000) {
    throw new Error('AdMob show timeout must be between 1 and 300 seconds.');
  }

  const adUnits = new Map<string, string>();
  for (const [placementId, unit] of Object.entries(input.adUnits)) {
    if (placementId.trim() === '' || !unitPattern.test(unit)) {
      throw new Error(
        'AdMob rewarded placements require non-empty IDs and production-format ad units.',
      );
    }
    adUnits.set(placementId, unit);
  }
  if (adUnits.size === 0) {
    throw new Error('AdMob rewarded provider requires at least one ad unit.');
  }

  const startsBeforeLoad = input.sdkStart === 'before-load';
  let consentTask: Promise<boolean> | undefined;
  let canRequestAds = false;
  /** The audience `canRequestAds` was answered for. */
  let consentAudience: AdMobAudience | undefined;
  let privacyOptionsRequired = false;

  // A game answer that cannot be read, or is none of the three, is the
  // restricted one, never the general.
  const readAudience = (): AdMobAudience | undefined => {
    if (input.audience === undefined) {
      return undefined;
    }
    try {
      const answer: unknown = input.audience();
      return answer === 'general' || answer === 'child' ? answer : 'under-age-of-consent';
    } catch {
      return 'under-age-of-consent';
    }
  };
  const initializationFor = (
    audience: AdMobAudience | undefined,
  ): AdMobInitializationOptions | undefined => {
    const rating = audience === 'child' ? MaxAdContentRating.General : input.maxAdContentRating;
    if (audience === undefined && rating === undefined) {
      return undefined;
    }
    return {
      // Google asks that the two tags are never both true; the child tag alone
      // already covers what the under-age tag does.
      ...(audience === undefined ? {} : {
        tagForChildDirectedTreatment: audience === 'child',
        tagForUnderAgeOfConsent: audience !== 'child' && audience !== 'general',
      }),
      ...(rating === undefined ? {} : { maxAdContentRating: rating }),
    };
  };

  const sdkConfiguration = (): SdkConfiguration => {
    let configuration = sdkConfigurations.get(sdk);
    if (configuration === undefined) {
      configuration = { queue: Promise.resolve(), applied: undefined, lateAnswers: 0 };
      sdkConfigurations.set(sdk, configuration);
    }
    return configuration;
  };
  const configurationKey = (audience: AdMobAudience | undefined): string =>
    JSON.stringify(initializationFor(audience) ?? null);

  // The plugin sets the request configuration each time it is initialized, so
  // a changed audience is applied by initializing again. The calls run one
  // after another: two native calls in flight could finish in either order and
  // leave the SDK configured for the earlier audience.
  /**
   * Configures the SDK for `audience`, after the configurations queued before
   * it. With `deadlineMs`, a native call that has not answered by then is given
   * up: the configuration fails and leaves the queue, so the next one calls the
   * SDK again instead of waiting behind a call that may never answer.
   *
   * A call that was given up is still in flight beside the ones that follow.
   * When it answers, the SDK may carry its configuration instead of a later
   * one, so nothing is taken as applied: a configuration that was running
   * then finishes without marking the SDK, and the next one calls it again.
   */
  const initialize = (audience: AdMobAudience | undefined, deadlineMs?: number): Promise<void> => {
    const configuration = sdkConfiguration();
    const options = initializationFor(audience);
    const key = configurationKey(audience);
    const task = configuration.queue.catch(() => undefined).then(async () => {
      if (configuration.applied === key) {
        return;
      }
      // A call that fails, or is given up, may still have changed the configuration.
      configuration.applied = undefined;
      const lateAnswers = configuration.lateAnswers;
      const started = options === undefined ? sdk.initialize() : sdk.initialize(options);
      if (deadlineMs === undefined) {
        await started;
      } else {
        let givenUp = false;
        const answered = (): void => {
          if (givenUp) {
            configuration.lateAnswers += 1;
            configuration.applied = undefined;
          }
        };
        void started.then(answered, answered);
        try {
          await withTimeout(started, deadlineMs);
        } catch (error) {
          givenUp = error instanceof PreflightTimeoutError;
          throw error;
        }
      }
      if (configuration.lateAnswers === lateAnswers) {
        configuration.applied = key;
      }
    });
    configuration.queue = task;
    return task;
  };

  const requestConsentOnce = (): Promise<boolean> => {
    if (consentTask === undefined) {
      consentTask = (async () => {
        canRequestAds = false;
        const audience = readAudience();
        if (!startsBeforeLoad) {
          await initialize(audience);
        }
        let info = await (audience === undefined
          ? sdk.requestConsentInfo()
          : sdk.requestConsentInfo({ tagForUnderAgeOfConsent: audience !== 'general' }));
        if (info.status === AdmobConsentStatus.REQUIRED && info.isConsentFormAvailable) {
          info = await sdk.showConsentForm();
        }
        canRequestAds = info.canRequestAds === true;
        consentAudience = audience;
        privacyOptionsRequired = info.privacyOptionsRequirementStatus === 'REQUIRED';
        return canRequestAds;
      })().finally(() => { consentTask = undefined; });
    }
    return consentTask;
  };
  /** Consent was answered, and for the audience the game names now. */
  const consentAnswered = (): boolean => canRequestAds && readAudience() === consentAudience;
  /** The SDK carries the configuration of the audience consent was answered for. */
  const configuredForConsent = (): boolean =>
    sdkConfiguration().applied === configurationKey(consentAudience);
  /**
   * Consent was answered for the audience the game names now, and the SDK is
   * still configured for that same audience: another provider over the same
   * SDK may have configured it for its own since. A provider that starts the
   * SDK before each load configures it there instead, so only the answer counts.
   */
  const consentReady = (): boolean => consentAnswered()
    && (startsBeforeLoad || configuredForConsent());
  // A caller may join a request that began for an earlier answer, or another
  // call may have configured the SDK meanwhile; ask once more for the current one.
  const requestConsent = async (): Promise<boolean> => {
    const allowed = await requestConsentOnce();
    // A refusal stands only for the audience it was given for.
    if (consentReady() || !allowed && readAudience() === consentAudience) {
      return allowed;
    }
    return await requestConsentOnce() && consentReady();
  };

  const providerId = 'admob-rewarded';
  const nativeTarget = input.target ?? Capacitor.getPlatform();
  const listeners = new Set<(event: AdPresentationEvent) => void>();
  const availability = (request: AdPlacementInput): AdAvailability => {
    if (request.format !== 'rewarded') {
      return { state: 'unsupported', reason: 'unsupported' };
    }
    if (!adUnits.has(request.placementId)) {
      return {
        state: 'configuration-required',
        reason: 'configuration-required',
      };
    }
    if (!consentReady() || uncertainSdk.has(sdk) || pendingLoadSdk.has(sdk)) {
      return {
        state: 'action-required',
        reason: 'action-required',
      };
    }
    if (activeSdk.has(sdk)) {
      return { state: 'temporarily-unavailable', reason: 'busy' };
    }
    return { state: 'available' };
  };
  const show = async (supplied: AdShowInput): Promise<AdShowResult> => {
    const request = assertAdShowInput(supplied);
    const available = availability(request);
    const result = (
      state: Omit<AdShowResult, 'providerId' | 'invocationId' | 'format'>,
    ): AdShowResult =>
      assertAdShowResult({
        providerId,
        invocationId: request.invocationId,
        format: request.format,
        ...state,
      });
    const noStart = (reason: AdReason, outcome: 'failed' | 'unavailable' = 'failed') => result({
      outcome,
      presentation: 'not-started',
      eligibility: request.format === 'rewarded' ? 'not-earned' : 'not-applicable',
      reason,
    });
    if (available.state !== 'available') {
      return noStart(available.reason ?? 'unsupported', 'unavailable');
    }
    if (request.idempotencyKey.length > admobSsvMaximumBindingFieldLength
      || request.placementId.length > admobSsvMaximumBindingFieldLength) {
      return noStart('transient-failure');
    }
    const adId = adUnits.get(request.placementId);
    if (adId === undefined) {
      return noStart('configuration-required', 'unavailable');
    }
    // The audience consent was just checked for; this ad is requested for it.
    const audience = consentAudience;
    activeSdk.add(sdk);
    let sequence = 0;
    let started = false;
    let displayCalled = false;
    let closed = false;
    let rewardEarned = false;
    let loadTimedOut = false;
    let listenerTimedOut = false;
    let loadFailure: AdReason = 'transient-failure';
    let timer: ReturnType<typeof setTimeout> | undefined;
    let rejectionTimer: ReturnType<typeof setTimeout> | undefined;
    let loadTimer: ReturnType<typeof setTimeout> | undefined;
    const handles: Array<{ remove(): Promise<void> }> = [];
    const candidate = { schema: admobClientRewardEvidenceSchema, payload: { adUnitId: adId } };
    const emit = (event: AdEventBody) => {
      const published = assertAdPresentationEvent({
        ...event,
        providerId,
        invocationId: request.invocationId,
        sequence: ++sequence,
      });
      for (const listener of [...listeners]) {
        try {
          void Promise.resolve(listener(published)).catch(() => undefined);
        } catch { /* Native observation must continue. */ }
      }
    };
    let cleanupTask: Promise<void> | undefined;
    const cleanup = (): Promise<void> => {
      cleanupTask ??= (async () => {
        const settled = await Promise.allSettled(handles.map((handle) =>
          withTimeout(Promise.resolve().then(() => handle.remove()), listenerCleanupTimeoutMs)));
        if (settled.some((entry) => entry.status === 'rejected')) { uncertainSdk.add(sdk); }
        activeSdk.delete(sdk);
      })();
      return cleanupTask;
    };
    const earned = (reward: unknown) => {
      // Global Rewarded events lack invocation identity. Only the original
      // show promise can bind a late earned callback to this operation.
      if (!displayCalled || rewardEarned || !isRewardItem(reward)) {
        return;
      }
      rewardEarned = true;
      emit({ type: 'reward-earned', evidence: candidate });
    };
    let terminalSettled = false;
    let finish!: (value: 'dismissed' | 'failed' | 'timeout') => void;
    const terminal = new Promise<'dismissed' | 'failed' | 'timeout'>((resolve) => {
      finish = (value) => { terminalSettled = true; resolve(value); };
    });
    const close = (failed: boolean) => {
      if (!displayCalled || closed) {
        return;
      }
      closed = true;
      uncertainSdk.delete(sdk);
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      if (rejectionTimer !== undefined) {
        clearTimeout(rejectionTimer);
      }
      emit(failed ? { type: 'failed', reason: 'transient-failure' } : { type: 'closed' });
      finish(failed ? 'failed' : 'dismissed');
      // Also runs after the caller-facing promise has already returned pending.
      void cleanup();
    };
    try {
      const playerId = await withTimeout(
        Promise.resolve().then(() => input.getPlayerId()),
        preflightTimeoutMs,
      );
      if (typeof playerId !== 'string' || playerId.trim() === ''
        || playerId.length > admobSsvMaximumBindingFieldLength) {
        return noStart('transient-failure');
      }
      const customData = encodeAdMobSsvCustomData({
        playerId,
        placementId: request.placementId,
        idempotencyKey: request.idempotencyKey,
      });
      if (new TextEncoder().encode(customData).byteLength > maximumCustomDataBytes) {
        return noStart('transient-failure');
      }
      const listen = async (promise: Promise<{ remove(): Promise<void> }>) => {
        try {
          handles.push(await withTimeout(promise, preflightTimeoutMs, (handle) => handle.remove()));
        } catch (error) {
          listenerTimedOut = error instanceof PreflightTimeoutError;
          throw error;
        }
      };
      await listen(
        sdk.addListener(RewardAdPluginEvents.Dismissed, () => queueMicrotask(() => close(false))),
      );
      await listen(sdk.addListener(RewardAdPluginEvents.FailedToShow, () => close(true)));
      await listen(
        sdk.addListener(RewardAdPluginEvents.Showed, () => {
          if (displayCalled && !closed && !started) {
            started = true;
            emit({ type: 'started' });
          }
        }),
      );
      await listen(
        sdk.addListener(RewardAdPluginEvents.FailedToLoad, (error) => {
          // Android NO_FILL is 3 in both the legacy SDK (AdMob 8) and the
          // Next-Gen SDK (AdMob 9); 9 is the legacy mediation no-fill.
          if (
            nativeTarget === 'android' && (error.code === 3 || error.code === 9) || nativeTarget === 'ios' && error.code === 1
          ) {
            loadFailure = 'no-fill';
          }
        }),
      );
      // The game may have answered differently, or the SDK may have been
      // configured again, while this show was getting ready.
      if (!consentReady() || consentAudience !== audience) {
        return noStart('action-required', 'unavailable');
      }
      if (startsBeforeLoad) {
        // The privacy message has allowed this request; the SDK starts, or is
        // configured again for this ad's audience, only now. The start is given
        // as long as a load is, before the load's own deadline begins: the
        // native call by its own deadline, so that a call that never answers
        // does not hold up the next show's start, and the wait as a whole,
        // which also covers configurations another provider queued first.
        await withTimeout(initialize(audience, loadTimeoutMs), loadTimeoutMs);
        // The answer may have changed, or another provider over the same SDK
        // may have begun configuring it, while that ran.
        if (!consentAnswered() || consentAudience !== audience || !configuredForConsent()) {
          return noStart('action-required', 'unavailable');
        }
      }
      const preparation = sdk.prepareRewardVideoAd({
        adId,
        ...(input.isTesting === undefined ? {} : { isTesting: input.isTesting }),
        ...(audience === undefined || audience === 'general' ? {} : { npa: true }),
        ssv: { userId: playerId, customData },
      });
      void preparation.then(
        () => {
          if (loadTimedOut) {
            pendingLoadSdk.delete(sdk);
          }
        },
        () => {
          if (loadTimedOut) {
            pendingLoadSdk.delete(sdk);
          }
        },
      );
      const loaded = await Promise.race([
        preparation,
        new Promise<never>((_resolve, reject) => {
          loadTimer = setTimeout(() => { loadTimedOut = true; pendingLoadSdk.add(sdk); reject(new Error('AdMob load timed out.')); }, loadTimeoutMs);
        }),
      ]);
      if (loadTimer !== undefined) {
        clearTimeout(loadTimer);
        loadTimer = undefined;
      }
      if (typeof loaded.adUnitId !== 'string' || !unitPattern.test(loaded.adUnitId)) {
        return noStart('transient-failure');
      }
      // The answer may also have changed while the ad was loading. An ad
      // requested for the earlier audience is not presented to the new one.
      // The SDK's configuration is not read again here: the request already
      // carried the one it was made under.
      if (readAudience() !== audience) {
        return noStart('action-required', 'unavailable');
      }
      // At this point SSV is attached to the original operation. Lookup correlation
      // is useful even when the caller's deadline precedes an earned SDK callback.
      emit({ type: 'requested', claimEvidence: candidate });
      displayCalled = true;
      timer =
        setTimeout(() => { uncertainSdk.add(sdk); emit({ type: 'unknown' }); finish('timeout'); }, showTimeoutMs);
      const unknownOutcome = () => {
        if (!closed && !terminalSettled) {
          uncertainSdk.add(sdk);
          emit({
            type: 'unknown',
          });
          finish('timeout');
        }
      };
      let showing: Promise<unknown>;
      let invocationThrew = false;
      try {
        showing = sdk.showRewardVideoAd({ adId: loaded.adUnitId });
      } catch {
        invocationThrew = true;
        showing = Promise.reject(new Error('AdMob show invocation failed.'));
      }
      void showing.then((reward) => earned(reward), (error: unknown) => {
        // Promise rejection alone is not a native close observation. Plugin
        // 8.3.2+ rejects an unrewarded close or a failed presentation right
        // before the Dismissed/FailedToShow event, so give that event a moment.
        // An already-showing ad's events belong to another show: do not wait.
        if (closed || terminalSettled || rejectionTimer !== undefined) { return; }
        if (invocationThrew || isRecord(error) && error.code === 'REWARDED_AD_ALREADY_SHOWING') {
          unknownOutcome();
          return;
        }
        rejectionTimer = setTimeout(unknownOutcome, showRejectionCloseGraceMs);
      });
      const outcome = await terminal;
      if (outcome === 'failed') {
        if (!started && !rewardEarned) {
          return noStart('transient-failure');
        }
        return result({
          outcome: 'failed',
          presentation: 'closed',
          eligibility: rewardEarned ? 'eligible' : 'unknown',
          reason: 'transient-failure',
          claimEvidence: candidate,
          ...(rewardEarned ? { evidence: candidate } : {}),
        });
      }
      const eligibility = rewardEarned ? 'eligible' : 'unknown';
      return result({
        outcome: outcome === 'timeout' ? 'pending' : 'shown',
        presentation: outcome === 'timeout' ? 'unknown' : 'closed',
        eligibility,
        ...(outcome === 'timeout' ? { reason: 'outcome-unknown' } : {}),
        claimEvidence: candidate,
        ...(rewardEarned ? { evidence: candidate } : {}),
      });
    } catch {
      if (displayCalled && !closed) {
        terminalSettled = true;
        uncertainSdk.add(sdk);
        emit({ type: 'unknown' });
        return result({
          outcome: 'pending',
          presentation: 'unknown',
          eligibility: rewardEarned ? 'eligible' : 'unknown',
          reason: 'outcome-unknown',
          claimEvidence: candidate,
          ...(rewardEarned ? { evidence: candidate } : {}),
        });
      }
      if (listenerTimedOut) {
        uncertainSdk.add(sdk);
      }
      return noStart(loadFailure);
    } finally {
      if (loadTimer !== undefined) {
        clearTimeout(loadTimer);
      }
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      if (rejectionTimer !== undefined) {
        clearTimeout(rejectionTimer);
      }
      // A caller deadline cannot remove the only native close observer. Keep
      // listeners/ownership until a definitive close, and release only this SDK.
      if (!displayCalled || closed) {
        await cleanup();
      }
    }
  };
  const adProvider: AdProvider = {
    id: providerId,
    protocol: adProtocol,
    protocolVersion: adProtocolVersion,
    rewardSignal: 'delayed',
    getAvailability: async (request) => availability(request),
    async preload(request) {
      const available = availability(request);
      return available.state === 'available'
        ? { status: 'deferred' }
        : { status: 'unavailable', reason: available.reason ?? 'unsupported' };
    },
    show,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  const legacy = toAdAdapter(adProvider);

  return {
    id: 'admob-rewarded',
    adProvider,
    features: ['rewardedAds'],
    methods: ['ads.preload', 'ads.showRewarded'],
    async getAvailability() {
      if (uncertainSdk.has(sdk) || pendingLoadSdk.has(sdk) || !consentReady()) {
        return { rewardedAds: 'action-required' };
      }
      return { rewardedAds: activeSdk.has(sdk) ? 'temporarily-unavailable' : 'available' };
    },
    requestConsent,
    privacyOptionsRequired: () => privacyOptionsRequired,
    async showPrivacyOptions() {
      if (!privacyOptionsRequired) {
        return;
      }
      canRequestAds = false;
      // A consent request in flight owns the SDK configuration until it ends.
      await consentTask?.catch(() => undefined);
      canRequestAds = false;
      // The message needs a started SDK, not another configuration of one.
      // A provider that starts the SDK before each load opens it without one.
      if (!startsBeforeLoad && sdkConfiguration().applied === undefined) {
        await initialize(readAudience());
      }
      try {
        await sdk.showPrivacyOptionsForm();
      } finally {
        await requestConsent();
      }
    },
    bridge: {
      async request(request) {
        if (request.method === 'ads.preload') {
          const payload = request.payload;
          if (!isRecord(payload)
            || (payload.format !== undefined && payload.format !== 'rewarded')
            || typeof payload.placementId !== 'string'
            || !adUnits.has(payload.placementId)) {
            return failure(request, 'ADMOB_PLACEMENT_INVALID');
          }
          // Preloading an unbound ad would omit the operation's SSV key.
          return response(request, undefined);
        }
        if (request.method !== 'ads.showRewarded' || !isRecord(request.payload)
          || typeof request.payload.placementId !== 'string'
          || typeof request.payload.idempotencyKey !== 'string') {
          return failure(request, 'ADMOB_REQUEST_INVALID');
        }
        return response(request, await legacy.showRewarded({
          placementId: request.payload.placementId,
          idempotencyKey: request.payload.idempotencyKey,
        }));
      },
    },
  };
}
