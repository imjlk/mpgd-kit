import typia, { type tags } from 'typia';

import {
  PlatformOperationError,
  type NotificationSubscriptionAdapter,
  type NotificationSubscriptionResult,
  type NotificationSubscriptionStatus,
  type NotificationTopic,
} from './index.js';

import type {
  CancelLocalNotificationsInput,
  LocalNotificationEntry,
  LocalNotificationRequest,
  LocalScheduleResult,
  NotificationCapabilities,
  NotificationEndpointRegistration,
  NotificationEvent,
  NotificationPermissionOutcome,
  NotificationPermissionResult,
  NotificationPermissionSnapshot,
  NotificationPermissionState,
  NotificationProviderId,
  NotificationSettingsResult,
  NotificationTopicId,
  NotificationTopicsInput,
} from './notifications-contract.js';
import {
  isNotificationPlaceholderText,
  isValidNotificationTimeZone,
  notificationConsentRefreshIssues,
  notificationPermissionStateOf,
  notificationRouteError,
  notificationTimeFieldIssue,
  notificationTimeFields,
  notificationTopicDefinitionIssues,
  resolveNotificationConsentRefresh,
  type NotificationConsentRecord,
  type NotificationDeliveryProviderEntry,
  type NotificationDeployment,
  type NotificationNotice,
  type NotificationNoticeIdentity,
  type NotificationTemplateData,
  type NotificationTimeFields,
  type NotificationTopicDefinition,
  type ReminderResult,
} from './notifications-policy.js';

/**
 * Notifications v2 contract module (docs/specs/notifications/notifications-v2-rfc.md).
 * Pure types, validators, and helpers only: no provider lives here, and
 * nothing in this module sends a notification or grants anything. The
 * contract is a draft until the protocol version is released as 2.0.0.
 */
export const notificationsProtocolVersion = '2.0.0-draft.1' as const;
export const notificationsProtocol = 'mpgd.notifications.v2' as const;

// The client contract types live in the typia-free `./notifications-contract`
// so `./index` can reference `NotificationProvider` without loading typia;
// the pure policy lives in `./notifications-policy`. Both are re-exported so
// `@mpgd/platform/notifications` stays the one import site.
export type {
  CancelLocalNotificationsInput,
  LocalNotificationEntry,
  LocalNotificationRequest,
  LocalScheduleResult,
  NotificationCapabilities,
  NotificationChannel,
  NotificationEndpointAddress,
  NotificationEndpointRegistration,
  NotificationEvent,
  NotificationLocalCapabilities,
  NotificationOpenPath,
  NotificationPermissionAllowance,
  NotificationPermissionCapabilities,
  NotificationPermissionOutcome,
  NotificationPermissionPrompt,
  NotificationPermissionResult,
  NotificationPermissionScope,
  NotificationPermissionSnapshot,
  NotificationPermissionState,
  NotificationProvider,
  NotificationProviderId,
  NotificationPurpose,
  NotificationRemoteAddressing,
  NotificationRemoteCapabilities,
  NotificationRemoteContent,
  NotificationRequiredAction,
  NotificationSettingsResult,
  NotificationTopicId,
  NotificationTopicsInput,
} from './notifications-contract.js';
export {
  applyNotificationAdvertisingLabel,
  checkNotificationNightWindow,
  checkNotificationQuietHours,
  createNotificationNoticeIdempotencyKey,
  createNotificationReminderIdempotencyKey,
  evaluateLocalNotificationReminder,
  evaluateNotificationDelivery,
  evaluateNotificationReminderConsent,
  fillNotificationTemplate,
  findNotificationCopy,
  isNotificationCalendarDate,
  isNotificationPlaceholderText,
  isNotificationTimestamp,
  isRecordableNotificationPermissionState,
  isRootRelativeNotificationRoute,
  isSameNotificationNotice,
  isValidNotificationTimeZone,
  latestNotificationConsent,
  listNotificationNotices,
  normalizeNotificationTimestamp,
  notificationAdvertisingOptOutActionId,
  notificationAdvertisingPrefix,
  notificationConsentRefreshDueBy,
  notificationConsentRefreshIssues,
  notificationConsentResultDueBy,
  notificationContentSource,
  notificationDefaultDeploymentTimeZone,
  notificationDefaultOptOutLine,
  notificationInputBounds,
  notificationKeyIssue,
  notificationKoreanConsentRefresh,
  notificationKoreanNoticePolicy,
  notificationNightWindow,
  notificationNoticeCopyIssues,
  notificationNoticeLeadDays,
  notificationNoticePushFrom,
  notificationNoticeSendFrom,
  notificationNoticeTextIssues,
  notificationNoticeTopic,
  notificationNoticeVariantCopy,
  notificationNoticeVariantFallbacks,
  notificationNoticeVariants,
  notificationOverdueConsentRefreshes,
  notificationPermissionConsentKind,
  notificationPermissionStateOf,
  notificationProviderCarriesNotices,
  notificationReconfirmationDueBy,
  notificationReconfirmationListDays,
  notificationRefreshedConsentKinds,
  notificationRequiredNoticeVariants,
  notificationRegistryMismatch,
  notificationReservedKeyPrefix,
  notificationReservedKeyPrefixes,
  notificationSendFingerprint,
  notificationShellRenderedAdvertisingTargets,
  notificationSuppressionReasons,
  notificationTemplateDataIssue,
  notificationUpcomingReconfirmations,
  notificationTopicDefinitionIssues,
  notificationTopicNeedsNoAgreement,
  readNotificationTemplate,
  recordableNotificationPermissionStates,
  referenceNotificationProviders,
  referenceNotificationTargetProviders,
  renderNotificationAdvertisement,
  resolveNotificationAdvertisingSettings,
  resolveNotificationConsentRefresh,
  resolveNotificationContent,
  resolveNotificationNoticePolicy,
  routeNotificationReminder,
  toSeoulCalendarDate,
  type EvaluateLocalNotificationReminderInput,
  type EvaluateNotificationDeliveryInput,
  type EvaluateNotificationReminderConsentInput,
  type LocalNotificationReminderDecision,
  type NotificationAction,
  type NotificationAdvertisingRules,
  type NotificationAdvertisingSender,
  type NotificationAdvertisingSettings,
  type NotificationClockTime,
  type NotificationConsentKind,
  type NotificationConsentRecord,
  type NotificationConsentRefreshPolicy,
  type NotificationConsentRefreshRule,
  type NotificationConsentSource,
  type NotificationConsentState,
  type NotificationDeferralReason,
  type NotificationDeliveryContent,
  type NotificationDeliveryDecision,
  type NotificationDeliveryHistoryEntry,
  type NotificationDeliveryOutcome,
  type NotificationDeliveryProviderEntry,
  type NotificationDeliveryRefusal,
  type NotificationDeliveryStatus,
  type NotificationDeployment,
  type NotificationMappingField,
  type NotificationNotice,
  type NotificationNoticeCopy,
  type NotificationNoticeIdentity,
  type NotificationNoticeKind,
  type NotificationNoticeLocaleCopy,
  type NotificationNoticePolicy,
  type NotificationNoticeSettings,
  type NotificationNoticeVariant,
  type NotificationProviderLimit,
  type NotificationProviderRegistryEntry,
  type NotificationQuietHours,
  type NotificationRecordablePermissionState,
  type NotificationRefreshedConsentKind,
  type NotificationReminderRoute,
  type NotificationResolvedCopy,
  type NotificationReminderStatus,
  type NotificationSendRequest,
  type NotificationSuppressionReason,
  type NotificationTemplateData,
  type NotificationTopicCopy,
  type NotificationTopicDeclaration,
  type NotificationTopicDefinition,
  type NotificationTopicFrequency,
  type NotificationTopicIssue,
  type NotificationTopicMapping,
  type NotificationUnavailableReason,
  type NotificationWindowCheck,
  type ReminderResult,
  type ResolveNotificationContentInput,
} from './notifications-policy.js';
import type { NonEmptyString, NonNegativeInteger } from './commerce-contract.js';

