import { spawnSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import completion from '@gunshi/plugin-completion';
import i18n, { defineI18n } from '@gunshi/plugin-i18n';
import resources from '@gunshi/resources';
import { cli } from 'gunshi';
import { assertPlatformVersionLedger } from '@mpgd/target-config';
import { resolveNativeCommandLaunch } from './command-launcher.js';

import { buildAssetPacks } from './asset-pack-build.js';
import { verifyAssetPackDelivery } from './asset-pack-verify.js';
import { buildAssetPackTarget } from './asset-pack-target.js';
import { publishAssetPacks } from './asset-pack-publish.js';
import {
  assertLegalProjectPath,
  publishLegalSiteFiles,
  resolveAppAdsTxt,
} from './legal-site-output.js';
import { assertAssetPackTargetPolicy } from '@mpgd/target-config/asset-packs';
import {
  materializeCapacitorShellStarter,
  planCapacitorShellStarter,
} from './capacitor-shell-starter.js';
import {
  applyNativeShellMigration,
  formatNativeShellDoctorReport,
  formatNativeShellMigrationPlan,
  inspectNativeShell,
  planNativeShellMigration,
} from './native-shell-doctor.js';
import {
  doctorNativeDeployment,
  initializeDeployConfig,
  parseDeployTargets,
  planNativeDeployment,
  readNativeDeploymentPlan,
  readNativeDeployTargetProfile,
  writeNativeDeploymentPlan,
  type NativeDeploymentPlan,
} from './deploy-planning.js';
import { initializeNativeDeployWorkflow } from './native-deploy-workflow.js';
import {
  normalizeConfiguredBuildTargets,
  normalizeBuildTarget as normalizeConfiguredTargetName,
  supportedBuildTargets,
  type ConfiguredBuildTargets,
} from './build-targets.js';
import {
  escapeMarkdownInline as escapeEvidenceMarkdownInline,
  writeEvidenceReportFiles,
} from './evidence-io.js';
import {
  defaultGameAcceptanceCommandTimeoutMs,
  resolveGameAcceptanceReleaseManifestFile,
  runGameAcceptance,
  type GameAcceptanceStep,
} from './game-acceptance.js';
import {
  resolveGameplayE2EPathInsideGameRoot,
  resolveGameplayE2EReportFile,
} from './gameplay-e2e.js';
import {
  cloudflarePagesDeploymentProfiles,
  hostedPwaDeploymentHosts,
  verifyHostedPwaDeployment,
  type HostedPwaDeploymentVerification,
} from './hosted-pwa-deployment.js';
import {
  createMicrosoftStorePackageAcceptanceRuntime,
  runMicrosoftStorePackageAcceptance,
} from './microsoft-store-package-acceptance.js';
import { runMicrosoftStorePackageGeneration } from './microsoft-store-package-generation.js';
import {
  defaultMpgdKitPath,
  initializeMicrosoftStoreStarter,
  listMicrosoftStoreInitializerTemplateFiles,
  prepareBaseGameTemplateFile,
  resolveMicrosoftStoreAdapterDependencyVersion,
} from './microsoft-store-starter.js';
import {
  applyNotificationsStarter,
  notificationsProviderId,
  readGameCreateProviders,
} from './notifications-starter.js';
import { applyKitUpgrade, planKitUpgrade } from './kit-upgrade.js';
import { checkDevvitSdk } from './devvit-sdk-check.js';
import { gameLintConfigFile, setUpGameLint } from './game-lint-starter.js';
import { describePlatformSdkImports, findPlatformSdkImports } from './platform-sdk-imports.js';
import { applyToolingMigration, planToolingMigration } from './tooling-migration.js';
import { runMicrosoftStoreSubmissionPreflight } from './microsoft-store-submission.js';
import {
  defaultOfflinePlaytestArtifactDir,
  defaultOfflinePlaytestMaximumBytes,
  defaultOfflinePlaytestOutputDir,
  runOfflinePlaytestPackaging,
} from './offline-playtest.js';
import { targetConfigExtensionsFileEnv, targetConfigMatrixFileEnv } from './target-config-env.js';
import { readStoreCredential, runNativeDeployment } from './native-deploy-run.js';
import {
  isNativeDeployApproved,
  planRecordedAndroidSubmission,
  readRecordedIosBuild,
  submitRecordedNativeTarget,
  type NativeStoreCredential,
} from './native-deploy-submission.js';
import {
  applyTestFlightDistribution,
  parseTestFlightGroups,
  planTestFlightDistribution,
  readTestFlightBetaReviewFile,
  readTestFlightBuildStatus,
  readTestFlightWhatToTestFile,
  type TestFlightBuildTarget,
} from './testflight-distribution.js';
import { openAscTestFlightDistributionSession } from './testflight-distribution-asc.js';
import type { TestFlightDistributionPort } from './testflight-distribution-port.js';
import {
  createPlayReleaseRequest,
  parsePlayUserFraction,
  readPlayReleaseNotesFile,
  type PlayNewReleaseStatus,
  type PlayReleaseRequest,
} from './play-release-options.js';
import { promotePlayRelease } from './play-release-promote.js';
import {
  applyStoreProducts,
  planStoreProducts,
  saveStoreProductPlan,
  type StoreProductStore,
} from './store-products-command.js';
import { formatAppStoreProductPlan } from './store-products-app-store.js';
import { formatPlayProductPlan } from './store-products-play.js';
import {
  applyStorePresence,
  planStorePresence,
  renderStorePresencePlan,
  saveStorePresencePlan,
  type StorePresenceStore,
} from './store-presence-command.js';
import {
  applyAppStoreReleaseCommand,
  changeAppStorePhasedReleaseCommand,
  planAppStoreReleaseCommand,
  publishAppStoreVersionCommand,
  readAppStoreReleaseStatusCommand,
  saveAppStoreReleasePlan,
  type ReleaseTypeOption,
} from './app-store-release-command.js';
import { formatAppStoreReleasePlan } from './app-store-release.js';
import { changePlayRollout, type PlayRolloutAction } from './play-release-rollout.js';
import { readNativeReleaseStatus as readNativeReleaseStatusForCli } from './release-state.js';
import { uploadRecordedCrashSymbols } from './crash-symbols-upload.js';

export {
  renderGameAcceptanceMarkdown,
  resolveGameAcceptanceReleaseManifestFile,
  runGameAcceptance,
  defaultGameAcceptanceCommandTimeoutMs,
  maximumGameplayE2EReportBytes,
  type GameAcceptanceCommandResult,
  type GameAcceptanceCommandRunner,
  type GameAcceptanceReport,
  type GameAcceptanceStatus,
  type GameAcceptanceStep,
  type GameAcceptanceStepResult,
  type GameAcceptanceStepStatus,
  type RunGameAcceptanceInput,
  type RunGameAcceptanceResult,
} from './game-acceptance.js';
export {
  maximumPerformanceEvidenceBytes,
  preparePerformanceAcceptance,
  readPerformanceAcceptanceEvidence,
  validatePerformanceBudget,
  type PerformanceAcceptanceEvidence,
  type PerformanceAcceptanceInput,
  type PerformanceBudget,
  type PerformanceBudgetProfile,
  type PerformanceMetricBudget,
  type PreparedPerformanceAcceptance,
} from './performance-acceptance.js';

export {
  applyCapacitorShellStarter,
  materializeCapacitorShellStarter,
  planCapacitorShellStarter,
  type CapacitorShellCommandRunner,
  type CapacitorShellStarterInput,
  type CapacitorShellStarterPlan,
} from './capacitor-shell-starter.js';

export {
  ReleaseProcessError,
  runReleaseProcess,
  type ReleaseProcessInput,
  type ReleaseProcessResult,
} from './deploy-process.js';

export {
  installPinnedReleaseDependencies,
  pinNativeDeploymentPlan,
  preparePinnedReleaseWorkspace,
  runPinnedNativeBuild,
  withPinnedReleaseWorkspace,
  type PinnedNativeBuildResult,
  type PinnedReleaseInput,
  type PinnedReleaseWorkspace,
} from './release-workspace.js';

export {
  withAndroidUploadSigningSession,
  type AndroidUploadSigningInput,
} from './android-signing-session.js';

export {
  checkpointNativeSubmission,
  readNativeReleaseStatus,
  reclaimNativeSubmission,
  releaseNativeSubmissionLease,
  recordNativeReleaseBuild,
  reserveNativeRelease,
  type ImmutableNativeBuildRecord,
  type NativeReleaseStatus,
  type NativeReleaseReservation,
  type NativeReleaseReservationInput,
  type NativeSubmissionCheckpoint,
  type NativeSubmissionStatus,
  type RecordNativeBuildInput,
} from './release-state.js';

export {
  runNativeDeployment,
  readStoreCredential,
  type RunNativeDeploymentInput,
} from './native-deploy-run.js';

export {
  planRecordedAndroidSubmission,
  submitRecordedNativeTarget,
  type NativeStoreCredential,
  type SubmitRecordedNativeTargetInput,
} from './native-deploy-submission.js';

export {
  PlaySubmissionUncertainError,
  planVerifiedAndroidBundleSubmission,
  submitVerifiedAndroidBundle,
  type PlayInternalSubmissionInput,
  type PlayInternalSubmissionResult,
  type PlaySubmissionPlan,
} from './play-internal-submission.js';

export {
  createPlayReleaseRequest,
  defaultPlayReleaseRequest,
  maximumPlayReleaseNoteCharacters,
  parsePlayReleaseNotes,
  type CreatePlayReleaseRequestInput,
  type PlayNewReleaseStatus,
  type PlayReleaseNote,
  type PlayReleaseRequest,
  type PlayReleaseStatus,
} from './play-release-options.js';

export {
  applyStoreProducts,
  planStoreProducts,
  saveStoreProductPlan,
  type StoreProductApplyOptions,
  type StoreProductPlanFile,
  type StoreProductPlanOptions,
  type StoreProductPorts,
  type StoreProductStore,
} from './store-products-command.js';

export {
  applyPlayProductPlan,
  formatPlayProductPlan,
  planPlayProducts,
  PlayProductApplyError,
  type PlannedPlayProduct,
  type PlayProductApplyResult,
  type PlayProductChange,
  type PlayProductPlan,
  type PlayProductPlanInput,
} from './store-products-play.js';

export {
  AppStoreProductApplyError,
  applyAppStoreProductPlan,
  formatAppStoreProductPlan,
  planAppStoreProducts,
  type AppStoreProductApplyResult,
  type AppStoreProductChange,
  type AppStoreProductPlan,
  type AppStoreProductPlanInput,
  type PlannedAppStoreProduct,
} from './store-products-app-store.js';

export { StoreProductPlanStaleError } from './store-products.js';
export { StorePlanStaleError } from './store-sync.js';

export {
  applyStorePresence,
  planStorePresence,
  saveStorePresencePlan,
  type StorePresenceApplyOptions,
  type StorePresencePlanFile,
  type StorePresencePlanOptions,
  type StorePresencePorts,
  type StorePresenceStore,
} from './store-presence-command.js';

export {
  applyPlayPresence,
  formatPlayPresencePlan,
  planPlayPresence,
  PlayPresenceApplyError,
  type PlannedPlayImageSlot,
  type PlannedPlayLanguage,
  type PlayPresenceApplyResult,
  type PlayPresencePlan,
  type PlayPresencePlanInput,
} from './store-presence-play.js';

export {
  applyAppStorePresence,
  AppStorePresenceApplyError,
  formatAppStorePresencePlan,
  planAppStorePresence,
  type AppStorePresenceApplyResult,
  type AppStorePresencePlan,
  type AppStorePresencePlanInput,
  type PlannedAppStoreLocale,
  type PlannedAscScreenshotSet,
} from './store-presence-app-store.js';

export {
  applyAppStoreReleaseCommand,
  changeAppStorePhasedReleaseCommand,
  planAppStoreReleaseCommand,
  publishAppStoreVersionCommand,
  readAppStoreReleaseStatusCommand,
  saveAppStoreReleasePlan,
  type AppStoreReleaseApplyOptions,
  type AppStoreReleaseCommandPorts,
  type AppStoreReleasePlanFile,
  type AppStoreReleasePlanOptions,
  type AppStoreReleaseVersionOptions,
  type ReleaseTypeOption,
} from './app-store-release-command.js';

export {
  applyAppStoreRelease,
  AppStoreReleaseApplyError,
  changeAppStorePhasedRelease,
  formatAppStoreReleasePlan,
  planAppStoreRelease,
  publishAppStoreVersion,
  readAppStoreReleaseStatus,
  type AppStoreReleaseApplyResult,
  type AppStoreReleasePlan,
  type AppStoreReleasePlanInput,
  type AppStoreReleaseRequest,
  type AppStoreReleaseStatus,
  type PhasedReleaseAction,
} from './app-store-release.js';

export type { AscReleasePort } from './app-store-release-port.js';

export type {
  AscAppInfo,
  AscAppInfoLocalization,
  AscAppStoreVersion,
  AscScreenshot,
  AscScreenshotSet,
  AscStorePresencePort,
  AscVersionLocalization,
  AscVersionLocalizationFields,
} from './app-store-presence-port.js';

export type {
  PlayAppDetails,
  PlayImage,
  PlayImageType,
  PlayListing,
  PlayStoreListingPort,
} from './play-listing-port.js';

export {
  PlayPromoteUncertainError,
  promotePlayRelease,
  type PlayPromoteInput,
  type PlayPromoteResult,
} from './play-release-promote.js';

export {
  PlayRolloutUncertainError,
  changePlayRollout,
  type PlayRolloutAction,
  type PlayRolloutInput,
  type PlayRolloutResult,
} from './play-release-rollout.js';

export {
  IosSubmissionUncertainError,
  submitVerifiedIosBuild,
  type IosTestFlightStatus,
  type IosTestFlightSubmissionInput,
  type IosTestFlightSubmissionResult,
} from './testflight-submission.js';

export {
  applyTestFlightDistribution,
  planTestFlightDistribution,
  readTestFlightBuildStatus,
  type TestFlightBetaReviewInput,
  type TestFlightBetaReviewStatus,
  type TestFlightBuildTarget,
  type TestFlightDistributionReport,
  type TestFlightDistributionRequest,
  type TestFlightStatusReport,
} from './testflight-distribution.js';
export type { TestFlightDistributionPort } from './testflight-distribution-port.js';

export {
  createBrowserGameplayE2EDriver,
  type BrowserGameplayE2EInspectInput,
  type BrowserGameplayE2EPage,
  type BrowserGameplayE2EScreenshotOptions,
  type BrowserGameplayE2EViewport,
  type CreateBrowserGameplayE2EDriverInput,
} from './browser-gameplay-e2e.js';

export {
  collectGameplayE2EPathEvidence,
  defaultGameplayE2EReportFile,
  maximumGameplayE2EStates,
  parseGameplayE2EPlan,
  readGameplayE2EPlan,
  renderGameplayE2EMarkdown,
  resolveGameplayE2EReportFile,
  runGameplayE2E,
  type GameplayE2EAction,
  type GameplayE2EActionResult,
  type GameplayE2EDriver,
  type GameplayE2EHashLimits,
  type GameplayE2EInputAction,
  type GameplayE2EObservation,
  type GameplayE2EPauseResumeAction,
  type GameplayE2EPathEvidence,
  type GameplayE2EPlan,
  type GameplayE2EReport,
  type GameplayE2EResultStatus,
  type GameplayE2EState,
  type GameplayE2EStateResult,
  type GameplayE2EStatus,
  type RunGameplayE2EInput,
  type RunGameplayE2EResult,
} from './gameplay-e2e.js';

export {
  cloudflarePagesDeploymentProfiles,
  hostedPwaDeploymentHosts,
  isSupportedHostedPwaProfile,
  verifyHostedPwaDeployment,
  type CloudflarePagesDeploymentProfile,
  type HostedPwaDeploymentHost,
  type HostedPwaDeploymentVerification,
  type VerifyHostedPwaDeploymentInput,
} from './hosted-pwa-deployment.js';

export {
  defaultOfflinePlaytestArtifactDir,
  defaultOfflinePlaytestMaximumBytes,
  defaultOfflinePlaytestOutputDir,
  offlinePlaytestSchemaVersion,
  runOfflinePlaytestPackaging,
  type OfflinePlaytestEvidence,
  type RunOfflinePlaytestPackagingInput,
  type RunOfflinePlaytestPackagingResult,
} from './offline-playtest.js';

export {
  assertMicrosoftStorePwaCacheTransition,
  assertMicrosoftStorePwaPrecacheUrl,
  assertMicrosoftStorePwaReleaseEvidence,
  inspectMicrosoftStorePwaBrowserCacheTransition,
  microsoftStorePwaCacheSchema,
  readMicrosoftStorePwaBrowserReleaseEvidence,
  requestMicrosoftStorePwaBrowserUpdate,
  resolveMicrosoftStorePwaScopedCacheName,
  type AssertMicrosoftStorePwaCacheTransitionInput,
  type InspectMicrosoftStorePwaCacheTransitionInput,
  type MicrosoftStorePwaBrowserPage,
  type MicrosoftStorePwaCachedIndexObservation,
  type MicrosoftStorePwaCacheTransitionEvidence,
  type MicrosoftStorePwaCacheTransitionObservation,
  type MicrosoftStorePwaReleaseEvidence,
} from './microsoft-store-pwa-e2e.js';

export {
  createMicrosoftStorePackageAcceptanceRuntime,
  microsoftStorePackageAcceptanceSchemaVersion,
  parseMicrosoftStorePackageIdentity,
  parseWindowsAppCertificationResult,
  renderMicrosoftStorePackageAcceptanceMarkdown,
  runMicrosoftStorePackageAcceptance,
  type CreateMicrosoftStorePackageAcceptanceRuntimeInput,
  type MicrosoftStorePackageAcceptanceEvidence,
  type MicrosoftStorePackageAcceptanceRuntime,
  type MicrosoftStorePackageIdentity,
  type RunMicrosoftStorePackageAcceptanceInput,
} from './microsoft-store-package-acceptance.js';

export {
  getMicrosoftStoreNativeAcceptanceModulePath,
  getMicrosoftStoreNativeHostSourceDirectory,
} from './windows-native-tools.js';

export {
  createMicrosoftStorePackageGenerationRuntime,
  microsoftStorePackageGeneratorEndpoint,
  microsoftStorePackageGeneratorSourceRevision,
  microsoftStorePackageGenerationSchemaVersion,
  renderMicrosoftStorePackageGenerationMarkdown,
  runMicrosoftStorePackageGeneration,
  type CreateMicrosoftStorePackageGenerationRuntimeInput,
  type MicrosoftStoreAddressResolver,
  type MicrosoftStorePackageGenerationEvidence,
  type MicrosoftStorePackageGenerationRuntime,
  type MicrosoftStoreResolvedAddress,
  type RunMicrosoftStorePackageGenerationInput,
} from './microsoft-store-package-generation.js';

export {
  microsoftStoreSubmissionSchemaVersion,
  parseMicrosoftStoreSubmissionConfig,
  renderMicrosoftStoreSubmissionMarkdown,
  runMicrosoftStoreSubmissionPreflight,
  type MicrosoftStoreSubmissionConfig,
  type MicrosoftStoreSubmissionCommerce,
  type MicrosoftStoreSubmissionCommerceProduct,
  type MicrosoftStoreSubmissionEvidence,
  type RunMicrosoftStoreSubmissionPreflightInput,
} from './microsoft-store-submission.js';

export {
  assertProductionTargetReadiness,
  type ProductionTargetReadinessInput,
} from './production-target-readiness.js';

const sourceDir = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = resolvePackageRoot(sourceDir);
const detectedKitRoot = resolveDefaultKitRoot();
const gameTemplateDir = path.resolve(packageRoot, 'templates/phaser-game');
const liteTemplateOverlayDir = path.resolve(packageRoot, 'templates/lite-overlay');
const notificationsTemplateDir = path.resolve(packageRoot, 'templates/notifications-overlay');
const supportedGameTemplates = ['phaser', 'lite'] as const;
type GameTemplate = (typeof supportedGameTemplates)[number];
/** Lite renderers implemented today. dom/svg are reserved extension points in @mpgd/lite-shell. */
const supportedLiteRenderers = ['canvas'] as const;
type LiteRendererOption = (typeof supportedLiteRenderers)[number];
/** Phaser-only base template files that the lite template does not emit. */
const liteTemplateRemovedFiles = new Set([
  'src/scenes/BootScene.ts',
  'src/scenes/LobbyScene.ts',
  'src/scenes/PlayScene.ts',
  'src/assets/manifest.ts',
  'src/assets/marker.svg',
]);
const cliVersion = readPackageVersion(packageRoot);
const recommendedMatrixTargets = 'web,microsoft-store,verse8,ait,reddit';
const recommendedMatrixTargetsWithoutMicrosoftStore = recommendedMatrixTargets
  .split(',')
  .filter((target) => target !== 'microsoft-store')
  .join(',');
const defaultDependencyVersion = `^${cliVersion}`;
const standaloneTemplateDependencyVersionFallbacks: Readonly<Record<string, string>> = {
  // Initial-published independently from the CLI release line; package metadata wins once concrete.
  '@mpgd/adapter-verse8': '^0.1.0',
};
const mpgdTemplateDependencyPackages = [
  { name: '@mpgd/adapter-ait', packageDir: 'adapters/ait' },
  { name: '@mpgd/adapter-browser', packageDir: 'adapters/browser' },
  { name: '@mpgd/adapter-capacitor', packageDir: 'adapters/capacitor' },
  { name: '@mpgd/adapter-devvit', packageDir: 'adapters/devvit' },
  { name: '@mpgd/adapter-verse8', packageDir: 'adapters/verse8' },
  { name: '@mpgd/analytics', packageDir: 'packages/analytics' },
  { name: '@mpgd/bridge', packageDir: 'packages/bridge' },
  { name: '@mpgd/capacitor-play-billing', packageDir: 'native-plugins/capacitor-play-billing' },
  { name: '@mpgd/capacitor-storekit', packageDir: 'native-plugins/capacitor-storekit' },
  { name: '@mpgd/catalog', packageDir: 'packages/catalog' },
  { name: '@mpgd/cli', packageDir: 'packages/cli' },
  { name: '@mpgd/game-services', packageDir: 'packages/game-services' },
  { name: '@mpgd/game-runtime', packageDir: 'packages/game-runtime' },
  { name: '@mpgd/i18n', packageDir: 'packages/i18n' },
  { name: '@mpgd/lite-shell', packageDir: 'packages/lite-shell' },
  { name: '@mpgd/phaser-assets', packageDir: 'packages/phaser-assets' },
  { name: '@mpgd/platform', packageDir: 'packages/platform' },
  { name: '@mpgd/target-config', packageDir: 'packages/target-config' },
] as const;
const recommendedMatrixTargetOrder = [
  'web-preview',
  'microsoft-store',
  'verse8',
  'crazygames',
  'oneplay',
  'ait',
  'reddit',
] as const;
const allMatrixTargetOrder = [
  'web-preview',
  'microsoft-store',
  'verse8',
  'crazygames',
  'oneplay',
  'android',
  'ios',
  'ait',
  'reddit',
] as const;

const supportedVariants = ['wrapper', 'sync', 'simulator', 'archive'] as const;
const acceptanceStepIds = {
  check: 'check',
  sdkImports: 'sdk-imports',
  test: 'test',
  build: 'build',
  graph: 'graph-preflight',
  playtest: 'playtest',
  targetBuild: 'target-build',
  targetSmoke: 'target-smoke',
  gameplayE2E: 'gameplay-e2e',
  performance: 'performance',
} as const;

/** Whether the last run reported a deadline failure that leaves
 * uncancellable filesystem work pending: the standalone binary forces its
 * exit (see bin.ts); in-process library callers handle it themselves. */
let forcedExitPending = false;

/** A blocked pipe must not prevent the standalone binary from reaching its
 * forced-exit path after a deadline report. The callback may remain queued
 * behind a stalled reader, so the drain is best effort and bounded. */
const CLI_OUTPUT_DRAIN_TIMEOUT_MS = 250;
const drainOutput = (stream: NodeJS.WriteStream): Promise<void> => new Promise((resolve) => {
  let settled = false;
  const finish = (): void => {
    if (settled) {
      return;
    }
    settled = true;
    resolve();
  };
  const timer = setTimeout(finish, CLI_OUTPUT_DRAIN_TIMEOUT_MS);
  try {
    stream.write('', () => {
      clearTimeout(timer);
      finish();
    });
  } catch {
    clearTimeout(timer);
    finish();
  }
});

export function mpgdCliNeedsForcedExit(): boolean {
  return forcedExitPending;
}

/**
 * Commands whose `--json` output owns stdout. `doctor` and `migrate` are the
 * `target shell` ones; no other command of those names takes `--json`.
 */
const jsonOutputCommands: ReadonlySet<string> = new Set([
  'verify-delivery',
  'stage-target',
  'publish-s3',
  'upgrade',
  'migrate-tools',
  'doctor',
  'migrate',
]);

export async function runMpgdCli(args: readonly string[]): Promise<void> {
  forcedExitPending = false;
  await cli([...args], entryCommand, {
    name: 'mpgd',
    version: cliVersion,
    // Machine-readable asset reports and upgrade plans with --json
    // owns stdout entirely — exactly one JSON document, parseable with
    // JSON.parse(stdout) and nothing else. The framework's banner is
    // suppressed for that command, and framework-level argument errors
    // (bad value types, missing required arguments — rejected before the
    // command handler runs) move to stderr so stdout never carries a
    // partial document. Every other command keeps the default rendering.
    renderHeader: async (ctx) => {
      const values = ctx.values as Record<string, unknown>;
      if (jsonOutputCommands.has(ctx.name ?? '') && values.json === true) {
        return '';
      }
      const title = ctx.env.description || ctx.env.name || '';
      return title
        ? `${title} (${ctx.env.name || ''}${ctx.env.version ? ` v${ctx.env.version}` : ''})`
        : title;
    },
    renderValidationErrors: async (ctx, error) => {
      const messages = error.errors.map((entry) => String((entry as Error).message)).join('\n');
      const values = ctx.values as Record<string, unknown>;
      if (jsonOutputCommands.has(ctx.name ?? '') && values.json === true) {
        process.stderr.write(`${messages}\n`);
        return '';
      }
      return messages;
    },
    subCommands: {
      assets: assetsCommand,
      game: gameCommand,
      deploy: deployCommand,
      store: storeCommand,
      legal: legalCommand,
      target: targetCommand,
      kit: kitCommand,
    },
    plugins: [
      i18n({
        locale: readCliLocale(),
        builtinResources: resources,
      }),
      completion({
        config: {
          subCommands: {
            game: {
              handler: () => listTemplateCompletionItems(),
            },
            target: {
              handler: () => listTargetCompletionItems(),
            },
          },
        },
      }),
    ],
  });
}

export async function runCreateGameCli(args: readonly string[]): Promise<void> {
  await runMpgdCli(['game', 'create', ...args]);
}

export function readCliArgs(): readonly string[] {
  const encoded = process.env.MPGD_CLI_ARGV;

  if (encoded === undefined) {
    return process.argv.slice(2);
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(encoded);
  } catch {
    throw new Error('Invalid MPGD_CLI_ARGV payload.');
  }

  if (!Array.isArray(parsed) || !parsed.every((value) => typeof value === 'string')) {
    throw new Error('Invalid MPGD_CLI_ARGV payload.');
  }

  return parsed;
}

const entryCommand = defineI18n({
  name: 'mpgd',
  description: 'Manage mpgd-kit starter and target workflows.',
  resource: commandResource({
    en: 'Manage mpgd-kit starter and target workflows.',
    ko: 'mpgd-kit 스타터와 타깃 워크플로우를 관리합니다.',
  }),
  run: () => {
    console.info('Use a sub-command: assets, game, deploy, store, legal, target, kit.');
    console.info('Run "pnpm mpgd --help" for available commands.');
  },
});

const deployCommand = defineI18n({
  name: 'deploy',
  description: 'Configure and inspect game-owned native test deployments.',
  resource: commandResource({
    en: 'Configure and inspect game-owned native test deployments.',
    ko: '게임 소유 네이티브 테스트 배포를 설정하고 점검합니다.',
  }),
  subCommands: {
    init: defineI18n({
      name: 'init',
      description: 'Create game-owned deployment profile references.',
      resource: commandResource({
        en: 'Create game-owned deployment profile references.',
        ko: '게임 소유 배포 프로필 참조를 생성합니다.',
      }),
      args: {
        game: {
          type: 'string',
          required: false,
          description: 'Game project directory containing mpgd.targets.json.',
        },
      },
      run: (ctx) => {
        const game = readOptionalString(ctx.values.game) ?? '.';
        console.info(`Created deployment config: ${initializeDeployConfig(game)}`);
      },
    }),
    workflow: defineI18n({
      name: 'workflow',
      description: 'Scaffold game-owned native deployment CI.',
      resource: commandResource({
        en: 'Scaffold game-owned native deployment CI.',
        ko: '게임 소유 네이티브 배포 CI를 생성합니다.',
      }),
      subCommands: {
        init: defineI18n({
          name: 'init',
          description: 'Create a protected-branch native deployment workflow.',
          resource: commandResource({
            en: 'Create a protected-branch native deployment workflow.',
            ko: '보호 브랜치용 네이티브 배포 워크플로우를 생성합니다.',
          }),
          args: {
            game: { type: 'string', required: false, description: 'Game project directory.' },
            profile: { type: 'string', required: false, description: 'Deployment profile name.' },
            targets: { type: 'string', required: false, description: 'android,ios selection.' },
            'release-branch': {
              type: 'string', required: true,
              description: 'Protected branch allowed to dispatch signed deployments.',
            },
            'game-id': { type: 'string', required: false, description: 'Release ledger game ID.' },
            'approval-environment': {
              type: 'string', required: false,
              description: 'Protected GitHub Environment name.',
            },
          },
          run: (ctx) => {
            const targets = parseDeployTargets(readOptionalString(ctx.values.targets));
            const gameId = readOptionalString(ctx.values['game-id']);
            const approvalEnvironment = readOptionalString(ctx.values['approval-environment']);
            const file = initializeNativeDeployWorkflow({
              game: readOptionalString(ctx.values.game) ?? '.',
              profile: readOptionalString(ctx.values.profile) ?? 'beta',
              releaseBranch: readRequiredCliOption(ctx.values['release-branch'], '--release-branch'),
              ...(targets === undefined ? {} : { targets }),
              ...(gameId === undefined ? {} : { gameId }),
              ...(approvalEnvironment === undefined ? {} : { approvalEnvironment }),
            });
            console.info(`Created native deployment workflow: ${file}`);
          },
        }),
      },
    }),
    doctor: defineI18n({
      name: 'doctor',
      description: 'Check local native deployment configuration and toolchains.',
      resource: commandResource({
        en: 'Check local native deployment configuration and toolchains.',
        ko: '로컬 네이티브 배포 설정과 도구 체인을 점검합니다.',
      }),
      args: {
        game: {
          type: 'string',
          required: false,
          description: 'Game project directory.',
        },
        profile: {
          type: 'string',
          required: false,
          description: 'Deployment profile name; defaults to beta.',
        },
        targets: {
          type: 'string',
          required: false,
          description: 'Comma-separated android,ios target selection.',
        },
      },
      run: (ctx) => {
        const targets = parseDeployTargets(readOptionalString(ctx.values.targets));
        const result = doctorNativeDeployment({
          game: readOptionalString(ctx.values.game) ?? '.',
          profile: readOptionalString(ctx.values.profile) ?? 'beta',
          ...(targets === undefined ? {} : { targets }),
        });
        for (const check of result.checks) {
          console.info(`${check.status}: ${check.name} — ${check.detail}`);
        }
        if (!result.healthy) {
          throw new Error('Native deployment doctor found missing requirements.');
        }
      },
    }),
    plan: defineI18n({
      name: 'plan',
      description: 'Write a read-only native deployment plan without reserving versions.',
      resource: commandResource({
        en: 'Write a read-only native deployment plan without reserving versions.',
        ko: '버전 예약 없이 읽기 전용 네이티브 배포 계획을 작성합니다.',
      }),
      args: {
        game: {
          type: 'string',
          required: false,
          description: 'Game project directory.',
        },
        profile: {
          type: 'string',
          required: false,
          description: 'Deployment profile name; defaults to beta.',
        },
        targets: {
          type: 'string',
          required: false,
          description: 'Comma-separated android,ios target selection.',
        },
        out: {
          type: 'string',
          required: true,
          description: 'New plan JSON path; existing files are not overwritten.',
        },
      },
      run: (ctx) => {
        const targets = parseDeployTargets(readOptionalString(ctx.values.targets));
        const plan = planNativeDeployment({
          game: readOptionalString(ctx.values.game) ?? '.',
          profile: readOptionalString(ctx.values.profile) ?? 'beta',
          ...(targets === undefined ? {} : { targets }),
        });
        const out = readRequiredCliOption(ctx.values.out, '--out');
        writeNativeDeploymentPlan(out, plan);
        console.info(`Wrote read-only deployment plan: ${path.resolve(out)}`);
      },
    }),
    status: defineI18n({
      name: 'status',
      description: 'Read one game-owned native release and its store checkpoints.',
      resource: commandResource({
        en: 'Read one game-owned native release and its store checkpoints.',
        ko: '게임 소유 네이티브 릴리스와 스토어 체크포인트를 조회합니다.',
      }),
      args: {
        game: { type: 'string', required: false, description: 'Game project directory.' },
        'game-id': { type: 'string', required: true, description: 'Explicit release ledger game ID.' },
        release: { type: 'string', required: true, description: 'Explicit release ID.' },
      },
      run: async (ctx) => {
        const status = await readNativeReleaseStatusForCli({
          gameRoot: path.resolve(readOptionalString(ctx.values.game) ?? '.'),
          gameId: readRequiredCliOption(ctx.values['game-id'], '--game-id'),
          releaseKey: readRequiredCliOption(ctx.values.release, '--release'),
        });
        console.info(JSON.stringify(status, null, 2));
      },
    }),
    symbols: defineI18n({
      name: 'symbols',
      description: "Upload the Crashlytics dSYMs recorded with a release's iOS build.",
      resource: commandResource({
        en: "Upload the Crashlytics dSYMs recorded with a release's iOS build.",
        ko: '릴리스의 iOS 빌드에 기록된 Crashlytics dSYM을 업로드합니다.',
      }),
      args: {
        game: { type: 'string', required: false, description: 'Game project directory holding .mpgd/releases.' },
        'game-id': { type: 'string', required: true, description: 'Explicit release ledger game ID.' },
        release: { type: 'string', required: true, description: 'Explicit release ID.' },
        'dry-run': {
          type: 'boolean', required: false,
          description: 'Verify the recorded files and print the planned upload-symbols command; run nothing.',
        },
      },
      run: async (ctx) => {
        const result = await uploadRecordedCrashSymbols({
          gameRoot: path.resolve(readOptionalString(ctx.values.game) ?? '.'),
          gameId: readRequiredCliOption(ctx.values['game-id'], '--game-id'),
          releaseKey: readRequiredCliOption(ctx.values.release, '--release'),
          dryRun: ctx.values['dry-run'] === true,
        });
        const { output, ...summary } = 'output' in result ? result : { ...result, output: '' };
        if (output !== '') {
          console.info(output);
        }
        console.info(JSON.stringify(summary, null, 2));
        if (result.status === 'failed') {
          throw new Error(`Crashlytics dSYM upload failed: ${result.error}`);
        }
        if (result.status === 'uploaded' && result.recordError !== undefined) {
          throw new Error(
            `The dSYMs were uploaded, but the release state could not record it: ${result.recordError}`,
          );
        }
      },
    }),
    submit: defineI18n({
      name: 'submit',
      description: 'Resume store submission of one already verified native build.',
      resource: commandResource({
        en: 'Resume store submission of one already verified native build.',
        ko: '이미 검증한 네이티브 빌드의 스토어 제출을 재개합니다.',
      }),
      args: {
        plan: { type: 'string', required: true, description: 'Saved deployment plan JSON.' },
        game: { type: 'string', required: false, description: 'Current game directory if the plan moved.' },
        'game-id': { type: 'string', required: true, description: 'Explicit release ledger game ID.' },
        release: { type: 'string', required: true, description: 'Explicit release ID.' },
        target: { type: 'string', required: true, description: 'android or ios.' },
        approve: { type: 'boolean', required: false, description: 'Approve the store submission; needed for any Play track but internal.' },
        track: {
          type: 'string', required: false,
          description: 'Android: Google Play track (internal, alpha, beta, production or a closed-testing track name); defaults to internal.',
        },
        status: {
          type: 'string', required: false,
          description: 'Android: release status draft, completed (default) or inProgress (staged rollout).',
        },
        'user-fraction': {
          type: 'string', required: false,
          description: 'Android: staged rollout fraction for --status inProgress, greater than 0 and less than 1.',
        },
        'release-notes': {
          type: 'string', required: false,
          description: 'Android: release notes file, Play Console <en-US>…</en-US> blocks or JSON; 500 characters per language.',
        },
        'confirm-production': {
          type: 'boolean', required: false,
          description: 'Android: confirm a production release or staged rollout.',
        },
        'mapping-file': {
          type: 'string', required: false,
          description: 'Android: R8 mapping.txt of this exact build, uploaded as its deobfuscation file.',
        },
        'dry-run': {
          type: 'boolean', required: false,
          description: 'Android: verify the build and print the planned Play edit without any store call.',
        },
      },
      run: async (ctx) => {
        const game = readOptionalString(ctx.values.game);
        const plan = readNativeDeploymentPlan(
          readRequiredCliOption(ctx.values.plan, '--plan'),
          game === undefined ? undefined : path.resolve(game),
        );
        const target = readRequiredCliOption(ctx.values.target, '--target');
        if (target !== 'android' && target !== 'ios') {
          throw new Error('--target must be android or ios.');
        }
        const androidRelease = await readPlayReleaseOptions(ctx.values, target === 'android');
        const gameId = readRequiredCliOption(ctx.values['game-id'], '--game-id');
        const releaseKey = readRequiredCliOption(ctx.values.release, '--release');
        if (ctx.values['dry-run'] === true) {
          if (target !== 'android') {
            throw new Error('--dry-run is available for --target android.');
          }
          const planned = await planRecordedAndroidSubmission({
            plan, gameId, releaseKey,
            ...(androidRelease === undefined ? {} : { androidRelease }),
          });
          console.info(JSON.stringify(planned, null, 2));
          return;
        }
        const result = await submitRecordedNativeTarget({
          plan,
          gameId,
          releaseKey,
          credential: readStoreCredential(plan, target, process.env),
          approved: isNativeDeployApproved(plan, ctx.values.approve === true, androidRelease),
          ...(androidRelease === undefined ? {} : { androidRelease }),
          ...(ctx.values['confirm-production'] === true ? { confirmProduction: true } : {}),
          onDraftAppFallback: reportPlayDraftAppFallback,
        });
        console.info(JSON.stringify(result, null, 2));
      },
    }),
    rollout: defineI18n({
      name: 'rollout',
      description: 'Update, halt, resume or complete a Google Play release already on a track.',
      resource: commandResource({
        en: 'Update, halt, resume or complete a Google Play release already on a track.',
        ko: '트랙에 이미 있는 Google Play 릴리스의 배포 비율을 변경·중지·재개·완료합니다.',
      }),
      args: {
        plan: { type: 'string', required: true, description: 'Saved deployment plan JSON (package ID and credential).' },
        game: { type: 'string', required: false, description: 'Current game directory if the plan moved.' },
        track: { type: 'string', required: true, description: 'Google Play track whose release changes; no other track is touched.' },
        action: { type: 'string', required: true, description: 'update, halt, resume or complete.' },
        'version-code': { type: 'string', required: false, description: 'Release to change; defaults to the only release the action applies to.' },
        'user-fraction': { type: 'string', required: false, description: 'New rollout fraction for update (or resume), greater than 0 and less than 1.' },
        approve: { type: 'boolean', required: false, description: 'Approve the rollout change.' },
        'confirm-production': { type: 'boolean', required: false, description: 'Confirm a production change or a running staged rollout.' },
        'dry-run': { type: 'boolean', required: false, description: 'Read the track and print the planned update; the edit is discarded.' },
      },
      run: async (ctx) => {
        const game = readOptionalString(ctx.values.game);
        const plan = readNativeDeploymentPlan(
          readRequiredCliOption(ctx.values.plan, '--plan'),
          game === undefined ? undefined : path.resolve(game),
        );
        const android = plan.targets.find((entry) => entry.target === 'android');
        if (android === undefined) {
          throw new Error('The deployment plan has no Android target.');
        }
        const dryRun = ctx.values['dry-run'] === true;
        if (!dryRun && ctx.values.approve !== true) {
          throw new Error('Changing a Google Play rollout requires --approve.');
        }
        const action = readRequiredCliOption(ctx.values.action, '--action') as PlayRolloutAction;
        const versionCode = readOptionalString(ctx.values['version-code']);
        const userFraction = readOptionalString(ctx.values['user-fraction']);
        if (versionCode !== undefined && !/^[1-9]\d{0,15}$/u.test(versionCode)) {
          throw new Error('--version-code must be a positive integer.');
        }
        const credential = readStoreCredential(plan, 'android', process.env);
        if (credential.target !== 'android') {
          throw new Error('Google Play rollout needs the Android submission credential.');
        }
        const result = await changePlayRollout({
          packageName: android.appId,
          serviceAccountFile: credential.serviceAccountFile,
          track: readRequiredCliOption(ctx.values.track, '--track'),
          action,
          ...(versionCode === undefined ? {} : { versionCode: Number(versionCode) }),
          ...(userFraction === undefined ? {} : { userFraction: parsePlayUserFraction(userFraction) }),
          ...(ctx.values['confirm-production'] === true ? { confirmProduction: true } : {}),
          dryRun,
        });
        console.info(JSON.stringify(result, null, 2));
      },
    }),
    promote: defineI18n({
      name: 'promote',
      description: 'Promote a Google Play release from one track to another without uploading.',
      resource: commandResource({
        en: 'Promote a Google Play release from one track to another without uploading.',
        ko: '업로드 없이 Google Play 릴리스를 다른 트랙으로 승격합니다.',
      }),
      args: {
        plan: { type: 'string', required: true, description: 'Saved deployment plan JSON (package ID and credential).' },
        game: { type: 'string', required: false, description: 'Current game directory if the plan moved.' },
        from: { type: 'string', required: true, description: 'Source Google Play track holding the tested release.' },
        to: { type: 'string', required: true, description: 'Target Google Play track; the only track that changes.' },
        'version-code': { type: 'string', required: false, description: "Version code to promote; defaults to the source track's only completed release." },
        status: { type: 'string', required: false, description: 'Target release status: completed (default), draft or inProgress (staged rollout).' },
        'user-fraction': { type: 'string', required: false, description: 'Staged rollout fraction for --status inProgress, greater than 0 and less than 1.' },
        'release-notes': { type: 'string', required: false, description: "Release notes file; defaults to the source release's notes." },
        approve: { type: 'boolean', required: false, description: 'Approve the promotion.' },
        'confirm-production': { type: 'boolean', required: false, description: 'Confirm a production promotion or staged rollout.' },
        'dry-run': { type: 'boolean', required: false, description: 'Read both tracks and print the planned update; the edit is discarded.' },
      },
      run: async (ctx) => {
        const game = readOptionalString(ctx.values.game);
        const plan = readNativeDeploymentPlan(
          readRequiredCliOption(ctx.values.plan, '--plan'),
          game === undefined ? undefined : path.resolve(game),
        );
        const android = plan.targets.find((entry) => entry.target === 'android');
        if (android === undefined) {
          throw new Error('The deployment plan has no Android target.');
        }
        const dryRun = ctx.values['dry-run'] === true;
        const versionCode = readOptionalString(ctx.values['version-code']);
        if (versionCode !== undefined && !/^[1-9]\d{0,15}$/u.test(versionCode)) {
          throw new Error('--version-code must be a positive integer.');
        }
        const status = readOptionalString(ctx.values.status);
        const userFraction = readOptionalString(ctx.values['user-fraction']);
        const notesFile = readOptionalString(ctx.values['release-notes']);
        const credential = readStoreCredential(plan, 'android', process.env);
        if (credential.target !== 'android') {
          throw new Error('Google Play promote needs the Android submission credential.');
        }
        const result = await promotePlayRelease({
          packageName: android.appId,
          serviceAccountFile: credential.serviceAccountFile,
          fromTrack: readRequiredCliOption(ctx.values.from, '--from'),
          toTrack: readRequiredCliOption(ctx.values.to, '--to'),
          ...(versionCode === undefined ? {} : { versionCode: Number(versionCode) }),
          ...(status === undefined ? {} : { status: status as PlayNewReleaseStatus }),
          ...(userFraction === undefined ? {} : { userFraction: parsePlayUserFraction(userFraction) }),
          ...(notesFile === undefined ? {} : { releaseNotes: readPlayReleaseNotesFile(notesFile) }),
          ...(ctx.values['confirm-production'] === true ? { confirmProduction: true } : {}),
          approved: ctx.values.approve === true,
          dryRun,
        });
        console.info(JSON.stringify(result, null, 2));
      },
    }),
    testflight: defineI18n({
      name: 'testflight',
      description: 'Distribute a submitted iOS build to more TestFlight groups and read its App Review state.',
      resource: commandResource({
        en: 'Distribute a submitted iOS build to more TestFlight groups and read its App Review state.',
        ko: '제출한 iOS 빌드를 다른 TestFlight 그룹에 배포하고 앱 심사 상태를 조회합니다.',
      }),
      subCommands: {
        distribute: defineI18n({
          name: 'distribute',
          description: 'Add the build to TestFlight groups, set What to Test and submit external groups for TestFlight App Review.',
          resource: commandResource({
            en: 'Add the build to TestFlight groups, set What to Test and submit external groups for TestFlight App Review.',
            ko: '빌드를 TestFlight 그룹에 추가하고 테스트 내용을 설정하며, 외부 그룹이면 TestFlight 앱 심사에 제출합니다.',
          }),
          args: {
            plan: { type: 'string', required: true, description: 'Saved deployment plan JSON (bundle ID and credential).' },
            game: { type: 'string', required: false, description: 'Current game directory if the plan moved.' },
            'game-id': { type: 'string', required: true, description: 'Explicit release ledger game ID.' },
            release: { type: 'string', required: true, description: 'Explicit release ID whose recorded iOS build is distributed.' },
            groups: {
              type: 'string', required: true,
              description: 'Comma-separated TestFlight group IDs or exact names; external groups need TestFlight App Review.',
            },
            'what-to-test': {
              type: 'string', required: false,
              description: 'What to Test file, <en-US>…</en-US> blocks or JSON (the --release-notes format); required for a first external group.',
            },
            'beta-review': {
              type: 'string', required: false,
              description: 'TestFlight review details JSON: contact, notes and a demo account by environment variable names.',
            },
            approve: { type: 'boolean', required: false, description: 'Approve the group changes and the review submission.' },
            'dry-run': { type: 'boolean', required: false, description: 'Read App Store Connect and print the planned changes; write nothing.' },
          },
          run: async (ctx) => {
            const dryRun = ctx.values['dry-run'] === true;
            if (!dryRun && ctx.values.approve !== true) {
              throw new Error('TestFlight distribution requires --approve (or --dry-run to preview it).');
            }
            const groups = parseTestFlightGroups(readRequiredCliOption(ctx.values.groups, '--groups'));
            const whatToTestFile = readOptionalString(ctx.values['what-to-test']);
            const betaReviewFile = readOptionalString(ctx.values['beta-review']);
            const betaReview = betaReviewFile === undefined
              ? undefined
              : readTestFlightBetaReviewFile(betaReviewFile, process.env, { requireValues: !dryRun });
            const context = await readTestFlightCliContext(ctx.values);
            const request = {
              ...context.target,
              groups,
              ...(whatToTestFile === undefined ? {} : { whatToTest: readTestFlightWhatToTestFile(whatToTestFile) }),
              ...(betaReview === undefined ? {} : { betaReview }),
            };
            const secrets = betaReview?.demoAccount?.password === undefined ? [] : [betaReview.demoAccount.password];
            const result = await withTestFlightCliPort(context.credential, secrets, (port) => dryRun
              ? planTestFlightDistribution(port, request)
              : applyTestFlightDistribution(port, request));
            console.info(JSON.stringify(result, null, 2));
            if (!dryRun && (result.betaReview.status === 'action-required'
              || result.betaReview.status === 'rejected')) {
              throw new Error(
                `TestFlight distribution needs action in App Store Connect (${result.betaReview.status}): `
                  + (result.detail ?? 'see App Review > TestFlight.'),
              );
            }
          },
        }),
        status: defineI18n({
          name: 'status',
          description: "Read the build's TestFlight groups and App Review state; never writes.",
          resource: commandResource({
            en: "Read the build's TestFlight groups and App Review state; never writes.",
            ko: '빌드의 TestFlight 그룹과 앱 심사 상태를 조회합니다. 쓰지 않습니다.',
          }),
          args: {
            plan: { type: 'string', required: true, description: 'Saved deployment plan JSON (bundle ID and credential).' },
            game: { type: 'string', required: false, description: 'Current game directory if the plan moved.' },
            'game-id': { type: 'string', required: true, description: 'Explicit release ledger game ID.' },
            release: { type: 'string', required: true, description: 'Explicit release ID whose recorded iOS build is read.' },
          },
          run: async (ctx) => {
            const { target, credential } = await readTestFlightCliContext(ctx.values);
            const result = await withTestFlightCliPort(credential, [], (port) => readTestFlightBuildStatus(port, target));
            console.info(JSON.stringify(result, null, 2));
          },
        }),
      },
    }),
    run: defineI18n({
      name: 'run',
      description: 'Reserve, build, verify and submit native internal-test releases.',
      resource: commandResource({
        en: 'Reserve, build, verify and submit native internal-test releases.',
        ko: '네이티브 내부 테스트 릴리스를 예약·빌드·검증·제출합니다.',
      }),
      args: {
        plan: { type: 'string', required: true, description: 'Saved deployment plan JSON.' },
        game: { type: 'string', required: false, description: 'Current game directory if the plan moved.' },
        'game-id': { type: 'string', required: true, description: 'Explicit release ledger game ID.' },
        'game-version': { type: 'string', required: true, description: 'Game SemVer version.' },
        release: { type: 'string', required: true, description: 'Explicit release ID.' },
        'initial-ledger': {
          type: 'string', required: false,
          description: 'Initial version ledger JSON; only for the first release.',
        },
        approve: { type: 'boolean', required: false, description: 'Approve the store submission; needed for any Play track but internal.' },
        track: {
          type: 'string', required: false,
          description: 'Android: Google Play track (internal, alpha, beta, production or a closed-testing track name); defaults to internal.',
        },
        status: {
          type: 'string', required: false,
          description: 'Android: release status draft, completed (default) or inProgress (staged rollout).',
        },
        'user-fraction': {
          type: 'string', required: false,
          description: 'Android: staged rollout fraction for --status inProgress, greater than 0 and less than 1.',
        },
        'release-notes': {
          type: 'string', required: false,
          description: 'Android: release notes file, Play Console <en-US>…</en-US> blocks or JSON; 500 characters per language.',
        },
        'confirm-production': {
          type: 'boolean', required: false,
          description: 'Android: confirm a production release or staged rollout.',
        },
      },
      run: async (ctx) => {
        const game = readOptionalString(ctx.values.game);
        const plan = readNativeDeploymentPlan(
          readRequiredCliOption(ctx.values.plan, '--plan'),
          game === undefined ? undefined : path.resolve(game),
        );
        const androidRelease = await readPlayReleaseOptions(
          ctx.values, plan.targets.some((entry) => entry.target === 'android'),
        );
        const infoFile = path.join(packageRoot, 'dist/native-build-info.json');
        const info = readJsonForCli(infoFile, 'native builder metadata');
        assertJsonObject(info, 'native builder package metadata');
        if (info.packageVersion !== cliVersion || typeof info.kitGitSha !== 'string'
          || !/^[0-9a-f]{40}$/u.test(info.kitGitSha) || info.kitDirty !== false) {
          throw new Error('Installed CLI has no clean, matching native Kit build identity.');
        }
        const initialLedgerFile = readOptionalString(ctx.values['initial-ledger']);
        const recordedBuildMarker = process.env.MPGD_RECORDED_BUILD_MARKER;
        if (recordedBuildMarker !== undefined
          && (process.env.RUNNER_TEMP === undefined
            || !path.isAbsolute(process.env.RUNNER_TEMP)
            || !path.isAbsolute(recordedBuildMarker)
            || path.dirname(recordedBuildMarker) !== path.resolve(process.env.RUNNER_TEMP))) {
          throw new Error('The recorded-build marker must be directly inside RUNNER_TEMP.');
        }
        const status = await runNativeDeployment({
          plan,
          gameId: readRequiredCliOption(ctx.values['game-id'], '--game-id'),
          gameVersion: readRequiredCliOption(ctx.values['game-version'], '--game-version'),
          releaseKey: readRequiredCliOption(ctx.values.release, '--release'),
          kit: { packageVersion: cliVersion, gitSha: info.kitGitSha },
          ...(initialLedgerFile === undefined ? {} : {
            initialLedger: assertPlatformVersionLedger(
              readJsonForCli(path.resolve(initialLedgerFile), 'initial version ledger'),
            ),
          }),
          approved: isNativeDeployApproved(plan, ctx.values.approve === true, androidRelease),
          ...(androidRelease === undefined ? {} : { androidRelease }),
          ...(ctx.values['confirm-production'] === true ? { confirmProduction: true } : {}),
          onDraftAppFallback: reportPlayDraftAppFallback,
          ...(recordedBuildMarker === undefined ? {} : {
            onBuildRecorded: (target) => {
              writeFileSync(recordedBuildMarker, target, { flag: 'wx', mode: 0o600 });
            },
          }),
        });
        console.info(JSON.stringify(status, null, 2));
      },
    }),
  },
});

const storeCommand = defineI18n({
  name: 'store',
  description: 'Sync store-side configuration from game files.',
  resource: commandResource({
    en: 'Sync store-side configuration from game files.',
    ko: '게임 파일에서 스토어 쪽 설정을 동기화합니다.',
  }),
  subCommands: {
    products: defineI18n({
      name: 'products',
      description: 'Plan and apply one-time products from the catalog and store listing file.',
      resource: commandResource({
        en: 'Plan and apply one-time products from the catalog and store listing file.',
        ko: '카탈로그와 스토어 리스팅 파일로 일회성 상품을 계획하고 적용합니다.',
      }),
      subCommands: {
        plan: defineI18n({
          name: 'plan',
          description: 'Read the store products and print the changes; never writes to the store.',
          resource: commandResource({
            en: 'Read the store products and print the changes; never writes to the store.',
            ko: '스토어 상품을 읽고 변경 사항을 출력합니다. 스토어에 쓰지 않습니다.',
          }),
          args: {
            game: { type: 'string', required: false, description: 'Game project directory.' },
            profile: { type: 'string', required: false, description: 'Deployment profile naming the app and credential; defaults to beta.' },
            store: { type: 'string', required: true, description: 'google-play or app-store.' },
            catalog: { type: 'string', required: false, description: 'Product catalog path, relative to the current directory; defaults to mpgd.catalog.json in the game.' },
            listings: { type: 'string', required: false, description: 'Store listing file path, relative to the current directory; defaults to mpgd.store-listings.json in the game.' },
            'catalog-target': { type: 'string', required: false, description: 'Catalog platformProductIds key of the store; defaults to android (Google Play) or ios (App Store).' },
            'keep-live-prices': { type: 'boolean', required: false, description: 'Leave the prices of products players can already buy unchanged.' },
            out: { type: 'string', required: false, description: 'New plan JSON path for apply; existing files are not overwritten.' },
          },
          run: async (ctx) => {
            const catalog = readOptionalString(ctx.values.catalog);
            const listings = readOptionalString(ctx.values.listings);
            const catalogTarget = readOptionalString(ctx.values['catalog-target']);
            const result = await planStoreProducts({
              game: readOptionalString(ctx.values.game) ?? '.',
              profile: readOptionalString(ctx.values.profile) ?? 'beta',
              store: readRequiredCliOption(ctx.values.store, '--store') as StoreProductStore,
              ...(catalog === undefined ? {} : { catalogFile: catalog }),
              ...(listings === undefined ? {} : { listingsFile: listings }),
              ...(catalogTarget === undefined ? {} : { catalogTarget }),
              ...(ctx.values['keep-live-prices'] === true ? { keepLivePrices: true } : {}),
            });
            console.info(result.plan.store === 'google-play'
              ? formatPlayProductPlan(result.plan)
              : formatAppStoreProductPlan(result.plan));
            const out = readOptionalString(ctx.values.out);
            if (out !== undefined) {
              console.info(`Wrote store product plan: ${saveStoreProductPlan(out, result)}`);
            }
          },
        }),
        apply: defineI18n({
          name: 'apply',
          description: 'Write the reviewed plan; refuses when the store or the files changed since.',
          resource: commandResource({
            en: 'Write the reviewed plan; refuses when the store or the files changed since.',
            ko: '검토한 계획을 적용합니다. 이후 스토어나 파일이 바뀌었으면 거부합니다.',
          }),
          args: {
            plan: { type: 'string', required: true, description: 'Plan JSON written by "store products plan --out".' },
            game: { type: 'string', required: false, description: 'Current game directory if the game moved.' },
            approve: { type: 'boolean', required: false, description: 'Approve the store writes.' },
            'confirm-price-change': { type: 'boolean', required: false, description: 'Confirm price changes on products players can already buy.' },
          },
          run: async (ctx) => {
            const game = readOptionalString(ctx.values.game);
            const result = await applyStoreProducts({
              planFile: readRequiredCliOption(ctx.values.plan, '--plan'),
              ...(game === undefined ? {} : { game }),
              approved: ctx.values.approve === true,
              ...(ctx.values['confirm-price-change'] === true ? { confirmPriceChange: true } : {}),
            });
            console.info(JSON.stringify(result, null, 2));
          },
        }),
      },
    }),
    presence: defineI18n({
      name: 'presence',
      description: 'Plan and apply the store page text and graphics from mpgd.store-presence.json.',
      resource: commandResource({
        en: 'Plan and apply the store page text and graphics from mpgd.store-presence.json.',
        ko: 'mpgd.store-presence.json으로 스토어 페이지 문구와 그래픽을 계획하고 적용합니다.',
      }),
      subCommands: {
        plan: defineI18n({
          name: 'plan',
          description: 'Read the store listing and print the changes; never writes to the store.',
          resource: commandResource({
            en: 'Read the store listing and print the changes; never writes to the store.',
            ko: '스토어 리스팅을 읽고 변경 사항을 출력합니다. 스토어에 쓰지 않습니다.',
          }),
          args: {
            game: { type: 'string', required: false, description: 'Game project directory.' },
            profile: { type: 'string', required: false, description: 'Deployment profile naming the app and credential; defaults to beta.' },
            store: { type: 'string', required: true, description: 'google-play or app-store.' },
            presence: { type: 'string', required: false, description: 'Store presence file path, relative to the current directory; defaults to mpgd.store-presence.json in the game.' },
            out: { type: 'string', required: false, description: 'New plan JSON path for apply; existing files are not overwritten.' },
            json: { type: 'boolean', required: false, description: 'Print the plan (warnings included) as one JSON document.' },
          },
          run: async (ctx) => {
            const presence = readOptionalString(ctx.values.presence);
            const json = ctx.values.json === true;
            const result = await planStorePresence({
              game: readOptionalString(ctx.values.game) ?? '.',
              profile: readOptionalString(ctx.values.profile) ?? 'beta',
              store: readRequiredCliOption(ctx.values.store, '--store') as StorePresenceStore,
              ...(presence === undefined ? {} : { presenceFile: presence }),
            });
            process.stdout.write(`${renderStorePresencePlan(result, json)}\n`);
            const out = readOptionalString(ctx.values.out);
            if (out !== undefined) {
              // With --json, stdout carries only the JSON document.
              const written = `Wrote store presence plan: ${saveStorePresencePlan(out, result)}`;
              if (json) {
                console.error(written);
              } else {
                console.info(written);
              }
            }
          },
        }),
        apply: defineI18n({
          name: 'apply',
          description: 'Write the reviewed plan (one Play edit); refuses when the store or the files changed since.',
          resource: commandResource({
            en: 'Write the reviewed plan (one Play edit); refuses when the store or the files changed since.',
            ko: '검토한 계획을 적용합니다(Play는 한 번의 편집). 이후 스토어나 파일이 바뀌었으면 거부합니다.',
          }),
          args: {
            plan: { type: 'string', required: true, description: 'Plan JSON written by "store presence plan --out".' },
            game: { type: 'string', required: false, description: 'Current game directory if the game moved.' },
            approve: { type: 'boolean', required: false, description: 'Approve the store writes.' },
            'confirm-image-removal': { type: 'boolean', required: false, description: 'Confirm removing store images a complete set no longer lists.' },
            'changes-not-sent-for-review': { type: 'boolean', required: false, description: 'Google Play: commit without sending for review; send it from Play Console.' },
          },
          run: async (ctx) => {
            const game = readOptionalString(ctx.values.game);
            const result = await applyStorePresence({
              planFile: readRequiredCliOption(ctx.values.plan, '--plan'),
              ...(game === undefined ? {} : { game }),
              approved: ctx.values.approve === true,
              ...(ctx.values['confirm-image-removal'] === true ? { confirmImageRemoval: true } : {}),
              ...(ctx.values['changes-not-sent-for-review'] === true ? { changesNotSentForReview: true } : {}),
            });
            console.info(JSON.stringify(result, null, 2));
          },
        }),
      },
    }),
    release: defineI18n({
      name: 'release',
      description: 'App Store: prepare an iOS version, submit it for review, and release it.',
      resource: commandResource({
        en: 'App Store: prepare an iOS version, submit it for review, and release it.',
        ko: 'App Store: iOS 버전을 준비해 심사에 제출하고 출시합니다.',
      }),
      subCommands: {
        plan: defineI18n({
          name: 'plan',
          description: 'Read App Store Connect and print the release plan; never writes to the store.',
          resource: commandResource({
            en: 'Read App Store Connect and print the release plan; never writes to the store.',
            ko: 'App Store Connect를 읽고 출시 계획을 출력합니다. 스토어에 쓰지 않습니다.',
          }),
          args: {
            game: { type: 'string', required: false, description: 'Game project directory.' },
            profile: { type: 'string', required: false, description: 'Deployment profile naming the app and credential; defaults to beta.' },
            presence: { type: 'string', required: false, description: 'Store presence file path, relative to the current directory; defaults to mpgd.store-presence.json in the game.' },
            'marketing-version': { type: 'string', required: false, description: 'Marketing version to submit, for example 1.0.1.' },
            'build-number': { type: 'string', required: false, description: 'Build number to submit; defaults to the newest build of the version.' },
            'game-id': { type: 'string', required: false, description: 'Release ledger game ID of the build deploy run recorded (with --release).' },
            release: { type: 'string', required: false, description: 'Release ID of the build deploy run recorded (with --game-id).' },
            'release-type': { type: 'string', required: false, description: 'manual (default), after-approval or scheduled.' },
            'release-date': { type: 'string', required: false, description: 'Earliest release date for scheduled, ISO 8601 with time and offset.' },
            'phased-release': { type: 'boolean', required: false, description: 'Release over 7 days (phased release); off by default.' },
            'skip-iap': { type: 'string', required: false, description: 'Comma-separated in-app purchase product IDs to leave out of this submission.' },
            'rotate-demo-password': { type: 'boolean', required: false, description: 'Send the demo account password again even when App Store Connect has one.' },
            out: { type: 'string', required: false, description: 'New plan JSON path for apply; existing files are not overwritten.' },
          },
          run: async (ctx) => {
            const optional = (key: string): string | undefined => readOptionalString((ctx.values as Record<string, unknown>)[key]);
            const skipIaps = optional('skip-iap')?.split(',').map((entry) => entry.trim()).filter((
              entry,
            ) => entry !== '');
            const presence = optional('presence');
            const version = optional('marketing-version');
            const buildNumber = optional('build-number');
            const gameId = optional('game-id');
            const release = optional('release');
            const releaseType = optional('release-type');
            const releaseDate = optional('release-date');
            const result = await planAppStoreReleaseCommand({
              game: optional('game') ?? '.',
              profile: optional('profile') ?? 'beta',
              ...(presence === undefined ? {} : { presenceFile: presence }),
              ...(version === undefined ? {} : { version }),
              ...(buildNumber === undefined ? {} : { buildNumber }),
              ...(gameId === undefined ? {} : { gameId }),
              ...(release === undefined ? {} : { release }),
              ...(releaseType === undefined ? {} : { releaseType: releaseType as ReleaseTypeOption }),
              ...(releaseDate === undefined ? {} : { releaseDate }),
              ...(ctx.values['phased-release'] === true ? { phasedRelease: true } : {}),
              ...(skipIaps === undefined ? {} : { skipIaps }),
              ...(ctx.values['rotate-demo-password'] === true ? { rotateDemoPassword: true } : {}),
            });
            console.info(formatAppStoreReleasePlan(result.plan));
            const out = optional('out');
            if (out !== undefined) {
              console.info(`Wrote store release plan: ${saveAppStoreReleasePlan(out, result)}`);
            }
          },
        }),
        apply: defineI18n({
          name: 'apply',
          description: 'Perform the reviewed release plan; refuses when App Store Connect or the files changed since.',
          resource: commandResource({
            en: 'Perform the reviewed release plan; refuses when App Store Connect or the files changed since.',
            ko: '검토한 출시 계획을 수행합니다. 이후 App Store Connect나 파일이 바뀌었으면 거부합니다.',
          }),
          args: {
            plan: { type: 'string', required: true, description: 'Plan JSON written by "store release plan --out".' },
            game: { type: 'string', required: false, description: 'Current game directory if the game moved.' },
            approve: { type: 'boolean', required: false, description: 'Approve the App Store Connect writes and the review submission.' },
            'dry-run': { type: 'boolean', required: false, description: 'Re-check the plan against App Store Connect and print the writes; write nothing.' },
          },
          run: async (ctx) => {
            const game = readOptionalString(ctx.values.game);
            const result = await applyAppStoreReleaseCommand({
              planFile: readRequiredCliOption(ctx.values.plan, '--plan'),
              ...(game === undefined ? {} : { game }),
              approved: ctx.values.approve === true,
              ...(ctx.values['dry-run'] === true ? { dryRun: true } : {}),
            });
            console.info(JSON.stringify(result, null, 2));
          },
        }),
        status: defineI18n({
          name: 'status',
          description: 'Report where the iOS version and its review submission stand; reads only.',
          resource: commandResource({
            en: 'Report where the iOS version and its review submission stand; reads only.',
            ko: 'iOS 버전과 심사 제출 상태를 보고합니다. 읽기만 합니다.',
          }),
          args: {
            game: { type: 'string', required: false, description: 'Game project directory.' },
            profile: { type: 'string', required: false, description: 'Deployment profile naming the app and credential; defaults to beta.' },
            'marketing-version': { type: 'string', required: false, description: 'Marketing version; defaults to the newest iOS version.' },
          },
          run: async (ctx) => {
            const version = readOptionalString(ctx.values['marketing-version']);
            const result = await readAppStoreReleaseStatusCommand({
              game: readOptionalString(ctx.values.game) ?? '.',
              profile: readOptionalString(ctx.values.profile) ?? 'beta',
              ...(version === undefined ? {} : { version }),
            });
            console.info(result.summary);
            console.info(JSON.stringify(result, null, 2));
          },
        }),
        publish: defineI18n({
          name: 'publish',
          description: 'Release an approved version that waits for a manual release.',
          resource: commandResource({
            en: 'Release an approved version that waits for a manual release.',
            ko: '수동 출시를 기다리는 승인된 버전을 출시합니다.',
          }),
          args: {
            game: { type: 'string', required: false, description: 'Game project directory.' },
            profile: { type: 'string', required: false, description: 'Deployment profile naming the app and credential; defaults to beta.' },
            'marketing-version': { type: 'string', required: true, description: 'Marketing version to release.' },
            approve: { type: 'boolean', required: false, description: 'Approve releasing the version to players.' },
          },
          run: async (ctx) => {
            const result = await publishAppStoreVersionCommand({
              game: readOptionalString(ctx.values.game) ?? '.',
              profile: readOptionalString(ctx.values.profile) ?? 'beta',
              version: readRequiredCliOption(ctx.values['marketing-version'], '--marketing-version'),
              approved: ctx.values.approve === true,
            });
            console.info(JSON.stringify(result, null, 2));
          },
        }),
        phased: defineI18n({
          name: 'phased',
          description: 'Pause, resume or complete the phased release of a released version.',
          resource: commandResource({
            en: 'Pause, resume or complete the phased release of a released version.',
            ko: '출시된 버전의 단계적 출시를 일시 중지, 재개 또는 완료합니다.',
          }),
          args: {
            game: { type: 'string', required: false, description: 'Game project directory.' },
            profile: { type: 'string', required: false, description: 'Deployment profile naming the app and credential; defaults to beta.' },
            'marketing-version': { type: 'string', required: true, description: 'Marketing version of the phased release.' },
            action: { type: 'string', required: true, description: 'pause, resume or complete.' },
            approve: { type: 'boolean', required: false, description: 'Approve the phased release change.' },
          },
          run: async (ctx) => {
            const result = await changeAppStorePhasedReleaseCommand({
              game: readOptionalString(ctx.values.game) ?? '.',
              profile: readOptionalString(ctx.values.profile) ?? 'beta',
              version: readRequiredCliOption(ctx.values['marketing-version'], '--marketing-version'),
              action: readRequiredCliOption(ctx.values.action, '--action'),
              approved: ctx.values.approve === true,
            });
            console.info(JSON.stringify(result, null, 2));
          },
        }),
      },
    }),
  },
  run: () => {
    console.info(
      'Use "mpgd store products plan|apply", "mpgd store presence plan|apply" or "mpgd store release plan|apply|status".',
    );
  },
});

const gameCommand = defineI18n({
  name: 'game',
  description: 'Create standalone Phaser game starters.',
  resource: commandResource({
    en: 'Create standalone Phaser game starters.',
    ko: '독립 Phaser 게임 스타터를 생성합니다.',
  }),
  subCommands: {
    create: defineI18n({
      name: 'create',
      description: 'Create a Phaser game starter in a directory.',
      resource: commandResource(
        {
          en: 'Create a Phaser game starter in a directory.',
          ko: '지정한 디렉터리에 Phaser 게임 스타터를 생성합니다.',
        },
        {
          directory: {
            en: 'Directory to create.',
            ko: '생성할 디렉터리.',
          },
          title: {
            en: 'Display title. Defaults to the directory name.',
            ko: '표시 제목. 기본값은 디렉터리 이름입니다.',
          },
          'package-name': {
            en: 'npm package name. Defaults to the directory basename.',
            ko: 'npm 패키지명. 기본값은 디렉터리 마지막 이름입니다.',
          },
          'dependency-version': {
            en: 'Version range for @mpgd packages.',
            ko: '@mpgd 패키지에 사용할 버전 범위.',
          },
          workspace: {
            en: 'Use workspace:* for @mpgd dependencies.',
            ko: '@mpgd 의존성에 workspace:*를 사용합니다.',
          },
          'kit-path': {
            en: 'Path to an mpgd-kit checkout when using --workspace.',
            ko: '--workspace 사용 시 mpgd-kit 체크아웃 경로.',
          },
          'dry-run': {
            en: 'Print files that would be generated without writing them.',
            ko: '파일을 쓰지 않고 생성 예정 목록만 출력합니다.',
          },
          'microsoft-store': {
            en: 'Include the Microsoft Store PWA target and release workflow.',
            ko: 'Microsoft Store PWA 타깃과 출시 워크플로를 포함합니다.',
          },
          template: {
            en: 'Game template: phaser (default) or lite (no Phaser, @mpgd/lite-shell).',
            ko: '게임 템플릿: phaser(기본) 또는 lite(Phaser 없음, @mpgd/lite-shell).',
          },
          renderer: {
            en: 'Lite template renderer. Only canvas is implemented today.',
            ko: 'lite 템플릿 렌더러. 현재는 canvas만 지원합니다.',
          },
          providers: {
            en: 'Comma-separated game providers. notifications adds the notifications v2 starter: the topic catalog, the backend settings, the Android, iOS, Apps in Toss, and Devvit wiring, and a notification settings screen.',
            ko: '쉼표로 구분한 게임 provider. notifications는 알림 v2 스타터(토픽 카탈로그, 백엔드 설정, Android·iOS·앱인토스·Devvit 연결, 알림 설정 화면)를 추가합니다.',
          },
        },
      ),
      args: {
        template: {
          type: 'string',
          required: false,
          description: 'Game template: phaser (default) or lite.',
        },
        renderer: {
          type: 'string',
          required: false,
          description: 'Lite template renderer: canvas (default).',
        },
        directory: {
          type: 'positional',
          required: true,
          description: 'Directory to create.',
        },
        title: {
          type: 'string',
          required: false,
          description: 'Display title. Defaults to the directory name.',
        },
        'package-name': {
          type: 'string',
          required: false,
          description: 'npm package name. Defaults to the directory basename.',
        },
        'dependency-version': {
          type: 'string',
          required: false,
          description: 'Override version range for every @mpgd package.',
        },
        workspace: {
          type: 'boolean',
          required: false,
          description: 'Use workspace:* for @mpgd dependencies.',
        },
        'kit-path': {
          type: 'string',
          required: false,
          description: 'Path to an mpgd-kit checkout when using --workspace.',
        },
        'dry-run': {
          type: 'boolean',
          required: false,
          description: 'Print files that would be generated without writing them.',
        },
        'microsoft-store': {
          type: 'boolean',
          required: false,
          description: 'Include the Microsoft Store PWA target and release workflow.',
        },
        providers: {
          type: 'string',
          required: false,
          description: 'Comma-separated game providers. notifications adds the notifications v2 starter.',
        },
      },
      run: (ctx) => {
        const positionals = readLocalPositionals(ctx.positionals, ['game', 'create']);
        const directory = readRequiredPositional(positionals, 0, 'directory');
        const title = readOptionalString(ctx.values.title);
        const packageName = readOptionalString(ctx.values['package-name']);
        const dependencyVersion =
          ctx.values.workspace === true
            ? 'workspace:*'
            : readOptionalString(ctx.values['dependency-version']);
        const kitPath = readGameCreateKitPath(ctx.values, ctx.values.workspace === true);
        const { template, renderer } = readGameCreateTemplate(
          readOptionalString(ctx.values.template),
          readOptionalString(ctx.values.renderer),
        );

        createGameApp({
          template,
          ...(renderer === undefined ? {} : { renderer }),
          directory,
          ...(title === undefined ? {} : { title }),
          ...(packageName === undefined ? {} : { packageName }),
          ...(dependencyVersion === undefined ? {} : { dependencyVersion }),
          workspace: ctx.values.workspace === true,
          ...(kitPath === undefined ? {} : { kitPath }),
          dryRun: ctx.values['dry-run'] === true,
          microsoftStore: ctx.values['microsoft-store'] === true,
          providers: readGameCreateProviders(readOptionalString(ctx.values.providers)),
        });
      },
    }),
    accept: defineI18n({
      name: 'accept',
      description: 'Run the reusable game handoff acceptance workflow.',
      resource: commandResource(
        {
          en: 'Run check, test, build, graph, playtest, target, and gameplay acceptance with handoff reports.',
          ko: 'check, test, build, graph, playtest, 타깃 및 gameplay 인수 검증과 인계 리포트를 실행합니다.',
        },
        {
          game: {
            en: 'Game root containing package.json and mpgd.targets.json.',
            ko: 'package.json과 mpgd.targets.json이 있는 게임 루트.',
          },
          targets: {
            en: 'Comma-separated target list, default, or all.',
            ko: '쉼표로 구분한 타깃 목록, default 또는 all.',
          },
          profile: {
            en: 'Target build profile. Defaults to staging.',
            ko: '타깃 빌드 프로필. 기본값은 staging.',
          },
          'playtest-script': {
            en: 'Optional game-owned package script used for automated playtesting.',
            ko: '자동 플레이테스트에 사용할 선택적 게임 소유 패키지 스크립트.',
          },
          'gameplay-script': {
            en: 'Optional game-owned package script used for target gameplay E2E.',
            ko: '타깃 gameplay E2E에 사용할 선택적 게임 소유 패키지 스크립트.',
          },
          'report-dir': {
            en: 'JSON and Markdown handoff report directory.',
            ko: 'JSON 및 Markdown 인계 리포트 디렉터리.',
          },
          'timeout-ms': {
            en: 'Maximum duration for each acceptance command.',
            ko: '각 인수 검증 명령의 최대 실행 시간.',
          },
          'kit-path': {
            en: 'Path to the mpgd-kit checkout.',
            ko: 'mpgd-kit 체크아웃 경로.',
          },
        },
      ),
      args: {
        game: {
          type: 'positional',
          required: true,
          description: 'Game root containing package.json and mpgd.targets.json.',
        },
        targets: {
          type: 'string',
          required: false,
          default: 'default',
          description: 'Comma-separated target list, default, or all.',
        },
        profile: {
          type: 'string',
          required: false,
          default: 'staging',
          description: 'Target build profile.',
        },
        'ait-variant': {
          type: 'enum',
          choices: supportedVariants,
          required: false,
          default: 'wrapper',
          description: 'Variant for the ait target.',
        },
        'ios-variant': {
          type: 'enum',
          choices: supportedVariants,
          required: false,
          description: 'Variant for the ios target.',
        },
        'playtest-script': {
          type: 'string',
          required: false,
          default: 'playtest',
          description: 'Game-owned package script used for automated playtesting.',
        },
        'gameplay-script': {
          type: 'string',
          required: false,
          default: 'gameplay:e2e',
          description: 'Game-owned package script used for target gameplay E2E.',
        },
        'report-dir': {
          type: 'string',
          required: false,
          description: 'JSON and Markdown handoff report directory.',
        },
        'timeout-ms': {
          type: 'string',
          required: false,
          default: String(defaultGameAcceptanceCommandTimeoutMs),
          description: 'Maximum duration for each acceptance command in milliseconds.',
        },
        'kit-path': {
          type: 'string',
          required: false,
          description: 'Path to the mpgd-kit checkout.',
        },
        'skip-test': {
          type: 'boolean',
          required: false,
          description: 'Skip the game-owned test package script.',
        },
        'skip-sdk-imports': {
          type: 'boolean',
          required: false,
          description: 'Skip the check that game code under src imports no platform SDK.',
        },
        'skip-graph': {
          type: 'boolean',
          required: false,
          description: 'Skip the kit graph preflight.',
        },
        'skip-playtest': {
          type: 'boolean',
          required: false,
          description: 'Skip the game-owned playtest package script.',
        },
        performance: {
          type: 'boolean', required: false,
          description: 'Collect and validate fresh foreground performance evidence.',
        },
        'performance-script': {
          type: 'string', required: false, default: 'performance:e2e',
          description: 'Game-owned performance collection package script.',
        },
        'performance-budget': {
          type: 'string', required: false, default: 'agent/performance.budget.json',
          description: 'Consumer-authored performance budget JSON inside the game root.',
        },
        'skip-gameplay-e2e': {
          type: 'boolean',
          required: false,
          description: 'Skip the game-owned target gameplay E2E package script.',
        },
        'skip-target-build': {
          type: 'boolean',
          required: false,
          description: 'Skip the target build matrix.',
        },
        'skip-target-smoke': {
          type: 'boolean',
          required: false,
          description: 'Skip the target smoke matrix.',
        },
      },
      run: (ctx) => {
        const positionals = readLocalPositionals(ctx.positionals, ['game', 'accept']);
        const gameRoot = path.resolve(readRequiredPositional(positionals, 0, 'game'));
        const iosVariant = readOptionalString(ctx.values['ios-variant']);
        const reportDir = readOptionalString(ctx.values['report-dir']);
        const kitPath = readOptionalString(ctx.values['kit-path']);
        const timeoutMs = readPositiveInteger(
          readOptionalString(ctx.values['timeout-ms'])
            ?? String(defaultGameAcceptanceCommandTimeoutMs),
          '--timeout-ms',
        );

        acceptGame({
          gameRoot,
          targets: readOptionalString(ctx.values.targets) ?? 'default',
          profile: readOptionalString(ctx.values.profile) ?? 'staging',
          aitVariant: readOptionalString(ctx.values['ait-variant']) ?? 'wrapper',
          ...(iosVariant === undefined ? {} : { iosVariant }),
          playtestScript: readOptionalString(ctx.values['playtest-script']) ?? 'playtest',
          gameplayScript: readOptionalString(ctx.values['gameplay-script']) ?? 'gameplay:e2e',
          ...(reportDir === undefined ? {} : { reportDir }),
          ...(kitPath === undefined ? {} : { kitPath }),
          timeoutMs,
          skipSdkImports: ctx.values['skip-sdk-imports'] === true,
          skipTest: ctx.values['skip-test'] === true,
          skipGraph: ctx.values['skip-graph'] === true,
          skipPlaytest: ctx.values['skip-playtest'] === true,
          skipGameplayE2E: ctx.values['skip-gameplay-e2e'] === true,
          performance: ctx.values.performance === true,
          performanceScript: readOptionalString(ctx.values['performance-script']) ?? 'performance:e2e',
          performanceBudget: readOptionalString(ctx.values['performance-budget']) ?? 'agent/performance.budget.json',
          skipTargetBuild: ctx.values['skip-target-build'] === true,
          skipTargetSmoke: ctx.values['skip-target-smoke'] === true,
        });
      },
    }),
    'offline-playtest': defineI18n({
      name: 'offline-playtest',
      description: 'Package a web preview as a test-only, direct-file offline playtest.',
      resource: commandResource(
        {
          en: 'Package an existing web-preview artifact as a network-blocked, direct-file test bundle.',
          ko: '기존 web-preview 산출물을 네트워크가 차단된 직접 실행 테스트 묶음으로 패키징합니다.',
        },
        {
          game: {
            en: 'Game root containing the source artifact.',
            ko: '원본 산출물이 있는 게임 루트.',
          },
          'artifact-dir': {
            en: 'Existing web-preview artifact directory, relative to the game root.',
            ko: '게임 루트 기준 기존 web-preview 산출물 디렉터리.',
          },
          'output-dir': {
            en: 'Test-only output directory under the game artifacts directory.',
            ko: '게임 artifacts 디렉터리 아래의 테스트 전용 출력 디렉터리.',
          },
          'maximum-bytes': {
            en: 'Maximum size of the generated single index.html file.',
            ko: '생성되는 단일 index.html 파일의 최대 바이트 수.',
          },
        },
      ),
      args: {
        game: {
          type: 'positional',
          required: true,
          description: 'Game root containing the source artifact.',
        },
        'artifact-dir': {
          type: 'string',
          required: false,
          default: defaultOfflinePlaytestArtifactDir,
          description: 'Existing web-preview artifact directory.',
        },
        'output-dir': {
          type: 'string',
          required: false,
          default: defaultOfflinePlaytestOutputDir,
          description: 'Test-only output directory under game artifacts.',
        },
        'maximum-bytes': {
          type: 'string',
          required: false,
          default: String(defaultOfflinePlaytestMaximumBytes),
          description: 'Maximum generated index.html size in bytes.',
        },
      },
      run: async (ctx) => {
        const positionals = readLocalPositionals(ctx.positionals, ['game', 'offline-playtest']);
        const gameRoot = path.resolve(readRequiredPositional(positionals, 0, 'game'));
        const artifactDir = readOptionalString(ctx.values['artifact-dir'])
          ?? defaultOfflinePlaytestArtifactDir;
        const outputDir = readOptionalString(ctx.values['output-dir'])
          ?? defaultOfflinePlaytestOutputDir;
        const maximumBytes = readPositiveInteger(
          readOptionalString(ctx.values['maximum-bytes'])
            ?? String(defaultOfflinePlaytestMaximumBytes),
          '--maximum-bytes',
        );
        const result = await runOfflinePlaytestPackaging({
          gameRoot,
          artifactDir,
          outputDir,
          maximumBytes,
        });

        console.info(`Offline playtest (test only): ${result.entryFile}`);
        console.info(`Evidence: ${result.evidenceFile}`);
        console.info('Not a release target, deployment artifact, PWA, or store-submission package.');
      },
    }),
    lint: defineI18n({
      name: 'lint',
      description: 'Turn on @ttsc/lint in a generated game.',
      resource: commandResource({
        en: 'Turn on @ttsc/lint in a generated game.',
        ko: '생성된 게임에 @ttsc/lint를 켭니다.',
      }),
      subCommands: {
        init: defineI18n({
          name: 'init',
          description:
            "Declare @ttsc/lint at the game's ttsc version and write a starter lint.config.ts.",
          resource: commandResource(
            {
              en: "Declare @ttsc/lint at the game's ttsc version and write a starter lint.config.ts.",
              ko: '@ttsc/lint를 게임의 ttsc 버전으로 선언하고 기본 lint.config.ts를 만듭니다.',
            },
            {
              game: {
                en: 'Game root containing package.json.',
                ko: 'package.json이 있는 게임 루트.',
              },
            },
          ),
          args: {
            game: {
              type: 'positional',
              required: true,
              description: 'Game root containing package.json.',
            },
          },
          run: (ctx) => {
            const positionals = readLocalPositionals(ctx.positionals, ['game', 'lint', 'init']);
            const result = setUpGameLint(readRequiredPositional(positionals, 0, 'game'));

            console.info(
              result.addedDependency
                ? `Added @ttsc/lint@${result.lintVersion} to devDependencies.`
                : `Kept the declared @ttsc/lint@${result.lintVersion}.`,
            );
            console.info(
              result.wroteConfig
                ? `Wrote ${gameLintConfigFile}.`
                : `Kept the existing ${gameLintConfigFile}.`,
            );
            console.info(
              'Next: install dependencies, then run "pnpm format" and "pnpm check". The first run '
                + 'builds the lint plugin from Go source, which can take several minutes. A "go" '
                + 'shim on PATH with no version selected stops that build: select Go 1.27 or later '
                + 'or set TTSC_GO_BINARY.',
            );
          },
        }),
      },
      run: () => {
        console.info('Use "mpgd game lint init <game>".');
      },
    }),
    icons: defineI18n({
      name: 'icons',
      description: 'Generate and verify target app icons from the game brand source.',
      resource: commandResource({
        en: 'Generate and verify target app icons from the game brand source.',
        ko: '게임 브랜드 원본에서 타깃별 앱 아이콘을 생성하고 검증합니다.',
      }),
      subCommands: Object.fromEntries(
        (['generate', 'verify', 'inspect'] as const).map((action) => [
          action,
          defineI18n({
            name: action,
            description: `${action} target app icon assets.`,
            resource: commandResource({
              en: `${action} target app icon assets.`,
              ko: `타깃 앱 아이콘 자산을 ${action}합니다.`,
            }),
            args: {
              game: {
                type: 'positional',
                required: true,
                description: 'Game root containing mpgd.game.json and mpgd.targets.json.',
              },
              targets: {
                type: 'string',
                required: false,
                description: 'Comma-separated target names. Defaults to every configured target.',
              },
              profile: {
                type: 'string',
                required: false,
                default: action === 'verify' ? 'production' : 'development',
                description: 'Validation profile (development or production).',
              },
              'kit-path': {
                type: 'string',
                required: false,
                description: 'Path to the mpgd-kit checkout.',
              },
            },
            run: (ctx) => {
              const positionals = readLocalPositionals(ctx.positionals, ['game', 'icons', action]);
              const gameRoot = path.resolve(readRequiredPositional(positionals, 0, 'game'));
              const targetsFile = path.join(gameRoot, 'mpgd.targets.json');
              const env = createTargetCommandEnv({
                'targets-file': targetsFile,
                'kit-path': ctx.values['kit-path'],
              });
              const targets = readOptionalString(ctx.values.targets)
                ?? listConfiguredIconTargets(env, targetsFile, action);
              const profile = readOptionalString(ctx.values.profile)
                ?? (action === 'verify' ? 'production' : 'development');

              // No `--`: pnpm 11 and 12 hand it to the script, and kit icon
              // runners before this fix read it as the target list.
              runPnpm([`game:icons:${action}`, targets, profile], env);
            },
          }),
        ]),
      ),
      run: () => {
        console.info('Use "mpgd game icons generate <game>", verify, or inspect.');
      },
    }),
  },
  run: () => {
    console.info(
      'Use "mpgd game create <directory>", "mpgd game accept <game>", "mpgd game offline-playtest <game>", "mpgd game lint init <game>", or "mpgd game icons generate <game>".',
    );
  },
});

const defaultLegalDir = 'legal';
const defaultLegalOutDir = 'artifacts/legal-site';
const legalPageSlugs = ['privacy', 'support', 'terms'] as const;
/**
 * Built when its source exists: the account deletion request page whose URL
 * Google Play's Data safety form asks for. A missing one is warned about.
 */
const optionalLegalPageSlugs = ['delete-account'] as const;
const legalPageFileList = legalPageSlugs.map((slug) => `${slug}.html`).join(', ');
const optionalLegalPageFileList = optionalLegalPageSlugs.map((slug) => `${slug}.html`).join(', ');
/** The account deletion page's slug, whose URL the Play Data safety form asks for. */
const deleteAccountLegalSlug = optionalLegalPageSlugs[0];

/** Where a legal page is published: `<out-dir>/<slug>/index.html`, served at `/<slug>/`. */
function legalPageOutputFile(outDir: string, slug: string): string {
  return path.join(outDir, slug, 'index.html');
}

interface AcceptGameInput {
  readonly gameRoot: string;
  readonly targets: string;
  readonly profile: string;
  readonly aitVariant: string;
  readonly iosVariant?: string;
  readonly playtestScript: string;
  readonly gameplayScript: string;
  readonly performance: boolean;
  readonly performanceScript: string;
  readonly performanceBudget: string;
  readonly reportDir?: string;
  readonly kitPath?: string;
  readonly timeoutMs: number;
  readonly skipSdkImports: boolean;
  readonly skipTest: boolean;
  readonly skipGraph: boolean;
  readonly skipPlaytest: boolean;
  readonly skipGameplayE2E: boolean;
  readonly skipTargetBuild: boolean;
  readonly skipTargetSmoke: boolean;
}

function acceptGame(input: AcceptGameInput): void {
  if (input.skipTargetBuild && !input.skipTargetSmoke) {
    throw new Error('Use --skip-target-smoke when --skip-target-build is set.');
  }

  const gameRoot = assertGameAcceptanceRoot(input.gameRoot);
  const gamePackage = readPackageJsonOrUndefined(gameRoot, { strictParse: true });

  if (gamePackage === undefined) {
    throw new Error(`Missing game package.json: ${gameRoot}`);
  }

  const targetsFile = path.join(gameRoot, 'mpgd.targets.json');

  if (!existsSync(targetsFile)) {
    throw new Error(`Missing game target config: ${targetsFile}`);
  }

  const kitPath = resolveKitPathForTarget({
    ...(input.kitPath === undefined ? {} : { 'kit-path': input.kitPath }),
  });
  const packageManager = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
  const gameplayE2EEnabled = !input.skipGameplayE2E
    && gamePackage.scripts?.[input.gameplayScript] !== undefined;
  const gameplayE2ETargets = gameplayE2EEnabled || input.performance
    ? parseTargetList(input.targets, {
        ...process.env,
        MPGD_PLATFORM_TARGETS_FILE: targetsFile,
      })
    : [];
  const steps: GameAcceptanceStep[] = [
    packageScriptAcceptanceStep({
      id: acceptanceStepIds.check,
      label: 'Game check',
      script: 'check',
      gameRoot,
      packageManager,
      scripts: gamePackage.scripts,
      required: true,
    }),
    input.skipSdkImports
      ? skippedAcceptanceStep(
          acceptanceStepIds.sdkImports,
          'Platform SDK imports',
          'Disabled by --skip-sdk-imports.',
        )
      : {
          id: acceptanceStepIds.sdkImports,
          label: 'Platform SDK imports',
          run: () => {
            const imports = findPlatformSdkImports(gameRoot);
            return imports.length === 0
              ? { exitCode: 0 }
              : { exitCode: 1, detail: describePlatformSdkImports(imports) };
          },
        },
    packageScriptAcceptanceStep({
      id: acceptanceStepIds.test,
      label: 'Game tests',
      script: 'test',
      gameRoot,
      packageManager,
      scripts: gamePackage.scripts,
      required: false,
      skipped: input.skipTest,
    }),
    packageScriptAcceptanceStep({
      id: acceptanceStepIds.build,
      label: 'Game build',
      script: 'build',
      gameRoot,
      packageManager,
      scripts: gamePackage.scripts,
      required: true,
    }),
    input.skipGraph
      ? skippedAcceptanceStep(
          acceptanceStepIds.graph,
          'TypeScript graph preflight',
          'Disabled by --skip-graph.',
        )
      : {
          id: acceptanceStepIds.graph,
          label: 'TypeScript graph preflight',
          command: packageManager,
          args: ['graph:preflight'],
          cwd: kitPath,
        },
    packageScriptAcceptanceStep({
      id: acceptanceStepIds.playtest,
      label: 'Automated playtest',
      script: input.playtestScript,
      gameRoot,
      packageManager,
      scripts: gamePackage.scripts,
      required: false,
      skipped: input.skipPlaytest,
    }),
    targetMatrixAcceptanceStep({
      action: 'build-all',
      id: acceptanceStepIds.targetBuild,
      label: 'Target build matrix',
      kitPath,
      packageManager,
      targetsFile,
      targets: input.targets,
      profile: input.profile,
      aitVariant: input.aitVariant,
      ...(input.iosVariant === undefined ? {} : { iosVariant: input.iosVariant }),
      skipped: input.skipTargetBuild,
    }),
    targetMatrixAcceptanceStep({
      action: 'smoke-all',
      id: acceptanceStepIds.targetSmoke,
      label: 'Target smoke matrix',
      kitPath,
      packageManager,
      targetsFile,
      targets: input.targets,
      profile: input.profile,
      aitVariant: input.aitVariant,
      ...(input.iosVariant === undefined ? {} : { iosVariant: input.iosVariant }),
      skipped: input.skipTargetSmoke,
    }),
    packageScriptAcceptanceStep({
      id: acceptanceStepIds.gameplayE2E,
      label: 'Target gameplay E2E',
      script: input.gameplayScript,
      gameRoot,
      packageManager,
      scripts: gamePackage.scripts,
      required: false,
      skipped: input.skipGameplayE2E,
    }),
  ];
  const performanceReportFile = input.performance
    ? resolveGameplayE2EPathInsideGameRoot(
        gameRoot,
        readOptionalString(process.env.MPGD_PERFORMANCE_REPORT_FILE) ?? 'artifacts/performance/report.json',
        'Performance report',
      )
    : undefined;
  if (input.performance) {
    steps.push(
      packageScriptAcceptanceStep({
        id: acceptanceStepIds.performance,
        label: 'Foreground performance collection',
        script: input.performanceScript,
        gameRoot,
        packageManager,
        scripts: gamePackage.scripts,
        required: true,
      }),
    );
  }
  const reportDir = path.resolve(gameRoot, input.reportDir ?? 'artifacts/acceptance');
  const releaseManifestFile = resolveGameAcceptanceReleaseManifestFile(gameRoot);
  const gameplayE2EReportFile = resolveGameplayE2EReportFile(gameRoot);
  const result = runGameAcceptance({
    gameRoot,
    reportDir,
    ...(performanceReportFile === undefined ? {} : { performance: {
      budgetFile: input.performanceBudget, reportFile: performanceReportFile,
      stepId: acceptanceStepIds.performance, targets: gameplayE2ETargets,
    } }),
    ...(input.skipTargetBuild
      ? {}
      : { releaseManifestFile }),
    ...(gameplayE2EEnabled
      ? {
          gameplayE2EReportFile,
          requireGameplayE2EReport: true,
          gameplayE2EStepId: acceptanceStepIds.gameplayE2E,
          gameplayE2ETargets,
        }
      : {}),
    options: {
      targets: input.targets,
      profile: input.profile,
      aitVariant: input.aitVariant,
      iosVariant: input.iosVariant ?? null,
      playtestScript: input.playtestScript,
      gameplayScript: input.gameplayScript,
      ...(input.performance ? { performance: true, performanceScript: input.performanceScript,
        performanceBudget: input.performanceBudget } : {}),
      skipTest: input.skipTest,
      skipSdkImports: input.skipSdkImports,
      skipGraph: input.skipGraph,
      skipPlaytest: input.skipPlaytest,
      skipGameplayE2E: input.skipGameplayE2E,
      skipTargetBuild: input.skipTargetBuild,
      skipTargetSmoke: input.skipTargetSmoke,
      timeoutMs: String(input.timeoutMs),
    },
    steps,
    commandTimeoutMs: input.timeoutMs,
    env: {
      ...process.env,
      MPGD_KIT_PATH: kitPath,
      MPGD_ACCEPTANCE_TARGETS: gameplayE2EEnabled || input.performance
        ? gameplayE2ETargets.join(',')
        : input.targets,
      MPGD_ACCEPTANCE_PROFILE: input.profile,
      MPGD_RELEASE_MANIFEST_FILE: releaseManifestFile,
      MPGD_GAMEPLAY_E2E_REPORT_FILE: gameplayE2EReportFile,
      ...(performanceReportFile === undefined ? {} : {
        MPGD_PERFORMANCE_REPORT_FILE: performanceReportFile,
        MPGD_PERFORMANCE_BUDGET_FILE: path.resolve(gameRoot, input.performanceBudget),
      }),
    },
  });

  console.info(`[mpgd:accept] JSON report: ${result.jsonFile}`);
  console.info(`[mpgd:accept] Markdown report: ${result.markdownFile}`);

  if (result.report.status === 'failed') {
    throw new Error(`Game acceptance failed. Report: ${result.markdownFile}`);
  }

  console.info('[mpgd:accept] passed');
}

function assertGameAcceptanceRoot(gameRoot: string): string {
  const resolved = path.resolve(gameRoot);

  if (!existsSync(resolved)) {
    throw new Error(`Game root does not exist: ${resolved}`);
  }

  return realpathSync(resolved);
}

function packageScriptAcceptanceStep(input: {
  readonly id: string;
  readonly label: string;
  readonly script: string;
  readonly gameRoot: string;
  readonly packageManager: string;
  readonly scripts: Readonly<Record<string, string>> | undefined;
  readonly required: boolean;
  readonly skipped?: boolean;
}): GameAcceptanceStep {
  if (input.skipped === true) {
    return skippedAcceptanceStep(input.id, input.label, 'Disabled by command option.');
  }

  if (input.scripts?.[input.script] === undefined && !input.required) {
    return skippedAcceptanceStep(
      input.id,
      input.label,
      `Optional package script "${input.script}" is not configured.`,
    );
  }

  return {
    id: input.id,
    label: input.label,
    command: input.packageManager,
    args: ['run', input.script],
    cwd: input.gameRoot,
  };
}

function targetMatrixAcceptanceStep(input: {
  readonly action: 'build-all' | 'smoke-all';
  readonly id: string;
  readonly label: string;
  readonly kitPath: string;
  readonly packageManager: string;
  readonly targetsFile: string;
  readonly targets: string;
  readonly profile: string;
  readonly aitVariant: string;
  readonly iosVariant?: string;
  readonly skipped: boolean;
}): GameAcceptanceStep {
  if (input.skipped) {
    return skippedAcceptanceStep(input.id, input.label, 'Disabled by command option.');
  }

  const args = [
    'mpgd',
    'target',
    input.action,
    '--targets-file',
    input.targetsFile,
    '--kit-path',
    input.kitPath,
    '--targets',
    input.targets,
  ];

  if (input.action === 'build-all') {
    args.push('--profile', input.profile, '--ait-variant', input.aitVariant);

    if (input.iosVariant !== undefined) {
      args.push('--ios-variant', input.iosVariant);
    }
  }

  return {
    id: input.id,
    label: input.label,
    command: input.packageManager,
    args,
    cwd: input.kitPath,
  };
}

function skippedAcceptanceStep(id: string, label: string, skipReason: string): GameAcceptanceStep {
  return { id, label, skipReason };
}

function readPositiveInteger(value: string, label: string): number {
  const parsed = Number(value);

  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${label} must be a positive integer.`);
  }

  return parsed;
}

function assetPackVerifyArgs() {
  return {
    manifest: {
      type: 'string',
      required: true,
      description: 'Path to the delivery manifest JSON document.',
    },
    root: {
      type: 'string',
      required: true,
      description: 'Deployment root the manifest artifact paths resolve against.',
    },
    json: {
      type: 'boolean',
      required: false,
      description: 'Print a single machine-readable JSON report to stdout.',
    },
    'max-object-bytes': {
      type: 'number',
      required: false,
      description: 'Optional static-host limit: largest allowed deployed object in bytes.',
    },
    'max-files': {
      type: 'number',
      required: false,
      description: 'Optional static-host limit: total regular files allowed under the root.',
    },
    'max-total-bytes': {
      type: 'number',
      required: false,
      description: 'Optional static-host limit: total deployed bytes allowed under the root.',
    },
    'max-archive-bytes': {
      type: 'number',
      required: false,
      description: 'Optional cap: largest zip archive read for verification, in bytes.',
    },
    'max-entry-bytes': {
      type: 'number',
      required: false,
      description: 'Optional cap: largest expanded zip entry allowed, in bytes.',
    },
    'max-expanded-bytes': {
      type: 'number',
      required: false,
      description: 'Optional cap: total expanded bytes allowed per archive, in bytes.',
    },
  } as const;
}

function assetPackBuildArgs() {
  return {
    config: {
      type: 'string',
      required: true,
      description: 'Path to the asset pack build config JSON file.',
    },
    out: {
      type: 'string',
      required: true,
      description: 'Output directory for delivery artifacts, outside the source root.',
    },
  } as const;
}

const assetsCommand = defineI18n({
  name: 'assets',
  description: 'Build deterministic asset pack delivery artifacts.',
  resource: commandResource({
    en: 'Build deterministic asset pack delivery artifacts.',
    ko: '결정적인 에셋 팩 전달 산출물을 빌드합니다.',
  }),
  subCommands: {
    'publish-s3': defineI18n({
      name: 'publish-s3',
      description: 'Publish immutable remote objects from a staged asset deployment.',
      resource: commandResource({ en: 'Publish immutable remote objects from a staged asset deployment.', ko: '배치된 에셋 배포의 원격 객체를 변경 불가능한 경로로 게시합니다.' }),
      args: {
        deployment: { type: 'string', required: true, description: 'stage-target output with packaged/ and remote/ children.' },
        endpoint: { type: 'string', required: true, description: 'HTTPS S3 API root endpoint without credentials or query.' },
        bucket: { type: 'string', required: true, description: 'Existing S3 bucket.' },
        prefix: { type: 'string', required: true, description: 'Versioned object-key prefix matching the public asset origin.' },
        region: { type: 'string', default: 'us-east-1', description: 'S3 signing region.' },
        'dry-run': { type: 'boolean', default: false, description: 'Verify and report without credentials or network calls.' },
        'allow-http-loopback': { type: 'boolean', default: false, description: 'Explicit development-only HTTP loopback endpoint opt-in.' },
        'access-key-env': { type: 'string', default: 'MPGD_ASSETS_S3_ACCESS_KEY_ID', description: 'Access-key environment variable name, never its value.' },
        'secret-key-env': { type: 'string', default: 'MPGD_ASSETS_S3_SECRET_ACCESS_KEY', description: 'Secret-key environment variable name, never its value.' },
        'session-token-env': { type: 'string', default: 'MPGD_ASSETS_S3_SESSION_TOKEN', description: 'Optional session-token environment variable name.' },
        'max-object-bytes': { type: 'number', description: 'Object-body cap; default64 MiB, maximum512 MiB.' },
        'max-total-bytes': { type: 'number', description: 'Total planned object bodies; default1 GiB.' },
        'max-objects': { type: 'number', description: 'Maximum objects including the immutable manifest snapshot; default10000.' },
        'request-timeout-ms': { type: 'number', description: 'Per HTTP attempt deadline; default10000 ms.' },
        'timeout-ms': { type: 'number', description: 'Whole preparation/publication deadline; default120000 ms.' },
        json: { type: 'boolean', default: false, description: 'Print a single JSON report without sensitive headers or URLs.' },
      },
      run: async (ctx) => {
        const report = await publishAssetPacks({
          deployment: ctx.values.deployment, endpoint: ctx.values.endpoint, bucket: ctx.values.bucket, prefix: ctx.values.prefix,
          region: ctx.values.region, dryRun: ctx.values['dry-run'], allowHttpLoopback: ctx.values['allow-http-loopback'],
          accessKeyEnv: ctx.values['access-key-env'], secretKeyEnv: ctx.values['secret-key-env'], sessionTokenEnv: ctx.values['session-token-env'],
          ...(ctx.values['max-object-bytes'] === undefined ? {} : { maxObjectBytes: ctx.values['max-object-bytes'] }),
          ...(ctx.values['max-total-bytes'] === undefined ? {} : { maxTotalBytes: ctx.values['max-total-bytes'] }),
          ...(ctx.values['max-objects'] === undefined ? {} : { maxObjects: ctx.values['max-objects'] }),
          ...(ctx.values['request-timeout-ms'] === undefined ? {} : { requestTimeoutMs: ctx.values['request-timeout-ms'] }),
          ...(ctx.values['timeout-ms'] === undefined ? {} : { timeoutMs: ctx.values['timeout-ms'] }),
        });
        if (ctx.values.json) {
          console.info(JSON.stringify(report, null, 2));
        } else {
          console.info(`${report.dryRun ? 'Planned' : 'Published'} ${report.objects.length} immutable objects; ${report.plannedBytes} planned body bytes, ${report.uploadedBytes} newly uploaded body bytes.`);
          console.info(`Manifest snapshot: ${report.objects.at(-1)?.key}`);
        }
      },
    }),
    'stage-target': defineI18n({
      name: 'stage-target',
      description: "Build and stage one target's packaged and remote asset packs.",
      resource: commandResource({
        en: "Build and stage one target's packaged and remote asset packs.",
        ko: '한 타깃의 로컬·원격 에셋 팩을 빌드하고 배치합니다.',
      }),
      args: {
        'targets-file': { type: 'string', default: 'mpgd.targets.json', description: 'Game target configuration file.' },
        target: { type: 'string', required: true, description: 'Deployment target name.' },
        out: { type: 'string', required: true, description: 'Fresh output directory with packaged/remote children.' },
        json: { type: 'boolean', default: false, description: 'Print the actual byte and location report as JSON.' },
      },
      run: async (ctx) => {
        const targetsPath = path.resolve(ctx.values['targets-file']);
        const document = JSON.parse(readFileSync(targetsPath, 'utf8')) as { targets?: Record<string, { assetPacks?: unknown }> };
        if (!Object.hasOwn(document.targets ?? {}, ctx.values.target)) {
          throw new Error(`Target ${ctx.values.target} is not defined in the target configuration.`);
        }
        const policy = document.targets?.[ctx.values.target]?.assetPacks;
        if (policy === undefined) {
          throw new Error(`Target ${ctx.values.target} has no assetPacks policy.`);
        }
        assertAssetPackTargetPolicy(policy);
        const report = await buildAssetPackTarget({ policy, baseDir: path.dirname(targetsPath), outDir: ctx.values.out });
        if (ctx.values.json) {
          console.info(JSON.stringify(report, null, 2));
        } else {
          console.info(`Packaged assets: ${report.packagedAssetBytes} bytes (${report.packagedBytes} including metadata)`);
          console.info(`Remote objects: ${report.remoteBytes} bytes; manifest sha256:${report.manifestSha256}`);
          console.info(`Asset pack deployment: ${report.outDir}`);
        }
      },
    }),
    'build-packs': defineI18n({
      name: 'build-packs',
      description: 'Build files or ZIP delivery artifacts for configured packs.',
      resource: commandResource(
        {
          en: 'Build files or ZIP delivery artifacts for configured packs.',
          ko: '설정된 팩의 files 또는 ZIP 전달 산출물을 빌드합니다.',
        },
        {
          config: {
            en: 'Path to the asset pack build config JSON file.',
            ko: '에셋 팩 빌드 설정 JSON 파일 경로.',
          },
          out: {
            en: 'Output directory for delivery artifacts, outside the source root.',
            ko: '전달 산출물 출력 디렉터리. 소스 루트 밖이어야 합니다.',
          },
        },
      ),
      args: assetPackBuildArgs(),
      run: (ctx) => {
        const report = buildAssetPacks({
          configPath: ctx.values.config,
          outDir: ctx.values.out,
        });
        for (const output of report.outputs) {
          console.info(
            `${output.action === 'written' ? 'wrote' : 'unchanged'} ${output.path} `
              + `(${output.bytes} bytes, sha256:${output.sha256})`,
          );
        }
        for (const archive of report.archives) {
          console.info(
            `archive ${archive.path}: ${archive.entryCount} entries `
              + `(${archive.storeEntries} store, ${archive.deflateEntries} deflate), `
              + `sources ${archive.sourceBytes} bytes, archive ${archive.archiveBytes} bytes, `
              + `sha256:${archive.sha256}`,
          );
        }
        console.info(`Asset pack delivery manifest: ${report.manifestPath}`);
      },
    }),
    'verify-delivery': defineI18n({
      name: 'verify-delivery',
      description: 'Verify delivery artifacts read-only against the manifest.',
      resource: commandResource(
        {
          en: 'Verify delivery artifacts read-only against the manifest.',
          ko: '전달 산출물을 manifest 기준으로 읽기 전용으로 검증합니다.',
        },
        {
          manifest: {
            en: 'Path to the delivery manifest JSON document.',
            ko: '전달 manifest JSON 문서 경로.',
          },
          root: {
            en: 'Deployment root the manifest artifact paths resolve against.',
            ko: 'manifest 산출물 경로의 기준이 되는 배포 루트 디렉터리.',
          },
          json: {
            en: 'Print a single machine-readable JSON report to stdout.',
            ko: '기계 판독 가능한 JSON 보고서 하나를 stdout에 출력합니다.',
          },
          'max-object-bytes': {
            en: 'Optional static-host limit: largest allowed deployed object in bytes.',
            ko: '선택적 정적 호스트 한도: 허용되는 최대 배포 object 바이트 수.',
          },
          'max-files': {
            en: 'Optional static-host limit: total regular files allowed under the root.',
            ko: '선택적 정적 호스트 한도: 루트 아래 허용되는 일반 파일 총 개수.',
          },
          'max-total-bytes': {
            en: 'Optional static-host limit: total deployed bytes allowed under the root.',
            ko: '선택적 정적 호스트 한도: 루트 아래 허용되는 총 배포 바이트 수.',
          },
          'max-archive-bytes': {
            en: 'Optional cap: largest zip archive read for verification, in bytes.',
            ko: '선택적 상한: 검증 시 읽는 zip 아카이브의 최대 바이트 수.',
          },
          'max-entry-bytes': {
            en: 'Optional cap: largest expanded zip entry allowed, in bytes.',
            ko: '선택적 상한: 허용되는 확장(zip 해제) 엔트리 최대 바이트 수.',
          },
          'max-expanded-bytes': {
            en: 'Optional cap: total expanded bytes allowed per archive, in bytes.',
            ko: '선택적 상한: 아카이브별 허용되는 총 확장 바이트 수.',
          },
        },
      ),
      args: assetPackVerifyArgs(),
      run: async (ctx) => {
        const hostLimits = {
          ...(ctx.values['max-object-bytes'] === undefined
            ? {}
            : { maxObjectBytes: ctx.values['max-object-bytes'] as number }),
          ...(ctx.values['max-files'] === undefined
            ? {}
            : { maxFiles: ctx.values['max-files'] as number }),
          ...(ctx.values['max-total-bytes'] === undefined
            ? {}
            : { maxTotalBytes: ctx.values['max-total-bytes'] as number }),
        };
        const report = await verifyAssetPackDelivery({
          manifestPath: ctx.values.manifest,
          root: ctx.values.root,
          ...(Object.keys(hostLimits).length > 0 ? { hostLimits } : {}),
          ...(ctx.values['max-archive-bytes'] === undefined
            ? {}
            : { maxArchiveBytes: ctx.values['max-archive-bytes'] as number }),
          ...(ctx.values['max-entry-bytes'] === undefined
            ? {}
            : { maxEntryBytes: ctx.values['max-entry-bytes'] as number }),
          ...(ctx.values['max-expanded-bytes'] === undefined
            ? {}
            : { maxExpandedBytes: ctx.values['max-expanded-bytes'] as number }),
        });
        if (ctx.values.json === true) {
          console.info(JSON.stringify(report, null, 2));
        } else {
          for (const archive of report.archives) {
            console.info(
              `verified archive ${archive.packId}: ${archive.entries} entries, ${archive.expandedBytes} expanded bytes`,
            );
          }
          console.info(
            `manifest ${report.manifest.sha256.slice(0, 12)}… (${report.manifest.bytes} bytes, ${report.manifest.packs} packs)`,
          );
          console.info(
            `referenced objects: ${report.referenced.files} files, ${report.referenced.bytes} bytes`,
          );
          if (report.inventory !== undefined) {
            console.info(
              `root inventory: ${report.inventory.files} files, ${report.inventory.bytes} bytes${report.inventory.truncated ? ' (truncated)' : ''}`,
            );
          }
          for (const failure of report.failures) {
            console.error(`[${failure.stage}/${failure.code}] ${failure.message}`);
          }
          if (report.ok) {
            console.info('Delivery verification passed.');
          } else {
            console.error('Delivery verification failed; see the failures above.');
          }
        }
        if (report.failures.some((failure) => failure.code === 'deadline')) {
          // Piped console output is asynchronous; drain both streams so a
          // large report is not truncated by the binary's forced exit.
          await Promise.all([drainOutput(process.stdout), drainOutput(process.stderr)]);
          // Stalled filesystem requests cannot be cancelled once the
          // deadline fires; the standalone binary forces its exit so a
          // pending threadpool call cannot keep the process (and its
          // leaked handle) alive past the reported budget. In-process
          // callers of runMpgdCli observe mpgdCliNeedsForcedExit instead.
          forcedExitPending = true;
        }
        if (!report.ok) {
          process.exitCode = 1;
        }
      },
    }),
  },
  run: () => {
    console.info('Use "mpgd assets build-packs" or "mpgd assets verify-delivery".');
  },
});

const legalCommand = defineI18n({
  name: 'legal',
  description: 'Build static legal/support pages for store and release evidence.',
  resource: commandResource({
    en: 'Build static legal/support pages for store and release evidence.',
    ko: '스토어와 출시 증빙용 정적 약관/지원 페이지를 빌드합니다.',
  }),
  subCommands: {
    build: defineI18n({
      name: 'build',
      description: 'Build privacy, support, and terms HTML pages.',
      resource: commandResource(
        {
          en: 'Build privacy, support, and terms HTML pages.',
          ko: 'privacy, support, terms HTML 페이지를 빌드합니다.',
        },
        legalArgResources(),
      ),
      args: legalArgs(),
      run: (ctx) => {
        const result = buildLegalSite({
          ...resolveLegalCommandOptions(ctx.values),
          check: false,
        });

        console.info(`Built legal site: ${result.outDir}`);
        if (result.deleteAccountPath !== undefined) {
          console.info(
            `Account deletion page: ${result.deleteAccountPath} on the legal site. Enter its full URL `
              + 'in Play Console > App content > Data safety > Delete account URL, and link it from '
              + 'the privacy policy.',
          );
        }
      },
    }),
    check: defineI18n({
      name: 'check',
      description: 'Check generated legal pages are current.',
      resource: commandResource(
        {
          en: 'Check generated legal pages are current.',
          ko: '생성된 legal 페이지가 최신인지 확인합니다.',
        },
        legalArgResources(),
      ),
      args: legalArgs(),
      run: (ctx) => {
        const result = buildLegalSite({
          ...resolveLegalCommandOptions(ctx.values),
          check: true,
        });

        console.info(`Legal site checked: ${result.outDir}`);
      },
    }),
  },
  run: () => {
    console.info('Use "mpgd legal build" or "mpgd legal check".');
  },
});

const targetCommand = defineI18n({
  name: 'target',
  description: 'Build, smoke, generate, preflight, and accept target release artifacts.',
  resource: commandResource({
    en: 'Build, smoke, generate, preflight, and accept target release artifacts.',
    ko: '타깃 출시 산출물을 빌드하고 스모크, 패키지 생성, 제출 사전 검증 및 인수 검증을 수행합니다.',
  }),
  subCommands: {
    init: defineI18n({
      name: 'init',
      description: 'Initialize an optional target workflow in an existing game.',
      resource: commandResource(
        {
          en: 'Initialize an optional target workflow in an existing game without overwriting conflicts.',
          ko: '충돌 파일을 덮어쓰지 않고 기존 게임에 선택적 타깃 워크플로를 초기화합니다.',
        },
        {
          target: {
            en: 'Target to initialize: microsoft-store or capacitor.',
            ko: '초기화할 타깃: microsoft-store 또는 capacitor.',
          },
          game: {
            en: 'Existing game root. Defaults to the current directory.',
            ko: '기존 게임 루트. 기본값은 현재 디렉터리입니다.',
          },
          'kit-path': {
            en: 'Default mpgd-kit path written into generated target scripts.',
            ko: '생성되는 타깃 스크립트에 기록할 기본 mpgd-kit 경로.',
          },
          'dry-run': {
            en: 'Validate and print planned file changes without writing them.',
            ko: '파일을 쓰지 않고 예정 변경을 검증하고 출력합니다.',
          },
          'app-id': {
            en: 'Game-owned Android package ID and iOS bundle ID.',
            ko: '게임 소유 Android 패키지 ID 및 iOS 번들 ID.',
          },
          'display-name': {
            en: 'Native application display name.',
            ko: '네이티브 앱 표시 이름.',
          },
          'icon-source': {
            en: 'Game-owned native icon source file.',
            ko: '게임 소유 네이티브 아이콘 원본 파일.',
          },
          'backend-url': {
            en: 'Production HTTPS Game Services base URL.',
            ko: '프로덕션 HTTPS Game Services 기본 URL.',
          },
          providers: {
            en: 'Comma-separated provider IDs. play-billing (Android) and storekit (iOS) install the kit store plugin into the shell and the game, register it with cap sync, and wire an unwired template gateway; notifications installs the Firebase messaging and local notifications plugins for Android and iOS and wires a template gateway; crash-reporting installs the Firebase Crashlytics plugin into the shell and its Gradle plugin into a new Android project; analytics installs the Firebase Analytics plugin into the shell and starts a new native project with collection off; play-integrity installs the kit Play Integrity plugin into the shell for Android; haptics installs the Capacitor Haptics plugin into the shell for Android and iOS; other IDs are recorded only.',
            ko: '쉼표로 구분한 provider ID. play-billing(Android)과 storekit(iOS)은 키트 스토어 플러그인을 셸과 게임에 설치하고 cap sync로 등록하며, 연결되지 않은 템플릿 게이트웨이를 연결합니다. notifications는 Android·iOS용 Firebase 메시징과 로컬 알림 플러그인을 설치하고 템플릿 게이트웨이를 연결합니다. crash-reporting은 Firebase Crashlytics 플러그인을 셸에, Crashlytics Gradle 플러그인을 새 Android 프로젝트에 설치합니다. analytics는 Firebase Analytics 플러그인을 셸에 설치하고, 새 네이티브 프로젝트는 수집을 끈 상태로 시작합니다. play-integrity는 키트의 Play Integrity 플러그인을 Android용으로 셸에 설치합니다. haptics는 Capacitor Haptics 플러그인을 Android·iOS용으로 셸에 설치합니다. 다른 ID는 기록만 합니다.',
          },
        },
      ),
      args: {
        target: {
          type: 'positional',
          required: true,
          description: 'Target to initialize: microsoft-store or capacitor.',
        },
        game: {
          type: 'string',
          required: false,
          default: '.',
          description: 'Existing game root. Defaults to the current directory.',
        },
        'kit-path': {
          type: 'string',
          required: false,
          description: 'Default mpgd-kit path written into generated target scripts.',
        },
        'dry-run': {
          type: 'boolean',
          required: false,
          description: 'Validate and print planned file changes without writing them.',
        },
        'app-id': {
          type: 'string',
          required: false,
          description: 'Game-owned Android package ID and iOS bundle ID.',
        },
        'display-name': {
          type: 'string',
          required: false,
          description: 'Native application display name.',
        },
        'icon-source': {
          type: 'string',
          required: false,
          description: 'Game-owned native icon source file.',
        },
        'backend-url': {
          type: 'string',
          required: false,
          description: 'Production HTTPS Game Services base URL.',
        },
        providers: {
          type: 'string',
          required: false,
          description: 'Comma-separated provider IDs. play-billing (Android) and storekit (iOS) install the kit store plugin into the shell and the game, register it with cap sync, and wire an unwired template gateway; notifications installs the Firebase messaging and local notifications plugins for Android and iOS and wires a template gateway; crash-reporting installs the Firebase Crashlytics plugin into the shell and its Gradle plugin into a new Android project; analytics installs the Firebase Analytics plugin into the shell and starts a new native project with collection off; play-integrity installs the kit Play Integrity plugin into the shell for Android; haptics installs the Capacitor Haptics plugin into the shell for Android and iOS; other IDs are recorded only.',
        },
      },
      run: (ctx) => {
        const positionals = readLocalPositionals(ctx.positionals, ['target', 'init']);
        const requestedTarget = readRequiredPositional(positionals, 0, 'target');
        const gameRoot = path.resolve(readOptionalString(ctx.values.game) ?? '.');
        const dryRun = ctx.values['dry-run'] === true;

        if (requestedTarget === 'capacitor') {
          if (ctx.values['kit-path'] !== undefined) {
            throw new Error('--kit-path is not used by the game-owned Capacitor initializer.');
          }
          const appId = readOptionalString(ctx.values['app-id']);
          const displayName = readOptionalString(ctx.values['display-name']);
          if (appId === undefined || displayName === undefined) {
            throw new Error('Capacitor initialization requires --app-id and --display-name.');
          }
          const iconSource = readOptionalString(ctx.values['icon-source']);
          const backendUrl = readOptionalString(ctx.values['backend-url']);
          const selectedProviders = readOptionalString(ctx.values.providers);
          const plan = planCapacitorShellStarter({
            gameRoot,
            appId,
            displayName,
            templateRoot: gameTemplateDir,
            ...(iconSource === undefined ? {} : { iconSource }),
            ...(backendUrl === undefined ? {} : { backendUrl }),
            ...(selectedProviders === undefined ? {} : {
              providerIds: selectedProviders.split(',').map((id) => id.trim()),
            }),
          });
          if (!dryRun) {
            try {
              materializeCapacitorShellStarter(plan);
            } catch (error) {
              // A failed install may be the one the warnings explain (for example
              // the allowBuilds entries an unsupported pnpm-workspace.yaml needs).
              for (const warning of plan.warnings) {
                console.warn(`Warning: ${warning}`);
              }
              throw error;
            }
          }
          console.info(`${dryRun ? 'Would update' : 'Updated'} game-owned Capacitor shell: ${plan.changedFiles.length} file(s).`);
          for (const file of plan.changedFiles) {
            console.info(`- ${file}`);
          }
          for (const platform of plan.nativePlatformsToAdd) {
            console.info(`${dryRun ? 'Would add' : 'Added'} native platform: ${platform}`);
          }
          for (const plugin of plan.providerPlugins) {
            console.info(
              `${dryRun ? 'Would install' : 'Installed'} ${plugin.platform} store plugin `
                + `${plugin.packageName}@${plugin.version} (${plugin.id}) into the shell`
                + `${plugin.versionSource === 'kit' ? ' and the game' : ''}`
                + `${dryRun ? '; cap add or cap sync registers it' : ''}.`,
            );
          }
          if (plan.notificationPlugins.length > 0) {
            console.info(
              `${dryRun ? 'Would install' : 'Installed'} notifications plugins `
                + plan.notificationPlugins.map((plugin) => `${plugin.packageName}@${plugin.version}`).join(', ')
                + ` into the shell for android and ios${dryRun ? '; cap add or cap sync registers them' : ''}.`,
            );
          }
          if (plan.crashReportingPlugins.length > 0) {
            console.info(
              `${dryRun ? 'Would install' : 'Installed'} crash reporting plugin `
                + plan.crashReportingPlugins.map((plugin) => `${plugin.packageName}@${plugin.version}`).join(', ')
                + ` into the shell for android and ios${dryRun ? '; cap add or cap sync registers it' : ''}.`,
            );
          }
          if (plan.analyticsPlugins.length > 0) {
            console.info(
              `${dryRun ? 'Would install' : 'Installed'} analytics plugin `
                + plan.analyticsPlugins.map((plugin) => `${plugin.packageName}@${plugin.version}`).join(', ')
                + ` into the shell for android and ios${dryRun ? '; cap add or cap sync registers it' : ''}.`,
            );
          }
          if (plan.playIntegrityPlugins.length > 0) {
            console.info(
              `${dryRun ? 'Would install' : 'Installed'} Play Integrity plugin `
                + plan.playIntegrityPlugins.map((plugin) => `${plugin.packageName}@${plugin.version}`).join(', ')
                + ` into the shell for android${dryRun ? '; cap add or cap sync registers it' : ''}.`,
            );
          }
          if (plan.hapticsPlugins.length > 0) {
            console.info(
              `${dryRun ? 'Would install' : 'Installed'} haptics plugin `
                + plan.hapticsPlugins.map((plugin) => `${plugin.packageName}@${plugin.version}`).join(', ')
                + ` into the shell for android and ios${dryRun ? '; cap add or cap sync registers it' : ''}.`,
            );
          }
          for (const warning of plan.warnings) {
            console.warn(`Warning: ${warning}`);
          }
          console.info(
            'File count covers managed shell and game files only; pnpm may also update root or shell lockfiles.',
          );
          if (!dryRun) {
            console.info('Production native builds still require release identity and signing checks.');
          }
          return;
        }
        if (ctx.values.providers !== undefined) {
          throw new Error(
            '--providers is only available for capacitor initialization: it installs the '
              + 'play-billing (Android) and storekit (iOS) store plugins into the game-owned '
              + `native shell, which ${requestedTarget} does not initialize. Run `
              + '"mpgd target init capacitor --providers ..." instead.',
          );
        }
        const target = normalizeConfiguredBuildTarget(requestedTarget);

        if (target !== 'microsoft-store') {
          throw new Error(
            `Target initialization is only available for microsoft-store; received: ${requestedTarget}`,
          );
        }

        for (const option of [
          'app-id', 'display-name', 'icon-source', 'backend-url',
        ] as const) {
          if (ctx.values[option] !== undefined) {
            throw new Error(`--${option} is only available for capacitor initialization.`);
          }
        }

        const configuredKitPath = readOptionalString(ctx.values['kit-path']);
        const resolvedKitPath = configuredKitPath === undefined
          ? detectedKitRoot
          : assertKitRoot(path.resolve(configuredKitPath));
        const canonicalGameRoot = existsSync(gameRoot) ? realpathSync(gameRoot) : gameRoot;
        const defaultKitPath = resolvedKitPath === undefined
          ? defaultMpgdKitPath
          : toTemplatePath(path.relative(canonicalGameRoot, resolvedKitPath) || '.');
        const adapterDependencyVersion = resolveMicrosoftStoreAdapterDependencyVersion(
          requireMpgdDependencyVersion(
            resolveMpgdDependencyVersionReplacements({
              workspace: false,
              ...(resolvedKitPath === undefined ? {} : { kitPath: resolvedKitPath }),
            }),
            '@mpgd/adapter-browser',
          ),
        );
        const result = initializeMicrosoftStoreStarter({
          gameRoot,
          templateRoot: gameTemplateDir,
          defaultKitPath,
          adapterDependencyVersion,
          dryRun,
        });

        console.info(
          `${dryRun ? 'Would update' : 'Updated'} Microsoft Store starter workflow: ${result.changedFiles.length} file(s).`,
        );

        for (const file of result.changedFiles) {
          console.info(`- ${file}`);
        }
      },
    }),
    build: defineI18n({
      name: 'build',
      description: 'Build one target artifact.',
      resource: commandResource(
        {
          en: 'Build one target artifact.',
          ko: '단일 타깃 산출물을 빌드합니다.',
        },
        {
          target: {
            en: `Target (${supportedBuildTargets.join(', ')})`,
            ko: `타깃 (${supportedBuildTargets.join(', ')})`,
          },
          profile: {
            en: 'Vite build mode/profile.',
            ko: 'Vite 빌드 모드/프로필.',
          },
          'targets-file': {
            en: 'Game target config file.',
            ko: '게임 타깃 설정 파일.',
          },
          'kit-path': {
            en: 'Path to the mpgd-kit checkout used by target wrappers.',
            ko: '타깃 wrapper에 사용할 mpgd-kit 체크아웃 경로.',
          },
          variant: {
            en: `Target variant (${supportedVariants.join(', ')})`,
            ko: `타깃 변형 (${supportedVariants.join(', ')})`,
          },
        },
      ),
      args: {
        target: {
          type: 'positional',
          required: true,
          description: `Target (${supportedBuildTargets.join(', ')})`,
        },
        profile: {
          type: 'positional',
          required: false,
          default: 'production',
          description: 'Vite build mode/profile.',
        },
        ...targetConfigArgs(),
        variant: {
          type: 'enum',
          choices: supportedVariants,
          required: false,
          description: `Target variant (${supportedVariants.join(', ')})`,
        },
      },
      run: (ctx) => {
        const positionals = readLocalPositionals(ctx.positionals, ['target', 'build']);
        const target = readRequiredPositional(positionals, 0, 'target');
        const profile = positionals[1] ?? 'production';

        const variant = readOptionalString(ctx.values.variant);

        runTargetCommand({
          action: 'build',
          target,
          profile,
          env: createTargetCommandEnv(ctx.values, {
            nativeBuildTarget: target,
            requireSourceRevision: true,
          }),
          ...(variant === undefined ? {} : { variant }),
        });
      },
    }),
    smoke: defineI18n({
      name: 'smoke',
      description: 'Verify one existing target artifact.',
      resource: commandResource(
        {
          en: 'Verify one existing target artifact.',
          ko: '기존 단일 타깃 산출물을 스모크 검증합니다.',
        },
        {
          target: {
            en: `Target (${supportedBuildTargets.join(', ')})`,
            ko: `타깃 (${supportedBuildTargets.join(', ')})`,
          },
          'targets-file': {
            en: 'Game target config file.',
            ko: '게임 타깃 설정 파일.',
          },
          'kit-path': {
            en: 'Path to the mpgd-kit checkout used by target wrappers.',
            ko: '타깃 wrapper에 사용할 mpgd-kit 체크아웃 경로.',
          },
        },
      ),
      args: {
        target: {
          type: 'positional',
          required: true,
          description: `Target (${supportedBuildTargets.join(', ')})`,
        },
        ...targetConfigArgs(),
      },
      run: (ctx) => {
        const positionals = readLocalPositionals(ctx.positionals, ['target', 'smoke']);
        const target = readRequiredPositional(positionals, 0, 'target');

        runTargetCommand({
          action: 'smoke',
          target,
          env: createTargetCommandEnv(ctx.values),
        });
      },
    }),
    'verify-deployment': defineI18n({
      name: 'verify-deployment',
      description:
        'Verify that a hosted deployment directory serves a verified PWA artifact unchanged.',
      resource: commandResource(
        {
          en: 'Verify that a hosted deployment directory serves a verified PWA artifact unchanged.',
          ko: '호스트 배포 디렉터리가 검증된 PWA 산출물을 변조 없이 서비스하는지 검증합니다.',
        },
        {
          target: {
            en: 'Target that produced the source PWA artifact (microsoft-store).',
            ko: '원본 PWA 산출물을 생성한 타깃(microsoft-store).',
          },
          'deployment-root': {
            en: 'Host deployment directory to verify.',
            ko: '검증할 호스트 배포 디렉터리.',
          },
          'source-artifact-root': {
            en: 'Directory of the verified source PWA artifact.',
            ko: '검증된 원본 PWA 산출물 디렉터리.',
          },
          host: {
            en: `Hosting profile (${hostedPwaDeploymentHosts.join(', ')}).`,
            ko: `호스팅 프로필(${hostedPwaDeploymentHosts.join(', ')}).`,
          },
          profile: {
            en: `Host routing profile (${cloudflarePagesDeploymentProfiles.join(', ')}).`,
            ko: `호스트 라우팅 프로필(${cloudflarePagesDeploymentProfiles.join(', ')}).`,
          },
          'report-dir': {
            en: 'Directory for verification evidence files (defaults to the working directory).',
            ko: '검증 결과 파일을 기록할 디렉터리(기본값은 작업 디렉터리).',
          },
        },
      ),
      args: {
        target: {
          type: 'positional',
          required: true,
          description: 'Target that produced the source PWA artifact (microsoft-store)',
        },
        'deployment-root': {
          type: 'string',
          required: true,
          description: 'Host deployment directory to verify.',
        },
        'source-artifact-root': {
          type: 'string',
          required: true,
          description: 'Directory of the verified source PWA artifact.',
        },
        host: {
          type: 'string',
          required: false,
          default: 'cloudflare-pages',
          description: `Hosting profile (${hostedPwaDeploymentHosts.join(', ')}).`,
        },
        profile: {
          type: 'string',
          required: false,
          default: 'api-only',
          description: `Host routing profile (${cloudflarePagesDeploymentProfiles.join(', ')}).`,
        },
        'report-dir': {
          type: 'string',
          required: false,
          description:
            'Directory for verification evidence files (defaults to the working directory).',
        },
      },
      run: (ctx) => {
        const positionals = readLocalPositionals(ctx.positionals, [
          'target',
          'verify-deployment',
        ]);
        const target = normalizeConfiguredTargetName(
          readRequiredPositional(positionals, 0, 'target'),
        );

        if (target !== 'microsoft-store') {
          throw new Error(
            `Hosted deployment verification is not available for target: ${target}`,
          );
        }

        const deploymentRoot = readRequiredCliOption(
          ctx.values['deployment-root'],
          '--deployment-root',
        );
        const sourceArtifactRoot = readRequiredCliOption(
          ctx.values['source-artifact-root'],
          '--source-artifact-root',
        );
        const host = readOptionalString(ctx.values.host) ?? 'cloudflare-pages';
        const profile = readOptionalString(ctx.values.profile) ?? 'api-only';

        if (!hostedPwaDeploymentHosts.includes(host as (typeof hostedPwaDeploymentHosts)[number])) {
          throw new Error(
            `Unsupported hosted PWA deployment host: ${host} `
              + `(supported: ${hostedPwaDeploymentHosts.join(', ')}).`,
          );
        }

        if (
          !cloudflarePagesDeploymentProfiles.includes(
            profile as (typeof cloudflarePagesDeploymentProfiles)[number],
          )
        ) {
          throw new Error(
            `Unsupported ${host} deployment profile: ${profile} `
              + `(supported: ${cloudflarePagesDeploymentProfiles.join(', ')}).`,
          );
        }

        const reportDir = path.resolve(
          readOptionalString(ctx.values['report-dir']) ?? process.cwd(),
        );

        assertReportDirectoryOutsideVerifiedTrees(
          reportDir,
          sourceArtifactRoot,
          deploymentRoot,
        );
        assertReportFilesSafeToWrite(reportDir);
        const verification = verifyHostedPwaDeployment({
          sourceArtifactRoot,
          deploymentRoot,
          host: host as (typeof hostedPwaDeploymentHosts)[number],
          profile: profile as (typeof cloudflarePagesDeploymentProfiles)[number],
        });

        mkdirSync(reportDir, { recursive: true });
        writeEvidenceReportFiles({
          jsonFile: path.join(reportDir, 'hosted-pwa-verification.json'),
          markdownFile: path.join(reportDir, 'hosted-pwa-verification.md'),
          report: verification,
          markdown: renderHostedPwaVerificationMarkdown(verification),
        });
        console.info(
          `Hosted PWA deployment verified: ${verification.verifiedGameFileCount} game `
            + `file(s) from revision ${verification.revision} under the `
            + `${verification.host}/${verification.profile} profile `
            + `(routes: ${verification.workerRoutes.include.join(', ')}).`,
        );
      },
    }),
    'preview-versions': defineI18n({
      name: 'preview-versions',
      description:
        'Preview candidate platform version numbers for a release ledger without reserving them.',
      resource: commandResource(
        {
          en: 'Preview candidate platform version numbers for a release ledger without reserving them.',
          ko: '릴리스 원장에 대한 플랫폼 버전 번호 후보를 예약 없이 미리 확인합니다.',
        },
        {
          'ledger-file': {
            en: 'Path to the platform version ledger JSON file (read-only).',
            ko: '플랫폼 버전 원장 JSON 파일 경로(읽기 전용).',
          },
          'plan-file': {
            en: 'Optional prepared release plan JSON to revalidate and extend.',
            ko: '재검증하고 확장할 선택적 준비된 릴리스 계획 JSON.',
          },
          'game-id': {
            en: 'Game identifier used in the release buildId.',
            ko: '릴리스 buildId에 사용할 게임 식별자.',
          },
          'game-version': {
            en: 'Final game SemVer for the release.',
            ko: '릴리스의 최종 게임 SemVer.',
          },
          'source-git-sha': {
            en: 'Full 40-character Git SHA of the game source.',
            ko: '게임 소스의 전체 40자 Git SHA.',
          },
          'kit-git-sha': {
            en: 'Full 40-character Git SHA of the mpgd-kit checkout.',
            ko: 'mpgd-kit 체크아웃의 전체 40자 Git SHA.',
          },
          'target-config-digest': {
            en: '64-character SHA-256 digest of the game-owned target configuration.',
            ko: '게임 소유 타깃 설정의 64자 SHA-256 다이제스트.',
          },
          targets: {
            en: 'Comma-separated targets, optionally "name:hosted-content-only" for microsoft-store.',
            ko: '쉼표로 구분된 타깃. microsoft-store는 "name:hosted-content-only" 지정 가능.',
          },
          json: {
            en: 'Emit the candidate allocation as JSON.',
            ko: '후보 할당을 JSON으로 출력합니다.',
          },
          'kit-path': {
            en: 'Path to the mpgd-kit checkout.',
            ko: 'mpgd-kit 체크아웃 경로.',
          },
        },
      ),
      args: {
        'ledger-file': {
          type: 'string',
          required: true,
          description: 'Path to the platform version ledger JSON file (read-only).',
        },
        'plan-file': {
          type: 'string',
          required: false,
          description: 'Optional prepared release plan JSON to revalidate and extend.',
        },
        'game-id': {
          type: 'string',
          required: true,
          description: 'Game identifier used in the release buildId.',
        },
        'game-version': {
          type: 'string',
          required: true,
          description: 'Final game SemVer for the release.',
        },
        'source-git-sha': {
          type: 'string',
          required: true,
          description: 'Full 40-character Git SHA of the game source.',
        },
        'kit-git-sha': {
          type: 'string',
          required: true,
          description: 'Full 40-character Git SHA of the mpgd-kit checkout.',
        },
        'target-config-digest': {
          type: 'string',
          required: true,
          description: '64-character SHA-256 digest of the game-owned target configuration.',
        },
        targets: {
          type: 'string',
          required: true,
          description: 'Comma-separated targets, optionally "name:hosted-content-only" for microsoft-store.',
        },
        json: {
          type: 'boolean',
          required: false,
          description: 'Emit the candidate allocation as JSON.',
        },
        'kit-path': {
          type: 'string',
          required: false,
          description: 'Path to the mpgd-kit checkout.',
        },
      },
      run: (ctx) => {
        const kitPath = resolveKitPathForTarget(ctx.values);
        const planFile = readOptionalString(ctx.values['plan-file']);
        const env: NodeJS.ProcessEnv = {
          ...process.env,
          MPGD_KIT_PATH: kitPath,
          MPGD_PREVIEW_LEDGER_FILE: path.resolve(
            readRequiredCliOption(ctx.values['ledger-file'], '--ledger-file'),
          ),
          MPGD_PREVIEW_GAME_ID: readRequiredCliOption(ctx.values['game-id'], '--game-id'),
          MPGD_PREVIEW_GAME_VERSION: readRequiredCliOption(ctx.values['game-version'], '--game-version'),
          MPGD_PREVIEW_SOURCE_GIT_SHA: readRequiredCliOption(
            ctx.values['source-git-sha'],
            '--source-git-sha',
          ),
          MPGD_PREVIEW_KIT_GIT_SHA: readRequiredCliOption(ctx.values['kit-git-sha'], '--kit-git-sha'),
          MPGD_PREVIEW_TARGET_CONFIG_DIGEST: readRequiredCliOption(
            ctx.values['target-config-digest'],
            '--target-config-digest',
          ),
          MPGD_PREVIEW_TARGETS: readRequiredCliOption(ctx.values.targets, '--targets'),
          // Always define the optional toggles so ambient values from the
          // caller's environment cannot override absent flags.
          MPGD_PREVIEW_PLAN_FILE: planFile === undefined ? '' : path.resolve(planFile),
          MPGD_PREVIEW_JSON: ctx.values.json === true ? '1' : '',
        };

        if (ctx.values.json !== true) {
          console.info('[mpgd] target preview-versions (read-only candidates, not reservations)');
        }
        // --silent keeps pnpm's script echo out of stdout so the JSON document
        // is machine-readable apart from the framework banner.
        runPnpm(['--silent', 'preview:platform-versions'], env);
      },
    }),
    'generate-package': defineI18n({
      name: 'generate-package',
      description: 'Generate a packaged target artifact with an external platform service.',
      resource: commandResource(
        {
          en: 'Generate a packaged target artifact with an external platform service.',
          ko: '외부 플랫폼 서비스로 패키징된 타깃 산출물을 생성합니다.',
        },
        {
          target: {
            en: 'Package target. Currently supports microsoft-store.',
            ko: '패키지 타깃. 현재 microsoft-store를 지원합니다.',
          },
          'pwa-url': {
            en: 'Public HTTPS URL of the deployed PWA.',
            ko: '배포된 PWA의 공개 HTTPS URL.',
          },
          'manifest-url': {
            en: 'Public HTTPS URL of the deployed web app manifest.',
            ko: '배포된 웹 앱 매니페스트의 공개 HTTPS URL.',
          },
          'package-version': {
            en: 'Modern Microsoft Store package version.',
            ko: '최신 Microsoft Store 패키지 버전.',
          },
          'classic-version': {
            en: 'Lower classic Microsoft Store package version.',
            ko: '최신 버전보다 낮은 클래식 Microsoft Store 패키지 버전.',
          },
          'submission-evidence': {
            en: 'Submission preflight evidence file.',
            ko: '제출 사전 검증 증적 파일.',
          },
          'output-file': {
            en: 'New game-owned ZIP file for the package generator response.',
            ko: '패키지 생성기 응답을 기록할 새 게임 소유 ZIP 파일.',
          },
          'output-dir': {
            en: 'Directory for package generation evidence.',
            ko: '패키지 생성 증적 디렉터리.',
          },
          'targets-file': {
            en: 'Game target config file.',
            ko: '게임 타깃 설정 파일.',
          },
        },
      ),
      args: {
        target: {
          type: 'positional',
          required: true,
          description: 'Package target. Currently supports microsoft-store.',
        },
        'pwa-url': {
          type: 'string',
          required: true,
          description: 'Public HTTPS URL of the deployed PWA.',
        },
        'manifest-url': {
          type: 'string',
          required: true,
          description: 'Public HTTPS URL of the deployed web app manifest.',
        },
        'package-version': {
          type: 'string',
          required: true,
          description: 'Modern Microsoft Store package version.',
        },
        'classic-version': {
          type: 'string',
          required: true,
          description: 'Lower classic Microsoft Store package version.',
        },
        'submission-evidence': {
          type: 'string',
          required: false,
          default: 'release-output/microsoft-store/submission-preflight.json',
          description: 'Submission preflight evidence file.',
        },
        'output-file': {
          type: 'string',
          required: false,
          default: 'release-input/microsoft-store/pwabuilder-package.zip',
          description: 'New game-owned ZIP file for the package generator response.',
        },
        'output-dir': {
          type: 'string',
          required: false,
          default: 'release-output/microsoft-store',
          description: 'Directory for package generation evidence.',
        },
        'targets-file': {
          type: 'string',
          required: false,
          default: 'mpgd.targets.json',
          description: 'Game target config file.',
        },
      },
      run: async (ctx) => {
        const positionals = readLocalPositionals(ctx.positionals, ['target', 'generate-package']);
        const target = normalizeConfiguredTargetName(
          readRequiredPositional(positionals, 0, 'target'),
        );

        if (target !== 'microsoft-store') {
          throw new Error(`Package generation is not available for target: ${target}`);
        }

        const targetsFile = path.resolve(
          readOptionalString(ctx.values['targets-file']) ?? 'mpgd.targets.json',
        );
        const gameRoot = path.dirname(targetsFile);
        const outputDir = resolveGameRelativePath(
          gameRoot,
          readOptionalString(ctx.values['output-dir']) ?? 'release-output/microsoft-store',
        );

        assertGameOwnedOutputDirectory(gameRoot, outputDir);
        resolveMicrosoftStoreArtifactRoot(targetsFile);
        const evidence = await runMicrosoftStorePackageGeneration({
          gameRoot,
          submissionEvidenceFile: resolveGameRelativePath(
            gameRoot,
            readOptionalString(ctx.values['submission-evidence'])
              ?? 'release-output/microsoft-store/submission-preflight.json',
          ),
          pwaUrl: readOptionalString(ctx.values['pwa-url']) ?? '',
          manifestUrl: readOptionalString(ctx.values['manifest-url']) ?? '',
          modernVersion: readOptionalString(ctx.values['package-version']) ?? '',
          classicVersion: readOptionalString(ctx.values['classic-version']) ?? '',
          outputFile: resolveGameRelativePath(
            gameRoot,
            readOptionalString(ctx.values['output-file'])
              ?? 'release-input/microsoft-store/pwabuilder-package.zip',
          ),
          jsonFile: path.join(outputDir, 'package-generation.json'),
          markdownFile: path.join(outputDir, 'package-generation.md'),
        });

        console.info(
          `Microsoft Store package ZIP downloaded to ${evidence.archive.file}; package inspection remains required.`,
        );
      },
    }),
    preflight: defineI18n({
      name: 'preflight',
      description: 'Validate game-owned target submission inputs and write release evidence.',
      resource: commandResource(
        {
          en: 'Validate game-owned target submission inputs and write release evidence.',
          ko: '게임 소유 타깃 제출 입력을 검증하고 출시 증적을 작성합니다.',
        },
        {
          target: {
            en: 'Submission target. Currently supports microsoft-store.',
            ko: '제출 타깃. 현재 microsoft-store를 지원합니다.',
          },
          'targets-file': {
            en: 'Game target config file.',
            ko: '게임 타깃 설정 파일.',
          },
          'kit-path': {
            en: 'Path to the mpgd-kit checkout used to resolve target config tokens.',
            ko: '타깃 설정 토큰 해석에 사용할 mpgd-kit 체크아웃 경로.',
          },
          'resolved-targets-file': {
            en: 'Output path for the resolved target config file.',
            ko: '해석된 타깃 설정 파일의 출력 경로.',
          },
          'submission-file': {
            en: 'Game-owned Microsoft Store submission config file.',
            ko: '게임 소유 Microsoft Store 제출 설정 파일.',
          },
          'output-dir': {
            en: 'Directory for deterministic submission evidence.',
            ko: '결정적 제출 증적을 기록할 디렉터리.',
          },
        },
      ),
      args: {
        target: {
          type: 'positional',
          required: true,
          description: 'Submission target. Currently supports microsoft-store.',
        },
        ...targetConfigArgs(),
        'submission-file': {
          type: 'string',
          required: false,
          default: 'mpgd.microsoft-store.json',
          description: 'Game-owned Microsoft Store submission config file.',
        },
        'output-dir': {
          type: 'string',
          required: false,
          default: 'release-output/microsoft-store',
          description: 'Directory for deterministic submission evidence.',
        },
      },
      run: (ctx) => {
        const positionals = readLocalPositionals(ctx.positionals, ['target', 'preflight']);
        const target = normalizeConfiguredTargetName(
          readRequiredPositional(positionals, 0, 'target'),
        );

        if (target !== 'microsoft-store') {
          throw new Error(`Submission preflight is not available for target: ${target}`);
        }

        const targetsFile = path.resolve(
          readOptionalString(ctx.values['targets-file']) ?? 'mpgd.targets.json',
        );
        const gameRoot = path.dirname(targetsFile);
        const commandEnv = createTargetCommandEnv(ctx.values);
        const preparedTargetsFile = commandEnv.MPGD_PLATFORM_TARGETS_FILE;

        if (preparedTargetsFile === undefined || preparedTargetsFile.length === 0) {
          throw new Error('Failed to prepare the game target config for submission preflight.');
        }

        const configFile = resolveGameRelativePath(
          gameRoot,
          readOptionalString(ctx.values['submission-file']) ?? 'mpgd.microsoft-store.json',
        );
        const outputDir = resolveGameRelativePath(
          gameRoot,
          readOptionalString(ctx.values['output-dir']) ?? 'release-output/microsoft-store',
        );

        assertGameOwnedOutputDirectory(gameRoot, outputDir);
        mkdirSync(outputDir, { recursive: true });
        const evidence = runMicrosoftStoreSubmissionPreflight({
          gameRoot,
          artifactRoot: resolveMicrosoftStoreArtifactRoot(preparedTargetsFile),
          configFile,
          jsonFile: path.join(outputDir, 'submission-preflight.json'),
          markdownFile: path.join(outputDir, 'submission-preflight.md'),
        });

        console.info(
          `Microsoft Store submission preflight passed: ${Object.keys(evidence.listing.locales).length} listing locale(s), ${evidence.warnings.length} warning(s).`,
        );
      },
    }),
    'accept-package': defineI18n({
      name: 'accept-package',
      description: 'Inspect packaged target artifacts and optionally run WACK.',
      resource: commandResource(
        {
          en: 'Inspect packaged target artifacts and optionally run WACK.',
          ko: '패키징된 타깃 산출물을 검사하고 선택적으로 WACK를 실행합니다.',
        },
        {
          target: {
            en: 'Packaged target. Currently supports microsoft-store.',
            ko: '패키징 타깃. 현재 microsoft-store를 지원합니다.',
          },
          packages: {
            en: 'Comma-separated game-relative MSIX or AppX package paths.',
            ko: '쉼표로 구분한 게임 상대 MSIX 또는 AppX 패키지 경로.',
          },
          'targets-file': {
            en: 'Game target config file.',
            ko: '게임 타깃 설정 파일.',
          },
          'submission-evidence': {
            en: 'Submission preflight evidence file.',
            ko: '제출 사전 검증 증적 파일.',
          },
          'output-dir': {
            en: 'Directory for optional WACK reports and acceptance evidence.',
            ko: '선택적 WACK 리포트와 인수 증적을 기록할 디렉터리.',
          },
          appcert: {
            en: 'Optional appcert.exe path to opt into the recommended WACK check.',
            ko: '권장 WACK 검사를 선택 실행하기 위한 appcert.exe 경로.',
          },
          makeappx: {
            en: 'Optional path to makeappx.exe.',
            ko: '선택적 makeappx.exe 경로.',
          },
        },
      ),
      args: {
        target: {
          type: 'positional',
          required: true,
          description: 'Packaged target. Currently supports microsoft-store.',
        },
        packages: {
          type: 'string',
          required: true,
          description: 'Comma-separated game-relative MSIX or AppX package paths.',
        },
        'targets-file': {
          type: 'string',
          required: false,
          default: 'mpgd.targets.json',
          description: 'Game target config file.',
        },
        'submission-evidence': {
          type: 'string',
          required: false,
          default: 'release-output/microsoft-store/submission-preflight.json',
          description: 'Submission preflight evidence file.',
        },
        'output-dir': {
          type: 'string',
          required: false,
          default: 'release-output/microsoft-store',
          description: 'Directory for optional WACK reports and acceptance evidence.',
        },
        appcert: {
          type: 'string',
          required: false,
          description: 'Optional appcert.exe path to opt into the recommended WACK check.',
        },
        makeappx: {
          type: 'string',
          required: false,
          description: 'Optional path to makeappx.exe.',
        },
      },
      run: (ctx) => {
        const positionals = readLocalPositionals(ctx.positionals, ['target', 'accept-package']);
        const target = normalizeConfiguredTargetName(
          readRequiredPositional(positionals, 0, 'target'),
        );

        if (target !== 'microsoft-store') {
          throw new Error(`Package acceptance is not available for target: ${target}`);
        }

        const targetsFile = path.resolve(
          readOptionalString(ctx.values['targets-file']) ?? 'mpgd.targets.json',
        );
        const gameRoot = path.dirname(targetsFile);
        const packageList = readOptionalString(ctx.values.packages);

        if (packageList === undefined) {
          throw new Error('--packages must be a non-empty comma-separated list.');
        }

        const packages = packageList
          .split(',')
          .map((file) => file.trim())
          .filter((file) => file.length > 0)
          .map((file) => resolveGameRelativePath(gameRoot, file));

        if (packages.length === 0) {
          throw new Error('--packages must be a non-empty comma-separated list.');
        }

        const outputDir = resolveGameRelativePath(
          gameRoot,
          readOptionalString(ctx.values['output-dir']) ?? 'release-output/microsoft-store',
        );
        const appCertExecutable = readOptionalString(ctx.values.appcert);
        const makeAppxExecutable = readOptionalString(ctx.values.makeappx);

        resolveMicrosoftStoreArtifactRoot(targetsFile);
        assertGameOwnedOutputDirectory(gameRoot, outputDir);
        mkdirSync(outputDir, { recursive: true });
        const evidence = runMicrosoftStorePackageAcceptance(
          {
            gameRoot,
            submissionEvidenceFile: resolveGameRelativePath(
              gameRoot,
              readOptionalString(ctx.values['submission-evidence'])
                ?? 'release-output/microsoft-store/submission-preflight.json',
            ),
            packageFiles: packages,
            outputDir,
          },
          createMicrosoftStorePackageAcceptanceRuntime({
            ...(appCertExecutable === undefined ? {} : { appCertExecutable }),
            ...(makeAppxExecutable === undefined ? {} : { makeAppxExecutable }),
          }),
        );

        console.info(
          `Microsoft Store package acceptance passed: ${evidence.packages.length} package(s).`,
        );
      },
    }),
    'build-all': defineI18n({
      name: 'build-all',
      description: 'Build multiple target artifacts.',
      resource: commandResource(
        {
          en: 'Build multiple target artifacts.',
          ko: '여러 타깃 산출물을 빌드합니다.',
        },
        matrixArgResources(),
      ),
      args: {
        targets: {
          type: 'string',
          required: false,
          description: 'Comma-separated target list, or all.',
        },
        profile: {
          type: 'string',
          required: false,
          default: 'production',
          description: 'Build profile passed to target builds.',
        },
        'ait-variant': {
          type: 'enum',
          choices: supportedVariants,
          required: false,
          description: 'Variant for the ait target, such as wrapper.',
        },
        'ios-variant': {
          type: 'enum',
          choices: supportedVariants,
          required: false,
          description: 'Variant for the ios target, such as sync or archive.',
        },
        ...targetConfigArgs(),
      },
      run: (ctx) => {
        const aitVariant = readOptionalString(ctx.values['ait-variant']);
        const iosVariant = readOptionalString(ctx.values['ios-variant']);
        const env = createTargetCommandEnv(ctx.values, { requireSourceRevision: true });

        runTargetMatrix({
          action: 'build',
          targets: parseTargetList(readOptionalString(ctx.values.targets), env),
          profile: readOptionalString(ctx.values.profile) ?? 'production',
          env,
          ...(aitVariant === undefined ? {} : { aitVariant }),
          ...(iosVariant === undefined ? {} : { iosVariant }),
        });
      },
    }),
    'smoke-all': defineI18n({
      name: 'smoke-all',
      description: 'Verify existing artifacts for multiple targets.',
      resource: commandResource(
        {
          en: 'Verify existing artifacts for multiple targets.',
          ko: '여러 타깃의 기존 산출물을 스모크 검증합니다.',
        },
        matrixArgResources(),
      ),
      args: {
        targets: {
          type: 'string',
          required: false,
          description: 'Comma-separated target list, or all.',
        },
        ...targetConfigArgs(),
      },
      run: (ctx) => {
        const env = createTargetCommandEnv(ctx.values);

        runTargetMatrix({
          action: 'smoke',
          targets: parseTargetList(readOptionalString(ctx.values.targets), env),
          env,
        });
      },
    }),
    doctor: defineI18n({
      name: 'doctor',
      description: 'Verify existing target artifacts and game-owned output paths.',
      resource: commandResource(
        {
          en: 'Verify existing target artifacts and game-owned output paths.',
          ko: '기존 타깃 산출물과 게임 소유 출력 경로를 검증합니다.',
        },
        matrixArgResources(),
      ),
      args: {
        targets: {
          type: 'string',
          required: false,
          default: 'all',
          description: 'Comma-separated target list, or all.',
        },
        ...targetConfigArgs(),
      },
      run: (ctx) => {
        const env = createTargetCommandEnv(ctx.values);

        runTargetMatrix({
          action: 'smoke',
          targets: parseTargetList(readOptionalString(ctx.values.targets) ?? 'all', env),
          env,
        });
      },
    }),
    shell: defineI18n({
      name: 'shell',
      description: 'Inspect and migrate the game-owned Capacitor shell.',
      resource: commandResource({
        en: 'Inspect and migrate the game-owned Capacitor shell.',
        ko: '게임 소유 Capacitor 셸을 점검하고 마이그레이션합니다.',
      }),
      subCommands: {
        doctor: defineI18n({
          name: 'doctor',
          description: 'Report what the game-owned Capacitor shell lacks against this CLI release; never writes.',
          resource: commandResource(
            {
              en: 'Report what the game-owned Capacitor shell lacks against this CLI release: what a rerun of the initializer would do, the native project steps an older shell is missing, and what a production build enforces. Never writes.',
              ko: '게임 소유 Capacitor 셸이 이 CLI 릴리스 기준으로 무엇이 부족한지 보고합니다. 초기화 재실행 시 변경 사항, 이전 릴리스로 만든 셸에 빠진 네이티브 프로젝트 단계, 프로덕션 빌드가 강제하는 항목을 다룹니다. 파일을 쓰지 않습니다.',
            },
            {
              game: {
                en: 'Game root. Defaults to the current directory.',
                ko: '게임 루트. 기본값은 현재 디렉터리입니다.',
              },
              json: {
                en: 'Write one machine-readable JSON document to stdout.',
                ko: '표준 출력에 기계 판독용 JSON 문서 하나를 출력합니다.',
              },
            },
          ),
          args: {
            game: { type: 'string', required: false, default: '.', description: 'Game root.' },
            json: { type: 'boolean', required: false, description: 'Print JSON.' },
          },
          run: (ctx) => {
            const report = inspectNativeShell({
              gameRoot: path.resolve(readOptionalString(ctx.values.game) ?? '.'),
              templateRoot: gameTemplateDir,
            });
            if (ctx.values.json === true) {
              console.info(JSON.stringify(report, null, 2));
            } else {
              for (const line of formatNativeShellDoctorReport(report)) {
                console.info(line);
              }
            }
            const errors = report.findings.filter((finding) => finding.level === 'error').length;
            if (errors > 0) {
              // The report is the output; the exit code says a release build would fail.
              process.exitCode = 1;
            }
          },
        }),
        migrate: defineI18n({
          name: 'migrate',
          description: 'Plan or apply the native project steps an existing shell lacks.',
          resource: commandResource(
            {
              en: 'Plan the native project steps an existing game-owned shell lacks, as a diff, by running the edits the initializer makes to a newly generated project on a copy. Writes only with --apply.',
              ko: '기존 게임 소유 셸에 빠진 네이티브 프로젝트 단계를 diff로 계획합니다. 초기화가 새로 생성한 프로젝트에 적용하는 편집을 사본에서 실행합니다. --apply를 줄 때만 파일을 씁니다.',
            },
            {
              game: {
                en: 'Game root. Defaults to the current directory.',
                ko: '게임 루트. 기본값은 현재 디렉터리입니다.',
              },
              plan: {
                en: 'Print the plan and its diff without writing (the default).',
                ko: '파일을 쓰지 않고 계획과 diff를 출력합니다(기본값).',
              },
              apply: {
                en: 'Write the planned changes into the game-owned native projects.',
                ko: '계획된 변경을 게임 소유 네이티브 프로젝트에 씁니다.',
              },
              only: {
                en: 'Comma-separated step IDs to plan or apply; every applicable step when omitted.',
                ko: '계획하거나 적용할 단계 ID를 쉼표로 구분합니다. 생략하면 해당하는 모든 단계입니다.',
              },
              json: {
                en: 'Write one machine-readable JSON document to stdout.',
                ko: '표준 출력에 기계 판독용 JSON 문서 하나를 출력합니다.',
              },
            },
          ),
          args: {
            game: { type: 'string', required: false, default: '.', description: 'Game root.' },
            plan: { type: 'boolean', required: false, description: 'Print the plan without writing (the default).' },
            apply: { type: 'boolean', required: false, description: 'Write the planned changes.' },
            only: { type: 'string', required: false, description: 'Comma-separated step IDs.' },
            json: { type: 'boolean', required: false, description: 'Print JSON.' },
          },
          run: (ctx) => {
            const apply = ctx.values.apply === true;
            if (apply && ctx.values.plan === true) {
              throw new Error('Choose --plan or --apply, not both.');
            }
            // An empty --only names no step, which is refused: it is not "every step".
            // The parser drops an empty value, so whether the flag was given is read apart.
            const only = ctx.explicit.only === true
              ? (typeof ctx.values.only === 'string' ? ctx.values.only : '')
              : undefined;
            const plan = planNativeShellMigration({
              gameRoot: path.resolve(readOptionalString(ctx.values.game) ?? '.'),
              ...(only === undefined ? {} : {
                only: only.split(',').map((id) => id.trim()).filter((id) => id !== ''),
              }),
            });
            const written = apply ? applyNativeShellMigration(plan) : [];
            if (ctx.values.json === true) {
              console.info(JSON.stringify({ ...plan, applied: apply }, null, 2));
              return;
            }
            for (const line of formatNativeShellMigrationPlan(plan)) {
              console.info(line);
            }
            console.info('');
            if (plan.changes.length === 0) {
              console.info('Nothing to write.');
            } else if (apply) {
              console.info(
                `Wrote ${String(written.length)} file(s). Review them in version control, then rebuild the native targets.`,
              );
            } else {
              console.info(
                `Nothing was written. Rerun with --apply to write ${String(plan.changes.length)} file(s).`,
              );
            }
          },
        }),
      },
      run: () => {
        console.info('Use "mpgd target shell doctor" or "mpgd target shell migrate [--apply]".');
      },
    }),
  },
  run: () => {
    console.info(
      'Use "mpgd target init <target>", "mpgd target build <target>", "mpgd target smoke <target>", "mpgd target generate-package <target>", "mpgd target preflight <target>", "mpgd target accept-package <target> --packages <paths>", or "mpgd target shell doctor".',
    );
  },
});

const kitCommand = defineI18n({
  name: 'kit',
  description: 'Inspect this mpgd-kit checkout.',
  resource: commandResource({
    en: 'Inspect this mpgd-kit checkout.',
    ko: '현재 mpgd-kit 체크아웃을 점검합니다.',
  }),
  subCommands: {
    'devvit-check': defineI18n({
      name: 'devvit-check',
      description: 'Require exact installed latest stable Devvit SDK and CLI before upload.',
      resource: commandResource({ en: 'Check latest stable Devvit SDK before upload.', ko: '업로드 전 Devvit 최신 안정 SDK를 확인합니다.' }),
      args: { project: { type: 'string', default: '.', description: 'Devvit target directory.' } },
      run: async (ctx) => {
        const entries = await checkDevvitSdk(readOptionalString(ctx.values.project) ?? '.');
        for (const entry of entries) { console.info(entry.name + '@' + entry.installed + ' (latest stable)'); }
      },
    }),
    upgrade: defineI18n({
      name: 'upgrade',
      description: 'Plan or apply the latest published Kit package versions for a game.',
      resource: commandResource({
        base: {
          en: 'Plan or apply the latest published Kit package versions for a game.',
          ko: '게임에 배포된 최신 Kit 패키지 버전 적용을 계획하거나 실행합니다.',
        },
        args: {
          game: {
            en: 'Game directory containing package.json and optional mpgd.targets.json.',
            ko: 'package.json과 선택적 mpgd.targets.json이 있는 게임 디렉터리.',
          },
          'targets-file': {
            en: 'Optional game-owned target configuration file.',
            ko: '선택적 게임 소유 타깃 구성 파일.',
          },
          apply: {
            en: 'Write the planned manifests and pnpm lockfiles.',
            ko: '계획된 의존성 선언과 pnpm 락파일을 갱신합니다.',
          },
          json: {
            en: 'Write one machine-readable JSON document to stdout.',
            ko: '표준 출력에 기계 판독용 JSON 문서 하나를 출력합니다.',
          },
        },
      }),
      args: {
        game: { type: 'string', required: false, default: '.', description: 'Game directory.' },
        'targets-file': { type: 'string', required: false, description: 'Target config file.' },
        apply: { type: 'boolean', required: false, description: 'Apply the upgrade plan.' },
        json: { type: 'boolean', required: false, description: 'Print JSON.' },
      },
      run: async (ctx) => {
        const game = readOptionalString(ctx.values.game) ?? '.';
        const plan = await planKitUpgrade(
          game,
          undefined,
          readOptionalString(ctx.values['targets-file']),
        );
        const result = ctx.values.apply === true && plan.blockers.length === 0
          ? applyKitUpgrade(plan)
          : undefined;
        if (ctx.values.json === true) {
          process.stdout.write(JSON.stringify({ plan, result: result ?? null }, null, 2) + '\n');
        } else {
          console.info('Kit upgrade plan for ' + plan.gameRoot);
          for (const update of plan.updates) {
            console.info('  ' + path.relative(plan.gameRoot, update.manifest)
              + ': ' + update.packageName + ' ' + update.current + ' -> ' + update.next);
          }
          if (plan.updates.length === 0) {
            console.info('  Already current for published npm latest tags.');
          }
          for (const note of plan.notes) {
            console.info('Note: ' + note);
          }
          for (const advisory of plan.targetAdvisories) {
            console.info('Target advisory [' + advisory.target + ']: ' + advisory.message);
          }
          for (const advisory of plan.gameAdvisories) {
            console.info('Game advisory: ' + advisory.message);
          }
          for (const blocker of plan.blockers) {
            console.error('Blocked: ' + blocker);
          }
          if (result !== undefined) {
            console.info('Updated ' + result.manifests.length + ' manifest(s) and '
              + result.lockfiles.length + ' lockfile(s). Run target checks before release.');
          } else if (plan.updates.length > 0 && plan.blockers.length === 0) {
            console.info('Run again with --apply to update manifests and pnpm lockfiles.');
          }
        }
        if (plan.blockers.length > 0) {
          process.exitCode = 1;
        }
      },
    }),
    'migrate-tools': defineI18n({
      name: 'migrate-tools',
      description: 'Plan or apply the TypeScript tools migration for an existing generated game.',
      resource: commandResource({
        base: {
          en: 'Plan or apply the TypeScript tools migration for an existing generated game.',
          ko: '기존 생성 게임의 TypeScript 도구 이전을 계획하거나 적용합니다.',
        },
        args: {
          game: { en: 'Existing generated game directory.', ko: '기존 생성 게임 디렉터리.' },
          apply: { en: 'Apply the reviewed local migration plan.', ko: '검토한 로컬 이전 계획을 적용합니다.' },
          json: { en: 'Print the complete plan as JSON.', ko: '전체 계획을 JSON으로 출력합니다.' },
        },
      }),
      args: {
        game: { type: 'string', required: false, default: '.', description: 'Game directory.' },
        apply: { type: 'boolean', required: false, description: 'Apply the local plan.' },
        json: { type: 'boolean', required: false, description: 'Print JSON.' },
      },
      run: (ctx) => {
        const plan = planToolingMigration(readOptionalString(ctx.values.game) ?? '.', gameTemplateDir);
        const result = ctx.values.apply === true && plan.blockers.length === 0
          ? applyToolingMigration(plan) : undefined;
        if (ctx.values.json === true) {
          process.stdout.write(JSON.stringify({ plan, result: result ?? null }, null, 2) + '\n');
        } else {
          console.info('TypeScript tooling plan for ' + plan.gameRoot);
          for (const edit of plan.edits) { console.info('  ' + (edit.after === null ? 'Remove ' : 'Write ') + edit.file); }
          for (const note of plan.notes) { console.info('Note: ' + note); }
          for (const blocker of plan.blockers) { console.error('Blocked: ' + blocker); }
          if (result !== undefined) { console.info('Applied ' + result.length + ' file change(s).'); } else if (
            !plan.edits.length && !plan.blockers.length
          ) { console.info('TypeScript tooling is already current.'); } else if (
            !plan.blockers.length
          ) { console.info('Run again with --apply after reviewing the plan.'); }
        }
        if (plan.blockers.length) { process.exitCode = 1; }
      },
    }),
    doctor: defineI18n({
      name: 'doctor',
      description: 'Print CLI, kit, template, and target-wrapper status.',
      resource: commandResource({
        en: 'Print CLI, kit, template, and target-wrapper status.',
        ko: 'CLI, kit, template, target wrapper 상태를 출력합니다.',
      }),
      run: () => {
        console.info(`cli package: ${packageRoot}`);
        console.info(`mpgd-kit: ${detectedKitRoot ?? 'not detected'}`);
        console.info(`cli template: ${existsSync(gameTemplateDir) ? 'ok' : 'missing'}`);
        console.info(`mobile wrapper: ${kitFileStatus('apps/mobile-capacitor/package.json')}`);
        console.info(`ait wrapper: ${kitFileStatus('apps/target-ait/package.json')}`);
        console.info(`devvit wrapper: ${kitFileStatus('apps/target-devvit/package.json')}`);
      },
    }),
  },
  run: () => {
    console.info('Use "mpgd kit doctor", "mpgd kit upgrade --game <directory> [--apply]", or "mpgd kit migrate-tools --game <directory> [--apply]".');
  },
});

interface LocalizedText {
  readonly en: string;
  readonly ko: string;
}

function commandResource(
  description:
    | LocalizedText
    | {
        readonly base: LocalizedText;
        readonly args: Record<string, LocalizedText>;
      },
  args: Record<string, LocalizedText> = {},
) {
  const normalized =
    'base' in description
      ? description
      : {
          base: description,
          args,
        };

  return (locale: Intl.Locale) => {
    const resource: Record<string, string> = {
      description: pickLocalizedText(locale, normalized.base),
    };

    for (const [name, text] of Object.entries(normalized.args)) {
      resource[`arg:${name}`] = pickLocalizedText(locale, text);
    }

    return resource as { description: string } & Record<string, string>;
  };
}

function targetConfigArgs() {
  return {
    'targets-file': {
      type: 'string',
      required: false,
      default: 'mpgd.targets.json',
      description: 'Game target config file.',
    },
    'kit-path': {
      type: 'string',
      required: false,
      description: 'Path to the mpgd-kit checkout used by target wrappers.',
    },
    'resolved-targets-file': {
      type: 'string',
      required: false,
      description: 'Output path for the resolved target config file.',
    },
    'target-config-extensions-file': {
      type: 'string',
      required: false,
      description: 'Optional game-owned target config extensions file.',
    },
  } as const;
}

function matrixArgResources(): Record<string, LocalizedText> {
  return {
    targets: {
      en: 'Comma-separated target list, or all.',
      ko: '쉼표로 구분한 타깃 목록 또는 all.',
    },
    profile: {
      en: 'Build profile passed to target builds.',
      ko: '타깃 빌드에 전달할 빌드 프로필.',
    },
    'targets-file': {
      en: 'Game target config file.',
      ko: '게임 타깃 설정 파일.',
    },
    'kit-path': {
      en: 'Path to the mpgd-kit checkout used by target wrappers.',
      ko: '타깃 wrapper에 사용할 mpgd-kit 체크아웃 경로.',
    },
    'ait-variant': {
      en: 'Variant for the ait target, such as wrapper.',
      ko: 'wrapper 같은 ait 타깃 변형.',
    },
    'ios-variant': {
      en: 'Variant for the ios target, such as sync, simulator, or archive.',
      ko: 'sync, simulator, archive 같은 ios 타깃 변형.',
    },
  };
}

function legalArgs() {
  return {
    'legal-dir': {
      type: 'string',
      required: false,
      default: defaultLegalDir,
      description: `Directory containing ${legalPageFileList} (and optionally ${optionalLegalPageFileList}).`,
    },
    'out-dir': {
      type: 'string',
      required: false,
      default: defaultLegalOutDir,
      description: 'Output directory for the static legal site.',
    },
  } as const;
}

function legalArgResources(): Record<string, LocalizedText> {
  return {
    'legal-dir': {
      en: `Directory containing ${legalPageFileList} (and optionally ${optionalLegalPageFileList}).`,
      ko: `${legalPageFileList} (선택: ${optionalLegalPageFileList}) 이 있는 디렉터리.`,
    },
    'out-dir': {
      en: 'Output directory for the static legal site.',
      ko: '정적 legal 사이트 출력 디렉터리.',
    },
  };
}

function resolveLegalCommandOptions(values: Record<string, unknown>): {
  readonly legalDir: string;
  readonly outDir: string;
} {
  return {
    legalDir: readOptionalString(values['legal-dir']) ?? defaultLegalDir,
    outDir: readOptionalString(values['out-dir']) ?? defaultLegalOutDir,
  };
}

interface BuildLegalSiteResult {
  readonly outDir: string;
  /** The deletion page's path on the site, when its source exists. */
  readonly deleteAccountPath?: string;
}

function buildLegalSite(input: {
  readonly legalDir: string;
  readonly outDir: string;
  readonly check: boolean;
}): BuildLegalSiteResult {
  const legalDir = path.resolve(process.cwd(), input.legalDir);
  const outDir = path.resolve(process.cwd(), input.outDir);
  assertLegalProjectPath('legal-dir', legalDir);
  assertLegalProjectPath('out-dir', outDir);
  const outputs = createLegalSiteOutputs(legalDir, outDir);
  const deleteAccountPath = `/${deleteAccountLegalSlug}/`;
  const deleteAccountBuilt = outputs.some((output) =>
    output.file === legalPageOutputFile(outDir, deleteAccountLegalSlug),
  );
  const deleteAccountResult = deleteAccountBuilt ? { deleteAccountPath } : {};
  if (!deleteAccountBuilt) {
    const linking = outputs
      // Any quoting of the link (or a full URL ending in the path).
      .filter((output) => output.content.includes(deleteAccountPath))
      .map((output) => path.relative(process.cwd(), output.file));
    const source = path.join(
      path.relative(process.cwd(), legalDir) || '.',
      `${deleteAccountLegalSlug}.html`,
    );
    if (linking.length > 0) {
      // The starter's privacy, support, and terms pages link to it: a site
      // without it would publish dead deletion links, so it is required then.
      throw new Error(
        `No ${source}, but these pages link to ${deleteAccountPath}: ${linking.join(', ')}. `
          + 'Google Play needs that page (Play Console > App content > Data safety): copy '
          + 'legal/delete-account.html from a game created with the current kit, or remove the links.',
      );
    }
    console.warn(
      `No ${source}: `
        + 'Google Play needs a web page where players request account deletion without reinstalling '
        + 'the game (Play Console > App content > Data safety). Copy legal/delete-account.html from a '
        + 'game created with the current kit.',
    );
  }
  // app-ads.txt and the optional pages are stale once their source is gone.
  const optionalOutputs = [
    { file: path.join(outDir, 'app-ads.txt'), source: 'app-ads.txt' },
    ...optionalLegalPageSlugs.map((slug) => ({
      file: legalPageOutputFile(outDir, slug),
      source: `${slug}.html`,
    })),
  ];
  const orphans = optionalOutputs.filter(({ file }) => {
    if (outputs.some((output) => output.file === file)) {
      return false;
    }
    const stat = lstatIfExists(file);
    if (stat === undefined) {
      return false;
    }
    assertLegalProjectPath('out-dir', file);
    if (!stat.isFile()) {
      throw new Error(`Legal site output is not a regular file: ${file}`);
    }
    return true;
  });

  warnLegalPlaceholders(outputs);
  if (input.check) {
    assertLegalProjectPath('out-dir', outDir);
    if (orphans.length > 0) {
      throw new Error(
        [
          'Legal site output is stale. Run "mpgd legal build".',
          ...orphans.map(({ file, source }) =>
            `- ${path.relative(process.cwd(), file)} (no ${source} source)`,
          ),
        ].join('\n'),
      );
    }
    const stale = outputs.filter((output) => {
      assertLegalProjectPath('out-dir', output.file);
      if (!existsSync(output.file)) {
        return true;
      }

      return readFileSync(output.file, 'utf8') !== output.content;
    });

    if (stale.length > 0) {
      throw new Error(
        [
          'Legal site output is stale. Run "mpgd legal build".',
          ...stale.map((output) => `- ${path.relative(process.cwd(), output.file)}`),
        ].join('\n'),
      );
    }

    return {
      outDir,
      ...deleteAccountResult,
    };
  }

  publishLegalSiteFiles(outDir, outputs);
  for (const { file } of orphans) {
    // Checked again right before removing: the directory may have changed.
    assertLegalProjectPath('out-dir', file);
    rmSync(file, { force: true });
    if (path.dirname(file) !== outDir) {
      // The page's own directory, once empty.
      try {
        rmdirSync(path.dirname(file));
      } catch (error) {
        // Not empty, or already gone: leave it. Anything else is reported.
        const code = (error as NodeJS.ErrnoException).code;
        if (code !== 'ENOTEMPTY' && code !== 'EEXIST' && code !== 'ENOENT' && code !== 'ENOTDIR') {
          console.warn(
            `Could not remove the empty legal page directory ${
              path.relative(process.cwd(), path.dirname(file))
            }: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
    }
  }

  return {
    outDir,
    ...deleteAccountResult,
  };
}

