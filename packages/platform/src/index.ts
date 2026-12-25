import type { ReviewCapabilities, ReviewProvider } from './reviews-contract.js';
import type { AdProvider } from './ads.js';
import type { PlatformAnalyticsSink } from './analytics.js';
// Only the typia-free contract modules may be imported here: headless
// consumers type-check this entry with `skipLibCheck: false` and no DOM lib.
import type { CommerceProvider } from './commerce-contract.js';
import { createUnsupportedCommerceCapabilities } from './commerce-capabilities.js';
import type { CrashReporter } from './crash-reporting.js';
import type { PlatformHapticsProvider } from './haptics.js';
import type { PlatformIntegrityProvider } from './integrity.js';
import type { NotificationCapabilities, NotificationProvider } from './notifications-contract.js';

export { createUnsupportedCommerceCapabilities };
export {
  createPurchasePresentationChannel,
  createPurchasePresentationRelay,
  createPurchasePresentationSequenceGuard,
  isPurchasePresentationReason,
  purchasePresentationRetiredKeyLimit,
  type PurchasePresentationChannel,
  type PurchasePresentationListener,
  type PurchasePresentationOptions,
  type PurchasePresentationRelay,
  type PurchasePresentationSource,
} from './purchase-presentation.js';

export type PlatformTarget =
  | 'browser'
  | 'microsoft-store'
  | 'android'
  | 'ios'
  | 'ait'
  | 'reddit'
  | 'verse8'
  | 'crazygames'
  | 'oneplay'
  | 'telegram'
  | 'tauri'
  | 'wechat'
  | 'tiktok';

export type StarterLogicalProductId = 'COINS_100' | 'COINS_500' | 'REMOVE_ADS';

export type LogicalProductId = StarterLogicalProductId | (string & Record<never, never>);

export type StarterLogicalAdPlacementId = 'CONTINUE_AFTER_FAIL' | 'STAGE_END_INTERSTITIAL';

export type LogicalAdPlacementId =
  | StarterLogicalAdPlacementId
  | (string & Record<never, never>);

export type ProductType = 'consumable' | 'non_consumable' | 'subscription';

export interface ProductInfo {
  readonly id: LogicalProductId;
  readonly type: ProductType;
  readonly title: string;
  readonly description: string;
  readonly price: {
    readonly formatted: string;
    readonly currencyCode: string;
  };
}

export interface Entitlement {
  readonly id: string;
  readonly source: 'purchase' | 'promotion' | 'admin';
  readonly grantedAt: string;
  readonly expiresAt?: string;
}

export interface PlatformEvidenceEnvelope {
  readonly schema: string;
  readonly payload: Readonly<Record<string, string | number | boolean>>;
}

export interface PlatformOperationFailure {
  readonly code: string;
  readonly retryable: boolean;
}

/**
 * Provider-neutral error raised when a platform bridge rejects an operation.
 *
 * Adapters preserve a stable, non-sensitive code and retry hint so game UI can
 * distinguish configuration, environment, and transient failures without
 * importing a provider SDK or parsing localized error messages.
 */
export class PlatformOperationError extends Error implements PlatformOperationFailure {
  override readonly name = 'PlatformOperationError';
  readonly code: string;
  readonly retryable: boolean;

  constructor(input?: Readonly<{
    readonly code?: unknown;
    readonly message?: unknown;
    readonly retryable?: unknown;
  }>) {
    const diagnostics = input ?? {};
    super(
      typeof diagnostics.message === 'string'
        ? diagnostics.message
        : 'The platform operation failed.',
    );
    this.code = normalizePlatformOperationCode(diagnostics.code);
    this.retryable = diagnostics.retryable === true;
  }
}

export function readPlatformOperationFailure(error: unknown): PlatformOperationFailure | null {
  if (error instanceof PlatformOperationError) {
    return { code: error.code, retryable: error.retryable };
  }
  if (typeof error !== 'object' || error === null || Array.isArray(error)) {
    return null;
  }
  const record = error as Readonly<Record<string, unknown>>;
  return typeof record.code === 'string'
    && isPlatformOperationCode(record.code)
    && typeof record.retryable === 'boolean'
      ? { code: record.code, retryable: record.retryable }
      : null;
}

function normalizePlatformOperationCode(code: unknown): string {
  return isPlatformOperationCode(code) ? code : 'PLATFORM_OPERATION_FAILED';
}