// Errors.

export type NotificationErrorCode =
  /** A method the provider does not implement. */
  | 'NOTIFICATIONS_UNSUPPORTED'
  /** The host's own code is kept as `hostCode`. */
  | 'NOTIFICATIONS_CONFIGURATION_REQUIRED'
  | 'NOTIFICATIONS_USER_GESTURE_REQUIRED'
  | 'NOTIFICATIONS_HOST_VERSION_UNSUPPORTED'
  /** Input outside the bounds, a reserved key prefix, or a timestamp without an offset. */
  | 'NOTIFICATIONS_INVALID_INPUT'
  /** A key stored for another request. */
  | 'NOTIFICATIONS_IDEMPOTENCY_CONFLICT'
  | 'NOTIFICATIONS_TEMPORARILY_UNAVAILABLE'
  /** A bridge without the v2 methods; not retryable. */
  | 'NOTIFICATIONS_V2_UNAVAILABLE';

export const notificationErrorCodes = Object.freeze([
  'NOTIFICATIONS_UNSUPPORTED',
  'NOTIFICATIONS_CONFIGURATION_REQUIRED',
  'NOTIFICATIONS_USER_GESTURE_REQUIRED',
  'NOTIFICATIONS_HOST_VERSION_UNSUPPORTED',
  'NOTIFICATIONS_INVALID_INPUT',
  'NOTIFICATIONS_IDEMPOTENCY_CONFLICT',
  'NOTIFICATIONS_TEMPORARILY_UNAVAILABLE',
  'NOTIFICATIONS_V2_UNAVAILABLE',
] as const satisfies readonly NotificationErrorCode[]);

export function isNotificationErrorCode(value: unknown): value is NotificationErrorCode {
  return typeof value === 'string' && (notificationErrorCodes as readonly string[]).includes(value);
}

export interface NotificationErrorOptions {
  readonly message?: string;
  /** Only `NOTIFICATIONS_TEMPORARILY_UNAVAILABLE` is retryable unless a caller says otherwise. */
  readonly retryable?: boolean;
  /** The host's own code, kept verbatim with `NOTIFICATIONS_CONFIGURATION_REQUIRED`. */
  readonly hostCode?: string;
  readonly cause?: unknown;
}

/** Normalized notifications failure; only `NOTIFICATIONS_TEMPORARILY_UNAVAILABLE` is retryable by default. */
export class NotificationError extends PlatformOperationError {
  override readonly code: NotificationErrorCode;
  readonly hostCode: string | undefined;

  constructor(code: NotificationErrorCode, options: NotificationErrorOptions = {}) {
    super({
      code,
      message: options.message ?? `Notifications operation failed: ${code}.`,
      retryable: options.retryable ?? code === 'NOTIFICATIONS_TEMPORARILY_UNAVAILABLE',
    });
    this.code = code;
    this.hostCode = options.hostCode;
    if (options.cause !== undefined) {
      this.cause = options.cause;
    }
  }
}

// Runtime (RFC "Runtime").

export interface NotificationRuntimePermissionSnapshot extends NotificationPermissionSnapshot {
  /** Whether the host answered each topic, or the latest backend record did. */
  readonly sources: Readonly<Record<NotificationTopicId, 'host' | 'record'>>;
}

export interface NotificationRuntimeRequestPermissionInput extends NotificationTopicsInput {
  /** Whether the call runs inside a player gesture. */
  readonly gesture: boolean;
}

export interface NotificationTopicPreferenceInput {
  readonly topic: NotificationTopicId;
  readonly enabled: boolean;
}

export interface NotificationAdvertisingConsentInput {
  readonly advertising?: 'granted' | 'withdrawn';
  readonly night?: 'granted' | 'withdrawn';
  readonly textVersion: string;
}