function createLegalSiteOutputs(
  legalDir: string,
  outDir: string,
): readonly { readonly file: string; readonly content: string }[] {
  assertLegalProjectPath('legal-dir', legalDir);
  assertLegalProjectPath('out-dir', outDir);

  const sourceRoot = toTemplatePath(path.relative(process.cwd(), legalDir) || '.');
  const optionalSlugs = optionalLegalPageSlugs.filter((slug) => {
    const sourceFile = path.join(legalDir, `${slug}.html`);
    if (lstatIfExists(sourceFile) === undefined) {
      return false;
    }
    assertLegalProjectPath('legal-dir', sourceFile);
    return true;
  });
  const slugs: readonly string[] = [...legalPageSlugs, ...optionalSlugs];
  const outputs = slugs.map((slug) => {
    const sourceFile = path.join(legalDir, `${slug}.html`);
    // existsSync and readFileSync follow a page symlink. Check the file
    // itself, not only the legal directory, immediately before reading it.
    assertLegalProjectPath('legal-dir', sourceFile);
    if (!existsSync(sourceFile)) {
      throw new Error(`Missing legal page source: ${sourceFile}`);
    }
    assertLegalProjectPath('legal-dir', sourceFile);

    return {
      file: legalPageOutputFile(outDir, slug),
      content: normalizeLegalHtml(readFileSync(sourceFile, 'utf8'), sourceFile),
    };
  });

  const appAdsTxt = readLegalAppAdsTxt(legalDir);

  return [
    ...outputs,
    ...(appAdsTxt === undefined
      ? []
      : [{ file: path.join(outDir, 'app-ads.txt'), content: appAdsTxt }]),
    {
      file: path.join(outDir, '_headers'),
      content: [
        '/*',
        '  X-Content-Type-Options: nosniff',
        '  Referrer-Policy: strict-origin-when-cross-origin',
        '  Cache-Control: public, max-age=300',
        '',
      ].join('\n'),
    },
    {
      file: path.join(outDir, '_redirects'),
      content: [
        '/ /support/ 302',
        ...slugs.map((slug) => `/${slug} /${slug}/ 301`),
        '',
      ].join('\n'),
    },
    {
      file: path.join(outDir, 'legal-site.json'),
      content: `${JSON.stringify({
        version: 1,
        pages: slugs.map((slug) => ({
          slug,
          path: `/${slug}/`,
          source: `${sourceRoot}/${slug}.html`,
        })),
      }, null, 2)}\n`,
    },
  ];
}

