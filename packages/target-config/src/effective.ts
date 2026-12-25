import {
  resolveAdPlacementPlatformId,
  resolveProductPlatformId,
  type AdPlacementEntry,
  type AdPlacements,
  type ProductCatalog,
  type ProductCatalogEntry,
} from '@mpgd/catalog';

import {
  adPlacementFeatureFor,
  assertTargetIntegrationRuntimeBounds,
  type FeatureAvailabilityReason,
  type TargetCapabilityConfig,
  type TargetConfig,
  type TargetConfigMatrix,
  type TargetFeatureConfig,
  type TargetIntegrationConfig,
  type TargetLocalizationConfig,
  type TargetPolicyRestrictions,
  type TargetReleaseConfig,
  type TargetRuntimeKind,
} from './runtime.js';
import {
  assertAssetPackTargetPolicy,
  type AssetPackDeliveryPolicy,
  type AssetPackTargetPolicy,
} from './asset-packs.js';

export type EffectiveAvailabilityReason =
  | FeatureAvailabilityReason
  | 'missing-platform-id';

export interface EffectivePlatformTargetMetadata {
  readonly assetPacks?: AssetPackTargetPolicy;
  readonly kind: string;
  readonly adapter: string;
  readonly crazyGamesLaunch?: 'basic' | 'full';
  readonly authoritativeGameServices?: boolean;
  readonly artifact?: string;
  readonly output?: string;
  readonly webDir?: string;
  readonly integrations?: Partial<TargetIntegrationConfig>;
}

export interface EffectiveTargetConfigSources {
  readonly targetConfig: string;
  readonly productCatalog: string;
  readonly adPlacements: string;
  readonly platformTargetKind?: string;
  readonly platformAdapter?: string;
}

export interface EffectiveProductConfig {
  readonly id: ProductCatalogEntry['id'];
  readonly type: ProductCatalogEntry['type'];
  readonly grant: ProductCatalogEntry['grant'];
  readonly enabled: boolean;
  readonly reason: EffectiveAvailabilityReason;
  readonly platformProductId?: string;
}

export interface EffectiveAdPlacementConfig {
  readonly id: AdPlacementEntry['id'];
  readonly type: AdPlacementEntry['type'];
  readonly reward?: AdPlacementEntry['reward'];
  readonly frequencyCap: AdPlacementEntry['frequencyCap'];
  readonly enabled: boolean;
  readonly reason: EffectiveAvailabilityReason;
  readonly platformPlacementId?: string;
}

export interface EffectiveMonetizationConfig {
  readonly iap: boolean;
  readonly subscriptions?: boolean;
  readonly products: readonly EffectiveProductConfig[];
}

export interface EffectiveAdsConfig {
  readonly bannerAds: boolean;
  readonly rewardedAds: boolean;
  readonly interstitialAds: boolean;
  readonly placements: readonly EffectiveAdPlacementConfig[];
}

export interface EffectiveLeaderboardConfig {
  readonly native: boolean;
  readonly enabled: boolean;
  readonly reason: FeatureAvailabilityReason;
  readonly defaultLeaderboardId?: string;
}

export interface EffectiveStorageConfig {
  readonly support: TargetCapabilityConfig['storage'];
  readonly enabled: boolean;
}

export interface EffectiveLocalizationConfig {
  readonly enabled: boolean;
  readonly fallbackLocale: TargetLocalizationConfig['fallbackLocale'];
}

export interface EffectiveTargetConfig {
  readonly assetPacks?: AssetPackDeliveryPolicy;
  readonly version: string;
  readonly target: string;
  readonly runtime: TargetRuntimeKind;
  readonly release: TargetReleaseConfig;
  readonly features: TargetFeatureConfig;
  readonly capabilities: TargetCapabilityConfig;
  readonly integrations: TargetIntegrationConfig;
  readonly policy: TargetPolicyRestrictions;
  readonly sources: EffectiveTargetConfigSources;
  readonly monetization: EffectiveMonetizationConfig;
  readonly ads: EffectiveAdsConfig;
  readonly leaderboard: EffectiveLeaderboardConfig;
  readonly storage: EffectiveStorageConfig;
  readonly localization: EffectiveLocalizationConfig;
}

export interface EffectiveTargetConfigMatrix {
  readonly version: string;
  readonly targets: Record<string, EffectiveTargetConfig>;
}

export interface CreateEffectiveTargetConfigInput {
  readonly target: string;
  readonly targetConfigVersion: string;
  readonly config: TargetConfig;
  readonly catalog: ProductCatalog;
  readonly adPlacements: AdPlacements;
  readonly platformTarget?: EffectivePlatformTargetMetadata;
}