function isPlatformOperationCode(code: unknown): code is string {
  return typeof code === 'string'
    && code.length > 0
    && code.length <= 128
    && /^[A-Z][A-Z0-9_:-]*$/u.test(code);
}

/**
 * Stable, non-sensitive reason attached to a commerce outcome that did not
 * fully complete. It is diagnostic only: it never grants or revokes anything.
 * Games may use it for UI copy, retry decisions and support logs.
 */
export interface CommerceDiagnostic extends PlatformOperationFailure {
  /** Provider SDK error code, passed through only when it is a safe identifier. */
  readonly providerCode?: string;
}

/**
 * Purchase result vocabulary of the adapter engines and of
 * `GameServicesPurchaseResult.purchase`. It is no gateway surface: a gateway
 * sells through `PlatformGateway.commerce`, and nothing here is ever an input
 * to a grant.
 */
export interface PurchaseResult {
  readonly status: 'completed' | 'cancelled' | 'pending' | 'failed';
  readonly transactionId?: string;
  readonly entitlementIds: readonly string[];
  readonly evidence?: PlatformEvidenceEnvelope;
  /**
   * An adapter engine's record that its own authority already wrote a ledger
   * entry. Informational only: no client code reads it to grant, and a
   * provider's `settlement` pointer is verified through the backend by the
   * reconciler like any other evidence.
   */
  readonly authoritativeGrant?: Readonly<{
    readonly ledgerEntryId: string;
    readonly alreadyProcessed?: boolean;
  }>;
  /** Optional reason for a cancelled, pending or failed result. */
  readonly diagnostic?: CommerceDiagnostic;
}

export interface PurchaseRestoreResult {
  readonly restoredEntitlements: readonly Entitlement[];
  /** Server-confirmed consumable outcomes; native order visibility alone is not a grant. */
  readonly settledPurchases?: readonly PurchaseSettlement[];
  /** Present when restore finished only partially, for example with orders still unresolved. */
  readonly diagnostic?: CommerceDiagnostic;
}

export interface PurchaseSettlement {
  readonly transactionId: string;
  readonly productId: LogicalProductId;
  readonly status: 'granted' | 'refunded';
  readonly ledgerEntryId?: string;
  readonly alreadyProcessed?: boolean;
  /** Client purchase idempotency key the order was started with, when the adapter can link it. */
  readonly idempotencyKey?: string;
}

export interface RewardedAdResult {
  readonly status: 'completed' | 'pending' | 'skipped' | 'unavailable' | 'failed';
  readonly rewardGranted: boolean;
  readonly ledgerEntryId?: string;
  readonly evidence?: PlatformEvidenceEnvelope;
}

export interface InterstitialAdResult {
  readonly status: 'shown' | 'skipped' | 'unavailable';
}

/**
 * Result of mounting a platform-rendered inline banner into a game-owned surface.
 * The platform host owns the native/SDK attachment; games only reserve and name
 * a surface, so this contract does not leak DOM or provider types. Adapters must
 * release any partial attachment before resolving `unavailable` or `failed`;
 * games only need to unmount a successfully mounted banner.
 */
export interface BannerAdMountResult {
  readonly status: 'mounted' | 'unavailable' | 'failed';
}

/**
 * Why a `closed` purchase presentation fact was not a native observation of
 * the surface closing: `timeout` (the provider's safety timeout ended a
 * surface it never saw close), `interrupted` (the native host was torn down
 * with the surface open), `disposed` (the provider was disposed).
 */
export type PlatformPurchasePresentationReason = 'timeout' | 'interrupted' | 'disposed';

export interface PlatformPurchasePresentationEvent {
  readonly idempotencyKey: string;
  readonly sequence: number;
  readonly state: 'open' | 'closed' | 'not-started' | 'unknown';
  /**
   * Generation of this checkout attempt. A provider that restarts `sequence`
   * on each call echoes `commercePresentationAttempt` from the request. A
   * missing attempt keeps sequence-only ordering. It never grants.
   */
  readonly attempt?: number;
  /**
   * Set only on a `closed` fact that no native observation proved. A
   * consumer treats it as `closed`; the reason is for diagnostics.
   */
  readonly reason?: PlatformPurchasePresentationReason;
}