/**
 * `app-ads.txt` for the legal site root: `<legal-dir>/app-ads.txt`, else the
 * AdMob line for `ads.admob.publisherId` in the project's `mpgd.game.json`
 * (the project root is the working directory, as for the legal sources).
 */
function readLegalAppAdsTxt(legalDir: string): string | undefined {
  const ownAppAds = path.join(legalDir, 'app-ads.txt');
  const ownExists = lstatIfExists(ownAppAds) !== undefined;
  if (ownExists) {
    assertLegalProjectPath('legal-dir', ownAppAds);
  }
  const gameConfigFile = path.join(process.cwd(), 'mpgd.game.json');
  let gameConfig: unknown;
  if (lstatIfExists(gameConfigFile) !== undefined) {
    assertLegalProjectPath('mpgd.game.json', gameConfigFile);
    try {
      gameConfig = JSON.parse(readFileSync(gameConfigFile, 'utf8')) as unknown;
    } catch (error) {
      throw new Error(
        `mpgd.game.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  return resolveAppAdsTxt({
    ...(ownExists ? { ownFile: readFileSync(ownAppAds, 'utf8') } : {}),
    ...(gameConfig === undefined ? {} : { gameConfig }),
  });
}

function lstatIfExists(file: string): ReturnType<typeof lstatSync> | undefined {
  try {
    return lstatSync(file);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return undefined;
    }
    throw error;
  }
}

/**
 * The starter's legal pages mark what only the game owner can write with
 * `[REPLACE: ...]`. Building with them is allowed (a new game builds its
 * Pages host at once), but the store listing must not link to them.
 */
function warnLegalPlaceholders(
  outputs: readonly { readonly file: string; readonly content: string }[],
): void {
  const pending = outputs
    .filter((output) => output.content.includes('[REPLACE:'))
    .map((output) => path.relative(process.cwd(), output.file));
  if (pending.length > 0) {
    console.warn(
      `Legal pages still contain [REPLACE: ...] markers; fill them in before linking the site from a store listing: ${
        pending.join(', ')}`,
    );
  }
}

function normalizeLegalHtml(content: string, sourceFile: string): string {
  if (!/^<!doctype html>/iu.test(content) || !/<html[\s>]/iu.test(content)) {
    throw new Error(`${sourceFile} must be a complete HTML document.`);
  }

  return content.endsWith('\n') ? content : `${content}\n`;
}

function readGameCreateTemplate(
  template: string | undefined,
  renderer: string | undefined,
): { readonly template: GameTemplate; readonly renderer?: LiteRendererOption } {
  const resolvedTemplate = template ?? 'phaser';
  if (!(supportedGameTemplates as readonly string[]).includes(resolvedTemplate)) {
    throw new Error(
      `Unsupported --template ${resolvedTemplate}; expected one of: ${supportedGameTemplates.join(', ')}.`,
    );
  }
  if (resolvedTemplate !== 'lite') {
    if (renderer !== undefined) {
      throw new Error('--renderer is only available with --template lite.');
    }
    return { template: resolvedTemplate as GameTemplate };
  }
  const resolvedRenderer = renderer ?? 'canvas';
  if (!(supportedLiteRenderers as readonly string[]).includes(resolvedRenderer)) {
    throw new Error(
      `Unsupported --renderer ${resolvedRenderer}; implemented lite renderers: ${supportedLiteRenderers.join(', ')}. `
        + 'dom and svg are planned LiteRenderer implementations.',
    );
  }
  return { template: 'lite', renderer: resolvedRenderer as LiteRendererOption };
}

/** Apply the lite overlay to base template files: drop Phaser-only files and swap renderers. */
function applyLiteTemplateOverlay(
  baseFiles: readonly TemplateFile[],
  overlayFiles: readonly TemplateFile[],
): readonly TemplateFile[] {
  const overlay = new Map(overlayFiles.map((file) => [file.relativePath, file]));
  const merged = baseFiles.flatMap((file) => {
    if (liteTemplateRemovedFiles.has(file.relativePath)) {
      return [];
    }
    const replacement = overlay.get(file.relativePath);
    overlay.delete(file.relativePath);
    if (replacement !== undefined) {
      return [replacement];
    }
    if (file.relativePath === 'package.json') {
      return [{ ...file, content: liteTemplatePackageJson(file.content) }];
    }
    if (file.relativePath === 'agent/game-manifest.json') {
      return [{ ...file, content: liteTemplateGameManifest(file.content) }];
    }
    if (file.relativePath === 'mpgd.targets.json') {
      return [{ ...file, content: liteTemplateTargets(file.content) }];
    }
    if (file.relativePath === 'mpgd.game.json') {
      return [{ ...file, content: liteTemplateGameConfig(file.content) }];
    }
    return [file];
  });
  return [...merged, ...overlay.values()];
}

/** The lite tap game is orientation-agnostic; the Phaser template's landscape lock does not apply. */
function liteTemplateGameConfig(content: string): string {
  const config = JSON.parse(content) as { native?: Record<string, unknown> };
  config.native = { ...config.native, orientation: 'any' };
  return `${JSON.stringify(config, null, 2)}\n`;
}

function liteTemplateTargets(content: string): string {
  const value = JSON.parse(content) as { targets: Record<string, Record<string, unknown>> };
  const reddit = value.targets.reddit;
  if (reddit !== undefined) {
    reddit.inlineEntry = 'index.html';
    reddit.inlineBudget = {
      maxGzipKb: 40,
      forbidModules: ['phaser', 'matter-js'],
      deferredChunks: ['main.js', 'matter.js', 'assets/main-*.js', 'assets/matter-*.js'],
    };
  }
  return `${JSON.stringify(value, null, 2)}\n`;
}

function liteTemplatePackageJson(content: string): string {
  const value = JSON.parse(content) as {
    description?: string;
    dependencies?: Record<string, string>;
  };
  value.description =
    (value.description ?? '').replace('mpgd Phaser game', 'mpgd lite (Canvas2D) game');
  const dependencies = { ...value.dependencies };
  delete dependencies.phaser;
  delete dependencies['@mpgd/phaser-assets'];
  dependencies['@mpgd/lite-shell'] = '__MPGD_DEPENDENCY_VERSION_LITE_SHELL__';
  value.dependencies =
    Object.fromEntries(Object.entries(dependencies).sort(([a], [b]) => a.localeCompare(b)));
  return `${JSON.stringify(value, null, 2)}\n`;
}

function liteTemplateGameManifest(content: string): string {
  const value = JSON.parse(content) as {
    game?: Record<string, unknown>;
    blocks?: { id: string; owner: string }[];
  };
  if (value.game !== undefined) {
    value.game.engine = 'lite-canvas';
  }
  value.blocks = (value.blocks ?? []).map((block) =>
    block.id === 'assets.manifest.phaser-loader'
      ? { id: 'render.lite-shell.canvas', owner: 'src/lite/tapGame.ts' }
      : block,
  );
  return `${JSON.stringify(value, null, 2)}\n`;
}

function createGameApp(input: {
  readonly template?: GameTemplate;
  readonly renderer?: LiteRendererOption;
  readonly directory: string;
  readonly title?: string;
  readonly packageName?: string;
  readonly dependencyVersion?: string;
  readonly workspace: boolean;
  readonly kitPath?: string;
  readonly dryRun: boolean;
  readonly microsoftStore: boolean;
  readonly providers?: readonly string[];
}): void {
  const appDir = resolveAppDirectory(input.directory);
  const gameName = path.basename(appDir);

  assertValidGameName(gameName);

  const packageName = input.packageName ?? gameName;
  assertValidPackageName(packageName);
  if (input.dependencyVersion !== undefined) {
    assertValidDependencyVersion(input.dependencyVersion);
  }

  if (existsSync(appDir)) {
    throw new Error(`Game directory already exists: ${appDir}`);
  }

  const context = createTemplateContext({
    gameName,
    packageName,
    ...(input.dependencyVersion === undefined ? {} : { dependencyVersion: input.dependencyVersion }),
    appDir,
    workspace: input.workspace,
    ...(input.kitPath === undefined ? {} : { kitPath: input.kitPath }),
    ...(input.title === undefined ? {} : { title: input.title }),
    microsoftStore: input.microsoftStore,
  });
  const baseTemplateFiles = collectTemplateFiles(gameTemplateDir);
  const templateFiles = input.template === 'lite'
    ? applyLiteTemplateOverlay(baseTemplateFiles, collectTemplateFiles(liteTemplateOverlayDir))
    : baseTemplateFiles;
  const selectedTemplateFiles = input.providers?.includes(notificationsProviderId) === true
    ? applyNotificationsStarter(templateFiles, {
        template: input.template === 'lite' ? 'lite' : 'phaser',
        common: collectTemplateFiles(path.join(notificationsTemplateDir, 'common')),
        phaser: collectTemplateFiles(path.join(notificationsTemplateDir, 'phaser')),
        lite: collectTemplateFiles(path.join(notificationsTemplateDir, 'lite')),
      })
    : templateFiles;
  const files = selectedTemplateFiles.flatMap((file) => {
    const prepared = prepareBaseGameTemplateFile({
      relativePath: file.relativePath,
      content: file.content,
    });

    return prepared === undefined
      ? []
      : [
          {
            ...file,
            content: renderTemplate(prepared, context, file.relativePath),
          },
        ];
  });

  if (input.dryRun) {
    console.info(`Would create ${path.relative(process.cwd(), appDir) || appDir}:`);

    const plannedFiles = input.microsoftStore
      ? [...files.map((file) => file.relativePath), ...listMicrosoftStoreInitializerTemplateFiles()]
      : files.map((file) => file.relativePath);

    for (const relativePath of [...new Set(plannedFiles)].sort()) {
      console.info(`- ${path.join(path.relative(process.cwd(), appDir), relativePath)}`);
    }

    return;
  }

  let createdAppDirectory = false;

  try {
    mkdirSync(path.dirname(appDir), { recursive: true });
    mkdirSync(appDir);
    createdAppDirectory = true;

    for (const file of files) {
      const outputFile = path.join(appDir, file.relativePath);
      mkdirSync(path.dirname(outputFile), { recursive: true });
      writeFileSync(outputFile, file.content);
    }

    if (input.microsoftStore) {
      initializeMicrosoftStoreStarter({
        gameRoot: appDir,
        templateRoot: gameTemplateDir,
        defaultKitPath: context.defaultKitPath,
        adapterDependencyVersion: context.microsoftStoreAdapterDependencyVersion,
        dryRun: false,
      });
    }
  } catch (error) {
    if (createdAppDirectory) {
      try {
        rmSync(appDir, { force: true, recursive: true });
      } catch (cleanupError) {
        console.warn(
          `Failed to clean up incomplete game directory ${appDir}: ${formatError(cleanupError)}`,
        );
      }
    }

    throw error;
  }

  console.info(`Created ${appDir}`);
  console.info('Next steps:');
  console.info(`  cd ${appDir}`);
  console.info('  pnpm install -w');
  console.info('  pnpm dev');
  console.info('Target builds require an mpgd-kit checkout:');
  console.info(
    [
      '  mpgd target build-all',
      `--targets-file ${path.join(appDir, 'mpgd.targets.json')}`,
      `--targets ${context.recommendedMatrixTargets}`,
      '--profile staging',
      '--ait-variant wrapper',
      '--kit-path <path-to-mpgd-kit>',
    ].join(' '),
  );
}

function assertValidGameName(name: string): void {
  if (!/^[a-z][a-z0-9-]*$/.test(name)) {
    throw new Error('Game directory basename must use kebab-case, for example: puzzle-one');
  }
}

function resolveAppDirectory(directory: string): string {
  const resolved = path.resolve(process.cwd(), directory);
  const parent = path.dirname(resolved);

  if (!existsSync(parent)) {
    return resolved;
  }

  return path.join(realpathSync(parent), path.basename(resolved));
}

function assertValidPackageName(name: string): void {
  if (!/^(?:@[a-z][a-z0-9-]*\/)?[a-z][a-z0-9-]*$/.test(name)) {
    throw new Error(
      'Package name must be kebab-case, optionally scoped, for example: @scope/puzzle-one',
    );
  }
}

function assertValidDependencyVersion(version: string): void {
  if (!isValidDependencyVersion(version)) {
    throw new Error(
      'Dependency version must be workspace:* or a semver version/range such as ^0.1.0.',
    );
  }
}

function isValidDependencyVersion(version: string): boolean {
  return /^(?:workspace:\*|[~^]?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/.test(version);
}

function createTemplateContext(input: {
  readonly gameName: string;
  readonly packageName: string;
  readonly dependencyVersion?: string;
  readonly appDir: string;
  readonly workspace: boolean;
  readonly kitPath?: string;
  readonly title?: string;
  readonly microsoftStore: boolean;
}) {
  const title =
    input.title === undefined || input.title.length === 0 ? input.gameName : input.title;
  assertValidGameTitle(title);

  const kitPath = input.kitPath ?? detectedKitRoot;

  if (input.workspace && kitPath === undefined) {
    throw new Error(
      'Could not detect an mpgd-kit checkout for --workspace. Pass --kit-path or set MPGD_KIT_PATH.',
    );
  }

  const relativeKitPath = path.relative(input.appDir, kitPath ?? input.appDir);
  if (input.workspace && path.isAbsolute(relativeKitPath)) {
    throw new Error('--workspace requires the game and mpgd-kit to share a filesystem root.');
  }
  const workspaceRoot = toTemplatePath(relativeKitPath || '.');
  const workspacePrefix = workspaceRoot;
  // The normalized relative path's parent hops reach the common source root.
  // Do not inherit the kit's narrower root when the game is a sibling checkout.
  const tsconfigRootDir = input.workspace
    ? workspacePrefix.split('/').filter((segment) => segment === '..').join('/') || '.'
    : '.';
  const mpgdDependencyVersionReplacements = resolveMpgdDependencyVersionReplacements({
    ...(input.dependencyVersion === undefined
      ? {}
      : { overrideVersion: input.dependencyVersion }),
    workspace: input.workspace,
    ...(kitPath === undefined ? {} : { kitPath }),
  });

  return {
    gameName: input.gameName,
    devvitAppName: toDevvitAppName(input.gameName),
    gameTitle: title,
    gameTitleTsLiteral: toJavaScriptStringLiteral(title),
    legalLastUpdated: new Date().toISOString().slice(0, 10),
    packageName: input.packageName,
    defaultDependencyVersion: input.dependencyVersion ?? defaultDependencyVersion,
    mpgdDependencyVersionReplacements,
    microsoftStoreAdapterDependencyVersion: resolveMicrosoftStoreAdapterDependencyVersion(
      requireMpgdDependencyVersion(
        mpgdDependencyVersionReplacements,
        '@mpgd/adapter-browser',
      ),
    ),
    tsconfigExtendsLine: input.workspace
      ? `  "extends": "${workspacePrefix}/tsconfig.base.json",`
      : '',
    tsconfigRootDir,
    tsconfigWorkspaceIncludes: input.workspace
      ? [
          `,\n    "${workspacePrefix}/packages/**/*.ts"`,
          `,\n    "${workspacePrefix}/adapters/**/*.ts"`,
          `,\n    "${workspacePrefix}/native-plugins/*/src/**/*.ts"`,
        ].join('')
      : '',
    tsconfigWorkspaceExcludes: input.workspace
      ? [
          `,\n    "${workspacePrefix}/packages/**/dist/**"`,
          `,\n    "${workspacePrefix}/packages/cli/templates/**"`,
          `,\n    "${workspacePrefix}/adapters/**/dist/**"`,
          `,\n    "${workspacePrefix}/native-plugins/**/dist/**"`,
        ].join('')
      : '',
    workspaceI18nBuildPrefix: input.workspace
      ? `pnpm --dir ${workspacePrefix} i18n:build && `
      : '',
    devvitOutputPluginImport: input.workspace
      ? toJavaScriptStringLiteral(`./${toTemplatePath(path.relative(
          path.join(input.appDir, 'apps/target-devvit'),
          path.resolve(kitPath ?? input.appDir, 'packages/cli/src/devvit-output-collisions'),
        ))}`)
      : "'@mpgd/cli/devvit'",
    defaultKitPath: kitPath === undefined ? defaultMpgdKitPath : workspacePrefix,
    recommendedMatrixTargets: input.microsoftStore
      ? recommendedMatrixTargets
      : recommendedMatrixTargetsWithoutMicrosoftStore,
    pnpmWorkspaceKitPackages: input.workspace
      ? [
          `  - '${workspacePrefix}/packages/*'`,
          `  - '${workspacePrefix}/adapters/*'`,
          `  - '${workspacePrefix}/native-plugins/*'`,
          `  - '${workspacePrefix}/backend/*'`,
        ].join('\n')
      : '',
    pascalName: toPascalCase(input.gameName),
    camelName: toCamelCase(input.gameName),
  };
}

function resolveMpgdDependencyVersionReplacements(input: {
  readonly overrideVersion?: string;
  readonly workspace: boolean;
  readonly kitPath?: string;
}): readonly MpgdDependencyVersionReplacement[] {
  const packageJson = readPackageJsonOrUndefined(packageRoot, { strictParse: true });
  const kitRoot = input.kitPath ?? detectedKitRoot;

  return mpgdTemplateDependencyPackages.map((dependency) => {
    const version =
      input.overrideVersion
      ?? (input.workspace ? 'workspace:*' : undefined)
      ?? resolvePublishedTemplateDependencyVersion(dependency.name, packageJson)
      ?? resolveWorkspaceTemplateDependencyVersion(kitRoot, dependency.packageDir)
      ?? standaloneTemplateDependencyVersionFallbacks[dependency.name]
      ?? defaultDependencyVersion;

    return {
      placeholder: mpgdDependencyVersionPlaceholder(dependency.name),
      version,
    };
  });
}

interface MpgdDependencyVersionReplacement {
  readonly placeholder: string;
  readonly version: string;
}

function resolvePublishedTemplateDependencyVersion(
  packageName: string,
  packageJson: PackageJson | undefined,
): string | undefined {
  if (packageName === '@mpgd/cli') {
    return `^${cliVersion}`;
  }

  const version = packageJson?.dependencies?.[packageName]
    ?? packageJson?.devDependencies?.[packageName];

  return version !== undefined && version !== 'workspace:*' && isValidDependencyVersion(version)
    ? version
    : undefined;
}

function resolveWorkspaceTemplateDependencyVersion(
  kitRoot: string | undefined,
  packageDir: string,
): string | undefined {
  if (kitRoot === undefined) {
    return undefined;
  }

  const version = readPackageVersion(path.join(kitRoot, packageDir));

  return version === '0.0.0' ? undefined : `^${version}`;
}

function mpgdDependencyVersionPlaceholder(packageName: string): string {
  return `__MPGD_DEPENDENCY_VERSION_${
    packageName
      .replace(/^@mpgd\//, '')
      .replaceAll('-', '_')
      .toUpperCase()
  }__`;
}

function requireMpgdDependencyVersion(
  replacements: readonly MpgdDependencyVersionReplacement[],
  packageName: string,
): string {
  const placeholder = mpgdDependencyVersionPlaceholder(packageName);
  const replacement = replacements.find((candidate) => candidate.placeholder === placeholder);

  if (replacement === undefined) {
    throw new Error(`Missing template dependency version for ${packageName}.`);
  }
  return replacement.version;
}

function assertValidGameTitle(title: string): void {
  if (title.trim().length === 0) {
    throw new Error('Game title cannot be empty.');
  }

  // Quotes, backslashes, and `$` are allowed: JSON files and JS string literals
  // escape them. `<` would break the generated HTML title.
  if (/[\u0000-\u001f<>]/u.test(title)) {
    throw new Error('Game title cannot contain control characters or angle brackets.');
  }
}

function collectTemplateFiles(templateDir: string): readonly TemplateFile[] {
  const files: TemplateFile[] = [];
  walkTemplateDir(templateDir, '', files);
  return files;
}

function walkTemplateDir(
  templateDir: string,
  relativeDir: string,
  files: TemplateFile[],
): void {
  const currentDir = path.join(templateDir, relativeDir);

  for (const entry of readdirSync(currentDir, { withFileTypes: true })) {
    const relativePath = path.join(relativeDir, entry.name);

    if (entry.isDirectory()) {
      walkTemplateDir(templateDir, relativePath, files);
      continue;
    }

    files.push({
      relativePath: templateOutputPath(relativePath),
      content: readFileSync(path.join(templateDir, relativePath), 'utf8'),
    });
  }
}

interface TemplateFile {
  readonly relativePath: string;
  readonly content: string;
}

/**
 * String replacements treat `$&`, `$'`, `` $` ``, and `$$` as patterns.
 * A function replacer inserts `value` literally.
 */
function replaceLiteral(content: string, placeholder: string, value: string): string {
  return content.replaceAll(placeholder, () => value);
}

/** Interior of a JSON string, without the surrounding quotes. */
function jsonStringContents(value: string): string {
  return JSON.stringify(value).slice(1, -1);
}

/**
 * Placeholders substituted inside an existing JSON string. Structural
 * fragments (`__TSCONFIG_EXTENDS_LINE__` and the workspace include/exclude
 * lists) stay raw so their quotes remain JSON syntax.
 */
function jsonEscapedPlaceholder(placeholder: string): boolean {
  return placeholder === '__GAME_TITLE__'
    || placeholder === '__GAME_NAME__'
    || placeholder === '__PACKAGE_NAME__'
    || placeholder === '__DEVVIT_APP_NAME__'
    || placeholder === '__DEFAULT_KIT_PATH__'
    || placeholder === '__WORKSPACE_I18N_BUILD_PREFIX__'
    || placeholder === '__TSCONFIG_ROOT_DIR__'
    || placeholder === '__LEGAL_LAST_UPDATED__'
    || placeholder === '__MPGD_DEPENDENCY_VERSION__'
    || placeholder.startsWith('__MPGD_DEPENDENCY_VERSION_');
}

/** Interior of a single-quoted JS string. Backslash first, then quote. */
function singleQuotedContents(value: string): string {
  return value.replaceAll('\\', () => '\\\\').replaceAll("'", () => "\\'");
}

function renderTemplate(
  content: string,
  context: ReturnType<typeof createTemplateContext>,
  relativePath: string,
): string {
  // `.webmanifest` is JSON. Hosted PWA deploy and Microsoft Store submission parse it.
  const jsonFile = relativePath.endsWith('.json') || relativePath.endsWith('.webmanifest');
  const typescriptFile = relativePath.endsWith('.ts');
  const insert = (placeholder: string, value: string): string => {
    if (jsonFile && jsonEscapedPlaceholder(placeholder)) {
      return jsonStringContents(value);
    }
    // Template titles sit in single quotes (`title: '__GAME_TITLE__'`).
    if (typescriptFile && placeholder === '__GAME_TITLE__') {
      return singleQuotedContents(value);
    }
    return value;
  };
  const pairs: ReadonlyArray<readonly [string, string]> = [
    [`from '@mpgd/cli/devvit'`, `from ${context.devvitOutputPluginImport}`],
    ['__GAME_NAME__', context.gameName],
    ['__DEVVIT_APP_NAME__', context.devvitAppName],
    // Longer than `__GAME_TITLE__`, so a title is not written into the literal name.
    ['__GAME_TITLE_TS_LITERAL__', context.gameTitleTsLiteral],
    ['__GAME_TITLE__', context.gameTitle],
    ['__LEGAL_LAST_UPDATED__', context.legalLastUpdated],
    ['__PACKAGE_NAME__', context.packageName],
    ['__MPGD_DEPENDENCY_VERSION__', context.defaultDependencyVersion],
    ['__TSCONFIG_EXTENDS_LINE__', context.tsconfigExtendsLine],
    ['__TSCONFIG_ROOT_DIR__', context.tsconfigRootDir],
    ['__TSCONFIG_WORKSPACE_INCLUDES__', context.tsconfigWorkspaceIncludes],
    ['__TSCONFIG_WORKSPACE_EXCLUDES__', context.tsconfigWorkspaceExcludes],
    ['__WORKSPACE_I18N_BUILD_PREFIX__', context.workspaceI18nBuildPrefix],
    ['__DEFAULT_KIT_PATH__', context.defaultKitPath],
    ['__RECOMMENDED_MATRIX_TARGETS__', context.recommendedMatrixTargets],
    ['__PNPM_WORKSPACE_KIT_PACKAGES__', context.pnpmWorkspaceKitPackages],
    ['__PASCAL_NAME__', context.pascalName],
    ['__CAMEL_NAME__', context.camelName],
  ];
  let rendered = content;
  for (const [placeholder, value] of pairs) {
    rendered = replaceLiteral(rendered, placeholder, insert(placeholder, value));
  }

  for (const replacement of context.mpgdDependencyVersionReplacements) {
    rendered = replaceLiteral(
      rendered,
      replacement.placeholder,
      insert(replacement.placeholder, replacement.version),
    );
  }

  return rendered;
}

function templateOutputPath(relativePath: string): string {
  const normalized = relativePath.replace(/\\/gu, '/');
  return path.posix.basename(normalized) === 'gitignore'
    ? path.posix.join(path.posix.dirname(normalized), '.gitignore')
    : normalized;
}

function toPascalCase(value: string): string {
  return value
    .split('-')
    .filter((part) => part.length > 0)
    .map((part) => `${part[0]?.toUpperCase() ?? ''}${part.slice(1)}`)
    .join('');
}

function toCamelCase(value: string): string {
  const pascal = toPascalCase(value);
  return `${pascal[0]?.toLowerCase() ?? ''}${pascal.slice(1)}`;
}

function toDevvitAppName(gameName: string): string {
  let appName = gameName
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');

  if (appName.length < 3) {
    appName = `${appName}-game`;
  }

  if (appName.length > 16) {
    appName = appName.slice(0, 16).replace(/-+$/g, '');
  }

  return appName.length >= 3 ? appName : 'mpgd-game';
}

function toJavaScriptStringLiteral(value: string): string {
  return JSON.stringify(value);
}

function toTemplatePath(value: string): string {
  return value.split(path.sep).join('/');
}

interface TargetCommandEnvInput {
  readonly 'targets-file'?: unknown;
  readonly 'kit-path'?: unknown;
  readonly 'resolved-targets-file'?: unknown;
  readonly 'target-config-extensions-file'?: unknown;
}

interface PackageJson {
  readonly name?: string;
  readonly version?: string;
  readonly scripts?: Record<string, string>;
  readonly dependencies?: Record<string, string>;
  readonly devDependencies?: Record<string, string>;
}

function createTargetCommandEnv(
  values: TargetCommandEnvInput,
  options: {
    readonly nativeBuildTarget?: string;
    readonly requireSourceRevision?: boolean;
  } = {},
): NodeJS.ProcessEnv {
  const targetsFile = path.resolve(
    readOptionalString(values['targets-file']) ?? 'mpgd.targets.json',
  );
  const gameRoot = path.dirname(targetsFile);
  const standaloneNative = resolveStandaloneNativeBuild(
    targetsFile,
    options.nativeBuildTarget,
    values,
  );
  const kitPath = standaloneNative === undefined ? resolveKitPathForTarget(values) : gameRoot;
  const resolvedTargetsFile = readOptionalString(values['resolved-targets-file']);
  const targetConfigExtensionsFile = resolveTargetConfigExtensionsFile(
    gameRoot,
    readOptionalString(values['target-config-extensions-file']),
  );
  const preparedTargetsFile = preparePlatformTargetsFile({
    targetsFile,
    kitPath,
    ...(resolvedTargetsFile === undefined
      ? {}
      : { outputFile: path.resolve(resolvedTargetsFile) }),
  });

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    // Release provenance is recorded only by build commands. Smoke, doctor,
    // icons, and submission preflight must still run on an exported game tree.
    ...createGameOwnedReleaseEnv(gameRoot, process.env, {
      requireSourceRevision: options.requireSourceRevision === true,
    }),
    MPGD_PLATFORM_TARGETS_FILE: preparedTargetsFile,
    ...(targetConfigExtensionsFile === undefined
      ? {}
      : { [targetConfigExtensionsFileEnv]: targetConfigExtensionsFile }),
  };
  if (standaloneNative === undefined) {
    env.MPGD_KIT_PATH = kitPath;
    delete env.MPGD_NATIVE_PACKAGED_BUILD;
    delete env.MPGD_PACKAGED_KIT_GIT_SHA;
  } else {
    delete env.MPGD_KIT_PATH;
    env.MPGD_NATIVE_PACKAGED_BUILD = '1';
    env.MPGD_PACKAGED_KIT_GIT_SHA = standaloneNative.kitGitSha;
    env.MPGD_SKIP_BUILD_TARGET_PREFLIGHT = '1';
    env[targetConfigMatrixFileEnv] = standaloneNative.targetMatrixFile;
  }
  return env;
}

function resolveStandaloneNativeBuild(
  targetsFile: string,
  requestedTarget: string | undefined,
  values: TargetCommandEnvInput,
): { readonly kitGitSha: string; readonly targetMatrixFile: string } | undefined {
  if ((requestedTarget !== 'android' && requestedTarget !== 'ios')
    || readOptionalString(values['kit-path']) !== undefined
    || readOptionalString(process.env.MPGD_KIT_PATH) !== undefined) {
    return undefined;
  }
  const raw = readJsonForCli(targetsFile);
  assertJsonObject(raw, `targets file ${targetsFile}`);
  assertJsonObject(raw.targets, `targets in ${targetsFile}`);
  const selected = raw.targets[requestedTarget];
  const expectedKind = requestedTarget === 'android' ? 'capacitor-android' : 'capacitor-ios';
  if (typeof selected !== 'object' || selected === null || Array.isArray(selected)
    || (selected as { readonly kind?: unknown }).kind !== expectedKind) {
    return undefined;
  }
  if (JSON.stringify(selected).includes('${MPGD_KIT_PATH}')) {
    if (detectedKitRoot !== undefined) {
      return undefined;
    }
    throw new Error(
      `Native target ${requestedTarget} still references the Kit checkout. Run mpgd target init capacitor to create a game-owned shell.`,
    );
  }
  const gameRoot = path.dirname(targetsFile);
  const gameRootReal = realpathSync(gameRoot);
  for (const field of ['shellApp', 'webDir'] as const) {
    const configuredPath = (selected as Record<string, unknown>)[field];
    if (typeof configuredPath !== 'string') {
      return undefined;
    }
    const candidate = path.resolve(
      gameRoot,
      configuredPath
        .replaceAll('${MPGD_GAME_ROOT}', () => gameRoot)
        .replaceAll('${MPGD_GAME_APP_ROOT}', () => gameRoot),
    );
    let existingAncestor = candidate;
    while (!existsSync(existingAncestor)) {
      const parent = path.dirname(existingAncestor);
      if (parent === existingAncestor) {
        throw new Error(
          `Cannot resolve native target ${requestedTarget} ${field}: ${configuredPath}`,
        );
      }
      existingAncestor = parent;
    }
    const canonicalCandidate = path.resolve(
      realpathSync(existingAncestor),
      path.relative(existingAncestor, candidate),
    );
    const relativeToGame = path.relative(gameRootReal, canonicalCandidate);
    if (relativeToGame === '' || relativeToGame === '..'
      || relativeToGame.startsWith(`..${path.sep}`)
      || path.isAbsolute(relativeToGame)) {
      if (detectedKitRoot !== undefined) {
        return undefined;
      }
      throw new Error(
        `Native target ${requestedTarget} ${field} must stay inside its game project. Run mpgd target init capacitor to create a game-owned shell.`,
      );
    }
  }
  const script = path.join(packageRoot, 'dist/native-build-target.js');
  const infoFile = path.join(packageRoot, 'dist/native-build-info.json');
  if (!existsSync(script) || !existsSync(infoFile)) {
    if (detectedKitRoot !== undefined) {
      return undefined;
    }
    throw new Error('The installed @mpgd/cli package is missing its native builder artifacts.');
  }
  const info = readJsonForCli(infoFile);
  assertJsonObject(info, 'native builder package metadata');
  if (info.packageVersion !== cliVersion
    || typeof info.kitGitSha !== 'string'
    || !/^[0-9a-f]{40}$/u.test(info.kitGitSha)
    || typeof info.kitDirty !== 'boolean') {
    throw new Error('The installed native builder metadata does not match @mpgd/cli.');
  }
  if (info.kitDirty) {
    throw new Error(
      'The installed native builder was packaged from a dirty Kit worktree and cannot provide reliable kitGitSha provenance.',
    );
  }
  return {
    kitGitSha: info.kitGitSha,
    targetMatrixFile: fileURLToPath(import.meta.resolve('@mpgd/target-config/targets.json')),
  };
}

function resolveTargetConfigExtensionsFile(
  gameRoot: string,
  configuredFile: string | undefined,
): string | undefined {
  const inheritedFile = readConfiguredPath(process.env[targetConfigExtensionsFileEnv]);
  const candidate = configuredFile ?? inheritedFile;

  if (candidate !== undefined) {
    return path.resolve(gameRoot, candidate);
  }

  const gameOwnedFile = path.join(gameRoot, 'mpgd.target-config.json');

  return existsSync(gameOwnedFile) ? gameOwnedFile : undefined;
}

function createGameOwnedReleaseEnv(
  gameRoot: string,
  baseEnv: NodeJS.ProcessEnv,
  options: { readonly requireSourceRevision: boolean },
): NodeJS.ProcessEnv {
  const monetizationFiles = resolveGameOwnedMonetizationFiles(gameRoot, baseEnv);
  const sourceGitSha = resolveCommandSourceGitSha(gameRoot, baseEnv, options.requireSourceRevision);
  const appVersion = readOptionalString(baseEnv.APP_VERSION)
    ?? readGamePackageVersion(gameRoot);

  const notificationTopicsFile = readConfiguredPath(baseEnv.MPGD_NOTIFICATION_TOPICS_FILE);

  return {
    ...monetizationFiles,
    // The Apps in Toss wrapper builds in its own directory; a relative path
    // names a file of the game, as `pnpm validate:notifications` reads it.
    ...(notificationTopicsFile === undefined
      ? {}
      : { MPGD_NOTIFICATION_TOPICS_FILE: path.resolve(gameRoot, notificationTopicsFile) }),
    ...(sourceGitSha === undefined ? {} : { MPGD_SOURCE_GIT_SHA: sourceGitSha }),
    ...(appVersion === undefined ? {} : { APP_VERSION: appVersion }),
  };
}

function resolveGameOwnedMonetizationFiles(
  gameRoot: string,
  baseEnv: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  const configuredCatalog = readConfiguredPath(baseEnv.MPGD_PRODUCT_CATALOG_FILE);
  const configuredPlacements = readConfiguredPath(baseEnv.MPGD_AD_PLACEMENTS_FILE);

  if ((configuredCatalog === undefined) !== (configuredPlacements === undefined)) {
    throw new Error(
      'MPGD_PRODUCT_CATALOG_FILE and MPGD_AD_PLACEMENTS_FILE must be configured together.',
    );
  }

  if (configuredCatalog !== undefined && configuredPlacements !== undefined) {
    return {
      MPGD_PRODUCT_CATALOG_FILE: path.resolve(gameRoot, configuredCatalog),
      MPGD_AD_PLACEMENTS_FILE: path.resolve(gameRoot, configuredPlacements),
    };
  }

  const catalogFile = path.join(gameRoot, 'mpgd.catalog.json');
  const placementsFile = path.join(gameRoot, 'mpgd.ad-placements.json');
  const hasCatalog = existsSync(catalogFile);
  const hasPlacements = existsSync(placementsFile);

  if (hasCatalog !== hasPlacements) {
    throw new Error(
      `Game target builds must provide both mpgd.catalog.json and mpgd.ad-placements.json: ${gameRoot}`,
    );
  }

  if (!hasCatalog) {
    return {};
  }

  return {
    MPGD_PRODUCT_CATALOG_FILE: catalogFile,
    MPGD_AD_PLACEMENTS_FILE: placementsFile,
  };
}

function readConfiguredPath(value: string | undefined): string | undefined {
  const normalized = value?.trim();
  return normalized === undefined || normalized.length === 0 ? undefined : normalized;
}

function resolveCommandSourceGitSha(
  gameRoot: string,
  baseEnv: NodeJS.ProcessEnv,
  requireSourceRevision: boolean,
): string | undefined {
  const configuredSourceGitSha = readOptionalString(baseEnv.MPGD_SOURCE_GIT_SHA);

  if (requireSourceRevision) {
    return configuredSourceGitSha === undefined
      ? readSourceGitSha(gameRoot)
      : requireSourceGitSha(configuredSourceGitSha);
  }

  if (configuredSourceGitSha !== undefined) {
    return isSourceGitSha(configuredSourceGitSha) ? configuredSourceGitSha : undefined;
  }

  const detectedSourceGitSha = readGitHead(gameRoot);

  return detectedSourceGitSha !== undefined && isSourceGitSha(detectedSourceGitSha)
    ? detectedSourceGitSha
    : undefined;
}

function readSourceGitSha(gameRoot: string): string {
  const head = readGitHead(gameRoot);

  if (head === undefined) {
    throw new Error(
      `Failed to resolve the game source Git revision for ${gameRoot}. `
      + 'Set MPGD_SOURCE_GIT_SHA to its lowercase 40-character commit SHA.',
    );
  }

  return requireSourceGitSha(head);
}

function readGitHead(gameRoot: string): string | undefined {
  const result = spawnSync('git', ['-C', gameRoot, 'rev-parse', 'HEAD'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });

  if (result.error !== undefined || result.status !== 0) {
    return undefined;
  }

  const head = result.stdout.trim();

  return head.length === 0 ? undefined : head;
}

function requireSourceGitSha(value: string): string {
  if (!isSourceGitSha(value)) {
    throw new Error('MPGD_SOURCE_GIT_SHA must be a lowercase 40-character game source SHA.');
  }

  return value;
}

function isSourceGitSha(value: string): boolean {
  return /^[0-9a-f]{40}$/u.test(value);
}

function readGamePackageVersion(gameRoot: string): string | undefined {
  const packageFile = path.join(gameRoot, 'package.json');

  if (!existsSync(packageFile)) {
    return undefined;
  }

  const packageJson = readJsonForCli(packageFile);

  if (typeof packageJson !== 'object' || packageJson === null || Array.isArray(packageJson)) {
    return undefined;
  }

  return readOptionalString((packageJson as { readonly version?: unknown }).version);
}

function preparePlatformTargetsFile(input: {
  readonly targetsFile: string;
  readonly kitPath: string;
  readonly outputFile?: string;
}): string {
  const parsed = readJsonForCli(input.targetsFile);
  const gameRoot = path.dirname(input.targetsFile);
  const outputFile =
    input.outputFile ?? path.join(gameRoot, '.mpgd.targets.generated.json');
  const outputDir = path.dirname(outputFile);

  if (path.resolve(outputDir) !== path.resolve(gameRoot)) {
    throw new Error(
      '--resolved-targets-file must stay beside the source targets file so relative target paths keep their meaning.',
    );
  }

  const rendered = replaceTargetTokens(parsed, {
    gameRoot,
    kitPath: input.kitPath,
  });

  writeFileSync(outputFile, `${JSON.stringify(rendered, null, 2)}\n`);

  return outputFile;
}

function readJsonForCli(file: string, label = 'targets file'): unknown {
  let raw: string;

  try {
    raw = readFileSync(file, 'utf8');
  } catch (error) {
    throw new Error(`Failed to read ${label} ${file}: ${formatError(error)}`);
  }

  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new Error(`Failed to parse ${label} ${file}: ${formatError(error)}`);
  }
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function replaceTargetTokens(
  value: unknown,
  context: {
    readonly gameRoot: string;
    readonly kitPath: string;
  },
): unknown {
  if (typeof value === 'string') {
    return replaceLiteral(
      replaceLiteral(
        replaceLiteral(value, '${MPGD_KIT_PATH}', context.kitPath),
        '${MPGD_GAME_ROOT}',
        context.gameRoot,
      ),
      '${MPGD_GAME_APP_ROOT}',
      context.gameRoot,
    );
  }

  if (Array.isArray(value)) {
    return value.map((entry) => replaceTargetTokens(entry, context));
  }

  if (typeof value === 'object' && value !== null) {
    const output = Object.create(null) as Record<string, unknown>;

    for (const [key, entry] of Object.entries(value)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
        continue;
      }

      output[key] = replaceTargetTokens(entry, context);
    }

    return output;
  }

  return value;
}

function runTargetCommand(input: {
  readonly action: 'build' | 'smoke';
  readonly target: string;
  readonly env: NodeJS.ProcessEnv;
  readonly profile?: string;
  readonly variant?: string;
}): void {
  const target = normalizeBuildTarget(input.target, input.env);
  const env = withTargetVariantEnv(target, input.variant, input.env);
  const profile = input.profile ?? 'production';

  if (input.action === 'build' && env.MPGD_NATIVE_PACKAGED_BUILD === '1') {
    if (target !== 'android' && target !== 'ios') {
      throw new Error(`Packaged native builder cannot build target ${target}.`);
    }
    console.info(`[mpgd] build ${target} from installed CLI`);
    runPackagedNativeBuild(target, profile, env);
    return;
  }

  const args = input.action === 'build'
    ? ['build:target', target, profile]
    : ['smoke:target', target];

  console.info(`[mpgd] ${input.action} ${target}`);
  runPnpm(args, env);
}

function runPackagedNativeBuild(
  target: 'android' | 'ios',
  profile: string,
  env: NodeJS.ProcessEnv,
): void {
  const targetsFile = env.MPGD_PLATFORM_TARGETS_FILE;
  if (targetsFile === undefined) {
    throw new Error('Packaged native build is missing its target config file.');
  }
  const script = path.join(packageRoot, 'dist/native-build-target.js');
  const result = spawnSync(process.execPath, [script, target, profile], {
    cwd: path.dirname(targetsFile),
    env,
    stdio: 'inherit',
  });
  if (result.error !== undefined) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`Packaged ${target} build failed with exit code ${result.status}.`);
  }
}

function runTargetMatrix(input: {
  readonly action: 'build' | 'smoke';
  readonly targets: readonly string[];
  readonly env: NodeJS.ProcessEnv;
  readonly profile?: string;
  readonly aitVariant?: string;
  readonly iosVariant?: string;
}): void {
  for (const target of input.targets) {
    const variant = variantForTarget(target, input);

    runTargetCommand({
      action: input.action,
      target,
      env: input.env,
      ...(input.profile === undefined ? {} : { profile: input.profile }),
      ...(variant === undefined ? {} : { variant }),
    });
  }
}

function variantForTarget(
  target: string,
  input: Pick<Parameters<typeof runTargetMatrix>[0], 'aitVariant' | 'iosVariant'>,
): string | undefined {
  if (target === 'ait') {
    return input.aitVariant;
  }

  if (target === 'ios') {
    return input.iosVariant;
  }

  return undefined;
}

function withTargetVariantEnv(
  target: string,
  variant: string | undefined,
  env: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  if (target === 'ait' && variant === 'wrapper') {
    return {
      ...env,
      MPGD_AIT_PACKAGE_MODE: 'skip',
    };
  }

  if (target === 'ios' && variant === 'archive') {
    return {
      ...env,
      MPGD_RUN_IOS_ARCHIVE: '1',
    };
  }

  if (target === 'ios' && variant === 'simulator') {
    return {
      ...env,
      MPGD_RUN_IOS_SIMULATOR_BUILD: '1',
    };
  }

  return env;
}

function parseTargetList(value: string | undefined, env: NodeJS.ProcessEnv): readonly string[] {
  const raw = (value ?? 'default').trim();

  if (raw === 'all') {
    return configuredTargetsForOrder(env, allMatrixTargetOrder, 'all');
  }

  if (raw === 'default') {
    return configuredTargetsForOrder(env, recommendedMatrixTargetOrder, 'default');
  }

  const targets = raw
    .split(',')
    .map((target) => target.trim())
    .filter((target) => target.length > 0)
    .map((target) => normalizeBuildTarget(target, env));

  if (targets.length === 0) {
    throw new Error('Target list cannot be empty.');
  }

  return [...new Set(targets)];
}

function configuredTargetsForOrder(
  env: NodeJS.ProcessEnv,
  order: readonly string[],
  label: string,
): readonly string[] {
  const configuredTargets = readConfiguredBuildTargets(env);
  const targets = order.filter((target) => configuredTargets.has(target));

  if (label === 'all') {
    for (const target of configuredTargets) {
      if (!targets.includes(target)) {
        targets.push(target);
      }
    }
  }

  if (targets.length === 0) {
    throw new Error(`No ${label} targets are configured in ${readConfiguredTargetsFile(env)}.`);
  }

  return targets;
}

function readConfiguredBuildTargets(env: NodeJS.ProcessEnv): ReadonlySet<string> {
  const file = readConfiguredTargetsFile(env);
  const parsed = readJsonForCli(file);

  assertJsonObject(parsed, `targets file ${file}`);
  assertJsonObject(parsed.targets, `targets in ${file}`);

  return new Set(normalizeConfiguredBuildTargets(parsed.targets));
}

function readConfiguredTargetsFile(env: NodeJS.ProcessEnv): string {
  const file = env.MPGD_PLATFORM_TARGETS_FILE;

  if (file === undefined || file.length === 0) {
    throw new Error('Missing MPGD_PLATFORM_TARGETS_FILE.');
  }

  return file;
}

function resolveMicrosoftStoreArtifactRoot(targetsFile: string): string {
  const parsed = readJsonForCli(targetsFile);

  assertJsonObject(parsed, `targets file ${targetsFile}`);
  assertJsonObject(parsed.targets, `targets in ${targetsFile}`);

  const target = parsed.targets['microsoft-store'];
  assertJsonObject(target, `microsoft-store target in ${targetsFile}`);

  if (target.kind !== 'web') {
    throw new Error(`Microsoft Store target in ${targetsFile} must use kind web.`);
  }

  const output = readOptionalString(target.output);

  if (output === undefined) {
    throw new Error(`Microsoft Store target in ${targetsFile} must declare output.`);
  }

  return resolveGameRelativePath(path.dirname(targetsFile), output);
}

function resolveGameRelativePath(gameRoot: string, candidate: string): string {
  return path.resolve(gameRoot, candidate);
}

function assertGameOwnedOutputDirectory(gameRoot: string, outputDir: string): void {
  const canonicalGameRoot = realpathSync(gameRoot);
  const canonicalOutputDir = resolvePotentiallyMissingPath(outputDir);
  const relative = path.relative(canonicalGameRoot, canonicalOutputDir);

  if (
    relative.length === 0
    || relative === '..'
    || relative.startsWith(`..${path.sep}`)
    || path.isAbsolute(relative)
  ) {
    throw new Error(
      `Microsoft Store submission output directory must stay inside the game root: ${canonicalOutputDir} is not inside ${canonicalGameRoot}.`,
    );
  }
}

function resolvePotentiallyMissingPath(input: string): string {
  const resolved = path.resolve(input);
  let existingAncestor = resolved;

  while (!existsSync(existingAncestor)) {
    const parent = path.dirname(existingAncestor);

    if (parent === existingAncestor) {
      throw new Error(`Could not find an existing ancestor for output path: ${resolved}`);
    }

    existingAncestor = parent;
  }

  return path.resolve(realpathSync(existingAncestor), path.relative(existingAncestor, resolved));
}

function normalizeConfiguredBuildTarget(target: string): string | undefined {
  try {
    return normalizeConfiguredTargetName(target);
  } catch {
    return undefined;
  }
}

function normalizeBuildTarget(target: string, env: NodeJS.ProcessEnv = process.env): string {
  return normalizeConfiguredTargetName(target, readConfiguredTargetMap(env));
}

function readConfiguredTargetMap(env: NodeJS.ProcessEnv): ConfiguredBuildTargets {
  const file = env.MPGD_PLATFORM_TARGETS_FILE;

  if (file === undefined || file.length === 0 || !existsSync(file)) {
    return {};
  }

  const parsed = readJsonForCli(file);

  assertJsonObject(parsed, `targets file ${file}`);
  assertJsonObject(parsed.targets, `targets in ${file}`);

  return parsed.targets;
}

/**
 * Lists every configured target for the kit icon runner. The runner also reads
 * an empty list as every target, but only if that empty argument survives pnpm
 * and the script shell. Kits from before the `--` fix accept this list too.
 */
function listConfiguredIconTargets(
  env: NodeJS.ProcessEnv,
  targetsFile: string,
  action: string,
): string {
  const targets = Object.keys(readConfiguredTargetMap(env));

  if (targets.length === 0) {
    throw new Error(
      `No targets are configured in ${targetsFile}; there are no icons to ${action}.`,
    );
  }

  return targets.join(',');
}

function assertJsonObject(input: unknown, label: string): asserts input is Record<string, unknown> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new Error(`${label} must be an object.`);
  }
}