export interface CreateEffectiveTargetConfigMatrixInput {
  readonly configMatrix: TargetConfigMatrix;
  readonly catalog: ProductCatalog;
  readonly adPlacements: AdPlacements;
  readonly platformTargets?: Record<string, EffectivePlatformTargetMetadata>;
}

export const defaultLeaderboardId = 'default';
const disabledAuthoritativeMonetization = {
  iap: false,
  subscriptions: false,
  bannerAds: false,
  rewardedAds: false,
  interstitialAds: false,
} as const;

export function createEffectiveTargetConfig(
  input: CreateEffectiveTargetConfigInput,
): EffectiveTargetConfig {
  const config = resolveAuthoritativeGameServicesConfig(input.config, input.platformTarget);
  if (input.platformTarget?.assetPacks !== undefined) {
    assertAssetPackTargetPolicy(input.platformTarget.assetPacks);
  }
  const assetPolicy = input.platformTarget?.assetPacks;
  const runtimeAssetPacks: AssetPackDeliveryPolicy | undefined = assetPolicy === undefined ? undefined : {
    defaultLocation: assetPolicy.defaultLocation,
    ...(assetPolicy.packs === undefined ? {} : { packs: { ...assetPolicy.packs } }),
    ...(assetPolicy.offlineRequired === undefined ? {} : { offlineRequired: [...assetPolicy.offlineRequired] }),
    ...(assetPolicy.remoteBaseUrl === undefined ? {} : { remoteBaseUrl: assetPolicy.remoteBaseUrl }),
    ...(assetPolicy.maxPackagedBytes === undefined ? {} : { maxPackagedBytes: assetPolicy.maxPackagedBytes }),
  };
  const products = input.catalog.products.map((product) =>
    createEffectiveProductConfig(input.target, config, product),
  );
  const placements = input.adPlacements.placements.map((placement) =>
    createEffectiveAdPlacementConfig(input.target, config, placement),
  );
  const leaderboardEnabled = config.features.leaderboard;
  const integrations = assertTargetIntegrationRuntimeBounds(
    config.runtime,
    {
      ...config.integrations,
      ...input.platformTarget?.integrations,
    },
    `Effective target ${input.target}`,
  );

  return {
    version: effectiveTargetConfigVersion({
      targetConfig: input.targetConfigVersion,
      productCatalog: input.catalog.version,
      adPlacements: input.adPlacements.version,
    }),
    target: input.target,
    ...(runtimeAssetPacks === undefined ? {} : { assetPacks: runtimeAssetPacks }),
    runtime: config.runtime,
    release: config.release,
    features: config.features,
    capabilities: config.capabilities,
    integrations,
    policy: config.policy,
    sources: {
      targetConfig: input.targetConfigVersion,
      productCatalog: input.catalog.version,
      adPlacements: input.adPlacements.version,
      ...(input.platformTarget === undefined
        ? {}
        : {
            platformTargetKind: input.platformTarget.kind,
            platformAdapter: input.platformTarget.adapter,
          }),
    },
    monetization: {
      iap: config.monetization.iap,
      subscriptions: config.features.iap
        && config.features.subscriptions === true
        && config.monetization.iap,
      products,
    },
    ads: {
      bannerAds: config.monetization.bannerAds === true,
      rewardedAds: config.monetization.rewardedAds,
      interstitialAds: config.monetization.interstitialAds,
      placements,
    },
    leaderboard: {
      native: config.leaderboard.native,
      enabled: leaderboardEnabled,
      reason: leaderboardEnabled ? 'available' : 'target-disabled',
      ...(leaderboardEnabled ? { defaultLeaderboardId } : {}),
    },
    storage: {
      support: config.capabilities.storage,
      enabled: config.capabilities.storage !== 'none',
    },
    localization: {
      enabled: config.capabilities.localization,
      fallbackLocale: config.localization.fallbackLocale,
    },
  };
}