export interface SetNotificationReminderInput {
  readonly key: string;
  readonly topic: NotificationTopicId;
  /** RFC 3339 with an explicit offset. */
  readonly fireAt: string;
  readonly templateData?: NotificationTemplateData;
  /** A post or comment id for providers whose sends need a link (Devvit). */
  readonly link?: string;
}

export interface CancelNotificationReminderInput {
  readonly key: string;
}

/**
 * The notice `notices.recordShown` records: a notice as `notices.list()` gave
 * it, or exactly its name (its kind, the kind and time of the record it
 * reports on, and its `dueBy`).
 */
export type RecordNotificationNoticeInput = NotificationNoticeIdentity | NotificationNotice;

/**
 * The game-facing notifications surface: the provider composed with the
 * backend. Games call this, never the provider. Consent records are written
 * here (RFC "Runtime" rules); remote sends happen only on the server.
 */
export interface NotificationRuntime {
  getPermission(input: NotificationTopicsInput): Promise<NotificationRuntimePermissionSnapshot>;
  requestPermission(
    input: NotificationRuntimeRequestPermissionInput,
  ): Promise<NotificationPermissionResult>;
  /** Game-rendered consent only (`permission.prompt` is 'game'). */
  revokePermission(input: NotificationTopicsInput): Promise<NotificationPermissionResult>;
  register(): Promise<void>;
  /** Unbinds this installation's address from the player, for example at logout. */
  unregister(): Promise<void>;
  setTopicPreference(input: NotificationTopicPreferenceInput): Promise<void>;
  setAdvertisingConsent(input: NotificationAdvertisingConsentInput): Promise<void>;
  readonly reminders: {
    set(input: SetNotificationReminderInput): Promise<ReminderResult>;
    cancel(input: CancelNotificationReminderInput): Promise<ReminderResult>;
  };
  readonly notices: {
    list(): Promise<readonly NotificationNotice[]>;
    recordShown(input: RecordNotificationNoticeInput): Promise<void>;
  };
  openSettings(): Promise<NotificationSettingsResult>;
  subscribe(listener: (event: NotificationEvent) => void): () => void;
}

/** Bridge event envelope; `sequence` is per session and starts at 0. */
export interface NotificationEventEnvelope {
  readonly protocol: typeof notificationsProtocol;
  readonly sequence: NonNegativeInteger;
  readonly event: NotificationEvent;
}

// Bridge v2 method shapes (RFC "Bridge and versioning"). The bridge wiring is
// N3; N2 fixes and validates the payloads so both sides compile against the
// same schemas.

export interface NotificationBridgeProtocolPayload {
  readonly protocol: typeof notificationsProtocol;
}

export type NotificationBridgeGetCapabilitiesPayload = NotificationBridgeProtocolPayload;

export interface NotificationBridgeGetCapabilitiesResult {
  readonly protocolVersion: NonEmptyString;
  readonly provider: NotificationProviderId;
  readonly capabilities: NotificationCapabilities;
}

export type NotificationBridgeGetPermissionPayload = NotificationTopicsInput;

export type NotificationBridgeGetPermissionResult = NotificationPermissionSnapshot;

export interface NotificationBridgeRequestPermissionPayload {
  readonly topics: readonly NotificationTopicId[] & tags.MinItems<1>;
}

export type NotificationBridgeRequestPermissionResult = NotificationPermissionResult;

export type NotificationBridgeRevokePermissionPayload = NotificationBridgeRequestPermissionPayload;

export type NotificationBridgeRevokePermissionResult = NotificationPermissionResult;

export type NotificationBridgeRegisterPayload = NotificationBridgeProtocolPayload;

export interface NotificationBridgeRegisterResult {
  /** `null` when the provider has no address yet, or none to register. */
  readonly registration: NotificationEndpointRegistration | null;
}

export type NotificationBridgeScheduleLocalPayload = LocalNotificationRequest;

export type NotificationBridgeScheduleLocalResult = LocalScheduleResult;

export type NotificationBridgeCancelLocalPayload = CancelLocalNotificationsInput;

export interface NotificationBridgeCancelLocalResult {
  readonly cancelled: boolean;
}

export type NotificationBridgeListLocalPayload = NotificationBridgeProtocolPayload;

export interface NotificationBridgeListLocalResult {
  readonly pending: readonly LocalNotificationEntry[];
}

export type NotificationBridgeOpenSettingsPayload = NotificationBridgeProtocolPayload;

export interface NotificationBridgeOpenSettingsResult {
  readonly status: NotificationSettingsResult;
}

export interface NotificationBridgeMethods {
  readonly 'notifications.v2.getCapabilities': {
    readonly payload: NotificationBridgeGetCapabilitiesPayload;
    readonly result: NotificationBridgeGetCapabilitiesResult;
  };
  readonly 'notifications.v2.getPermission': {
    readonly payload: NotificationBridgeGetPermissionPayload;
    readonly result: NotificationBridgeGetPermissionResult;
  };
  readonly 'notifications.v2.requestPermission': {
    readonly payload: NotificationBridgeRequestPermissionPayload;
    readonly result: NotificationBridgeRequestPermissionResult;
  };
  readonly 'notifications.v2.revokePermission': {
    readonly payload: NotificationBridgeRevokePermissionPayload;
    readonly result: NotificationBridgeRevokePermissionResult;
  };
  readonly 'notifications.v2.register': {
    readonly payload: NotificationBridgeRegisterPayload;
    readonly result: NotificationBridgeRegisterResult;
  };
  readonly 'notifications.v2.scheduleLocal': {
    readonly payload: NotificationBridgeScheduleLocalPayload;
    readonly result: NotificationBridgeScheduleLocalResult;
  };
  readonly 'notifications.v2.cancelLocal': {
    readonly payload: NotificationBridgeCancelLocalPayload;
    readonly result: NotificationBridgeCancelLocalResult;
  };
  readonly 'notifications.v2.listLocal': {
    readonly payload: NotificationBridgeListLocalPayload;
    readonly result: NotificationBridgeListLocalResult;
  };
  readonly 'notifications.v2.openSettings': {
    readonly payload: NotificationBridgeOpenSettingsPayload;
    readonly result: NotificationBridgeOpenSettingsResult;
  };
}