/** Request property a coordinator sets so a restarting provider can echo the attempt. */
export const commercePresentationAttempt = Symbol.for('mpgd.commerce.presentationAttempt');

export interface AdAdapter {
  /** Optional versioned provider surface; v1 methods remain compatible. */
  readonly provider?: AdProvider;
  preload(input: {
    readonly placementId: LogicalAdPlacementId;
    /** Allows a shared provider preload method to enforce format readiness. */
    readonly format?: 'rewarded' | 'interstitial' | 'banner';
  }): Promise<void>;
  showRewarded(input: {
    readonly placementId: LogicalAdPlacementId;
    readonly idempotencyKey: string;
  }): Promise<RewardedAdResult>;
  showInterstitial?(input: {
    readonly placementId: LogicalAdPlacementId;
  }): Promise<InterstitialAdResult>;
  mountBanner?(input: {
    readonly placementId: LogicalAdPlacementId;
    /** Host-resolvable identifier for an empty, game-owned inline ad surface. */
    readonly surfaceId: string;
  }): Promise<BannerAdMountResult>;
  unmountBanner?(input: { readonly surfaceId: string }): Promise<void>;
}

export type PromotionRewardAvailability =
  | 'available'
  | 'configuration-required'
  | 'unsupported';

export type PromotionRewardResult =
  | {
      readonly status: 'granted';
      /** Opaque provider receipt used by the game backend to finalize the authorized claim. */
      readonly receiptKey: string;
      /** Optional host-carried result of an already completed authority request. This is untrusted
       * metadata, not payout evidence. The game must validate its schema, account/campaign/claim,
       * receipt and freshness before skipping a duplicate finalize. Missing/invalid metadata must
       * retain normal authoritative recovery. Never persist it or forward it as a server grant. */
      readonly authorityConfirmation?: unknown;
    }
  | {
      readonly status: 'pending' | 'unavailable' | 'failed';
    };

/**
 * Optional platform-funded promotion surface.
 *
 * Games address logical campaign ids only. Platform promotion codes and reward
 * amounts belong to the target host configuration, while claim authorization
 * and receipt finalization remain server responsibilities.
 */
export interface PromotionRewardAdapter {
  /** Read cached/provider-confirmed results only. Must never authorize or start a native payout. */
  recoverReward?(input: {
    readonly campaignId: string;
    readonly idempotencyKey: string;
  }): Promise<PromotionRewardResult>;

  getAvailability(input: {
    readonly campaignId: string;
  }): Promise<PromotionRewardAvailability>;
  grantReward(input: {
    readonly campaignId: string;
    /** Server-issued, single-use claim id. */
    readonly idempotencyKey: string;
  }): Promise<PromotionRewardResult>;
}

export interface LeaderboardScoreInput {
  readonly leaderboardId: string;
  readonly score: number;
  readonly runId: string;
  readonly submittedAt: string;
  /** Optional target-selected route when native and remote backends coexist. */
  readonly route?: 'native' | 'remote';
}

export interface LeaderboardSubmitResult {
  readonly submitted: boolean;
  readonly rank?: number;
}

export interface LeaderboardAdapter {
  submitScore(input: LeaderboardScoreInput): Promise<LeaderboardSubmitResult>;
  open(
    input?: { readonly leaderboardId?: string; readonly route?: 'native' | 'remote' },
  ): Promise<void>;
}

/** Readiness of an installed platform provider, independent of target policy. */
export type PlatformProviderAvailability =
  | 'unsupported'
  | 'configuration-required'
  | 'action-required'
  | 'temporarily-unavailable'
  | 'available';

/** Existing capabilities and integrations annotated by optional providers. */
export type PlatformProviderFeature =
  | 'rewardedAds'
  | 'interstitialAds'
  | 'bannerAds'
  | 'nativeLeaderboard'
  | 'identityUpgrade'
  | 'pushNotifications';

export type CommerceFinishOwner = 'client' | 'server' | 'host' | 'none';
export type CommerceEvidenceAuthority =
  | 'client-token'
  | 'host-callback'
  | 'adapter-settled'
  | 'server-push';
export type CommerceAccountBindingPolicy = 'required' | 'optional' | 'host';

export interface CommercePurchaseCapabilities {
  readonly consumable: boolean;
  readonly durable: boolean;
  readonly subscription: boolean;
  readonly quantity: boolean;
}