function runPnpm(args: readonly string[], commandEnv: NodeJS.ProcessEnv): void {
  const kitPath = commandEnv.MPGD_KIT_PATH;

  if (kitPath === undefined || kitPath.length === 0) {
    throw new Error('Missing MPGD_KIT_PATH. Pass --kit-path or set MPGD_KIT_PATH.');
  }

  const launch = resolveNativeCommandLaunch({ command: 'pnpm', args, environment: commandEnv });
  const result = spawnSync(launch.command, [...launch.args], {
    cwd: kitPath,
    env: commandEnv,
    stdio: 'inherit',
  });

  if (result.error !== undefined) {
    throw result.error;
  }

  if (result.status !== 0) {
    throw new Error(`pnpm ${args.join(' ')} failed with exit code ${result.status}.`);
  }
}

function readRequiredPositional(
  positionals: readonly string[],
  index: number,
  label: string,
): string {
  const value = positionals[index];

  if (value === undefined || value.length === 0) {
    throw new Error(`Missing ${label}.`);
  }

  return value;
}

function readLocalPositionals(
  positionals: readonly string[],
  commandPath: readonly string[],
): readonly string[] {
  const commandPathMatches = commandPath.every((segment, index) => positionals[index] === segment);

  if (!commandPathMatches) {
    return positionals;
  }

  return positionals.slice(commandPath.length);
}