export type NotificationBridgeMethod = keyof NotificationBridgeMethods;

export const notificationBridgeMethods = Object.freeze([
  'notifications.v2.getCapabilities',
  'notifications.v2.getPermission',
  'notifications.v2.requestPermission',
  'notifications.v2.revokePermission',
  'notifications.v2.register',
  'notifications.v2.scheduleLocal',
  'notifications.v2.cancelLocal',
  'notifications.v2.listLocal',
  'notifications.v2.openSettings',
] as const satisfies readonly NotificationBridgeMethod[]);

// Backend bridge method shapes (RFC "Bridge and versioning", "Backend
// methods"): the notifications runtime's backend calls
// (`NotificationRuntimeBackend`) for a backend that a host serves over its
// bridge, such as the Devvit server. They are not provider methods: the nine
// above reach the host's notification permission, these reach the backend
// that keeps consent records, registrations, server reminders, and notices.
// The host learns the player from its own authentication (Devvit's
// `context.userId`). Every call but the session read names the player it
// began for (`expectedPlayer`) only as a cross-check: the host refuses a
// call whose player is not its own and never acts for a named player.

/** The authenticated session a host-served backend answers for. */
export interface NotificationBackendBridgeSession {
  /** Stable for the session's life. */
  readonly id: NonEmptyString;
  readonly player: NonEmptyString;
}

export type NotificationBackendBridgeGetSessionPayload = NotificationBridgeProtocolPayload;

export interface NotificationBackendBridgeGetSessionResult {
  /** `null` while the request has no authenticated player (a logged-out Devvit viewer). */
  readonly session: NotificationBackendBridgeSession | null;
}

/**
 * Every backend call but the session read names the player the call began
 * for. The host compares it with its own authenticated player and refuses
 * the call when they differ: it never acts for the named player, so a
 * payload cannot reach another player's state.
 */
export interface NotificationBackendBridgeCallPayload {
  readonly expectedPlayer: NonEmptyString;
}

export interface NotificationBackendBridgeRecordConsentPayload extends NotificationBackendBridgeCallPayload {
  readonly record: NotificationConsentRecord;
}

export interface NotificationBackendBridgeRecordConsentResult {
  /** The record as stored, dated by the backend's clock. */
  readonly record: NotificationConsentRecord;
}

export type NotificationBackendBridgeListConsentPayload = NotificationBackendBridgeCallPayload;

export interface NotificationBackendBridgeListConsentResult {
  /** Oldest first. */
  readonly records: readonly NotificationConsentRecord[];
}

export interface NotificationBackendBridgeRegisterEndpointPayload extends NotificationBackendBridgeCallPayload {
  readonly registration: NotificationEndpointRegistration;
}

export interface NotificationBackendBridgeRegisterEndpointResult {
  readonly registered: true;
}

export interface NotificationBackendBridgeUnregisterEndpointPayload extends NotificationBackendBridgeCallPayload {
  readonly provider: NonEmptyString;
}

export interface NotificationBackendBridgeUnregisterEndpointResult {
  readonly unregistered: true;
}

/**
 * What setting a server reminder answers: stored, the gate step 3 to 5
 * refusal, `capacity-exceeded` past a backend's cap on a player's pending
 * reminders, or `unavailable` when no provider the player can be reached on
 * maps the topic. The runtime's `NotificationRuntimeReminderSetStatus`.
 */
export type NotificationBackendReminderSetStatus =
  | 'scheduled'
  | 'replaced'
  | 'permission-required'
  | 'request-missing'
  | 'preference-off'
  | 'advertising-consent-missing'
  | 'capacity-exceeded'
  | 'unavailable';

/**
 * A server reminder on the wire: `SetNotificationReminderInput` with a
 * non-empty key and a `fireAt` the bridge checks as RFC 3339 with an
 * offset. The backend still applies the reminder bounds (key characters,
 * template data, the 90-day horizon) itself.
 */
export interface NotificationBackendBridgeReminder extends Omit<
  SetNotificationReminderInput,
  'key' | 'fireAt' | 'link'
> {
  /** The reminder's key, unique per player; setting it again replaces the reminder. */
  readonly key: NonEmptyString;
  /** RFC 3339 with an explicit offset. */
  readonly fireAt: string & tags.Format<'date-time'>;
  /** A post or comment id, for providers whose sends need a link, such as Devvit. */
  readonly link?: NonEmptyString;
}

export interface NotificationBackendBridgeSetReminderPayload extends NotificationBackendBridgeCallPayload {
  readonly reminder: NotificationBackendBridgeReminder;
}

export interface NotificationBackendBridgeSetReminderResult {
  readonly status: NotificationBackendReminderSetStatus;
}

export interface NotificationBackendBridgeCancelReminderPayload extends NotificationBackendBridgeCallPayload {
  readonly key: NonEmptyString;
}

export interface NotificationBackendBridgeCancelReminderResult {
  /** Whether a pending reminder with the key, or a waiting send of one, existed. */
  readonly cancelled: boolean;
}

export type NotificationBackendBridgeListNoticesPayload = NotificationBackendBridgeCallPayload;

export interface NotificationBackendBridgeListNoticesResult {
  readonly notices: readonly NotificationNotice[];
}

export interface NotificationBackendBridgeRecordNoticePayload extends NotificationBackendBridgeCallPayload {
  readonly notice: NotificationNoticeIdentity;
  readonly channel: 'in-game';
}

export interface NotificationBackendBridgeRecordNoticeResult {
  readonly recorded: true;
}