export interface CommerceCatalogCapabilities {
  readonly products: boolean;
  readonly offers: boolean;
  readonly localizedPrice: boolean;
}

export interface CommerceLifecycleCapabilities {
  readonly availablePurchases: boolean;
  readonly pending: boolean;
  readonly restore: boolean;
  readonly events: boolean;
  /** Who finishes a granted purchase. */
  readonly finish: CommerceFinishOwner;
}

export interface CommerceAuthorityCapabilities {
  /** What the backend verifies to grant. */
  readonly evidence: CommerceEvidenceAuthority;
  readonly accountBinding: CommerceAccountBindingPolicy;
}

/**
 * Commerce v2 capability declaration (`@mpgd/platform/commerce`). Declared
 * here so the main entry stays free of validator imports; code branches on
 * these declarations, never on a store id or target name.
 */
export interface CommerceCapabilities {
  readonly purchase: CommercePurchaseCapabilities;
  readonly catalog: CommerceCatalogCapabilities;
  readonly lifecycle: CommerceLifecycleCapabilities;
  readonly authority: CommerceAuthorityCapabilities;
  readonly availability: PlatformProviderAvailability;
}

export interface PlatformCapabilities {
  readonly reviews?: ReviewCapabilities;
  readonly nativeAds: boolean;
  readonly rewardedAds: boolean;
  readonly interstitialAds: boolean;
  /** Optional for compatibility with adapters published before inline ads. */
  readonly bannerAds?: boolean;
  readonly nativeLeaderboard: boolean;
  /** A game-owned server leaderboard is available without a native platform surface. */
  readonly remoteLeaderboard: boolean;
  readonly achievements: boolean;
  readonly cloudSave: boolean;
  readonly socialShare: boolean;
  /** The gateway's `haptics` provider can play effects (`@mpgd/platform/haptics`). */
  readonly haptics: boolean;
  readonly localizedContent: boolean;
  /** Explains a false capability without claiming an unavailable SDK works. */
  readonly providerAvailability?: Readonly<Partial<Record<
    PlatformProviderFeature,
    PlatformProviderAvailability
  >>>;
  /**
   * The one source of commerce capabilities: what the gateway's commerce
   * provider sells, who finishes a purchase, and what evidence authorizes a
   * grant. A gateway without a commerce provider reports
   * `createUnsupportedCommerceCapabilities()`. The block must be a fresh object
   * on every read with no unknown keys.
   */
  readonly commerce: CommerceCapabilities;
  /**
   * Optional notifications v2 capability block of the `notificationsV2`
   * provider the gateway exposes: present exactly when the gateway exposes
   * one, raw adapters included. `withTargetAvailability` in
   * `@mpgd/target-config` adds it from that provider and leaves it out while
   * the provider is hidden. When present it must be a fresh object on every
   * read with no unknown keys, and `providerAvailability.pushNotifications`
   * must equal its `availability`.
   */
  readonly notifications?: NotificationCapabilities;
}

export interface PlayerIdentity {
  readonly playerId: string;
  readonly displayName?: string;
  readonly avatarUrl?: string;
}

export type IdentityLevel = 'guest' | 'platform-anonymous' | 'authenticated';

export type IdentityTrustLevel = 'local' | 'platform-asserted' | 'server-verified';

export interface IdentitySession {
  readonly identityLevel: IdentityLevel;
  readonly playerId?: string;
  readonly trustLevel: IdentityTrustLevel;
}

export type IdentityUpgradeReason = 'save' | 'leaderboard' | 'share' | 'notifications';

export interface IdentityUpgradeResult {
  readonly status: 'completed' | 'cancelled' | 'unavailable';
  readonly reloadExpected: boolean;
}

export interface IdentityAdapter {
  getPlayer(): Promise<PlayerIdentity | null>;
  getSession?(): Promise<IdentitySession>;
  requestUpgrade?(input: {
    readonly reason: IdentityUpgradeReason;
  }): Promise<IdentityUpgradeResult>;
}

export type LaunchEntry =
  | 'home'
  | 'daily'
  | 'practice'
  | 'free-play'
  | 'continue'
  | 'leaderboard'
  | 'friend-challenge';

export interface LaunchIntent {
  readonly entry: LaunchEntry;
  readonly puzzleId?: string;
  readonly referralToken?: string;
}

