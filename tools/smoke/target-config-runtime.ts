import assert from 'node:assert/strict';

import type { AdPlacements, ProductCatalog } from '@mpgd/catalog';
import {
  createUnsupportedCommerceCapabilities,
  type PlatformGateway,
  type PlatformTarget,
} from '@mpgd/platform';
import type { CommerceCapabilities } from '@mpgd/platform/commerce';

import { createBrowserPlatformGateway } from '../../adapters/browser/src/index';
import { createVerse8PlatformGateway } from '../../adapters/verse8/src/index';
import { assertRuntimeTargetConfigMatrix as assertStarterMatrix } from '../../examples/phaser-starter/vite.runtime-target-config';
import { assertRuntimeTargetConfigMatrix as assertTemplateMatrix } from '../../packages/cli/templates/phaser-game/vite.runtime-target-config';
import { resolveTargetMpgdLocale } from '../../packages/i18n/src/index';
import {
  createEffectiveTargetConfig,
  getEffectiveAdPlacementConfig,
  getEffectiveProductConfig,
} from '../../packages/target-config/src/effective';
import {
  getTargetConfig,
  isPlatformFeatureEnabled,
  isTargetConfiguredGateway,
  normalizeTargetIntegrationConfig,
  platformFeatures,
  targetIntegrations,
  withTargetAvailability,
  type TargetConfigMatrix,
  type TargetConfiguredGateway,
} from '../../packages/target-config/src/runtime';
import { readJsonFile } from '../io';

const targetConfigMatrix = readJsonFile(
  'packages/target-config/targets.json',
) as TargetConfigMatrix;
const adPlacements = readJsonFile('packages/catalog/placements.json') as AdPlacements;
const productCatalog = readJsonFile('packages/catalog/catalog.json') as ProductCatalog;

for (const validate of [assertStarterMatrix, assertTemplateMatrix]) {
  for (const field of ['subscriptions', 'nativeLeaderboard', 'remoteLeaderboard']) {
    const invalid = structuredClone(targetConfigMatrix) as unknown as {
      targets: Record<string, { features: Record<string, unknown> }>;
    };
    const android = invalid.targets.android;
    assert.ok(android);
    android.features[field] = 'false';
    assert.throws(() => validate(invalid), new RegExp(`features\\.${field} must be a boolean`));
  }
  const badAuthority = structuredClone(targetConfigMatrix) as unknown as {
    targets: Record<string, { release: Record<string, unknown> }>;
  };
  const web = badAuthority.targets['web-preview'];
  assert.ok(web);
  web.release.billingAuthority = 'bank';
  assert.throws(() => validate(badAuthority), /release\.billingAuthority has unsupported value/u);
  web.release.billingAuthority = 'host';
  assert.ok(validate(badAuthority));
}

const configTargets = [
  'web-preview',
  'microsoft-store',
  'verse8',
  'android',
  'ios',
  'ait',
  'reddit',
] as const;

for (const target of configTargets) {
  await verifyConfigTarget(target);
}

console.log(`Target config runtime smoke passed: ${configTargets.join(', ')}`);