function resolveAuthoritativeGameServicesConfig(
  config: TargetConfig,
  platformTarget: EffectivePlatformTargetMetadata | undefined,
): TargetConfig {
  if (config.runtime === 'oneplay-web') {
    // Independent server integrations are opt-in; an ordinary preview cannot authorize grants.
    const authority = platformTarget?.authoritativeGameServices === true;
    const iap = authority && config.features.iap && config.monetization.iap;
    const rewardedAds = authority && config.features.rewardedAds && config.monetization.rewardedAds;
    const interstitialAds = config.features.interstitialAds && config.monetization.interstitialAds;
    const monetization = {
      ...disabledAuthoritativeMonetization,
      iap,
      rewardedAds,
      interstitialAds,
    };
    return { ...config, features: { ...config.features, ...monetization }, monetization };
  }
  if (config.runtime === 'crazygames-web') {
    const interstitialAds = platformTarget?.crazyGamesLaunch === 'full' &&
      config.features.interstitialAds &&
      config.monetization.interstitialAds;
    const monetization = { ...disabledAuthoritativeMonetization, interstitialAds };
    return { ...config, features: { ...config.features, ...monetization }, monetization };
  }
  if (platformTarget?.authoritativeGameServices !== false) {
    return config;
  }

  return {
    ...config,
    features: {
      ...config.features,
      ...disabledAuthoritativeMonetization,
    },
    monetization: disabledAuthoritativeMonetization,
  };
}

export function createEffectiveTargetConfigMatrix(
  input: CreateEffectiveTargetConfigMatrixInput,
): EffectiveTargetConfigMatrix {
  const targets = Object.fromEntries(
    Object.entries(input.configMatrix.targets).map(([target, config]) => {
      const platformTarget = input.platformTargets?.[target];

      return [
        target,
        createEffectiveTargetConfig({
          target,
          targetConfigVersion: input.configMatrix.version,
          config,
          catalog: input.catalog,
          adPlacements: input.adPlacements,
          ...(platformTarget === undefined ? {} : { platformTarget }),
        }),
      ];
    }),
  );

  return {
    version: effectiveTargetConfigVersion({
      targetConfig: input.configMatrix.version,
      productCatalog: input.catalog.version,
      adPlacements: input.adPlacements.version,
    }),
    targets,
  };
}

export function getEffectiveProductConfig(
  config: EffectiveTargetConfig,
  productId: ProductCatalogEntry['id'],
): EffectiveProductConfig | undefined {
  return config.monetization.products.find((product) => product.id === productId);
}

export function getEffectiveAdPlacementConfig(
  config: EffectiveTargetConfig,
  placementId: AdPlacementEntry['id'],
): EffectiveAdPlacementConfig | undefined {
  return config.ads.placements.find((placement) => placement.id === placementId);
}

function createEffectiveProductConfig(
  target: string,
  config: TargetConfig,
  product: ProductCatalogEntry,
): EffectiveProductConfig {
  const platformProductId = resolveProductPlatformId(product, target);
  const reason = effectiveProductReason(
    config.runtime,
    config.features.iap && (product.type !== 'subscription' || config.features.subscriptions === true),
    product,
    platformProductId,
  );

  return {
    id: product.id,
    type: product.type,
    grant: product.grant,
    enabled: reason === 'available',
    reason,
    ...(platformProductId === undefined ? {} : { platformProductId }),
  };
}

function effectiveProductReason(
  runtime: TargetRuntimeKind,
  targetEnabled: boolean,
  product: ProductCatalogEntry,
  platformProductId: string | undefined,
): EffectiveAvailabilityReason {
  if (!targetEnabled) {
    return 'target-disabled';
  }

  if (runtime === 'verse8-web' && product.grant.type === 'resource') {
    return 'capability-unsupported';
  }

  if (runtime === 'microsoft-store-pwa' && product.type !== 'consumable') {
    return 'capability-unsupported';
  }

  return effectiveItemReason(targetEnabled, platformProductId);
}

function createEffectiveAdPlacementConfig(
  target: string,
  config: TargetConfig,
  placement: AdPlacementEntry,
): EffectiveAdPlacementConfig {
  const featureEnabled = config.features[adPlacementFeatureFor(placement.type)] === true;
  const platformPlacementId = resolveAdPlacementPlatformId(placement, target);
  const reason = effectiveItemReason(featureEnabled, platformPlacementId);

  return {
    id: placement.id,
    type: placement.type,
    frequencyCap: placement.frequencyCap,
    enabled: reason === 'available',
    reason,
    ...(placement.reward === undefined ? {} : { reward: placement.reward }),
    ...(platformPlacementId === undefined ? {} : { platformPlacementId }),
  };
}

function effectiveItemReason(
  targetEnabled: boolean,
  platformId: string | undefined,
): EffectiveAvailabilityReason {
  if (!targetEnabled) {
    return 'target-disabled';
  }

  return platformId === undefined ? 'missing-platform-id' : 'available';
}

function effectiveTargetConfigVersion(input: {
  readonly targetConfig: string;
  readonly productCatalog: string;
  readonly adPlacements: string;
}): string {
  return `${input.targetConfig}+catalog.${input.productCatalog}+ads.${input.adPlacements}`;
}