export type PresentationResult = 'opened' | 'already-fullscreen' | 'unavailable';

export interface PresentationAdapter {
  getLaunchIntent(): Promise<LaunchIntent>;
  requestGameSurface(intent: LaunchIntent): Promise<PresentationResult>;
}

export interface SharePayload {
  readonly puzzleId?: string;
  readonly challengeToken?: string;
}

export interface ShareIntent {
  readonly kind: 'daily-result' | 'friend-challenge' | 'invite';
  readonly title: string;
  readonly text: string;
  /**
   * A root-relative link on the game's origin (`/daily?challengeToken=…`) or an
   * absolute `https://` (or `http://`) link. Every adapter whose host builds or
   * receives a share URL checks it with `normalizeShareLink` from
   * `@mpgd/platform/routes`, most through that module's `withShareIntentCheck`,
   * hands the host the normalized link, and answers `unavailable` when the rule
   * refuses it: a link that could name another host, contains a control
   * character, or has another form, such as a page-relative link. Apps in Toss
   * also accepts its own `intoss://<app>` links. An adapter whose host shares
   * no link ignores it: WeChat's card reopens the game with `query` built from
   * `kind` and `payload`.
   */
  readonly deepLink: string;
  readonly payload?: SharePayload;
  readonly previewImageUrl?: string;
}

/**
 * Evidence available after a platform reports a successful share operation.
 * `presented` means the platform share surface opened, not that the user
 * finished sharing. `completed` means the adapter observed completion.
 */
export type ShareCompletion = 'presented' | 'completed';

export interface ShareResult {
  readonly status: 'shared' | 'cancelled' | 'unavailable';
  /**
   * Optional for backward compatibility. A legacy `shared` result without this
   * field normalizes to `completed`; new adapters should set it explicitly when
   * they can only prove that a share surface was presented.
   */
  readonly completion?: ShareCompletion;
}

export function resolveShareCompletion(result: ShareResult): ShareCompletion | undefined {
  if (result.status !== 'shared') {
    return undefined;
  }

  return result.completion ?? 'completed';
}

export function isShareCompleted(result: ShareResult): boolean {
  return resolveShareCompletion(result) === 'completed';
}

export interface InboundShare {
  readonly puzzleId?: string;
  readonly challengeToken?: string;
}

export interface ShareAdapter {
  share?(intent: ShareIntent): Promise<ShareResult>;
  readInboundShare?(): Promise<InboundShare | null>;
}

export type NotificationTopic = 'daily-ready' | 'streak-at-risk' | 'friend-challenge';

export type NotificationSubscriptionStatus =
  | 'subscribed'
  | 'not-subscribed'
  | 'approval-required'
  | 'configuration-required'
  | 'unsupported';

export type NotificationSubscriptionResult = 'subscribed' | 'rejected' | 'unavailable';

export interface NotificationSubscriptionAdapter {
  getStatus(topic: NotificationTopic): Promise<NotificationSubscriptionStatus>;
  requestSubscription(topic: NotificationTopic): Promise<NotificationSubscriptionResult>;
}

/** The source of an app URL, not a claim that the URL is trusted. */
export interface NativeOpenUrlEvent {
  readonly url: string;
  readonly source: 'cold' | 'warm';
  /**
   * For a game link, the URL's path, query, and fragment, normalized with
   * `normalizeRootRelativeRoute` from `@mpgd/platform/routes`. The host is not
   * part of it: `mygame://game/daily` and `https://game.example/daily` give
   * `/daily`, `mygame://level/3` gives `/3`, and a query or fragment alone
   * after the host reads as `/` (`mygame://game?entry=daily` gives
   * `/?entry=daily`). Adapters do not deliver a game link whose path that rule
   * refuses, so a router that routes by path opens this route as is. It is
   * absent when the URL has no route to check, such as `mygame:daily` or
   * `mygame://daily`. A router that builds its route from
   * anything else in the URL, such as a custom-scheme host, checks that route
   * with `normalizeRootRelativeRoute` and opens only what it returns.
   */
  readonly route?: string;
}

export interface NativeBackButtonEvent {
  /** Whether the WebView history can navigate back, not the game's own scene stack. */
  readonly canGoBack: boolean;
}