/** Reject existing evidence destinations that are links into verified trees. */
function assertReportFilesSafeToWrite(reportDir: string): void {
  for (const name of ['hosted-pwa-verification.json', 'hosted-pwa-verification.md']) {
    const destination = path.join(reportDir, name);
    let stat: ReturnType<typeof lstatSync> | undefined;

    try {
      stat = lstatSync(destination);
    } catch {
      continue;
    }

    if (stat.isSymbolicLink()) {
      throw new Error(
        `The report destination ${destination} is a symbolic link; refusing to follow `
          + 'it because the report write must stay outside the verified trees.',
      );
    }

    if (!stat.isFile()) {
      throw new Error(
        `The report destination ${destination} is not a regular file; refusing to `
          + 'write evidence through sockets, FIFOs, devices, or directories.',
      );
    }

    if (stat.nlink > 1) {
      throw new Error(
        `The report destination ${destination} has ${String(stat.nlink)} hard links; `
          + 'refusing to write through a shared inode into the verified trees.',
      );
    }
  }
}

function assertReportDirectoryOutsideVerifiedTrees(
  reportDir: string,
  sourceArtifactRoot: string,
  deploymentRoot: string,
): void {
  const canonicalReportDir = realpathThroughExistingAncestor(reportDir);

  for (const [label, root] of [
    ['source artifact', sourceArtifactRoot],
    ['deployment', deploymentRoot],
  ] as const) {
    const resolvedRoot = realpathThroughExistingAncestor(root);
    const distance = path.relative(resolvedRoot, canonicalReportDir);

    if (distance === '' || (!distance.startsWith('..') && !path.isAbsolute(distance))) {
      throw new Error(
        `The --report-dir must stay outside the verified ${label} directory; `
          + `${reportDir} is inside ${resolvedRoot}, and writing evidence there would `
          + 'mutate a read-only verification input.',
      );
    }
  }
}