async function verifyConfigTarget(configTarget: (typeof configTargets)[number]): Promise<void> {
  const platformTarget = platformTargetForConfig(configTarget);
  const targetGateway = createTargetGateway(platformTarget);
  const config = getTargetConfig(targetConfigMatrix, configTarget);
  const effectiveConfig = createEffectiveTargetConfig({
    target: configTarget,
    targetConfigVersion: targetConfigMatrix.version,
    config,
    catalog: productCatalog,
    adPlacements,
  });
  const gateway = withTargetAvailability(targetGateway.gateway, config, {
    configTarget,
    effectiveConfig,
    adPlacements: adPlacements.placements.map((placement) => ({
      id: placement.id,
      type: placement.type,
    })),
    resolveAdPlacementType(placementId) {
      return adPlacements.placements.find((placement) => placement.id === placementId)?.type;
    },
  });

  assertEqual(
    isTargetConfiguredGateway(gateway),
    true,
    `${configTarget} should expose target config runtime`,
  );

  const runtime = await gateway.getTargetRuntime();

  assertEqual(runtime.configTarget, configTarget, `${configTarget} config target should match`);
  assertEqual(
    runtime.effectiveConfig,
    effectiveConfig,
    `${configTarget} effective config should be exposed`,
  );

  for (const feature of platformFeatures) {
    const featureRuntime = runtime.features[feature];

    assertEqual(
      featureRuntime.targetEnabled,
      isPlatformFeatureEnabled(config, feature),
      `${configTarget} ${feature} config should match`,
    );
    assertEqual(
      featureRuntime.enabled,
      featureRuntime.targetEnabled && featureRuntime.capabilitySupported,
      `${configTarget} ${feature} enabled state should follow target config and capability`,
    );
  }

  const integrationConfig = normalizeTargetIntegrationConfig(config.integrations);
  const expectedPresentationMode = integrationConfig.presentationMode;

  assertEqual(
    runtime.presentationMode,
    expectedPresentationMode,
    `${configTarget} presentation mode should match its runtime surface`,
  );

  for (const integration of targetIntegrations) {
    const integrationRuntime = runtime.integrations[integration];
    const expectedConfiguredState = integrationConfig[integration];
    const expectedAdapterSupported = supportsIntegration(targetGateway.gateway, integration);
    // Explicit opt-outs take precedence even when a provider is absent.
    let expectedRuntimeState = expectedConfiguredState;
    if (
      !expectedAdapterSupported &&
      expectedConfiguredState !== 'disabled' &&
      expectedConfiguredState !== 'unsupported'
    ) {
      expectedRuntimeState = 'unsupported';
    }

    assertEqual(
      integrationRuntime.configuredState,
      expectedConfiguredState,
      `${configTarget} ${integration} configured state should match`,
    );
    assertEqual(
      integrationRuntime.adapterSupported,
      expectedAdapterSupported,
      `${configTarget} ${integration} adapter support should match gateway methods`,
    );
    assertEqual(
      integrationRuntime.state,
      expectedRuntimeState,
      `${configTarget} ${integration} runtime state should include adapter support`,
    );
  }

  assertEqual(
    gateway.identity.getSession !== undefined,
    targetGateway.gateway.identity.getSession !== undefined,
    `${configTarget} should preserve identity session lookup`,
  );
  assertEqual(
    gateway.identity.requestUpgrade !== undefined,
    runtime.integrations.identityUpgrade.state === 'available',
    `${configTarget} identity upgrade should be clamped by availability`,
  );
  assertEqual(
    gateway.presentation !== undefined,
    runtime.integrations.presentation.state === 'available',
    `${configTarget} presentation should be clamped by availability`,
  );
  assertEqual(
    gateway.sharing !== undefined,
    runtime.integrations.sharing.state === 'available' ||
      runtime.integrations.inboundShare.state === 'available',
    `${configTarget} sharing should be clamped by outbound and inbound availability`,
  );
  // A game reaches notifications through v1, v2, or both: one of them is
  // exposed exactly when the integration is available.
  assertEqual(
    gateway.notifications !== undefined || gateway.notificationsV2 !== undefined,
    runtime.integrations.notifications.state === 'available',
    `${configTarget} notifications should be clamped by availability`,
  );

  const fallbackLocale = runtime.config.localization.fallbackLocale;
  const expectedLocale =
    config.features.localization && runtime.features.localization.capabilitySupported
      ? 'ko'
      : fallbackLocale;

  assertEqual(
    resolveTargetMpgdLocale({
      capabilities: runtime.capabilities,
      preferredLocales: ['ko-KR'],
      fallbackLocale,
    }),
    expectedLocale,
    `${configTarget} localization feature should control locale resolution`,
  );

  if (configTarget === 'web-preview') {
    assertEqual(
      getEffectiveProductConfig(effectiveConfig, 'COINS_100')?.reason,
      'target-disabled',
      `${configTarget} products should be target-disabled`,
    );
    assertEqual(
      getEffectiveAdPlacementConfig(effectiveConfig, 'CONTINUE_AFTER_FAIL')?.reason,
      'target-disabled',
      `${configTarget} ad placements should be target-disabled`,
    );
    await verifyBrowserOnlyFallbacks(gateway, configTarget);
    return;
  }

  if (configTarget === 'microsoft-store') {
    assertEqual(
      config.leaderboard.native,
      false,
      'microsoft-store should use Game Services rather than a native Store leaderboard',
    );
    assertEqual(
      getEffectiveProductConfig(effectiveConfig, 'COINS_100')?.reason,
      'available',
      'microsoft-store consumables should be available',
    );
    assertEqual(
      getEffectiveAdPlacementConfig(effectiveConfig, 'CONTINUE_AFTER_FAIL')?.reason,
      'target-disabled',
      'microsoft-store ad placements should be target-disabled',
    );
    assertEqual(runtime.features.iap.reason, 'available', 'microsoft-store IAP should work');
    assertEqual(
      runtime.features.leaderboard.reason,
      'available',
      'microsoft-store Game Services leaderboard should be available',
    );
    await gateway.commerce?.requestPurchase({
      logicalId: 'COINS_100',
      source: 'shop',
      idempotencyKey: 'microsoft-store-purchase',
    });
    assertDeepEqual(
      await gateway.ads.showRewarded({
        placementId: 'CONTINUE_AFTER_FAIL',
        idempotencyKey: 'microsoft-store-reward',
      }),
      { status: 'unavailable', rewardGranted: false },
      'microsoft-store rewarded ads should be unavailable',
    );
    assertDeepEqual(
      await gateway.leaderboard.submitScore({
        leaderboardId: 'default',
        score: 1,
        runId: 'microsoft-store-run',
        submittedAt: new Date().toISOString(),
      }),
      { submitted: true },
      'microsoft-store Game Services leaderboard should be available',
    );
    assertDeepEqual(
      targetGateway.calls,
      ['purchase', 'submitScore'],
      'microsoft-store should delegate configured commerce and leaderboard calls',
    );
    return;
  }

  if (configTarget === 'verse8') {
    assertEqual(
      getEffectiveProductConfig(effectiveConfig, 'COINS_100')?.reason,
      'available',
      'verse8 products should be available when the adapter supports VXShop',
    );
    assertEqual(
      getEffectiveAdPlacementConfig(effectiveConfig, 'CONTINUE_AFTER_FAIL')?.enabled,
      true,
      'verse8 ad placements should be enabled',
    );
    await verifyBrowserOnlyFallbacks(gateway, configTarget);
    return;
  }

  if (configTarget === 'reddit') {
    assertEqual(
      getEffectiveProductConfig(effectiveConfig, 'COINS_100')?.reason,
      'missing-platform-id',
      'reddit products should require an app-owned Devvit SKU',
    );
    assertEqual(
      getEffectiveAdPlacementConfig(effectiveConfig, 'CONTINUE_AFTER_FAIL')?.reason,
      'target-disabled',
      'reddit ad placements should be target-disabled',
    );
    assertEqual(
      runtime.features.leaderboard.reason,
      'target-disabled',
      'reddit platform leaderboard should be disabled',
    );
    assertEqual(
      runtime.features.iap.reason,
      'capability-unsupported',
      'reddit IAP should require an installed payments adapter',
    );
    assertDeepEqual(
      await gateway.commerce?.requestPurchase({
        logicalId: 'COINS_100',
        source: 'shop',
        idempotencyKey: 'reddit-purchase',
      }),
      {
        outcome: 'failed',
        error: { code: 'ITEM_UNAVAILABLE', retryable: false },
      },
      'reddit purchase should remain disabled without a payments adapter',
    );
    assertDeepEqual(
      targetGateway.calls,
      [],
      'a disabled reddit purchase must not reach the provider',
    );
    assertDeepEqual(
      await gateway.ads.showRewarded({
        placementId: 'CONTINUE_AFTER_FAIL',
        idempotencyKey: 'reddit-reward',
      }),
      {
        status: 'unavailable',
        rewardGranted: false,
      },
      'reddit rewarded ad should be unavailable',
    );
    assertDeepEqual(
      await gateway.leaderboard.submitScore({
        leaderboardId: 'default',
        score: 1,
        runId: 'reddit-run',
        submittedAt: new Date().toISOString(),
      }),
      {
        submitted: false,
      },
      'reddit should reject generic platform leaderboard submissions',
    );
    assertDeepEqual(
      targetGateway.calls,
      [],
      'reddit should not delegate disabled leaderboard actions',
    );
    return;
  }

  assertEqual(
    getEffectiveProductConfig(effectiveConfig, 'COINS_100')?.enabled,
    true,
    `${configTarget} products should be enabled`,
  );
  assertEqual(
    getEffectiveAdPlacementConfig(effectiveConfig, 'CONTINUE_AFTER_FAIL')?.enabled,
    true,
    `${configTarget} rewarded placement should be enabled`,
  );

  await gateway.commerce?.requestPurchase({
    logicalId: 'COINS_100',
    source: 'shop',
    idempotencyKey: `${configTarget}-purchase`,
  });
  await gateway.ads.showRewarded({
    placementId: 'CONTINUE_AFTER_FAIL',
    idempotencyKey: `${configTarget}-reward`,
  });
  await gateway.ads.showInterstitial?.({ placementId: 'STAGE_END_INTERSTITIAL' });
  await gateway.leaderboard.submitScore({
    leaderboardId: 'default',
    score: 1,
    runId: `${configTarget}-run`,
    submittedAt: new Date().toISOString(),
  });

  assertDeepEqual(
    targetGateway.calls,
    ['purchase', 'showRewarded', 'showInterstitial', 'submitScore'],
    `${configTarget} enabled features should delegate to the platform gateway`,
  );
}