export interface NotificationBackendBridgeMethods {
  readonly 'notifications.backend.getSession': {
    readonly payload: NotificationBackendBridgeGetSessionPayload;
    readonly result: NotificationBackendBridgeGetSessionResult;
  };
  readonly 'notifications.backend.recordConsent': {
    readonly payload: NotificationBackendBridgeRecordConsentPayload;
    readonly result: NotificationBackendBridgeRecordConsentResult;
  };
  readonly 'notifications.backend.listConsent': {
    readonly payload: NotificationBackendBridgeListConsentPayload;
    readonly result: NotificationBackendBridgeListConsentResult;
  };
  readonly 'notifications.backend.registerEndpoint': {
    readonly payload: NotificationBackendBridgeRegisterEndpointPayload;
    readonly result: NotificationBackendBridgeRegisterEndpointResult;
  };
  readonly 'notifications.backend.unregisterEndpoint': {
    readonly payload: NotificationBackendBridgeUnregisterEndpointPayload;
    readonly result: NotificationBackendBridgeUnregisterEndpointResult;
  };
  readonly 'notifications.backend.setReminder': {
    readonly payload: NotificationBackendBridgeSetReminderPayload;
    readonly result: NotificationBackendBridgeSetReminderResult;
  };
  readonly 'notifications.backend.cancelReminder': {
    readonly payload: NotificationBackendBridgeCancelReminderPayload;
    readonly result: NotificationBackendBridgeCancelReminderResult;
  };
  readonly 'notifications.backend.listNotices': {
    readonly payload: NotificationBackendBridgeListNoticesPayload;
    readonly result: NotificationBackendBridgeListNoticesResult;
  };
  readonly 'notifications.backend.recordNotice': {
    readonly payload: NotificationBackendBridgeRecordNoticePayload;
    readonly result: NotificationBackendBridgeRecordNoticeResult;
  };
}

export type NotificationBackendBridgeMethod = keyof NotificationBackendBridgeMethods;

export const notificationBackendBridgeMethods = Object.freeze([
  'notifications.backend.getSession',
  'notifications.backend.recordConsent',
  'notifications.backend.listConsent',
  'notifications.backend.registerEndpoint',
  'notifications.backend.unregisterEndpoint',
  'notifications.backend.setReminder',
  'notifications.backend.cancelReminder',
  'notifications.backend.listNotices',
  'notifications.backend.recordNotice',
] as const satisfies readonly NotificationBackendBridgeMethod[]);

/** A fresh capability block for a provider that has no notification path; callers must not share it. */
export function createUnsupportedNotificationCapabilities(): NotificationCapabilities {
  return {
    availability: 'unsupported',
    permission: {
      scope: 'app',
      prompt: 'os',
      readable: true,
      serverReadable: false,
      allowance: 'persistent',
      userGesture: false,
      settings: false,
    },
    remote: { supported: false, purposes: [], addressing: 'none', content: 'free-form' },
    local: { supported: false },
    open: 'none',
  };
}

// Validators. typia checks the shape and the tags and rejects unknown keys;
// its date-time and date formats accept 31 April and a space for `T`, so a
// type with such fields also reads them strictly (RFC "Timestamps").

/** `assert`, then the strict check of the type's time fields (`notificationTimeFieldIssue`). */
function withStrictTimes<Value>(
  what: string,
  assert: (input: unknown) => Value,
  fields: NotificationTimeFields,
): (input: unknown) => Value {
  return (input) => {
    const value = assert(input);
    const issue = notificationTimeFieldIssue(value, fields);
    if (issue !== undefined) {
      throw new TypeError(`Invalid ${what}: ${issue}.`);
    }
    return value;
  };
}

const assertNotificationCapabilitiesShape = typia.createAssertEquals<NotificationCapabilities>();
const isNotificationCapabilitiesShape = typia.createEquals<NotificationCapabilities>();

/** Validates a capability block, including `remote.addressing: 'none'` exactly when `remote.supported` is false. */
export function assertNotificationCapabilities(input: unknown): NotificationCapabilities {
  const capabilities = assertNotificationCapabilitiesShape(input);
  if (capabilities.remote.supported === (capabilities.remote.addressing === 'none')) {
    throw new TypeError(
      "Notification capabilities declare remote.addressing 'none' exactly when remote.supported is false.",
    );
  }
  return capabilities;
}

export function isNotificationCapabilities(input: unknown): input is NotificationCapabilities {
  return isNotificationCapabilitiesShape(input)
    && input.remote.supported !== (input.remote.addressing === 'none');
}

export const assertNotificationPermissionSnapshot =
  typia.createAssertEquals<NotificationPermissionSnapshot>();
export const assertNotificationPermissionResult =
  typia.createAssertEquals<NotificationPermissionResult>();
export const isNotificationPermissionResult = typia.createEquals<NotificationPermissionResult>();
const assertNotificationEndpointRegistrationShape =
  typia.createAssertEquals<NotificationEndpointRegistration>();

/** Validates a registration's shape and that `Intl` knows its `timeZone`, which quiet hours read. */
export function assertNotificationEndpointRegistration(
  input: unknown,
): NotificationEndpointRegistration {
  const registration = assertNotificationEndpointRegistrationShape(input);
  if (registration.timeZone !== undefined && !isValidNotificationTimeZone(registration.timeZone)) {
    throw new TypeError(`Unknown time zone in the registration: ${registration.timeZone}`);
  }
  return registration;
}
const assertLocalNotificationRequestShape = withStrictTimes(
  'local reminder request',
  typia.createAssertEquals<LocalNotificationRequest>(),
  notificationTimeFields.LocalNotificationRequest,
);