/** Canonicalize a possibly missing path through its nearest existing ancestor. */
function realpathThroughExistingAncestor(candidate: string): string {
  let absolute = path.resolve(candidate);

  while (true) {
    try {
      return realpathSync(absolute);
    } catch {
      const parent = path.dirname(absolute);

      if (parent === absolute) {
        return absolute;
      }

      absolute = parent;
    }
  }
}

/** Markdown-escape a verification value, normalizing CR line endings first. */
function escapeVerificationMarkdown(value: string): string {
  return escapeEvidenceMarkdownInline(value.replaceAll('\r\n', ' ').replaceAll('\r', ' '));
}

function renderHostedPwaVerificationMarkdown(
  verification: HostedPwaDeploymentVerification,
): string {
  return [
    '# Hosted PWA Deployment Verification',
    '',
    `- Host: ${escapeVerificationMarkdown(verification.host)} (${escapeVerificationMarkdown(verification.profile)} profile)`,
    `- Source artifact: ${escapeVerificationMarkdown(verification.sourceArtifactRoot)}`,
    `- Deployment: ${escapeVerificationMarkdown(verification.deploymentRoot)}`,
    '- Release: '
      + `${escapeVerificationMarkdown(verification.appVersion)} (build `
      + `${escapeVerificationMarkdown(verification.buildId)}, revision `
      + `${escapeVerificationMarkdown(verification.revision)})`,
    `- Verified game files: ${verification.verifiedGameFileCount}`,
    `- Recognized host files: ${verification.hostFileCount}`,
    `- Worker routes (include): ${escapeVerificationMarkdown(verification.workerRoutes.include.join(', '))}`,
    '',
    '## Verified',
    '',
    '- Every source artifact file is present in the deployment with an identical sha256 digest.',
    '- The source artifact release evidence revision recomputes from its own files.',
    '- All local index.html references resolve inside the deployment.',
    '- The `_routes.json` worker routing matches the reviewed profile exactly.',
    '- Cache-Control policies are explicit for every asset URL: immutable',
    '  (content-hashed pipelines) or revalidation (stable names) both satisfy',
    '  the contract; missing or conflicting policies fail. The service worker',
    '  and stable-name icons use no-store; the index, manifest, release',
    '  evidence, and legal pages use revalidation.',
    '- No redirect moves the PWA entry point or PWA-critical files.',
    '',
    '## Not verified',
    '',
    '- The Pages worker runtime behavior; exercise it with the host preview',
    '  (for example `wrangler pages dev`) before deploying.',
    '- CDN or account-level cache settings outside the deployment directory.',
    '',
  ].join('\n');
}