/** Full WebView viewport geometry in CSS pixels, before applying game-owned padding. */
export interface PlatformViewportInsets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export interface PlatformViewportBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** An occupied game surface with stable identity, not an extra inset to sum. */
export interface PlatformViewportOccupiedSurface {
  readonly surfaceId: string;
  readonly edge: 'top' | 'right' | 'bottom' | 'left';
  readonly bounds: PlatformViewportBounds;
}

/**
 * Structurally matches `TargetViewportUsableAreaInput` in @mpgd/target-config
 * (field names, CSS-pixel units, and edge union), so consumers can pass the
 * same state to `resolveTargetViewportUsableArea` without conversion.
 */
export interface PlatformViewportState {
  readonly width: number;
  readonly height: number;
  readonly safeAreaInsets: PlatformViewportInsets;
  readonly systemBarInsets: PlatformViewportInsets;
  readonly keyboardInsets: PlatformViewportInsets;
  readonly occupiedSurfaces: readonly PlatformViewportOccupiedSurface[];
}

/** Optional native viewport source; consumers use one owner for canvas and DOM layout. */
export interface ViewportAdapter {
  getState(): PlatformViewportState;
  onChange(callback: (state: PlatformViewportState) => void): () => void;
  dispose?(): void;
}

export interface LifecycleAdapter {
  onPause(callback: () => void): () => void;
  onResume(callback: () => void): () => void;
  /** Synchronous checkpoint only. The host may destroy the document immediately afterward. */
  onExit?(callback: () => void): () => void;
  /**
   * Android handlers run last-registered-first until one returns true. If none
   * consumes the event, Capacitor navigates WebView history when possible or
   * exits the app. The method's presence does not imply support on iOS: check
   * the gateway target. Persist progress at checkpoints; back/exit callbacks
   * are not guaranteed to run before process termination.
   */
  onBackButton?(
    handler: (event: NativeBackButtonEvent) => boolean | Promise<boolean>,
  ): () => void;
  /**
   * Game links and OAuth redirects use separate callbacks. A game link is
   * untrusted input: open its checked `route`, or check any route built from
   * `url` with `normalizeRootRelativeRoute` (see `NativeOpenUrlEvent.route`).
   */
  onGameUrlOpen?(callback: (event: NativeOpenUrlEvent) => void): () => void;
  onOAuthRedirect?(callback: (event: NativeOpenUrlEvent) => void): () => void;
  getInitialGameUrl?(): Promise<NativeOpenUrlEvent | null>;
  getInitialOAuthRedirect?(): Promise<NativeOpenUrlEvent | null>;
  /**
   * Keep execution paused while external UI is open. Call the returned
   * idempotent release function when it closes, including failure paths;
   * otherwise execution remains paused.
   */
  beginExternalActivity?(): () => void;
  /** Remove only the native listeners owned by this adapter instance. */
  dispose?(): Promise<void>;
}

export interface StorageLoadResult {
  readonly value: unknown;
}

export interface StorageAdapter {
  load(input: { readonly key: string }): Promise<StorageLoadResult | null>;
  /** Persist a JSON-serializable value or reject without replacing the prior value. */
  save(input: { readonly key: string; readonly value: unknown }): Promise<void>;
  /** Optional synchronous checkpoint for hosts whose exit event cannot await promises. */
  saveSync?(input: { readonly key: string; readonly value: unknown }): void;
}

/** Host loading UI. Completion is an acknowledgement, not progress reaching 100%. */
export interface GameLoadingAdapter {
  setProgress(progress: number): void;
  complete(): Promise<void>;
}

/** Device-protected opaque credentials; never backed by ordinary game storage. */
export interface SecureCredentialStore {
  load(input: { readonly key: string }): Promise<string | null>;
  save(input: { readonly key: string; readonly value: string }): Promise<void>;
  remove(input: { readonly key: string }): Promise<void>;
}

/** Platform telemetry only; it never pauses execution or grants a reward. */
export interface GameActivityAdapter {
  /** The host already accounts for focus changes; avoid duplicate gameplay events. */
  readonly handlesFocusChanges?: boolean;
  setLoading(loading: boolean): void;
  setGameplayActive(active: boolean): void;
}
/** Host audio policy takes precedence over an in-game sound toggle. */
export interface GameSettingsAdapter {
  getAudioMuted(): boolean;
  onAudioMuteChange(callback: (muted: boolean) => void): () => void;
  getLocale?(): string;
}