/** Validates a local reminder request, including a root-relative `route`. */
export function assertLocalNotificationRequest(input: unknown): LocalNotificationRequest {
  const request = assertLocalNotificationRequestShape(input);
  const error = request.route === undefined
    ? undefined
    : notificationRouteError('The local reminder route', request.route);
  if (error !== undefined) {
    throw new TypeError(error);
  }
  return request;
}
export const assertLocalScheduleResult = typia.createAssertEquals<LocalScheduleResult>();
export const assertLocalNotificationEntry = withStrictTimes(
  'local reminder entry',
  typia.createAssertEquals<LocalNotificationEntry>(),
  notificationTimeFields.LocalNotificationEntry,
);
const assertNotificationEventShape = typia.createAssertEquals<NotificationEvent>();
const isNotificationEventShape = typia.createEquals<NotificationEvent>();
const assertNotificationEventEnvelopeShape =
  typia.createAssertEquals<NotificationEventEnvelope>();
const isNotificationEventEnvelopeShape = typia.createEquals<NotificationEventEnvelope>();

/** Validates an event; an `endpoint-changed` registration follows `assertNotificationEndpointRegistration`. */
export function assertNotificationEvent(input: unknown): NotificationEvent {
  const event = assertNotificationEventShape(input);
  if (event.type === 'endpoint-changed') {
    assertNotificationEndpointRegistration(event.registration);
  }
  return event;
}

export function isNotificationEvent(input: unknown): input is NotificationEvent {
  return isNotificationEventShape(input) && hasKnownRegistrationTimeZone(input);
}

/** Validates an envelope; its event follows `assertNotificationEvent`. */
export function assertNotificationEventEnvelope(input: unknown): NotificationEventEnvelope {
  const envelope = assertNotificationEventEnvelopeShape(input);
  assertNotificationEvent(envelope.event);
  return envelope;
}

export function isNotificationEventEnvelope(input: unknown): input is NotificationEventEnvelope {
  return isNotificationEventEnvelopeShape(input) && hasKnownRegistrationTimeZone(input.event);
}

function hasKnownRegistrationTimeZone(event: NotificationEvent): boolean {
  return event.type !== 'endpoint-changed'
    || event.registration.timeZone === undefined
    || isValidNotificationTimeZone(event.registration.timeZone);
}
export const assertNotificationConsentRecord = withStrictTimes(
  'consent record',
  typia.createAssertEquals<NotificationConsentRecord>(),
  notificationTimeFields.NotificationConsentRecord,
);
export const assertNotificationNotice = withStrictTimes(
  'notice',
  typia.createAssertEquals<NotificationNotice>(),
  notificationTimeFields.NotificationNotice,
);

/**
 * Validates a `notices.recordShown` input: a listed notice as is, or exactly
 * its name (kind, record kind and time, `dueBy`), with no other key in either
 * form. The time parses strictly with an offset, and `dueBy` is a date that
 * exists.
 */
export const assertRecordNotificationNoticeInput = withStrictTimes(
  'notice to record',
  typia.createAssertEquals<RecordNotificationNoticeInput>(),
  notificationTimeFields.RecordNotificationNoticeInput,
);
export const assertNotificationDeliveryProviderEntry =
  typia.createAssertEquals<NotificationDeliveryProviderEntry>();
const assertNotificationDeploymentShape = typia.createAssertEquals<NotificationDeployment>();

/** Options of `assertNotificationDeployment`. */
export interface AssertNotificationDeploymentOptions {
  /**
   * Accept placeholders, for a validator that reports them itself
   * (`notificationDeploymentPlaceholders`) next to the catalog's issues. A
   * backend never sets it.
   */
  readonly allowPlaceholders?: boolean;
}

/**
 * The fields of a deployment under the Korean rules that still hold a
 * template placeholder (`isNotificationPlaceholderText`): the advertising
 * sender's name and contact and the opt-out line, which every advertising
 * push carries there. Under `none`, or without `advertisingRules`, no push
 * carries them, so none is reported.
 */
export function notificationDeploymentPlaceholders(
  deployment: NotificationDeployment,
): readonly ('advertisingSender.name' | 'advertisingSender.contact' | 'advertisingOptOutLine')[] {
  if (deployment.advertisingRules !== 'kr') {
    return [];
  }
  const texts = [
    ['advertisingSender.name', deployment.advertisingSender?.name],
    ['advertisingSender.contact', deployment.advertisingSender?.contact],
    ['advertisingOptOutLine', deployment.advertisingOptOutLine],
  ] as const;
  return texts
    .filter(([, value]) => value !== undefined && isNotificationPlaceholderText(value))
    .map(([field]) => field);
}

/**
 * Validates deployment settings: a `timeZone` that `Intl` knows, which quiet
 * hours read, and under the Korean rules an advertising sender and opt-out
 * line that are not template placeholders
 * (`notificationDeploymentPlaceholders`). A backend built from a refused
 * deployment does not start, so a starter's placeholder contact never
 * reaches an advertising push.
 */
export function assertNotificationDeployment(
  input: unknown,
  options: AssertNotificationDeploymentOptions = {},
): NotificationDeployment {
  const deployment = assertNotificationDeploymentShape(input);
  if (deployment.timeZone !== undefined && !isValidNotificationTimeZone(deployment.timeZone)) {
    throw new TypeError(`Unknown time zone in the deployment: ${deployment.timeZone}`);
  }
  // Under kr the Korean rules fix the refresh; elsewhere it must be one the scheduler can follow.
  const refreshIssues = notificationConsentRefreshIssues(
    resolveNotificationConsentRefresh(deployment),
  );
  if (refreshIssues.length > 0) {
    throw new TypeError(
      `Invalid consent refresh in the deployment: ${refreshIssues
        .map((issue) => `${issue.path}: ${issue.message}`)
        .join('; ')}`,
    );
  }
  const placeholders = options.allowPlaceholders === true
    ? []
    : notificationDeploymentPlaceholders(deployment);
  if (placeholders.length > 0) {
    throw new TypeError(
      `The deployment still has a placeholder in ${placeholders.join(', ')}: `
        + 'replace it with the real value before the backend starts.',
    );
  }
  return deployment;
}
const assertNotificationTopicDefinitionShape =
  typia.createAssertEquals<NotificationTopicDefinition>();