/** Google Play release flags; undefined when none is given (the original internal path). */
async function readPlayReleaseOptions(
  values: Record<string, unknown>,
  android: boolean,
): Promise<PlayReleaseRequest | undefined> {
  const track = readOptionalString(values.track);
  const status = readOptionalString(values.status);
  const userFraction = readOptionalString(values['user-fraction']);
  const releaseNotesFile = readOptionalString(values['release-notes']);
  const mappingFile = readOptionalString(values['mapping-file']);
  if (track === undefined && status === undefined && userFraction === undefined
    && releaseNotesFile === undefined && mappingFile === undefined) {
    return undefined;
  }
  if (!android) {
    throw new Error('--track, --status, --user-fraction, --release-notes and --mapping-file '
      + 'apply only to an Android (Google Play) target.');
  }
  return createPlayReleaseRequest({ track, status, userFraction, releaseNotesFile, mappingFile });
}

/**
 * The release's recorded iOS build, the App Store Connect app it belongs to,
 * and the iOS credential, read once from the saved plan.
 */
async function readTestFlightCliContext(values: Record<string, unknown>): Promise<{
  readonly target: TestFlightBuildTarget;
  readonly credential: Extract<NativeStoreCredential, { readonly target: 'ios' }>;
}> {
  const game = readOptionalString(values.game);
  const plan = readNativeDeploymentPlan(
    readRequiredCliOption(values.plan, '--plan'),
    game === undefined ? undefined : path.resolve(game),
  );
  const credential = readStoreCredential(plan, 'ios', process.env);
  if (credential.target !== 'ios') {
    throw new Error('TestFlight distribution needs the iOS submission credential.');
  }
  const recorded = await readRecordedIosBuild({
    plan,
    gameId: readRequiredCliOption(values['game-id'], '--game-id'),
    releaseKey: readRequiredCliOption(values.release, '--release'),
  });
  return {
    credential,
    target: {
      appStoreAppId: credential.appStoreAppId,
      bundleId: recorded.bundleId,
      marketingVersion: recorded.marketingVersion,
      buildNumber: recorded.buildNumber,
      ...(recorded.buildId === undefined ? {} : { expectedBuildId: recorded.buildId }),
    },
  };
}