export interface PlatformGateway {
  readonly reviews?: ReviewProvider;
  readonly target: PlatformTarget;
  readonly gameLoading?: GameLoadingAdapter;
  getCapabilities(): Promise<PlatformCapabilities>;
  readonly identity: IdentityAdapter;
  /**
   * The commerce provider (`@mpgd/platform/commerce`), the only commerce
   * surface of a gateway. Games purchase through `@mpgd/game-services`, whose
   * reconciler drives it; a scene never calls it directly. Absent on gateways
   * whose target sells nothing, which then report
   * `createUnsupportedCommerceCapabilities()`.
   */
  readonly commerce?: CommerceProvider;
  readonly ads: AdAdapter;
  readonly leaderboard: LeaderboardAdapter;
  readonly lifecycle: LifecycleAdapter;
  readonly viewport?: ViewportAdapter;
  readonly storage: StorageAdapter;
  /** Optional: missing native support must not fall back to plaintext storage. */
  readonly secureCredentials?: SecureCredentialStore;
  readonly presentation?: PresentationAdapter;
  readonly sharing?: ShareAdapter;
  readonly notifications?: NotificationSubscriptionAdapter;
  /**
   * Optional notifications v2 provider (`@mpgd/platform/notifications`).
   * Transitional: adapters expose it next to the v1 `notifications` adapter
   * until the major release that removes v1. Games do not call it directly:
   * the game-services client composes it with the backend into the
   * notifications runtime, and `toNotificationSubscriptionAdapter` serves v1
   * callers from that runtime with the topics resolved for the target. Absent
   * on gateways whose target has no v2 provider. `withTargetAvailability` in
   * `@mpgd/target-config` exposes it only while `integrations.notifications`
   * lets the game call notifications, as it does the v1 adapter, and then
   * adds `PlatformCapabilities.notifications` from it.
   */
  readonly notificationsV2?: NotificationProvider;
  readonly promotions?: PromotionRewardAdapter;
  readonly gameActivity?: GameActivityAdapter;
  readonly gameSettings?: GameSettingsAdapter;
  /**
   * Optional crash reporting (`@mpgd/platform/crash-reporting`): non-fatal
   * error reports and the player's collection toggle. Absent on targets that
   * ship no crash service; native crashes need no call.
   */
  readonly crashReporter?: CrashReporter;
  /**
   * Optional platform analytics (`@mpgd/platform/analytics`): forwards a
   * game's bounded logs to the host's own analytics, such as the Apps in Toss
   * console. A mirror of product moments, never a source of truth: the
   * first-party analytics pipeline keeps every event. Kit adapters always
   * expose it; one whose target has no host analytics reports `unsupported`
   * and drops every log. Read `getStatus()` rather than the target name.
   */
  readonly analytics?: PlatformAnalyticsSink;
  /**
   * Optional integrity attestation (`@mpgd/platform/integrity`): asks the
   * platform for a token that vouches for the app and the device, bound to
   * one request, for the game's server to verify (Google Play Integrity on
   * Android). The client decides nothing from it. Absent on targets without
   * an integrity service; a provider that is there may still answer
   * `unsupported` or `not-configured`, so read `getStatus()` or the result of
   * `requestToken` rather than the target name.
   */
  readonly integrity?: PlatformIntegrityProvider;
  /**
   * Optional haptic feedback (`@mpgd/platform/haptics`): plays a named effect,
   * such as `selection` or `success`, as the target's own vibration. Games
   * hand it to `createHaptics`, which also takes a gateway without one and
   * adds the player's setting and a limit on rapid calls. Absent on targets
   * without vibration; a provider that is there may still answer `unsupported`
   * (a desktop browser, an iPad, a shell without the plugin), and
   * `PlatformCapabilities.haptics` says the same as its `getStatus()`.
   */
  readonly haptics?: PlatformHapticsProvider;
}

export function createUnsupportedCapabilities(): PlatformCapabilities {
  return {
    nativeAds: false,
    rewardedAds: false,
    interstitialAds: false,
    nativeLeaderboard: false,
    remoteLeaderboard: false,
    achievements: false,
    cloudSave: false,
    socialShare: false,
    haptics: false,
    localizedContent: false,
    commerce: createUnsupportedCommerceCapabilities(),
  };
}