/** Validates a topic definition's shape and the rules of `notificationTopicDefinitionIssues`. */
export function assertNotificationTopicDefinition(input: unknown): NotificationTopicDefinition {
  const topic = assertNotificationTopicDefinitionShape(input);
  const issues = notificationTopicDefinitionIssues(topic);
  if (issues.length > 0) {
    throw new TypeError(
      `Invalid notification topic ${topic.id}: ${issues
        .map((issue) => `${issue.path}: ${issue.message}`)
        .join('; ')}`,
    );
  }
  return topic;
}
export const assertNotificationBridgeGetCapabilitiesPayload =
  typia.createAssertEquals<NotificationBridgeGetCapabilitiesPayload>();
const assertNotificationBridgeGetCapabilitiesResultShape =
  typia.createAssertEquals<NotificationBridgeGetCapabilitiesResult>();

/** Validates a `getCapabilities` answer, whose block follows `assertNotificationCapabilities`. */
export function assertNotificationBridgeGetCapabilitiesResult(
  input: unknown,
): NotificationBridgeGetCapabilitiesResult {
  const result = assertNotificationBridgeGetCapabilitiesResultShape(input);
  assertNotificationCapabilities(result.capabilities);
  return result;
}
export const assertNotificationBridgeGetPermissionPayload =
  typia.createAssertEquals<NotificationBridgeGetPermissionPayload>();
export const assertNotificationBridgeGetPermissionResult = assertNotificationPermissionSnapshot;
export const assertNotificationBridgeRequestPermissionPayload =
  typia.createAssertEquals<NotificationBridgeRequestPermissionPayload>();
export const assertNotificationBridgeRequestPermissionResult = assertNotificationPermissionResult;
export const assertNotificationBridgeRevokePermissionPayload =
  assertNotificationBridgeRequestPermissionPayload;
export const assertNotificationBridgeRevokePermissionResult = assertNotificationPermissionResult;
export const assertNotificationBridgeRegisterPayload =
  typia.createAssertEquals<NotificationBridgeRegisterPayload>();
const assertNotificationBridgeRegisterResultShape =
  typia.createAssertEquals<NotificationBridgeRegisterResult>();

/** Validates a `register` answer, whose registration follows `assertNotificationEndpointRegistration`. */
export function assertNotificationBridgeRegisterResult(
  input: unknown,
): NotificationBridgeRegisterResult {
  const result = assertNotificationBridgeRegisterResultShape(input);
  if (result.registration !== null) {
    assertNotificationEndpointRegistration(result.registration);
  }
  return result;
}
export const assertNotificationBridgeScheduleLocalPayload = assertLocalNotificationRequest;
export const assertNotificationBridgeScheduleLocalResult = assertLocalScheduleResult;
export const assertNotificationBridgeCancelLocalPayload =
  typia.createAssertEquals<NotificationBridgeCancelLocalPayload>();
export const assertNotificationBridgeCancelLocalResult =
  typia.createAssertEquals<NotificationBridgeCancelLocalResult>();
export const assertNotificationBridgeListLocalPayload =
  typia.createAssertEquals<NotificationBridgeListLocalPayload>();
export const assertNotificationBridgeListLocalResult = withStrictTimes(
  'listLocal result',
  typia.createAssertEquals<NotificationBridgeListLocalResult>(),
  notificationTimeFields.NotificationBridgeListLocalResult,
);
export const assertNotificationBridgeOpenSettingsPayload =
  typia.createAssertEquals<NotificationBridgeOpenSettingsPayload>();
export const assertNotificationBridgeOpenSettingsResult =
  typia.createAssertEquals<NotificationBridgeOpenSettingsResult>();

// Backend bridge validators: the shape with typia, then the strict time
// fields and the registration's zone as the provider validators read them.

export const assertNotificationBackendBridgeGetSessionPayload =
  typia.createAssertEquals<NotificationBackendBridgeGetSessionPayload>();
export const assertNotificationBackendBridgeGetSessionResult =
  typia.createAssertEquals<NotificationBackendBridgeGetSessionResult>();
export const assertNotificationBackendBridgeRecordConsentPayload = withStrictTimes(
  'recordConsent payload',
  typia.createAssertEquals<NotificationBackendBridgeRecordConsentPayload>(),
  notificationTimeFields.NotificationBackendBridgeRecordConsentPayload,
);
export const assertNotificationBackendBridgeRecordConsentResult = withStrictTimes(
  'recordConsent result',
  typia.createAssertEquals<NotificationBackendBridgeRecordConsentResult>(),
  notificationTimeFields.NotificationBackendBridgeRecordConsentResult,
);
export const assertNotificationBackendBridgeListConsentPayload =
  typia.createAssertEquals<NotificationBackendBridgeListConsentPayload>();
export const assertNotificationBackendBridgeListConsentResult = withStrictTimes(
  'listConsent result',
  typia.createAssertEquals<NotificationBackendBridgeListConsentResult>(),
  notificationTimeFields.NotificationBackendBridgeListConsentResult,
);
const assertNotificationBackendBridgeRegisterEndpointPayloadShape =
  typia.createAssertEquals<NotificationBackendBridgeRegisterEndpointPayload>();

/** Validates a `registerEndpoint` payload, whose registration follows `assertNotificationEndpointRegistration`. */
export function assertNotificationBackendBridgeRegisterEndpointPayload(
  input: unknown,
): NotificationBackendBridgeRegisterEndpointPayload {
  const payload = assertNotificationBackendBridgeRegisterEndpointPayloadShape(input);
  assertNotificationEndpointRegistration(payload.registration);
  return payload;
}
export const assertNotificationBackendBridgeRegisterEndpointResult =
  typia.createAssertEquals<NotificationBackendBridgeRegisterEndpointResult>();