async function verifyBrowserOnlyFallbacks(
  gateway: TargetConfiguredGateway,
  configTarget: 'web-preview' | 'verse8',
): Promise<void> {
  const runtime = await gateway.getTargetRuntime();
  const adsEnabled = configTarget === 'verse8';

  assertEqual(runtime.configTarget, configTarget, 'browser-only config target should match');
  assertEqual(
    runtime.features.iap.reason,
    configTarget === 'verse8' ? 'capability-unsupported' : 'target-disabled',
    `IAP should match ${configTarget} adapter availability`,
  );
  assertEqual(
    runtime.features.rewardedAds.reason,
    adsEnabled ? 'available' : 'target-disabled',
    `rewarded ads should match ${configTarget} availability`,
  );
  assertEqual(
    runtime.features.interstitialAds.reason,
    adsEnabled ? 'available' : 'target-disabled',
    `interstitial ads should match ${configTarget} availability`,
  );
  assertEqual(
    runtime.features.leaderboard.reason,
    'target-disabled',
    'leaderboard should be target-disabled',
  );
  assertEqual(
    runtime.integrations.sharing.state,
    'unsupported',
    'browser outbound sharing should require Web Share or clipboard support',
  );
  assertEqual(
    runtime.integrations.inboundShare.state,
    configTarget === 'verse8' ? 'unsupported' : 'available',
    `${configTarget} inbound sharing should match its configured adapter surface`,
  );
  assertEqual(
    runtime.features.localization.reason,
    'available',
    'localization should be available',
  );
  assertEqual(
    runtime.capabilities.rewardedAds,
    adsEnabled,
    `rewarded capability should match ${configTarget} availability`,
  );
  assertEqual(
    runtime.capabilities.localizedContent,
    true,
    'localized content capability should remain available',
  );
  assertEqual(
    runtime.adPlacements.every((placement) => placement.enabled === adsEnabled),
    true,
    `all ${configTarget} ad placements should match target availability`,
  );
  assertEqual(
    gateway.commerce,
    undefined,
    `${configTarget} sells nothing, so it has no commerce provider`,
  );
  assertDeepEqual(
    runtime.capabilities.commerce,
    createUnsupportedCommerceCapabilities(),
    `${configTarget} should report the unsupported commerce block`,
  );
  assertDeepEqual(
    await gateway.ads.showRewarded({
      placementId: 'CONTINUE_AFTER_FAIL',
      idempotencyKey: 'target-config-smoke-reward',
    }),
    {
      status: 'unavailable',
      rewardGranted: false,
    },
    'rewarded ad should be unavailable',
  );
  assertDeepEqual(
    await gateway.leaderboard.submitScore({
      leaderboardId: 'default',
      score: 1,
      runId: 'target-config-smoke',
      submittedAt: new Date().toISOString(),
    }),
    {
      submitted: false,
    },
    'leaderboard submit should be disabled',
  );
}