async function withTestFlightCliPort<T>(
  credential: Extract<NativeStoreCredential, { readonly target: 'ios' }>,
  secretValues: readonly string[],
  action: (port: TestFlightDistributionPort) => Promise<T>,
): Promise<T> {
  const session = await openAscTestFlightDistributionSession(credential, { secretValues });
  try {
    return await action(session.port);
  } finally {
    session.close();
  }
}

function reportPlayDraftAppFallback(track: string): void {
  console.warn(
    `Google Play accepts only draft releases until this app's first release is rolled out, `
    + `so the ${track} release is committed as a draft. Open that draft release in Play Console `
    + 'and roll it out once (docs/GOOGLE_PLAY_RELEASES.md#draft-apps); later submissions can use '
    + 'their normal status.',
  );
}

function readRequiredCliOption(value: unknown, label: string): string {
  const read = readOptionalString(value);

  if (read === undefined) {
    throw new Error(`${label} is required.`);
  }

  return read;
}

function readOptionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function readGameCreateKitPath(
  values: { readonly 'kit-path'?: unknown },
  workspace: boolean,
): string | undefined {
  const explicitKitPath = readOptionalString(values['kit-path']);

  if (explicitKitPath !== undefined) {
    return assertKitRoot(path.resolve(explicitKitPath));
  }

  if (!workspace) {
    return undefined;
  }

  if (process.env.MPGD_KIT_PATH === undefined || process.env.MPGD_KIT_PATH.length === 0) {
    return undefined;
  }

  return isKitRoot(path.resolve(process.env.MPGD_KIT_PATH))
    ? path.resolve(process.env.MPGD_KIT_PATH)
    : undefined;
}

function resolveKitPathForTarget(values: TargetCommandEnvInput): string {
  const rawKitPath =
    readOptionalString(values['kit-path']) ?? process.env.MPGD_KIT_PATH ?? detectedKitRoot;

  if (rawKitPath === undefined) {
    throw new Error(
      'Could not detect an mpgd-kit checkout. Pass --kit-path or set MPGD_KIT_PATH before running target commands.',
    );
  }

  return assertKitRoot(path.resolve(rawKitPath));
}

function resolvePackageRoot(startDir: string): string {
  const packageRoot = findAncestor(
    startDir,
    (dir) => readPackageJsonOrUndefined(dir)?.name === '@mpgd/cli',
  );

  if (packageRoot === undefined) {
    throw new Error(`Could not find @mpgd/cli package root from ${startDir}`);
  }

  return packageRoot;
}

function resolveDefaultKitRoot(): string | undefined {
  const envKitPath = process.env.MPGD_KIT_PATH;

  if (envKitPath !== undefined && envKitPath.length > 0) {
    const resolved = path.resolve(envKitPath);
    if (isKitRoot(resolved)) {
      return resolved;
    }
  }

  return findKitRoot(packageRoot) ?? findKitRoot(process.cwd());
}

function findKitRoot(startDir: string): string | undefined {
  return findAncestor(startDir, isKitRoot);
}

function assertKitRoot(kitPath: string): string {
  if (!isKitRoot(kitPath, { strictParse: true })) {
    throw new Error(
      `Expected an mpgd-kit checkout at ${kitPath}. Pass a directory containing the mpgd-kit root package.json and build:target script.`,
    );
  }

  return kitPath;
}

function isKitRoot(
  dir: string,
  options: { readonly strictParse?: boolean } = {},
): boolean {
  const packageJson = readPackageJsonOrUndefined(dir, options);

  return packageJson?.name === 'mpgd-kit' && packageJson.scripts?.['build:target'] !== undefined;
}

function kitFileStatus(relativePath: string): string {
  if (detectedKitRoot === undefined) {
    return 'unknown';
  }

  return existsSync(path.join(detectedKitRoot, relativePath)) ? 'ok' : 'missing';
}

function readPackageVersion(packageRoot: string): string {
  return readPackageJsonOrUndefined(packageRoot)?.version ?? '0.0.0';
}

function readPackageJsonOrUndefined(
  dir: string,
  options: { readonly strictParse?: boolean } = {},
): PackageJson | undefined {
  const packageJsonPath = path.join(dir, 'package.json');

  if (!existsSync(packageJsonPath)) {
    return undefined;
  }

  try {
    return JSON.parse(readFileSync(packageJsonPath, 'utf8')) as PackageJson;
  } catch (error) {
    if (options.strictParse === true) {
      throw new Error(`Failed to parse ${packageJsonPath}: ${formatError(error)}`);
    }

    return undefined;
  }
}

function findAncestor(
  startDir: string,
  predicate: (dir: string) => boolean,
): string | undefined {
  let currentDir = path.resolve(startDir);

  while (true) {
    if (predicate(currentDir)) {
      return currentDir;
    }

    const parentDir = path.dirname(currentDir);

    if (parentDir === currentDir) {
      return undefined;
    }

    currentDir = parentDir;
  }
}

function listTemplateCompletionItems() {
  return [
    {
      value: 'create',
      description: 'Create a Phaser starter',
    },
  ];
}

function listTargetCompletionItems() {
  return [...supportedBuildTargets].map((target) => ({
    value: target,
    description: `Target ${target}`,
  }));
}

function readCliLocale(): string {
  const rawLocale = process.env.MPGD_LOCALE ?? process.env.LANG ?? 'en-US';
  const normalized = rawLocale.split('.')[0]?.replace('_', '-');

  if (normalized === undefined || normalized.length === 0) {
    return 'en-US';
  }

  try {
    return new Intl.Locale(normalized).toString();
  } catch {
    return 'en-US';
  }
}

function pickLocalizedText(locale: Intl.Locale, text: LocalizedText): string {
  return locale.language === 'ko' ? text.ko : text.en;
}