export const assertNotificationBackendBridgeUnregisterEndpointPayload =
  typia.createAssertEquals<NotificationBackendBridgeUnregisterEndpointPayload>();
export const assertNotificationBackendBridgeUnregisterEndpointResult =
  typia.createAssertEquals<NotificationBackendBridgeUnregisterEndpointResult>();
export const assertNotificationBackendBridgeSetReminderPayload = withStrictTimes(
  'setReminder payload',
  typia.createAssertEquals<NotificationBackendBridgeSetReminderPayload>(),
  notificationTimeFields.NotificationBackendBridgeSetReminderPayload,
);
export const assertNotificationBackendBridgeSetReminderResult =
  typia.createAssertEquals<NotificationBackendBridgeSetReminderResult>();
export const assertNotificationBackendBridgeCancelReminderPayload =
  typia.createAssertEquals<NotificationBackendBridgeCancelReminderPayload>();
export const assertNotificationBackendBridgeCancelReminderResult =
  typia.createAssertEquals<NotificationBackendBridgeCancelReminderResult>();
export const assertNotificationBackendBridgeListNoticesPayload =
  typia.createAssertEquals<NotificationBackendBridgeListNoticesPayload>();
export const assertNotificationBackendBridgeListNoticesResult = withStrictTimes(
  'listNotices result',
  typia.createAssertEquals<NotificationBackendBridgeListNoticesResult>(),
  notificationTimeFields.NotificationBackendBridgeListNoticesResult,
);
export const assertNotificationBackendBridgeRecordNoticePayload = withStrictTimes(
  'recordNotice payload',
  typia.createAssertEquals<NotificationBackendBridgeRecordNoticePayload>(),
  notificationTimeFields.NotificationBackendBridgeRecordNoticePayload,
);
export const assertNotificationBackendBridgeRecordNoticeResult =
  typia.createAssertEquals<NotificationBackendBridgeRecordNoticeResult>();

// v1 compatibility (RFC "Migration and PR plan").

/**
 * v1 status for a topic's v2 permission state. `unknown` reaches this only when
 * no granted record answered for it, so it is not subscribed.
 */
export function toNotificationSubscriptionStatus(
  state: NotificationPermissionState,
): NotificationSubscriptionStatus {
  switch (state) {
    case 'granted':
      return 'subscribed';
    case 'unsupported':
      return 'unsupported';
    case 'prompt':
    case 'prompt-with-rationale':
    case 'denied':
    case 'blocked':
    case 'unknown':
    case 'action-required':
      return 'not-subscribed';
  }
}

/** v1 result for a v2 permission outcome; a missing outcome is `unavailable`. */
export function toNotificationSubscriptionResult(
  outcome: NotificationPermissionOutcome | undefined,
): NotificationSubscriptionResult {
  switch (outcome) {
    case 'granted':
    case 'already-granted':
      return 'subscribed';
    case 'denied':
    case 'blocked':
      return 'rejected';
    case 'dismissed':
    case 'action-required':
    case 'unavailable':
    case undefined:
      return 'unavailable';
  }
}

/**
 * Serves v1 `NotificationSubscriptionAdapter` callers from the v2 runtime, so
 * reads see backend records (RFC "Migration and PR plan" table).
 *
 * - `catalog` holds the topics resolved for the runtime's target, as the
 *   runtime reads them (`resolveNotificationTopicsForTarget` in
 *   `@mpgd/catalog`). A v1 topic that is not among them, because the catalog
 *   does not declare it or the target does not map it, reads
 *   `configuration-required` and requests `unavailable`. So does an entry
 *   that still carries a catalog's `targets`, which names no single target.
 * - Reads map a failure whose code is `NOTIFICATIONS_CONFIGURATION_REQUIRED`
 *   to `configuration-required`, whether it is a `NotificationError`, another
 *   `PlatformOperationError`, or a bridge error with that `code`, and rethrow
 *   other failures.
 * - Requests run with `gesture: true`, as v1 callers ask from a player
 *   action, and any thrown error answers `unavailable`.
 */
export function toNotificationSubscriptionAdapter(
  runtime: Pick<NotificationRuntime, 'getPermission' | 'requestPermission'>,
  catalog: readonly Pick<NotificationTopicDefinition, 'id'>[],
): NotificationSubscriptionAdapter {
  const declares = (topic: NotificationTopic): boolean =>
    catalog.some((entry) =>
      entry.id === topic && !Object.prototype.hasOwnProperty.call(entry, 'targets'));
  return {
    async getStatus(topic) {
      if (!declares(topic)) {
        return 'configuration-required';
      }
      try {
        const snapshot = await runtime.getPermission({ topics: [topic] });
        return toNotificationSubscriptionStatus(notificationPermissionStateOf(snapshot, topic));
      } catch (error) {
        if (notificationFailureCode(error) === 'NOTIFICATIONS_CONFIGURATION_REQUIRED') {
          return 'configuration-required';
        }
        throw error;
      }
    },
    async requestSubscription(topic) {
      if (!declares(topic)) {
        return 'unavailable';
      }
      try {
        const result = await runtime.requestPermission({ topics: [topic], gesture: true });
        return toNotificationSubscriptionResult(
          Object.prototype.hasOwnProperty.call(result.outcomes, topic)
            ? result.outcomes[topic]
            : undefined,
        );
      } catch {
        return 'unavailable';
      }
    },
  };
}

/**
 * The notifications code a failure carries: a `NotificationError`, another
 * `PlatformOperationError`, or a bridge error that kept only its `code`.
 */
function notificationFailureCode(error: unknown): NotificationErrorCode | undefined {
  let code: unknown;
  try {
    code =
      typeof error === 'object' && error !== null ? (error as { readonly code?: unknown }).code : undefined;
  } catch {
    // A getter or Proxy trap that throws: no code.
    return undefined;
  }
  return isNotificationErrorCode(code) ? code : undefined;
}