function createTargetGateway(target: PlatformTarget): {
  readonly gateway: PlatformGateway;
  readonly calls: string[];
} {
  if (target === 'browser') {
    return {
      gateway: createBrowserPlatformGateway(),
      calls: [],
    };
  }

  if (target === 'verse8') {
    return {
      gateway: createVerse8PlatformGateway({
        authClient: {
          getUser() {
            return {
              account: '0x1234567890abcdef',
              verse: 'production',
              exp: 4_000_000_000,
            };
          },
        },
        resolveAdPlacementId(placementId) {
          return placementId === 'CONTINUE_AFTER_FAIL'
            ? 'rewarded_continue'
            : 'stage_end_interstitial';
        },
      }),
      calls: [],
    };
  }

  const calls: string[] = [];

  return {
    calls,
    gateway: {
      target,
      async getCapabilities() {
        const isReddit = target === 'reddit';

        return {
          commerce: isReddit ? createUnsupportedCommerceCapabilities() : sellingCommerce(),
          nativeAds: !isReddit,
          rewardedAds: !isReddit,
          interstitialAds: !isReddit,
          nativeLeaderboard: !isReddit && target !== 'microsoft-store',
          remoteLeaderboard: target === 'microsoft-store',
          achievements: false,
          cloudSave: isReddit,
          socialShare: target === 'ait' || target === 'reddit',
          haptics: target === 'android' || target === 'ios' || target === 'ait',
          localizedContent: true,
        };
      },
      identity: {
        async getPlayer() {
          return {
            playerId: `${target}-player`,
            displayName: `${target} Player`,
          };
        },
        async getSession() {
          return {
            identityLevel: 'platform-anonymous',
            playerId: `${target}-player`,
            trustLevel: 'platform-asserted',
          };
        },
        async requestUpgrade() {
          return {
            status: 'unavailable',
            reloadExpected: false,
          };
        },
      },
      commerce: {
        store: `${target}-fixture`,
        async getCapabilities() {
          return target === 'reddit' ? createUnsupportedCommerceCapabilities() : sellingCommerce();
        },
        async fetchProducts() {
          return [];
        },
        async requestPurchase() {
          calls.push('purchase');
          // The store UI opened; nothing is granted from a provider answer.
          return { outcome: 'launched' };
        },
        async getAvailablePurchases() {
          return [];
        },
        subscribe() {
          return () => {};
        },
      },
      ads: {
        async preload() {},
        async showRewarded() {
          calls.push('showRewarded');
          return {
            status: 'completed',
            rewardGranted: true,
          };
        },
        async showInterstitial() {
          calls.push('showInterstitial');
          return {
            status: 'shown',
          };
        },
      },
      leaderboard: {
        async submitScore() {
          calls.push('submitScore');
          return {
            submitted: true,
          };
        },
        async open() {},
      },
      lifecycle: {
        onPause() {
          return () => {};
        },
        onResume() {
          return () => {};
        },
      },
      storage: {
        async load() {
          return null;
        },
        async save() {},
      },
      presentation: {
        async getLaunchIntent() {
          return {
            entry: 'home',
          };
        },
        async requestGameSurface() {
          return 'already-fullscreen';
        },
      },
      sharing: {
        async share() {
          return {
            status: 'shared',
          };
        },
        async readInboundShare() {
          return null;
        },
      },
      notifications: {
        async getStatus() {
          return 'not-subscribed';
        },
        async requestSubscription() {
          return 'subscribed';
        },
      },
    },
  };
}

/** A one-time store that is ready to sell: the block a real provider reports. */
function sellingCommerce(): CommerceCapabilities {
  return {
    purchase: { consumable: true, durable: true, subscription: false, quantity: false },
    catalog: { products: true, offers: false, localizedPrice: false },
    lifecycle: {
      availablePurchases: true,
      pending: true,
      restore: false,
      events: true,
      finish: 'server',
    },
    authority: { evidence: 'client-token', accountBinding: 'required' },
    availability: 'available',
  };
}

function platformTargetForConfig(configTarget: (typeof configTargets)[number]): PlatformTarget {
  return configTarget === 'web-preview' ? 'browser' : configTarget;
}

function supportsIntegration(
  gateway: PlatformGateway,
  integration: (typeof targetIntegrations)[number],
): boolean {
  switch (integration) {
    case 'identityUpgrade':
      return typeof gateway.identity.requestUpgrade === 'function';
    case 'presentation':
      return (
        typeof gateway.presentation?.getLaunchIntent === 'function'
        && typeof gateway.presentation?.requestGameSurface === 'function'
      );
    case 'sharing':
      return typeof gateway.sharing?.share === 'function';
    case 'inboundShare':
      return typeof gateway.sharing?.readInboundShare === 'function';
    case 'reviews': {
      const capability = gateway.reviews?.getCapabilities();
      return capability?.nativePrompt === true || capability?.reviewPage === true;
    }
    case 'notifications':
      return (
        typeof gateway.notifications?.getStatus === 'function'
        && typeof gateway.notifications?.requestSubscription === 'function'
      ) || gateway.notificationsV2 !== undefined;
  }
}

function assertEqual(actual: unknown, expected: unknown, message: string): void {
  if (actual !== expected) {
    throw new Error(
      `${message}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
    );
  }
}

function assertDeepEqual(actual: unknown, expected: unknown, message: string): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      `${message}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
    );
  }
}
