import {
  assertNotificationConsentRecord,
  assertNotificationDeployment,
  assertNotificationEndpointRegistration,
  assertRecordNotificationNoticeInput,
  createNotificationNoticeIdempotencyKey,
  createNotificationReminderIdempotencyKey,
  evaluateNotificationDelivery,
  evaluateNotificationReminderConsent,
  fillNotificationTemplate,
  isNotificationTimestamp,
  isSameNotificationNotice,
  isValidNotificationTimeZone,
  latestNotificationConsent,
  listNotificationNotices,
  normalizeNotificationTimestamp,
  notificationContentSource,
  NotificationError,
  notificationKeyIssue,
  notificationNoticeCopyIssues,
  notificationNoticePushFrom,
  notificationNoticeTopic,
  notificationOverdueConsentRefreshes,
  notificationProviderCarriesNotices,
  notificationRefreshedConsentKinds,
  notificationRequiredNoticeVariants,
  notificationReservedKeyPrefix,
  notificationSendFingerprint,
  notificationShellRenderedAdvertisingTargets,
  notificationTemplateDataIssue,
  notificationUpcomingReconfirmations,
  resolveNotificationNoticePolicy,
  toSeoulCalendarDate,
  type NotificationConsentRecord,
  type NotificationDeliveryDecision,
  type NotificationDeliveryHistoryEntry,
  type NotificationDeliveryOutcome,
  type NotificationDeliveryRefusal,
  type NotificationDeployment,
  type NotificationNotice,
  type NotificationNoticeIdentity,
  type NotificationPermissionState,
  type NotificationResolvedCopy,
  type NotificationTemplateData,
  type NotificationTopicDeclaration,
} from '@mpgd/platform/notifications';

import {
  createNotificationBatchBarrier,
  createNotificationLimiter,
  isInsideNotificationHoldWindow,
  parseNotificationBulkRequest,
  type NotificationBulkDeliverOptions,
  type NotificationBulkDeliveryResult,
  type NotificationBulkNotAttemptedReason,
  type NotificationBulkRecipientResult,
} from './bulk.js';
import {
  resolveCatalogNotificationCopy,
  resolveNotificationCopy,
  resolveNotificationCopyByLocale,
  type NotificationCopyResolver,
} from './copy.js';
import {
  fcmInstallationIdRefusal,
  notificationExpiredProviderCode,
  type NotificationRemoteDeliveryAnswer,
  type NotificationRemoteDeliveryRequest,
  type NotificationRemoteRecipient,
} from './delivery-provider.js';
import {
  notificationHistoryRetentionDays,
  type NotificationProviderRegistry,
  type NotificationProviderRegistrySnapshot,
  type NotificationServiceCatalog,
  type RegisteredNotificationProvider,
} from './registry.js';
import {
  bestNotificationOutcome,
  formatNotificationInstant,
  isNotificationRowAbandoned,
  isNotificationRowDue,
  notificationAmbiguousReplayHours,
  notificationSendOutcome,
  type NotificationConsentRecordInput,
  type NotificationNoticeChannel,
  type NotificationNoticeCheck,
  type NotificationPurgeCounts,
  type NotificationRateLimitState,
  type NotificationScheduleEntry,
  type NotificationSendOrigin,
  type NotificationSendRow,
  type NotificationStore,
  type NotificationStoredEndpoint,
  type NotificationStoredReminder,
  type NotificationStoredSend,
  type NotificationStoredSendRequest,
  type NotificationVersionedScheduleEntry,
  type NotificationVersionedSend,
} from './store.js';
import { describeError as describe } from './text.js';

/**
 * The notifications v2 server (RFC "Server"): consent records and the notices
 * API, the endpoint registry bound to the game-services session, and sends
 * through the idempotency ledger, the pure policy gate
 * (`evaluateNotificationDelivery` from `@mpgd/platform/notifications`), and
 * the delivery providers.
 *
 * - **Sessions.** Every player call names the authenticated session; the
 *   installation id is the session's, never a request field.
 * - **Sends.** A send is validated, bound to its fingerprint, and answered
 *   from its key state. A new key resolves its recipients (every usable
 *   endpoint of a device provider, or the platform identity), checks the gate
 *   once for each, and stores one row per recipient the gate allows or
 *   defers. Each allowed row is then a dispatch job: inline, or through the
 *   queue, and the gate runs again when the job makes the provider call.
 * - **Answers.** `accepted` delivers, `unregistered` invalidates the
 *   endpoint, `rate-limited` defers with backoff for at most 24 hours,
 *   `rejected` is not stored (with `agreement` it records a provider denial),
 *   and `ambiguous` keeps the claim for the lease.
 * - **Replays.** `dispatchDue` replays rows that came due: deferred rows, and
 *   every in-flight row whose lease ended (a queued job that was lost, a
 *   holder that failed before the call, an ambiguous answer). Ambiguous
 *   replays stop a day after the first attempt. A direct caller may also
 *   replay its own platform rows by sending the key again after the lease.
 *   Due rows go out at no more than each provider's registry `rate`, through
 *   the queue when one is bound and inline otherwise.
 * - **Scheduler.** `runScheduler` turns due server reminders into
 *   `reminder:` sends and, where notices are owed, pushes each consent notice
 *   nobody recorded from the day its policy pushes it (seven days before its
 *   `dueBy` under the Korean rules) as a `notice:` send of the catalog's
 *   notice topic; both then leave as due rows. A refused
 *   notice push backs off, doubling from an hour to a day.
 * - **Consent history.** Each write compacts the player's history: records
 *   no rule reads any more are deleted a day after they were written.
 */

const secondMs = 1000;
const dayMs = 86_400 * secondMs;
const keyRetentionMs = 30 * dayMs;
const endpointStaleMs = 60 * dayMs;
const endpointPurgeDelayMs = 30 * dayMs;
const historyRetentionMs = notificationHistoryRetentionDays * dayMs;
const rateLimitGiveUpMs = dayMs;
const defaultRetryAfterSeconds = 60;
const defaultClaimLeaseSeconds = 300;
/** Conditional writes retried before a call answers that the ledger is busy. */
const maxLedgerAttempts = 8;
/** Settling an answer the provider already gave is retried harder, so it is not replayed. */
const maxCompleteAttempts = 24;
/** How long after the first attempt an ambiguous delivery is replayed. */
const ambiguousReplayMs = notificationAmbiguousReplayHours * 3_600_000;
/** The longest wait between ambiguous replays. */
const maxAmbiguousLeaseMs = 3_600_000;
/** Longest accepted text for ids, locales, links, and versions. */
const maxTextLength = 2048;
/** Longest accepted device address value. */
const maxAddressLength = 4096;
/** Longest row key: a send key, a colon, and an installation id that percent-encoding can grow ninefold. */
const maxRowKeyLength = maxTextLength + 1 + 9 * maxTextLength;
/** Largest consent evidence envelope, as JSON. */
const maxEvidenceBytes = 16_384;
/** How long a scheduler item waits after a failure that may pass. */
const schedulerRetryMs = 60 * secondMs;
/** How often a notice check looks again while a push of it waits in the ledger. */
const noticeRecheckMs = 3_600_000;
/** The first wait after a refused notice push; it doubles, up to a day. */
const noticeBackoffMs = 3_600_000;
/** Records no rule reads are kept this long, for the daily cap, and then deleted. */
const consentCompactionMs = dayMs;
const noticesEntryId = 'notices';
/** How much wall time one scheduler run may use by default. */
const defaultSchedulerBudgetMs = 20_000;
const reminderEntryPrefix = 'reminder:';
const reminderEntryId = (key: string): string => `${reminderEntryPrefix}${key}`;
/** How far through the gate a set-time refusal got: the furthest step is the one answered. */
const reminderRefusalRank = {
  'permission-required': 1,
  'request-missing': 2,
  'preference-off': 2,
  'advertising-consent-missing': 3,
} as const;
/**
 * Client-written consent records a player may add per rolling day. It is
 * generous: it only stops a client that writes in a loop, since every send
 * reads the player's whole history. It is checked before the write, so
 * concurrent writes may pass it by a few.
 */
export const maxClientNotificationConsentRecordsPerDay = 200;
/**
 * Pending server reminders a player may keep, as many as iOS keeps local
 * notifications. Replacing a pending one is always allowed; a new key past
 * it answers `capacity-exceeded`. The count is read before the write, so
 * sets that race may pass it by a few, as the daily consent cap may.
 */
export const maxPendingNotificationReminders = 64;
/** How far ahead a server reminder may be set; a later `fireAt` is refused. */
export const notificationReminderHorizonDays = 90;

/** An authenticated game-services session, as the deployment's identity service resolves it. */
export interface NotificationSession {
  readonly player: string;
  /** Stable for the session's life (its refresh family); its end unbinds what it registered. */
  readonly sessionId: string;
  /** The guest session's installation id. */
  readonly installationId: string;
  /**
   * When the session ends on its own, RFC 3339; endpoints it registered
   * count as unbound from then. Each call moves their stored end to a later
   * one (or clears it when this is absent), never to an earlier one.
   */
  readonly expiresAt?: string;
}

/** A send request from the game's server (never from a client). */
export interface NotificationDeliverInput {
  readonly idempotencyKey: string;
  readonly player: string;
  readonly topic: string;
  /** One provider; without it the send goes to every provider the player has a recipient on. */
  readonly provider?: string;
  readonly templateData?: Readonly<Record<string, string | number | boolean>>;
  /** Untrusted routing data the open carries. */
  readonly data?: Readonly<Record<string, string>>;
  readonly locale?: string;
  /** A post or comment id for providers whose sends need one (Devvit). */
  readonly link?: string;
}

/** One recipient's delivery to run: a send key and its row. */
export interface NotificationDispatchJob {
  readonly sendKey: string;
  readonly provider: string;
  readonly rowKey: string;
}

/** A queue that runs each job later through `NotificationService.dispatch` (a Cloudflare Queue). */
export interface NotificationDispatchQueue {
  enqueue(jobs: readonly NotificationDispatchJob[]): Promise<void>;
}

export interface CreateNotificationServiceInput {
  readonly store: NotificationStore;
  readonly registry: NotificationProviderRegistry;
  readonly catalog: NotificationServiceCatalog;
  readonly deployment?: NotificationDeployment;
  /**
   * The recipient id of a platform-user provider for a player, from the
   * player's authenticated identity on that platform; `undefined` when the
   * player has none.
   */
  readonly resolvePlatformRecipient?: (input: {
    readonly provider: string;
    readonly player: string;
  }) => string | undefined | Promise<string | undefined>;
  /**
   * Chooses a send's title and body per recipient locale where the content
   * comes from copy (not a mapping's own text or a host template): reminders,
   * consent notices, and direct sends alike. It replaces the default,
   * `resolveCatalogNotificationCopy` (the catalog's `copy`, falling back to
   * the language and then `defaultLocale`); a resolver that wants that
   * fallback calls it. No copy skips the recipient as `unavailable:
   * copy-missing`, and a resolver that throws is retried as a host that
   * cannot answer is.
   */
  readonly resolveCopy?: NotificationCopyResolver;
  /**
   * Runs dispatch jobs later, so a fan-out never exceeds one invocation's
   * subrequest limit. Without it every job runs inline before `deliver`
   * answers.
   */
  readonly queue?: NotificationDispatchQueue;
  readonly now?: () => string;
  /**
   * A monotonic clock in milliseconds that bounds one scheduler run's wall
   * time (`runScheduler`'s `budgetMs`); `performance.now()` by default.
   */
  readonly elapsedMs?: () => number;
  /** Jitter for repeated rate-limit backoff, in [0, 1). */
  readonly random?: () => number;
  /** How long a claim holds a delivery before another worker may replay it; 300 by default. */
  readonly claimLeaseSeconds?: number;
  /** Errors the service handles without failing the call, such as a queue that refused a job. */
  readonly onError?: (
    error: unknown,
    context: {
      readonly operation: string;
      readonly sendKey?: string;
      readonly provider?: string;
      readonly rowKey?: string;
      /**
       * True when the error is a delivery provider's own failure, whose
       * message may quote a device token or a credential: log its name only.
       */
      readonly fromProvider?: boolean;
    },
  ) => void;
}

export interface NotificationDueResult {
  readonly sendKey: string;
  /** The send's result after the replay. */
  readonly outcome: NotificationDeliveryOutcome;
}

/** A server reminder as a game sets it (RFC `reminders.set`, with the time already in the request). */
export interface NotificationReminderInput {
  readonly key: string;
  readonly topic: string;
  /** RFC 3339 with an explicit offset. */
  readonly fireAt: string;
  readonly templateData?: NotificationTemplateData;
  /** A post or comment id for providers whose sends need a link (Devvit). */
  readonly link?: string;
}

/** What setting a server reminder answers: stored, or the refusal of gate steps 3 to 5. */
export type NotificationReminderSetStatus =
  | 'scheduled'
  | 'replaced'
  | 'permission-required'
  | 'request-missing'
  | 'preference-off'
  | 'advertising-consent-missing'
  /** The player keeps `maxPendingNotificationReminders` pending reminders already. */
  | 'capacity-exceeded'
  /** No provider the player can be reached on maps the topic for its target. */
  | 'unavailable';

export interface NotificationService {
  /** The registry entries and served targets the backend publishes. */
  providers(): NotificationProviderRegistrySnapshot;
  /**
   * Appends a consent record for the session's player, dated by the backend.
   * A repeat of the player's latest permission, agreement, or preference
   * record for the same kind and topic answers that record unwritten; an
   * `advertising` or `night` record is always written, even a repeat, and
   * counts toward the cap. A player past
   * `maxClientNotificationConsentRecordsPerDay` gets a
   * `NotificationConsentRateLimitError`.
   */
  recordConsent(session: NotificationSession, record: unknown): Promise<NotificationConsentRecord>;
  listConsent(session: NotificationSession): Promise<readonly NotificationConsentRecord[]>;
  /**
   * Binds a device registration to the session's installation and player, or
   * keeps a platform-user registration's locale and zone. `target` names the
   * catalog target whose mapping applies to the device when two targets share
   * a provider (FCM on `android` and `ios`).
   */
  registerEndpoint(
    session: NotificationSession,
    input: { readonly registration: unknown; readonly target?: string },
  ): Promise<void>;
  /** Unbinds the session's installation from the session's player (one provider, or all). */
  unregisterEndpoint(
    session: NotificationSession,
    input?: { readonly provider?: string },
  ): Promise<void>;
  /** The session ended (logout, revocation): every endpoint it registered is unbound. */
  endSession(input: { readonly sessionId: string }): Promise<void>;
  /**
   * The session player's listed notices; none unless the deployment applies
   * the Korean rules or a consent refresh of its own.
   */
  listNotices(session: NotificationSession): Promise<readonly NotificationNotice[]>;
  /** Records a listed notice the game showed; a notice that is not listed changes nothing. */
  recordNoticeShown(
    session: NotificationSession,
    notice: unknown,
    input?: { readonly channel?: Exclude<NotificationNoticeChannel, 'push'> },
  ): Promise<void>;
  /** One send through the ledger, the gate, and the providers. */
  deliver(input: unknown): Promise<NotificationDeliveryOutcome>;
  /**
   * A bulk send (RFC open question 5): one topic to many players through one
   * provider, each recipient a single send with its own key
   * (`<idempotencyKey>:<encodeURIComponent(player)>`), ledger row, and gate
   * check, made immediately before its batch's provider call. Recipients the
   * gate refuses never reach the provider. A provider with a bulk capability
   * gets one `sendBatch` call per batch of allowed recipients (one `send`
   * each below its `minRecipients` or inside its hold window); any other
   * provider gets one `send` per recipient. The same call retried answers
   * recipients already sent from the ledger and sends only the rest.
   *
   * It is an operator action from the game's server, like `deliver`: never
   * serve it to a client session. `options` are the host's bounds: no batch
   * starts after `budgetMs`, and recipients past `maxRecipients` attempts, or
   * past the provider's `rate` budget, answer `not-attempted`. A recipient
   * answered from the ledger is no attempt, though its key is still read:
   * resend only the `not-attempted` recipients to keep a retry small.
   */
  deliverBulk(
    input: unknown,
    options?: NotificationBulkDeliverOptions,
  ): Promise<NotificationBulkDeliveryResult>;
  /** Runs one queued dispatch job; a job that is no longer due does nothing. */
  dispatch(job: NotificationDispatchJob): Promise<void>;
  /**
   * Replays up to `limit` sends with a due row, at no more than each
   * provider's registry `rate`: through the queue when one is bound (each
   * row is taken for its lease and enqueued), inline otherwise. One failing
   * send never stops the others.
   */
  dispatchDue(input?: { readonly limit?: number }): Promise<{
    readonly results: readonly NotificationDueResult[];
    readonly failed: number;
  }>;
  /**
   * Sets the session player's server reminder (RFC "Reminders"). Gate steps
   * 3 to 5 run first against the backend's records, the device permission
   * each endpoint reported, or the host read, for any provider the player
   * can be reached on; a refusal stores nothing. Otherwise the reminder with
   * this key is stored or replaced, and a send of the previous one that
   * still waits (deferred, or in flight with no live claim) is stopped. A
   * row a holder has claimed is left so an acceptance the provider already
   * took can be recorded; that holder does not call the provider if the
   * reminder was cancelled or replaced before the call.
   */
  setReminder(
    session: NotificationSession,
    input: unknown,
  ): Promise<{ readonly status: NotificationReminderSetStatus }>;
  /**
   * Removes the session player's reminder with this key and stops a send of
   * it that still waits; answers whether either existed.
   */
  cancelReminder(
    session: NotificationSession,
    input: unknown,
  ): Promise<{ readonly cancelled: boolean }>;
  /**
   * One scheduler run, in rounds: each takes up to `limit` due schedule
   * entries (server reminders become `reminder:` sends; each player's notice
   * check pushes the consent notices owed by now), then `dispatchDue` with
   * the same `limit`. Rounds go on while a round filled a batch and got
   * somewhere, until `budgetMs` of wall time (20 seconds by default) is used.
   * Answers each send it touched with its result after the run, in the order
   * it first touched them.
   */
  runScheduler(input?: { readonly limit?: number; readonly budgetMs?: number }): Promise<{
    readonly results: readonly NotificationDueResult[];
    readonly failed: number;
  }>;
  /** Forgets keys after 30 days, the history past the limit windows, and dead or stale endpoints. */
  purge(): Promise<NotificationPurgeCounts>;
}

/**
 * A player wrote more consent records than one rolling day allows. It is
 * retryable after `retryAfterSeconds`, when the oldest counted record leaves
 * the window.
 */
export class NotificationConsentRateLimitError extends NotificationError {
  readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds: number) {
    super('NOTIFICATIONS_TEMPORARILY_UNAVAILABLE', {
      message: `Too many consent records today; retry in ${retryAfterSeconds} s.`,
    });
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** A gate caller error (such as missing template data): the send cannot be made as asked. */
class NotificationSendInputError extends Error {
  override readonly name = 'NotificationSendInputError';
}

/**
 * The copy resolver could not answer. Retryable, like a host that cannot
 * answer, but a send's first check fails as a whole on it: copy is resolved
 * per locale, so skipping only the recipients of one locale would store a
 * send that never reaches them.
 */
class NotificationCopyUnavailableError extends NotificationError {
  constructor(topic: string, options: { readonly cause: unknown }) {
    super('NOTIFICATIONS_TEMPORARILY_UNAVAILABLE', {
      message: `The copy resolver could not answer for topic ${topic}.`,
      cause: options.cause,
    });
  }
}

/**
 * The provider accepted or may have sent, but storing its answer failed. It
 * is retryable for the caller, who answers from the ledger by the same key;
 * the row itself recovers through the due replay once its lease ends, since
 * a queue job never replays an attempted row.
 */
class NotificationSettleError extends NotificationError {
  constructor(options: { readonly cause: unknown }) {
    super('NOTIFICATIONS_TEMPORARILY_UNAVAILABLE', {
      message: 'The provider answered, but the answer could not be stored; the send key answers from the ledger.',
      cause: options.cause,
    });
  }
}

interface Recipient {
  readonly provider: RegisteredNotificationProvider;
  readonly rowKey: string;
  readonly installationId?: string;
  readonly endpoint?: NotificationStoredEndpoint;
  readonly platformId?: string;
  readonly resolved: boolean;
  readonly target?: string;
  readonly locale?: string;
  readonly timeZone?: string;
}

/** What the gate reads of a player's consent: the records, and the notices given where step 5 reads them. */
interface RecipientConsent {
  readonly records: readonly NotificationConsentRecord[];
  readonly noticesGiven?: readonly NotificationNoticeIdentity[];
}

/** Copy resolver answers kept for one invocation (`copyFor`). */
type NotificationCopyCache = Map<string, Promise<NotificationResolvedCopy>>;

/** The cache key of one resolver answer: topic, provider, target, locale, notice variant, and template data. */
function copyCacheKey(
  topic: string,
  provider: string,
  target: string | undefined,
  locale: string | undefined,
  origin: NotificationSendOrigin,
  templateData: NotificationTemplateData | undefined,
): string {
  return JSON.stringify([
    topic,
    provider,
    target ?? null,
    locale ?? null,
    origin.kind === 'notice' ? origin.variant : null,
    templateData === undefined
      ? null
      : Object.entries(templateData).sort(([left], [right]) => (left < right
          ? -1
          : left > right
            ? 1
            : 0)),
  ]);
}

type RowChange =
  | { readonly kind: 'remove' }
  | { readonly kind: 'set'; readonly row: NotificationSendRow };

type RunMode = 'job' | 'retry' | 'due';

export function createNotificationService(
  input: CreateNotificationServiceInput,
): NotificationService {
  const { store, registry, catalog } = input;
  const deployment = input.deployment === undefined
    ? undefined
    : assertNotificationDeployment(input.deployment);
  // The notices the deployment owes: the Korean ones under kr, else its consent refresh.
  const noticePolicy = resolveNotificationNoticePolicy(deployment);
  /** Whether an overdue re-confirmation pauses advertising (gate step 5), so an advertising send reads the notices given. */
  const refreshPauses = notificationRefreshedConsentKinds
    .some((kind) => noticePolicy?.refresh[kind]?.onOverdue === 'pause');
  /** The notice policy a check settles under: a check settled under another one runs again at the next registration. */
  const noticePolicyKey = JSON.stringify(noticePolicy ?? null);
  /** Whether the policy pushes any re-confirmation, so a registration may start a notice check. */
  const refreshPushes = notificationRefreshedConsentKinds
    .some((kind) => noticePolicy?.refresh[kind]?.pushLeadDays !== undefined);
  const leaseSeconds = input.claimLeaseSeconds ?? defaultClaimLeaseSeconds;
  // Checked in seconds: 0.5 is a whole number of milliseconds but no lease.
  if (!Number.isInteger(leaseSeconds) || leaseSeconds <= 0 || leaseSeconds * secondMs > dayMs) {
    throw new TypeError('claimLeaseSeconds must be a whole number of seconds up to one day.');
  }
  const leaseMs = leaseSeconds * secondMs;
  /** The claim lease after `attempts` ambiguous attempts: doubling, up to an hour (or the lease, if longer). */
  const ambiguousLeaseMs = (attempts: number): number =>
    Math.min(leaseMs * 2 ** Math.min(attempts, 16), Math.max(leaseMs, maxAmbiguousLeaseMs));
  const random = input.random ?? Math.random;
  const resolveCopy = input.resolveCopy ?? resolveCatalogNotificationCopy;
  /**
   * A project's resolver answers text the backend cannot check ahead of the
   * send: its placeholders are checked against the send's data when it
   * answers, and a reminder's set time checks no catalog copy.
   */
  const customCopy = input.resolveCopy !== undefined;
  const noticeTopic = catalog.notices?.topic;
  if (catalog.notices !== undefined) {
    // Only the variants the deployment's notices are given in.
    const issues = notificationNoticeCopyIssues(
      catalog.notices.copy,
      catalog.defaultLocale,
      'notices.copy',
      notificationRequiredNoticeVariants(deployment),
    );
    if (typeof noticeTopic !== 'string' || noticeTopic.length === 0 || issues.length > 0) {
      throw new TypeError(
        `The catalog's notices block needs its topic and copy by the catalog rules: ${issues
          .map((issue) => `${issue.path}: ${issue.message}`)
          .join('; ')}`,
      );
    }
  }
  const longestWindowMs = Math.max(
    dayMs,
    ...registry.providers.flatMap((provider) =>
      (provider.entry.limits ?? []).map((limit) => limit.windowSeconds * secondMs)),
  );
  const nowMs = (): number => {
    const at = (input.now ?? (() => new Date().toISOString()))();
    return Date.parse(normalizeNotificationTimestamp(at));
  };
  const report = (
    error: unknown,
    operation: string,
    context: string | { readonly sendKey: string; readonly provider?: string; readonly rowKey?: string } = {
      sendKey: '',
    },
    fromProvider = false,
  ): void => {
    const where = typeof context === 'string' ? { sendKey: context } : context;
    try {
      input.onError?.(error, {
        operation,
        ...(where.sendKey === '' ? {} : { sendKey: where.sendKey }),
        ...(where.provider === undefined ? {} : { provider: where.provider }),
        ...(where.rowKey === undefined ? {} : { rowKey: where.rowKey }),
        ...(fromProvider ? { fromProvider } : {}),
      });
    } catch {
      // A failing error hook must not change the call's answer.
    }
  };

  // Topics.

  /**
   * The catalog targets from which a recipient's topic is read: the target
   * its registration named while the provider still serves it, else every
   * target the provider serves, in order.
   */
  const candidateTargetsOf = (
    provider: RegisteredNotificationProvider,
    target: string | undefined,
  ): readonly string[] =>
    target !== undefined && provider.targets.includes(target) ? [target] : provider.targets;
  /** The topic as declared for the recipient's target, else for the provider's first target that declares it. */
  const topicFor = (
    provider: RegisteredNotificationProvider,
    target: string | undefined,
    topicId: string,
    origin: NotificationSendOrigin,
  ): NotificationTopicDeclaration | undefined => {
    for (const candidate of candidateTargetsOf(provider, target)) {
      const topic = catalog.topicsFor(candidate).find((declared) => declared.id === topicId);
      if (topic !== undefined) {
        // A notice says only its variant of notices.copy.
        return origin.kind === 'notice' && catalog.notices !== undefined
          ? notificationNoticeTopic(topic, catalog.notices.copy, origin.variant)
          : topic;
      }
    }
    return undefined;
  };
  /**
   * The copy the resolver answers for a recipient's send. It is asked only
   * once the gate, deciding with `copyStandIn`, allowed the recipient with
   * content from copy (`notificationContentSource` is `catalog`), so the
   * stand-in never reaches a provider.
   *
   * `cache` lives for one invocation (one `deliver`, one queued job, one
   * `dispatchDue`, or one scheduler run) and keeps one answer per topic,
   * provider, target, locale, notice variant, and template data, so the
   * recipients and rows that share them share one resolver call, and a
   * send's first check and its provider call in the same invocation do too.
   * The template data is part of the key because the resolver is given it.
   *
   * A `NotificationError` the resolver throws keeps its own code and passes
   * through (the Worker's cron budget does); any other throw is a copy
   * outage (`NotificationCopyUnavailableError`). An answer that cannot be
   * sent is reported and is no copy.
   */
  const copyFor = async (
    recipient: Recipient,
    request: NotificationStoredSendRequest,
    origin: NotificationSendOrigin,
    cache: NotificationCopyCache,
  ): Promise<NotificationResolvedCopy> => {
    const topic = topicFor(recipient.provider, recipient.target, request.topic, origin);
    if (topic === undefined) {
      return {};
    }
    const provider = recipient.provider.entry.provider;
    const locale = request.locale ?? recipient.locale;
    const key = copyCacheKey(
      topic.id,
      provider,
      recipient.target,
      locale,
      origin,
      request.templateData,
    );
    let resolved = cache.get(key);
    if (resolved === undefined) {
      resolved = (async () => {
        let resolution: Awaited<ReturnType<typeof resolveNotificationCopy>>;
        try {
          resolution = await resolveNotificationCopy(resolveCopy, {
            topic,
            provider,
            ...(locale === undefined ? {} : { locale }),
            defaultLocale: catalog.defaultLocale,
            ...(request.templateData === undefined ? {} : { templateData: request.templateData }),
            ...(origin.kind === 'notice' ? { notice: { variant: origin.variant } } : {}),
          });
        } catch (error) {
          if (error instanceof NotificationError) {
            throw error;
          }
          throw new NotificationCopyUnavailableError(topic.id, { cause: error });
        }
        return checkedCopy(resolution, topic.id, request.idempotencyKey, provider, locale, request.templateData);
      })();
      cache.set(key, resolved);
    }
    return resolved;
  };
  /** A resolver's answer as the gate takes it: no copy (reported) when it is missing or cannot be filled. */
  const checkedCopy = (
    resolution: Awaited<ReturnType<typeof resolveNotificationCopy>>,
    topicId: string,
    sendKey: string,
    provider: string,
    locale: string | undefined,
    templateData: NotificationTemplateData | undefined,
  ): NotificationResolvedCopy => {
    const where = { sendKey, provider };
    if (resolution.copy === undefined) {
      // Reported, so a missing translation is not only a quiet copy-missing.
      report(
        new TypeError(
          `Topic ${topicId}: ${resolution.issue ?? `no copy for ${locale ?? catalog.defaultLocale}`}.`,
        ),
        'copy.resolve',
        where,
      );
      return {};
    }
    if (customCopy) {
      try {
        fillNotificationTemplate(resolution.copy.title, templateData);
        fillNotificationTemplate(resolution.copy.body, templateData);
      } catch (error) {
        // The project's text needs a value this send does not carry.
        report(new TypeError(`Topic ${topicId}: ${describe(error)}`), 'copy.resolve', where);
        return {};
      }
    }
    return { copy: resolution.copy };
  };
  /**
   * A bulk send's copy, up front (BK1): one `resolveNotificationCopyByLocale`
   * call for the locales its recipients name (the send's `locale`, or each
   * recipient's own), stored in the invocation's `cache` under the keys
   * `copyFor` reads, so planning, the provider call, and the flush-time
   * gate check share each locale group's one answer. A recipient whose
   * locale comes from its registration joins its group through the same
   * cache. Only for a platform-user provider whose content comes from copy
   * (a host template or a mapping's own text asks no resolver). It runs
   * when the first recipient needs a send (`ensureCopies` in `deliverBulk`),
   * so a retry whose recipients were all sent never asks the resolver. A
   * resolver that throws here is reported and caches nothing: each locale
   * group is then asked when a recipient the gate allows needs it, and a
   * failure there fails that group's recipients, retryable.
   */
  const primeBulkCopies = async (
    provider: RegisteredNotificationProvider,
    request: { readonly topic: string; readonly idempotencyKey: string; readonly templateData?: NotificationTemplateData },
    locales: readonly (string | undefined)[],
    cache: NotificationCopyCache,
  ): Promise<void> => {
    if (provider.entry.addressing !== 'platform-user') {
      return;
    }
    const origin: NotificationSendOrigin = { kind: 'send' };
    const topic = topicFor(provider, undefined, request.topic, origin);
    if (
      topic === undefined ||
      notificationContentSource(topic, provider.entry.content) !== 'catalog'
    ) {
      return;
    }
    const id = provider.entry.provider;
    const keyOf = (locale: string | undefined) =>
      copyCacheKey(topic.id, id, undefined, locale, origin, request.templateData);
    const wanted = [...new Set(locales)].filter((locale) => !cache.has(keyOf(locale)));
    if (wanted.length === 0) {
      return;
    }
    let resolved: Awaited<ReturnType<typeof resolveNotificationCopyByLocale>>;
    try {
      resolved = await resolveNotificationCopyByLocale(resolveCopy, {
        topic,
        provider: id,
        defaultLocale: catalog.defaultLocale,
        ...(request.templateData === undefined ? {} : { templateData: request.templateData }),
        locales: wanted,
      });
    } catch (error) {
      // The up-front answers are an optimization: a failure caches nothing,
      // so each locale group is asked again only when a recipient the gate
      // allows needs it (`copyFor`), and a locale of refused recipients never
      // fails the others.
      report(error, 'copy.resolve.bulk', { sendKey: request.idempotencyKey, provider: id });
      return;
    }
    for (const locale of wanted) {
      cache.set(
        keyOf(locale),
        Promise.resolve(
          checkedCopy(
            resolved.get(locale) ?? {},
            topic.id,
            request.idempotencyKey,
            id,
            locale,
            request.templateData,
          ),
        ),
      );
    }
  };
  const refuseNoticeTopic = (topic: string): void => {
    if (noticeTopic !== undefined && topic === noticeTopic) {
      throw invalidInput(
        `Topic ${topic} is reserved for consent notices, which only the scheduler sends.`,
      );
    }
  };

  // Notices.

  const noticesOf = async (player: string, at: number): Promise<readonly NotificationNotice[]> =>
    noticePolicy === undefined
      ? []
      : listNotificationNotices(
          await store.listConsent(player),
          await store.listNoticesGiven(player),
          formatNotificationInstant(at),
          noticePolicy,
        );
  const noticeListed = async (
    player: string,
    notice: NotificationNoticeIdentity,
    at: number,
  ): Promise<boolean> =>
    (await noticesOf(player, at)).some((listed) => isSameNotificationNotice(listed, notice));

  // Recipients (gate step 2).

  /**
   * Whether an endpoint's topic may be read from a target whose pushes need
   * the shell to render advertising (Android), as `topicFor` picks it: the
   * named target while the provider serves it, else any target it serves.
   */
  const mayNeedShellRendering = (
    provider: RegisteredNotificationProvider,
    target: string | undefined,
  ): boolean =>
    candidateTargetsOf(provider, target)
      .some((candidate) => notificationShellRenderedAdvertisingTargets.includes(candidate));
  /**
   * Whether a device endpoint shows the actions a push carries: where its
   * topic may come from a target that needs the shell to render advertising
   * (Android), only when its latest registration said the shell does;
   * elsewhere (iOS's category) always. Gate step 1 refuses advertising
   * under `kr` to an endpoint without `true`.
   */
  const endpointActionsOf = (
    provider: RegisteredNotificationProvider,
    endpoint: NotificationStoredEndpoint,
  ): { readonly endpointShowsActions: boolean } => ({
    endpointShowsActions: !mayNeedShellRendering(provider, endpoint.target)
      || endpoint.address.rendersAdvertising === true,
  });
  const usable = (endpoint: NotificationStoredEndpoint, at: number): boolean =>
    endpoint.status === 'valid'
    && at - Date.parse(endpoint.lastRegisteredAt) < endpointStaleMs
    && (endpoint.sessionExpiresAt === undefined || Date.parse(endpoint.sessionExpiresAt) > at);
  const deviceRecipient = (
    provider: RegisteredNotificationProvider,
    sendKey: string,
    endpoint: NotificationStoredEndpoint,
  ): Recipient => ({
    provider,
    rowKey: `${sendKey}:${encodeURIComponent(endpoint.installationId)}`,
    installationId: endpoint.installationId,
    endpoint,
    resolved: true,
    ...(endpoint.target === undefined ? {} : { target: endpoint.target }),
    ...(endpoint.locale === undefined ? {} : { locale: endpoint.locale }),
    ...(endpoint.timeZone === undefined ? {} : { timeZone: endpoint.timeZone }),
  });
  const platformRecipient = async (
    provider: RegisteredNotificationProvider,
    request: NotificationStoredSendRequest,
  ): Promise<Recipient> => {
    let id: string | undefined;
    try {
      id = await input.resolvePlatformRecipient?.({
        provider: provider.entry.provider,
        player: request.player,
      });
    } catch (error) {
      // An identity service that cannot answer now is retried, as a host read is.
      throw new NotificationError('NOTIFICATIONS_TEMPORARILY_UNAVAILABLE', {
        message: `The platform recipient of provider ${provider.entry.provider} could not be resolved.`,
        cause: error,
      });
    }
    const registration = await store.getPlatformRegistration({
      player: request.player,
      provider: provider.entry.provider,
    });
    const platformId = typeof id === 'string' && id.length > 0 ? id : undefined;
    return {
      provider,
      rowKey: request.idempotencyKey,
      ...(platformId === undefined ? {} : { platformId }),
      resolved: platformId !== undefined,
      ...(registration?.locale === undefined ? {} : { locale: registration.locale }),
      ...(registration?.timeZone === undefined ? {} : { timeZone: registration.timeZone }),
    };
  };
  /**
   * Every recipient of a send: one per usable endpoint (installation-id
   * order) of each device provider, the platform identity of each
   * platform-user provider, over the named provider or every provider. When
   * no provider has a recipient, one unresolved recipient per provider, so
   * the gate still answers its earlier steps (`topic-unknown` before
   * `no-endpoint`). A consent notice goes only through providers that can
   * carry it (`notificationProviderCarriesNotices`).
   */
  const recipientsOf = async (
    request: NotificationStoredSendRequest,
    at: number,
    origin: NotificationSendOrigin,
  ): Promise<readonly Recipient[]> => {
    let scope: readonly RegisteredNotificationProvider[] = registry.providers;
    if (request.provider !== undefined) {
      const named = registry.provider(request.provider);
      scope = named === undefined ? [] : [named];
    }
    if (origin.kind === 'notice') {
      scope = scope.filter((provider) => notificationProviderCarriesNotices(provider.entry));
    }
    // Providers are independent: resolve them together, then keep the order.
    const perProvider = await Promise.all(scope.map(async (
      provider,
    ): Promise<readonly Recipient[]> => {
      if (provider.entry.addressing !== 'device') {
        return [await platformRecipient(provider, request)];
      }
      const endpoints = (await store.listEndpoints({
        player: request.player,
        provider: provider.entry.provider,
      }))
        .filter((endpoint) => usable(endpoint, at))
        .sort((left, right) => compareText(left.installationId, right.installationId));
      return endpoints.length === 0
        ? [{ provider, rowKey: request.idempotencyKey, resolved: false }]
        : endpoints.map((endpoint) => deviceRecipient(provider, request.idempotencyKey, endpoint));
    }));
    const resolved = perProvider.flat().filter((recipient) => recipient.resolved);
    const unresolved = perProvider.flat().filter((recipient) => !recipient.resolved);
    return resolved.length > 0 ? resolved : unresolved;
  };
  /** A stored row's recipient on replay: its endpoint now, unresolved once it is gone or moved. */
  const recipientOfRow = async (
    provider: RegisteredNotificationProvider,
    request: NotificationStoredSendRequest,
    row: NotificationSendRow,
    at: number,
  ): Promise<Recipient> => {
    if (row.installationId === undefined) {
      return platformRecipient(provider, request);
    }
    const endpoint = await store.getEndpoint({
      provider: provider.entry.provider,
      installationId: row.installationId,
    });
    return endpoint !== undefined && endpoint.player === request.player && usable(endpoint, at)
      ? deviceRecipient(provider, request.idempotencyKey, endpoint)
      : { provider, rowKey: row.key, installationId: row.installationId, resolved: false };
  };

  // Gate inputs.

  /**
   * The sends the gate counts for a recipient on `provider`, oldest first,
   * within the longest limit window: delivered sends, and sends another
   * holder is sending or may have sent (an attempted in-flight row). Each
   * send counts once, on `provider` when it reached it there, so one send
   * delivered through two providers is one send for the topic's cap. The
   * send being made is left out, including its earlier delivery to another
   * endpoint, and so is an in-flight send claimed after `self`: of two sends
   * claimed together, the earlier one (then the lower key) is the one the
   * other counts, so a cap of one still lets one through. A claim counts
   * from the moment it is taken, before its own gate has run: a send the
   * gate then holds can defer another for a while, which is the price of
   * never letting two through a cap of one.
   *
   * The attempts a stop kept (`keepAttempts`) of one send (its key and
   * content) count as that send, once, from the latest on each provider. While
   * the ledger still holds the send, they join its other entries, after
   * them, so an acceptance on their provider sets the time, and never count
   * against the send itself. Once the ledger no longer holds the send, or
   * holds another send of other content at its key, they count as a send of
   * their own. The send being made and the in-flight sends are known; any
   * other send a kept attempt names is read once.
   */
  const loadHistory = async (
    player: string,
    excluding: { readonly key: string; readonly fingerprint: string },
    at: number,
    self?: { readonly key: string; readonly claimedAt: number },
  ): Promise<SendHistory> => {
    const bySend = new Map<string, NotificationDeliveryHistoryEntry[]>();
    const add = (sendKey: string, entry: NotificationDeliveryHistoryEntry): void => {
      bySend.set(sendKey, [...(bySend.get(sendKey) ?? []), entry]);
    };
    // The sends in flight first: an acceptance or a stop writes the row's
    // delivery-history record before the row leaves them, so an attempt
    // settled or dropped between the two reads is still in one of them.
    const inFlight = await store.listInFlightSends(player);
    const delivered = await store.listHistory({
      player,
      since: formatNotificationInstant(at - longestWindowMs),
    });
    /** The content of each send a kept attempt may belong to; `undefined` when the ledger has none. */
    const contentOf = new Map<string, string | undefined>([[excluding.key, excluding.fingerprint]]);
    for (const send of inFlight) {
      contentOf.set(send.key, send.fingerprint);
    }
    for (const sent of delivered) {
      const named = keptAttemptOf(sent.sendKey)?.sendKey;
      if (named !== undefined && !contentOf.has(named)) {
        contentOf.set(named, (await store.getSend(named))?.send.fingerprint);
      }
    }
    /**
     * The latest kept attempt of each send on each provider: an older one is
     * never the one counted, also where another provider's row falls back
     * to the send's earliest entry (`historyOn`).
     */
    const kept = new Map<string, { readonly sendKey: string; readonly entry: NotificationDeliveryHistoryEntry }>();
    for (const sent of delivered) {
      const entry = { provider: sent.provider, topic: sent.topic, at: sent.at };
      const attempt = keptAttemptOf(sent.sendKey);
      if (attempt === undefined) {
        if (sent.sendKey !== excluding.key) {
          add(sent.sendKey, entry);
        }
        continue;
      }
      // The send in the ledger when it has this content, else the kept attempts' own send.
      const fingerprint = contentOf.get(attempt.sendKey);
      const joins = fingerprint !== undefined
        && notificationKeptAttemptSend(attempt.sendKey, fingerprint) === attempt.send;
      const sendKey = joins ? attempt.sendKey : attempt.send;
      const slot = JSON.stringify([sendKey, sent.provider]);
      const seen = kept.get(slot);
      if (seen === undefined || Date.parse(sent.at) > Date.parse(seen.entry.at)) {
        kept.set(slot, { sendKey, entry });
      }
    }
    for (const send of inFlight) {
      if (send.key === excluding.key) {
        continue;
      }
      for (const row of send.rows) {
        if (row.state.status !== 'in-flight' || !row.state.attempted) {
          continue;
        }
        const claimedAt = Date.parse(row.state.attemptedAt ?? send.changedAt);
        if (
          self !== undefined
          && (claimedAt > self.claimedAt || (claimedAt === self.claimedAt && send.key > self.key))
        ) {
          continue;
        }
        add(send.key, {
          provider: row.provider,
          topic: send.request.topic,
          at: formatNotificationInstant(claimedAt),
        });
      }
    }
    // After the send's own entries: an acceptance on their provider sets the time.
    for (const { sendKey, entry } of kept.values()) {
      if (sendKey !== excluding.key) {
        add(sendKey, entry);
      }
    }
    return bySend;
  };

  /**
   * Keeps what the gate counts of rows about to be dropped. An attempted
   * in-flight row (a claim that may have reached the provider: its answer
   * was ambiguous or never came) has no delivery history, and `loadHistory`
   * counts it only while it exists. Each provider such a row is on gets a
   * delivery-history record at its latest attempt there (when the gate
   * counted it from; `changedAt`, the send's time before any later claim,
   * stands in for a row without one), under a kept-attempt key
   * (`notificationKeptAttemptKey`: the send's key and content, and the
   * attempt's time), not the send key: a later acceptance of the send, or
   * of a reminder set again at the same key and time with other content,
   * still writes its own record, and so does a later attempt of the same
   * send. `loadHistory` counts every kept attempt of a send as one send, at
   * its latest, and with the send itself while the ledger holds it (a row
   * delivered to another endpoint, or a holder that won the race against
   * the drop and was accepted). The store ignores a second record of the
   * same key and provider, so a retried drop writes nothing new. Written
   * before the drop: a failure leaves the rows, which the gate still counts.
   * Only the record is kept; the dropped rows are never replayed. Only the
   * scheduler's own sends (a reminder's or a notice's) leave one: no other
   * send's record is read as a kept attempt (`keptAttemptOf`).
   */
  const keepAttempts = async (
    send: NotificationStoredSend,
    rows: readonly NotificationSendRow[],
    changedAt: string = send.changedAt,
  ): Promise<void> => {
    if (!keepsAttempts(send.key)) {
      return;
    }
    const latest = new Map<string, number>();
    for (const row of rows) {
      if (row.state.status !== 'in-flight' || !row.state.attempted) {
        continue;
      }
      const at = Date.parse(row.state.attemptedAt ?? changedAt);
      const seen = latest.get(row.provider);
      if (seen === undefined || at > seen) {
        latest.set(row.provider, at);
      }
    }
    for (const [provider, at] of latest) {
      await store.addHistory({
        sendKey: notificationKeptAttemptKey(
          notificationKeptAttemptSend(send.key, send.fingerprint),
          at,
        ),
        provider,
        player: send.request.player,
        topic: send.request.topic,
        at: formatNotificationInstant(at),
      });
    }
  };
  const readServerPermission = async (
    provider: RegisteredNotificationProvider,
    request: NotificationStoredSendRequest,
  ): Promise<NotificationPermissionState | undefined> => {
    if (!provider.entry.permission.serverReadable) {
      return undefined;
    }
    try {
      const state = await provider.delivery.readPermission?.({
        player: request.player,
        topic: request.topic,
      });
      if (state === undefined) {
        throw new TypeError(`Provider ${provider.entry.provider} answered no permission.`);
      }
      return state;
    } catch (error) {
      // A host that cannot answer now is retried, whatever the error's class.
      throw new NotificationError('NOTIFICATIONS_TEMPORARILY_UNAVAILABLE', {
        message: `The host could not answer the send-time permission read for provider ${provider.entry.provider}.`,
        cause: error,
      });
    }
  };
  /**
   * For a provider whose permission the server reads, the gate's answer
   * when a step before the permission step refuses (the topic, the channel,
   * the purpose, the recipient, the link): that answer needs no host read,
   * so a host outage cannot turn it into a retry. `evaluate` runs the gate
   * with a stand-in permission, which only the later steps read; its history
   * and time do not matter to the earlier ones. Any other answer, or an
   * error, means the real read decides.
   */
  const earlyRefusal = (
    provider: RegisteredNotificationProvider,
    evaluate: (standIn: NotificationPermissionState) => ReturnType<typeof decide>,
  ): ReturnType<typeof decide> | undefined => {
    if (!provider.entry.permission.serverReadable) {
      return undefined;
    }
    let early: ReturnType<typeof decide>;
    try {
      early = evaluate('granted');
    } catch {
      return undefined;
    }
    return early.decision.status !== 'allowed' && earlyGateReasons.has(early.decision.reason)
      ? early
      : undefined;
  };
  /**
   * The notices given to each player, read once per invocation (keyed by
   * its copy cache), so a send's first check and its provider call in one
   * invocation, or a bulk send's batch, read them once. A reused list can
   * only miss a notice recorded since, which pauses rather than sends.
   */
  const givenByInvocation = new WeakMap<
    NotificationCopyCache,
    Map<string, Promise<readonly NotificationNoticeIdentity[]>>
  >();
  /**
   * The player's consent records, with the notices given to them when an
   * overdue re-confirmation may pause the send (gate step 5): the send may
   * be advertising, the refresh policy pauses, and some re-confirmation
   * could be overdue within a day of `at` whatever was given. Only then is
   * the second read made; otherwise no notice can matter, and none is
   * passed as given.
   */
  const consentOf = async (
    player: string,
    topicId: string,
    origin: NotificationSendOrigin,
    recipients: readonly Recipient[],
    at: number,
    copies: NotificationCopyCache,
  ): Promise<RecipientConsent> => {
    const records = await store.listConsent(player);
    // A recipient that did not resolve answers `no-endpoint` before step 5.
    const advertising = refreshPauses && recipients.some((recipient) =>
      recipient.resolved
      && topicFor(recipient.provider, recipient.target, topicId, origin)?.purpose === 'advertising');
    if (!advertising || noticePolicy === undefined) {
      return { records };
    }
    const { refresh } = noticePolicy;
    const pausable = notificationOverdueConsentRefreshes(records, [], formatNotificationInstant(at + dayMs), refresh)
      .some((kind) => refresh[kind]?.onOverdue === 'pause');
    if (!pausable) {
      return { records, noticesGiven: [] };
    }
    let cache = givenByInvocation.get(copies);
    if (cache === undefined) {
      cache = new Map();
      givenByInvocation.set(copies, cache);
    }
    const held = cache;
    let given = held.get(player);
    if (given === undefined) {
      given = store.listNoticesGiven(player);
      held.set(player, given);
      // A failed read is not kept: the next check reads again.
      given.catch(() => held.delete(player));
    }
    return { records, noticesGiven: await given };
  };
  const decide = (
    request: NotificationStoredSendRequest,
    origin: NotificationSendOrigin,
    recipient: Recipient,
    consent: RecipientConsent,
    history: readonly NotificationDeliveryHistoryEntry[],
    serverPermission: NotificationPermissionState | undefined,
    at: number,
    resolvedCopy?: NotificationResolvedCopy,
  ): { readonly decision: NotificationDeliveryDecision; readonly topic: NotificationTopicDeclaration | undefined } => {
    const topic = topicFor(recipient.provider, recipient.target, request.topic, origin);
    const locale = request.locale ?? recipient.locale;
    try {
      return {
        topic,
        decision: evaluateNotificationDelivery({
          entry: recipient.provider.entry,
          ...(deployment === undefined ? {} : { deployment }),
          topic,
          recipientResolved: recipient.resolved,
          ...(request.link === undefined ? {} : { link: request.link }),
          consent: consent.records,
          ...(consent.noticesGiven === undefined ? {} : { noticesGiven: consent.noticesGiven }),
          ...(serverPermission === undefined ? {} : { serverPermission }),
          ...(recipient.endpoint === undefined ? {} : { endpointPermission: recipient.endpoint.permission }),
          ...(recipient.endpoint === undefined ? {} : endpointActionsOf(recipient.provider, recipient.endpoint)),
          history,
          at: formatNotificationInstant(at),
          ...(recipient.timeZone === undefined ? {} : { timeZone: recipient.timeZone }),
          ...(locale === undefined ? {} : { locale }),
          defaultLocale: catalog.defaultLocale,
          ...(request.templateData === undefined ? {} : { templateData: request.templateData }),
          ...(resolvedCopy === undefined ? {} : { resolvedCopy }),
        }),
      };
    } catch (error) {
      if (error instanceof TypeError) {
        throw new NotificationSendInputError(error.message, { cause: error });
      }
      throw error;
    }
  };

  // Ledger.

  const newToken = (): string => globalThis.crypto.randomUUID();
  /** A stored send, unless its retention ended (then it is forgotten). */
  const lookup = async (key: string, at: number) => {
    const held = await store.getSend(key);
    if (held !== undefined && at - Date.parse(held.send.changedAt) >= keyRetentionMs) {
      await store.updateSend({ key, version: held.version, send: undefined });
      return undefined;
    }
    return held;
  };
  const rowsWith = (
    send: NotificationStoredSend,
    row: NotificationSendRow,
    change: RowChange,
  ): NotificationSendRow[] =>
    send.rows.flatMap((candidate) => {
      if (candidate.key !== row.key || candidate.provider !== row.provider) {
        return [candidate];
      }
      return change.kind === 'remove' ? [] : [change.row];
    });
  const nextRateLimit = (
    prior: NotificationRateLimitState | undefined,
    retryAfterSeconds: number | undefined,
    at: number,
  ): { readonly until: string; readonly state: NotificationRateLimitState } | undefined => {
    const since = prior === undefined ? at : Date.parse(prior.since);
    const deadline = since + rateLimitGiveUpMs;
    if (at >= deadline) {
      return undefined;
    }
    const answered = retryAfterSeconds !== undefined && Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
      ? retryAfterSeconds
      : undefined;
    const delaySeconds = prior?.delaySeconds ?? answered ?? defaultRetryAfterSeconds;
    const attempts = prior?.attempts ?? 0;
    // The first deferral waits the provider's delay; later ones back off
    // exponentially from it, with up to 25% jitter so retries spread out, and
    // never wait less than the provider asks this time.
    const draw = random();
    const jitter = attempts === 0 || !Number.isFinite(draw)
      ? 1
      : 1 + Math.min(Math.max(draw, 0), 0.999) * 0.25;
    const delayMs = Math.max(
      delaySeconds * 2 ** attempts * secondMs * jitter,
      (answered ?? 0) * secondMs,
    );
    return {
      until: formatNotificationInstant(Math.min(Math.ceil(at + delayMs), deadline)),
      state: { since: formatNotificationInstant(since), delaySeconds, attempts: attempts + 1 },
    };
  };
  /** What the provider is asked to send for one allowed recipient. */
  const deliveryRequestOf = (
    recipient: Recipient,
    request: NotificationStoredSendRequest,
    topic: NotificationTopicDeclaration,
    decision: Extract<NotificationDeliveryDecision, { readonly status: 'allowed' }>,
    at: number,
  ): NotificationRemoteDeliveryRequest => {
    const mappedLink = topic.mapping?.['link'];
    const link = request.link ?? (typeof mappedLink === 'string' ? mappedLink : undefined);
    const target: NotificationRemoteRecipient = recipient.endpoint !== undefined
      ? {
          kind: 'device',
          installationId: recipient.endpoint.installationId,
          address: recipient.endpoint.address,
        }
      : { kind: 'platform-user', id: recipient.platformId ?? '' };
    const locale = request.locale ?? recipient.locale;
    return {
      idempotencyKey: recipient.rowKey,
      sendKey: request.idempotencyKey,
      provider: recipient.provider.entry.provider,
      player: request.player,
      topic,
      recipient: target,
      content: decision.content,
      ...(decision.expiresAt === undefined ? {} : { expiresAt: decision.expiresAt }),
      ...(request.templateData === undefined ? {} : { templateData: request.templateData }),
      ...(request.data === undefined ? {} : { data: request.data }),
      ...(link === undefined ? {} : { link }),
      ...(locale === undefined ? {} : { locale }),
      at: formatNotificationInstant(at),
    };
  };
  /** One recipient's provider call (`send`), as one of the five answers. */
  const sendOne = async (
    provider: RegisteredNotificationProvider,
    delivery: NotificationRemoteDeliveryRequest,
  ): Promise<NotificationRemoteDeliveryAnswer> => {
    try {
      const answer: unknown = await provider.delivery.send(delivery);
      const known = deliveryAnswerOf(answer);
      if (known === undefined) {
        // A provider that broke the contract may still have sent it.
        report(
          new TypeError('The provider answered no known delivery answer.'),
          'provider.send',
          delivery.sendKey,
        );
        return { status: 'ambiguous' };
      }
      return known;
    } catch (error) {
      // The provider may have sent it: one rule for every failure it cannot prove.
      report(error, 'provider.send', delivery.sendKey, true);
      return { status: 'ambiguous' };
    }
  };
  const callProvider = (
    recipient: Recipient,
    request: NotificationStoredSendRequest,
    topic: NotificationTopicDeclaration,
    decision: Extract<NotificationDeliveryDecision, { readonly status: 'allowed' }>,
    at: number,
    // When the caller's claim on the row ends (epoch ms); a bulk batch checks it before its call.
    _claimedUntil?: number,
    // The gate again at a later instant; a bulk batch runs it just before its call.
    _regate?: (when: number) => NotificationDeliveryDecision,
  ): Promise<NotificationRemoteDeliveryAnswer> =>
    sendOne(recipient.provider, deliveryRequestOf(recipient, request, topic, decision, at));

  /**
   * The rows a new send stores, after a first gate check per recipient:
   * allowed recipients become queued rows, deferred ones deferred rows, and
   * refusals are answered but not stored. A caller error throws before
   * anything is stored. A queued row's lease ends a claim lease from now, or
   * at `queuedUntil` for a scheduler item, whose rows are due at once and
   * leave through the paced due path.
   */
  const plan = async (
    request: NotificationStoredSendRequest,
    origin: NotificationSendOrigin,
    at: number,
    queuedUntil?: number,
    copies: NotificationCopyCache = new Map(),
  ): Promise<{ readonly rows: NotificationSendRow[]; readonly refusals: NotificationDeliveryRefusal[] }> => {
    const recipients = await recipientsOf(request, at, origin);
    if (recipients.length === 0) {
      return { rows: [], refusals: [noEndpoint()] };
    }
    const consent = await consentOf(request.player, request.topic, origin, recipients, at, copies);
    const history = await loadHistory(
      request.player,
      { key: request.idempotencyKey, fingerprint: notificationSendFingerprint(request) },
      at,
    );
    const perProvider = new Map<string, {
      permission?: Promise<NotificationPermissionState | undefined>;
      readonly history: NotificationDeliveryHistoryEntry[];
    }>();
    const rows: NotificationSendRow[] = [];
    const refusals: NotificationDeliveryRefusal[] = [];
    let checked = 0;
    let hostFailure: unknown;
    for (const recipient of recipients) {
      const id = recipient.provider.entry.provider;
      let inputs = perProvider.get(id);
      if (inputs === undefined) {
        inputs = { history: historyOn(history, id) };
        perProvider.set(id, inputs);
      }
      const held = inputs;
      // One read per provider and send, made only once a recipient needs it.
      // A host that cannot answer is skipped; the send fails only when no
      // provider could be checked and none passed. The copy resolver is
      // asked only for a recipient the gate would allow, once per target and
      // locale. Its failure fails the whole check rather than skipping the
      // recipients of one locale, which would store a send that never
      // reaches them.
      let decision: NotificationDeliveryDecision;
      let resolvingCopy = false;
      try {
        const evaluate = (
          permission: NotificationPermissionState | undefined,
          resolvedCopy: NotificationResolvedCopy = copyStandIn,
        ) => decide(
          request,
          origin,
          recipient,
          consent,
          held.history,
          permission,
          at,
          resolvedCopy,
        );
        const early = earlyRefusal(recipient.provider, (standIn) => evaluate(standIn));
        const permission = early === undefined
          ? await (held.permission ??= readServerPermission(recipient.provider, request))
          : undefined;
        decision = early?.decision ?? evaluate(permission).decision;
        if (decision.status === 'allowed' && decision.content.source === 'catalog') {
          resolvingCopy = true;
          decision =
            evaluate(permission, await copyFor(recipient, request, origin, copies)).decision;
        }
        checked += 1;
      } catch (error) {
        if (
          !resolvingCopy
          && error instanceof NotificationError
          && error.code === 'NOTIFICATIONS_TEMPORARILY_UNAVAILABLE'
        ) {
          hostFailure ??= error;
          continue;
        }
        throw error;
      }
      const row = {
        key: recipient.rowKey,
        provider: id,
        ...(recipient.installationId === undefined ? {} : { installationId: recipient.installationId }),
      };
      if (decision.status === 'deferred') {
        rows.push({
          ...row,
          state: { status: 'deferred', reason: decision.reason, until: decision.until },
        });
      } else if (decision.status === 'allowed') {
        rows.push({
          ...row,
          state: {
            status: 'in-flight',
            leaseUntil: formatNotificationInstant(queuedUntil ?? at + leaseMs),
            attempted: false,
          },
        });
      } else {
        refusals.push(decision);
      }
    }
    if (checked === 0 && rows.length === 0 && hostFailure !== undefined) {
      throw hostFailure;
    }
    return { rows, refusals };
  };

  const eligible = (mode: RunMode, row: NotificationSendRow, at: number): boolean => {
    switch (mode) {
      case 'job':
        // A queued delivery runs once: a row no holder claims, either never
        // sent or taken from the due rows for the queue. An attempted row
        // keeps its claim, so it is replayed only after its lease, and never
        // once its replays ended a day after the first attempt.
        return row.state.status === 'in-flight'
          && row.state.claim === undefined
          && !(row.state.attempted
            && row.firstAttemptedAt !== undefined
            && at - Date.parse(row.firstAttemptedAt) >= ambiguousReplayMs);
      case 'retry':
        // A direct caller replays its own platform rows once their lease ended.
        return row.state.status === 'in-flight'
          && row.installationId === undefined
          && isNotificationRowDue(row, at);
      case 'due':
        return isNotificationRowDue(row, at);
    }
  };

  /**
   * Applies a row change while this claim still holds the row; a stale claim
   * changes nothing. Conditional writes that lose to another row of the same
   * send are retried with a jittered backoff, so a fan-out's workers settle
   * one after the other. `runRow` ends its claim through `endClaim`, which
   * keeps what the gate counted before it calls this.
   */
  const complete = async (
    sendKey: string,
    claimed: NotificationSendRow,
    token: string,
    change: RowChange,
    at: number,
  ): Promise<void> => {
    for (let attempt = 0; attempt < maxCompleteAttempts; attempt += 1) {
      if (attempt > 0) {
        const draw = random();
        await pause((Number.isFinite(draw) ? Math.min(Math.max(draw, 0), 1) : 0.5) * 10 * attempt);
      }
      const held = await store.getSend(sendKey);
      const row = held?.send.rows.find((candidate) =>
        candidate.key === claimed.key && candidate.provider === claimed.provider);
      if (
        held === undefined
        || row === undefined
        || row.state.status !== 'in-flight'
        || row.state.claim !== token
      ) {
        // Another holder took the row after the lease: its answer stands.
        return;
      }
      const rows = rowsWith(held.send, row, change);
      const wasDelivered = notificationSendOutcome(held.send)?.status === 'delivered';
      const next: NotificationStoredSend | undefined = rows.length === 0
        ? undefined
        : { ...held.send, rows, changedAt: formatNotificationInstant(at) };
      if (await store.updateSend({ key: sendKey, version: held.version, send: next })) {
        if (
          !wasDelivered
          && next !== undefined
          && notificationSendOutcome(next)?.status === 'delivered'
          && next.origin.kind === 'notice'
          && await noticeListed(next.request.player, next.origin.notice, at)
        ) {
          // A notice the scheduler sent is recorded once it is delivered.
          await store.addNoticeGiven({
            ...next.origin.notice,
            player: next.request.player,
            channel: 'push',
            at: formatNotificationInstant(at),
          });
        }
        return;
      }
    }
    throw busy(sendKey);
  };

  /**
   * Removes a row no claim holds, while the send is still at `held`'s
   * version: whether it did. An attempt of the row, which may have reached
   * the provider (its answer was ambiguous or never came), still counts
   * (`keepAttempts`), written before the row goes: a failure leaves the
   * row, which the gate still counts.
   */
  const dropUnclaimedRow = async (
    sendKey: string,
    held: NotificationVersionedSend,
    row: NotificationSendRow,
    at: number,
  ): Promise<boolean> => {
    await keepAttempts(held.send, [row]);
    const rows = rowsWith(held.send, row, { kind: 'remove' });
    return store.updateSend({
      key: sendKey,
      version: held.version,
      send: rows.length === 0
        ? undefined
        : { ...held.send, rows, changedAt: formatNotificationInstant(at) },
    });
  };

  /**
   * True when a reminder send must not reach the provider: its schedule entry
   * is gone, or names another time or content. Assigned once the reminder
   * helpers below exist; `runRow` only calls it after this factory returns.
   * A schedule read that fails counts as stopped, so a cancel is never
   * outlived by a replay.
   */
  let sendWasStopped: (send: NotificationStoredSend) => Promise<boolean> = async () => false;

  /**
   * Claims one row, runs the gate for it immediately before the provider
   * call, and stores the answer. Answers the row's refusal, if any.
   * A notice the game recorded since the claim, or a reminder cancelled or
   * replaced since the claim, is dropped instead of sent. Every way out
   * that changes the row goes through one helper (`dropUnclaimedRow`
   * before a claim, `endClaim` after it), which keeps the attempt the
   * change would stop the gate counting.
   */
  const runRow = async (
    sendKey: string,
    provider: string,
    rowKey: string,
    mode: RunMode,
    copies: NotificationCopyCache = new Map(),
    // A bulk send gathers its recipients' calls into one provider call.
    call: typeof callProvider = callProvider,
  ): Promise<{ readonly refusal?: NotificationDeliveryRefusal }> => {
    let claimed: {
      readonly send: NotificationStoredSend;
      readonly before: NotificationSendRow;
      /** The send's `changedAt` before this claim, which the gate counted `before` from. */
      readonly changedBefore: string;
      readonly row: NotificationSendRow;
      readonly token: string;
      readonly at: number;
    } | undefined;
    for (let attempt = 0; attempt < maxLedgerAttempts && claimed === undefined; attempt += 1) {
      const at = nowMs();
      const held = await store.getSend(sendKey);
      const row = held?.send.rows.find((candidate) =>
        candidate.key === rowKey && candidate.provider === provider);
      if (held === undefined || row === undefined || !eligible(mode, row, at)) {
        return {};
      }
      if (
        held.send.origin.kind === 'notice'
        && !await noticeListed(held.send.request.player, held.send.origin.notice, at)
      ) {
        // The game gave the notice while the push waited: it is not sent again.
        // A lost compare-and-set is retried; a row another holder claimed is
        // left for that holder, which checks again immediately before the call.
        // An earlier attempt of the push still counts (`dropUnclaimedRow`).
        if (await dropUnclaimedRow(sendKey, held, row, at)) {
          return {};
        }
        continue;
      }
      const token = newToken();
      // The replay window opens at the first claim that may reach the
      // provider; paths that prove nothing was sent write the earlier value back.
      // A replay of a row that may have been sent (an ambiguous answer, or a
      // holder that died mid-call) counts as one more ambiguous attempt, so
      // its lease grows with each replay either way.
      const replayed = row.state.status === 'in-flight' && row.state.attempted;
      const ambiguousAttempts = (row.ambiguousAttempts ?? 0) + (replayed ? 1 : 0);
      const claimedRow: NotificationSendRow = {
        ...row,
        firstAttemptedAt: row.firstAttemptedAt ?? formatNotificationInstant(at),
        ...(ambiguousAttempts === 0 ? {} : { ambiguousAttempts }),
        state: {
          status: 'in-flight',
          leaseUntil: formatNotificationInstant(at + ambiguousLeaseMs(ambiguousAttempts)),
          claim: token,
          attempted: true,
          attemptedAt: formatNotificationInstant(at),
        },
      };
      const next: NotificationStoredSend = {
        ...held.send,
        // A due replay marks the send as the scheduler's.
        scheduled: held.send.scheduled || mode === 'due',
        rows: rowsWith(held.send, row, { kind: 'set', row: claimedRow }),
        changedAt: formatNotificationInstant(at),
      };
      if (await store.updateSend({ key: sendKey, version: held.version, send: next })) {
        claimed =
          { send: next, before: row, changedBefore: held.send.changedAt, row: claimedRow, token, at };
      }
    }
    if (claimed === undefined) {
      throw busy(sendKey);
    }
    const { send, before, row, token } = claimed;
    /** Whether the provider answered this claim's call; `endClaim` reads it. */
    let answered = false;
    /**
     * The row as it was before this claim, due no sooner than a short
     * backoff from `at` (`backedOff`), for an exit that proves nothing was
     * sent. The time the gate counted its attempt from is written out
     * (`withAttemptTime`): a row stored without one counts from its send's
     * `changedAt`, which writing the row back moves to this claim's time.
     */
    const restored = (at: number): NotificationSendRow =>
      backedOff(withAttemptTime(before, claimed.changedBefore), at);
    /**
     * Ends this claim: writes `change` to its row while the claim still holds
     * it, through `settle` (`complete`; `settleQuietly` on a failure path;
     * `settleAfterCall` once the provider may have taken the send). Every
     * exit after the claim ends here, so none can skip the step before it.
     * The row this claim replays (`before`) may hold an attempt the gate
     * counts (`isCountedRow`: its answer was ambiguous or never came, so it
     * may have reached the provider). When the gate would not count the row
     * `change` leaves (it is dropped, or waits deferred: this claim's call was
     * neither accepted, which records the send, nor ambiguous, which keeps
     * the row in flight), that attempt is kept first, as a stop keeps it
     * (`keepAttempts`), at the time the gate counted it from. A row never
     * attempted leaves nothing.
     * - Before the provider is called, a record that cannot be written fails
     *   the run: nothing was sent, so the row goes back as it was, with the
     *   time the gate counted its attempt from, and the retry keeps that
     *   attempt rather than this claim.
     * - After the provider answered this claim's call (refused, or asked to
     *   wait), the row settles either way, as after an acceptance: a record
     *   that keeps failing is reported, since an undercounted limit is better
     *   than a call made again for an answer already given.
     * An `at` given as a function is read once the record is written.
     */
    const endClaim = async (
      change: RowChange,
      at: number | (() => number),
      settle: typeof complete = complete,
    ): Promise<void> => {
      if (isCountedRow(before) && (change.kind === 'remove' || !isCountedRow(change.row))) {
        const keep = (): Promise<void> => keepAttempts(send, [before], claimed.changedBefore);
        if (answered) {
          await withRetries(keep, (error) =>
            report(error, 'history.add', { sendKey, provider: row.provider, rowKey: row.key }),
          );
        } else {
          try {
            await keep();
          } catch (error) {
            await settleQuietly(
              sendKey,
              row,
              token,
              { kind: 'set', row: restored(nowMs()) },
              claimed.at,
            );
            throw error;
          }
        }
      }
      await settle(sendKey, row, token, change, typeof at === 'number' ? at : at());
    };
    const registered = registry.provider(row.provider);
    if (registered === undefined) {
      // The deployment no longer serves this provider.
      await endClaim({ kind: 'remove' }, claimed.at);
      return { refusal: noEndpoint() };
    }
    let evaluated: ReturnType<typeof decide>;
    let recipient: Recipient;
    let at: number;
    // The same gate at a later instant, with the inputs read now: a bulk batch checks it again before its call.
    let regate: (when: number) => NotificationDeliveryDecision;
    try {
      recipient = await recipientOfRow(registered, send.request, row, claimed.at);
      const consent = await consentOf(
        send.request.player,
        send.request.topic,
        send.origin,
        [recipient],
        nowMs(),
        copies,
      );
      const early = earlyRefusal(registered, (standIn) =>
        decide(send.request, send.origin, recipient, consent, [], standIn, nowMs(), copyStandIn),
      );
      const serverPermission = early === undefined
        ? await readServerPermission(registered, send.request)
        : undefined;
      at = nowMs();
      const history = early === undefined
        ? historyOn(
            await loadHistory(
              send.request.player,
              { key: sendKey, fingerprint: send.fingerprint },
              at,
              { key: sendKey, claimedAt: claimed.at },
            ),
            row.provider,
          )
        : [];
      const evaluate = (resolvedCopy: NotificationResolvedCopy) =>
        decide(
          send.request,
          send.origin,
          recipient,
          consent,
          history,
          serverPermission,
          at,
          resolvedCopy,
        );
      evaluated = early ?? evaluate(copyStandIn);
      let gatedCopy: NotificationResolvedCopy = copyStandIn;
      // The copy resolver is asked only once the gate would allow the call.
      if (
        early === undefined
        && evaluated.decision.status === 'allowed'
        && evaluated.decision.content.source === 'catalog'
      ) {
        gatedCopy = await copyFor(recipient, send.request, send.origin, copies);
        // The resolver took time: the gate decides again at the time of the
        // call, so a window that opened meanwhile (the night window) holds it.
        at = nowMs();
        evaluated = evaluate(gatedCopy);
      }
      const gated = recipient;
      const copy = gatedCopy;
      regate = (when) =>
        decide(send.request, send.origin, gated, consent, history, serverPermission, when, copy).decision;
    } catch (error) {
      if (error instanceof NotificationSendInputError) {
        // A send that cannot be made as asked fails once, not on every replay.
        await endClaim({ kind: 'remove' }, claimed.at, settleQuietly);
        throw invalidInput(error.message, error);
      }
      // Nothing was sent (a host read or the store failed): the row goes back
      // as it was, due again after a short backoff so a failing host does not
      // fill every scheduler batch.
      await endClaim({ kind: 'set', row: restored(nowMs()) }, claimed.at, settleQuietly);
      throw error;
    }
    const { decision, topic } = evaluated;
    const backoff = row.rateLimit === undefined ? {} : { rateLimit: row.rateLimit };
    const base = {
      key: row.key,
      provider: row.provider,
      ...(row.installationId === undefined ? {} : { installationId: row.installationId }),
      ...(before.firstAttemptedAt === undefined ? {} : { firstAttemptedAt: before.firstAttemptedAt }),
      ...(before.ambiguousAttempts === undefined ? {} : { ambiguousAttempts: before.ambiguousAttempts }),
    };
    if (decision.status === 'deferred') {
      // A deferred row is not counted while it waits, and a stop leaves
      // nothing of it: the attempt it replays is kept first.
      await endClaim(
        {
          kind: 'set',
          row: {
            ...base,
            ...backoff,
            state: { status: 'deferred', reason: decision.reason, until: decision.until },
          },
        },
        at,
      );
      return {};
    }
    if (decision.status !== 'allowed' || topic === undefined) {
      // The gate refuses the replay now; the attempt it replays still counts.
      await endClaim({ kind: 'remove' }, at);
      return { refusal: decision.status === 'allowed' ? noEndpoint() : decision };
    }
    const stoppedReminder = send.origin.kind === 'reminder' && await sendWasStopped(send);
    if (
      stoppedReminder
      || (send.origin.kind === 'notice'
        && !await noticeListed(send.request.player, send.origin.notice, nowMs()))
    ) {
      // Recorded, cancelled, or replaced while this claim resolved the
      // recipient, or before it: a cancel leaves a row whose claim lease
      // was live, and its replay ends here. Drop while the claim still
      // holds; a lost compare-and-set is retried until it wins or the claim
      // is gone. The earlier attempt of a stopped reminder, or of a notice
      // the game has given, may have reached the provider and still counts,
      // as `stopReminderSend` keeps it.
      await endClaim({ kind: 'remove' }, nowMs);
      return {};
    }
    const answer = await call(
      recipient,
      send.request,
      topic,
      decision,
      at,
      row.state.status === 'in-flight' ? Date.parse(row.state.leaseUntil) : undefined,
      regate,
    );
    answered = true;
    const answeredAt = nowMs();
    switch (answer.status) {
      case 'accepted':
        // Counted before the row is settled: the provider took it whatever
        // happens next. A history write that keeps failing is reported, and
        // the row still settles as delivered: an undercounted limit is
        // better than a replay that sends the push twice.
        await withRetries(
          () =>
            store.addHistory({
              sendKey,
              provider: row.provider,
              player: send.request.player,
              topic: send.request.topic,
              at: formatNotificationInstant(answeredAt),
            }),
          (error) =>
            report(error, 'history.add', { sendKey, provider: row.provider, rowKey: row.key }),
        );
        await endClaim(
          { kind: 'set', row: { ...base, state: { status: 'delivered' } } },
          answeredAt,
          settleAfterCall,
        );
        return {};
      case 'ambiguous': {
        // The provider may have sent it: the claim is kept for the lease.
        const kept = row.state.status === 'in-flight' ? row.state : undefined;
        // The first replay waits the claim lease, and each later ambiguous
        // answer doubles the wait, up to an hour: a provider without an
        // idempotency key may show every replay. The next claim counts the replay.
        const ambiguousAttempts = row.ambiguousAttempts ?? 0;
        const leaseUntil = answeredAt + ambiguousLeaseMs(ambiguousAttempts);
        // The replay window started at the claim that reached the provider (or an earlier one).
        const firstAttemptedAt = row.firstAttemptedAt ?? formatNotificationInstant(at);
        if (answer.unattributed === true) {
          report(
            new Error(
              `A bulk call reached some of its recipients without naming them${
                answer.providerCode === undefined ? '' : ` (${answer.providerCode})`
              }: the delivery stays in flight and is not replayed, so no recipient gets it twice.`,
            ),
            'dispatch.unattributed',
            { sendKey, provider: row.provider, rowKey: row.key },
          );
        } else if (isNotificationRowAbandoned({ ...row, firstAttemptedAt }, leaseUntil)) {
          report(
            new Error(
              answer.providerCode === undefined
                ? 'Ambiguous answers for a day: the delivery stays in flight and is not replayed again.'
                : `Ambiguous answers for a day (${answer.providerCode}): the delivery stays in flight and is not replayed again.`,
            ),
            'dispatch.abandoned',
            { sendKey, provider: row.provider, rowKey: row.key },
          );
        }
        await endClaim(
          {
            kind: 'set',
            row: {
              ...base,
              ...backoff,
              firstAttemptedAt,
              ...(ambiguousAttempts === 0 ? {} : { ambiguousAttempts }),
              ...(answer.unattributed === true ? { unattributed: true } : {}),
              state: {
                status: 'in-flight',
                leaseUntil: formatNotificationInstant(leaseUntil),
                claim: token,
                attempted: true,
                ...(kept?.attemptedAt === undefined ? {} : { attemptedAt: kept.attemptedAt }),
              },
            },
          },
          answeredAt,
          settleAfterCall,
        );
        return {};
      }
      case 'unregistered':
        if (recipient.endpoint !== undefined) {
          await store.invalidateEndpoint({
            provider: row.provider,
            installationId: recipient.endpoint.installationId,
            value: recipient.endpoint.address.value,
            at: formatNotificationInstant(answeredAt),
          });
        }
        // This call was refused; the attempt it replays may still have arrived.
        await endClaim({ kind: 'remove' }, answeredAt);
        return { refusal: { status: 'unavailable', reason: 'endpoint-invalid' } };
      case 'rejected':
        // A configuration rejection fails every send the same way: tell the
        // operator. A recipient or agreement refusal is the player's, and a
        // message that would arrive too late is routine; neither is an alert.
        if (
          answer.reason === 'configuration' &&
          answer.providerCode !== notificationExpiredProviderCode
        ) {
          report(
            new Error(
              `The provider rejected the delivery (configuration${
                answer.providerCode === undefined ? '' : `, ${answer.providerCode}`
              }).`,
            ),
            'provider.rejected',
            { sendKey, provider: row.provider, rowKey: row.key },
          );
        }
        if (answer.reason === 'agreement') {
          await recordProviderDenial(send.request.player, send.request.topic, answeredAt);
        }
        await endClaim({ kind: 'remove' }, answeredAt);
        return { refusal: { status: 'unavailable', reason: 'provider-rejected' } };
      case 'not-sent':
        // No call was made for it (a bulk batch left it out): the row goes
        // back as it was before this claim, due again shortly. It is not a
        // rate limit, so it neither backs off nor nears the 24-hour give-up.
        await endClaim({ kind: 'set', row: restored(answeredAt) }, answeredAt);
        return {};
      case 'rate-limited': {
        // Nothing was sent: the claim is released and the row waits. The
        // attempt it replays stops being counted once the row waits deferred
        // or is given up.
        const next = nextRateLimit(row.rateLimit, answer.retryAfterSeconds, answeredAt);
        if (next === undefined) {
          await endClaim({ kind: 'remove' }, answeredAt);
          return { refusal: { status: 'unavailable', reason: 'provider-rate-limited' } };
        }
        await endClaim(
          {
            kind: 'set',
            row: {
              ...base,
              rateLimit: next.state,
              state: { status: 'deferred', reason: 'provider-rate-limited', until: next.until },
            },
          },
          answeredAt,
        );
        return {};
      }
    }
  };

  /**
   * `complete` after the provider accepted or answered ambiguously: a
   * failure here leaves a delivery that may have happened, which is not the
   * same as nothing sent, so it is marked for `runInline`.
   */
  const settleAfterCall = async (
    sendKey: string,
    row: NotificationSendRow,
    token: string,
    change: RowChange,
    at: number,
  ): Promise<void> => {
    try {
      await complete(sendKey, row, token, change, at);
    } catch (error) {
      throw new NotificationSettleError({ cause: error });
    }
  };

  /** `complete` on a failure path: its own failure is reported, never thrown over the original. */
  const settleQuietly = async (
    sendKey: string,
    row: NotificationSendRow,
    token: string,
    change: RowChange,
    at: number,
  ): Promise<void> => {
    try {
      await complete(sendKey, row, token, change, at);
    } catch (error) {
      report(error, 'ledger.release', sendKey);
    }
  };

  /**
   * The host says the recipient has not agreed: a topic that needs an
   * agreement stops until the player agrees again. A denial already latest
   * for the topic is not written again, so repeated refusals of a topic that
   * needs no agreement do not grow the history. Two refusals settled at the
   * same moment may both write one; the latest record is a denial either way.
   */
  const recordProviderDenial = async (player: string, topic: string, at: number): Promise<void> => {
    const latest = latestNotificationConsent(
      await store.listConsent(player),
      'host-agreement',
      topic,
    );
    if (latest?.state === 'denied') {
      return;
    }
    await store.appendConsent({
      player,
      record: { kind: 'host-agreement', topic, state: 'denied', source: 'provider' },
      at: formatNotificationInstant(at),
    });
  };

  /** The send's answer after its rows ran: the stored outcome, else the best refusal. */
  const settle = async (
    sendKey: string,
    refusals: readonly NotificationDeliveryRefusal[],
  ): Promise<NotificationDeliveryOutcome> => {
    const held = await store.getSend(sendKey);
    const stored = held === undefined ? undefined : notificationSendOutcome(held.send);
    return stored ?? bestNotificationOutcome(refusals) ?? noEndpoint();
  };

  /**
   * Runs rows one after the other. One row's failure does not stop the
   * others: its row stays due, and the failure is reported. A caller error
   * is thrown once every row ran, and so is the first failure when no row
   * got anywhere, so a caller never mistakes a send that did nothing for an
   * ambiguous one.
   */
  const runInline = async (
    sendKey: string,
    rows: readonly NotificationSendRow[],
    mode: RunMode,
    copies: NotificationCopyCache = new Map(),
  ): Promise<{ readonly refusals: NotificationDeliveryRefusal[]; readonly failed: number }> => {
    const refusals: NotificationDeliveryRefusal[] = [];
    let callerError: unknown;
    const errors: { readonly error: unknown; readonly row: NotificationSendRow }[] = [];
    for (const row of rows) {
      try {
        const { refusal } = await runRow(sendKey, row.provider, row.key, mode, copies);
        if (refusal !== undefined) {
          refusals.push(refusal);
        }
      } catch (error) {
        if (error instanceof NotificationError && error.code === 'NOTIFICATIONS_INVALID_INPUT') {
          callerError ??= error;
        } else {
          errors.push({ error, row });
        }
      }
    }
    const failed = errors.length + (callerError === undefined ? 0 : 1);
    // When every row failed before its provider call, the first failure is
    // the call's and the rest are reported. A row whose answer could not be
    // stored may have been delivered, so the call answers from the ledger.
    const nothingSent = errors.every(({ error }) => !(error instanceof NotificationSettleError));
    const thrown = callerError
      ?? (failed === rows.length && nothingSent ? errors[0]?.error : undefined);
    for (const { error, row } of errors) {
      if (error !== thrown) {
        report(error, 'dispatch', { sendKey, provider: row.provider, rowKey: row.key });
      }
    }
    if (thrown !== undefined) {
      throw thrown;
    }
    return { refusals, failed };
  };

  /** Evaluates a send this call created, holding its first-evaluation claim. */
  const sendNew = async (
    send: NotificationStoredSend,
    version: string,
    at: number,
  ): Promise<NotificationDeliveryOutcome> => {
    // One copy cache for the first check and the inline provider calls.
    const copies: NotificationCopyCache = new Map();
    let planned: Awaited<ReturnType<typeof plan>>;
    try {
      planned = await plan(send.request, send.origin, at, undefined, copies);
    } catch (error) {
      // Nothing was sent: the key is released so a retry evaluates again.
      try {
        await store.updateSend({ key: send.key, version, send: undefined });
      } catch (releaseError) {
        report(releaseError, 'ledger.release', send.key);
      }
      if (error instanceof NotificationSendInputError) {
        throw invalidInput(error.message, error);
      }
      throw error;
    }
    const { rows, refusals } = planned;
    if (rows.length === 0) {
      await store.updateSend({ key: send.key, version, send: undefined });
      return bestNotificationOutcome(refusals) ?? noEndpoint();
    }
    const { claim: _claim, ...unclaimed } = send;
    const stored: NotificationStoredSend = {
      ...unclaimed,
      rows,
      changedAt: formatNotificationInstant(at),
    };
    if (!await store.updateSend({ key: send.key, version, send: stored })) {
      // The first-evaluation lease ran out and another caller took the key.
      return { status: 'in-flight' };
    }
    const queued = rows.filter((row) => row.state.status === 'in-flight');
    if (queued.length > 0 && input.queue !== undefined) {
      try {
        await input.queue.enqueue(
          queued.map((row) => ({ sendKey: send.key, provider: row.provider, rowKey: row.key })),
        );
      } catch (error) {
        // The rows are stored with a lease: `dispatchDue` runs them once it ends.
        report(error, 'queue.enqueue', send.key);
      }
      return notificationSendOutcome(stored) ?? { status: 'in-flight' };
    }
    const ran = await runInline(send.key, queued, 'job', copies);
    return settle(send.key, [...refusals, ...ran.refusals]);
  };

  // Due rows (the scheduler's dispatch).

  /**
   * Takes due rows for the queue: each becomes a queued row (in flight, no
   * holder) for one claim lease, so the next run does not take it again
   * while its job waits, and a lost job is due again when the lease ends.
   * An attempted row stays attempted (its provider call may have happened),
   * and the take never closes its replay window early. Answers the rows it
   * took; a row that is no longer due is left.
   */
  const takeRows = async (
    sendKey: string,
    wanted: readonly NotificationSendRow[],
  ): Promise<NotificationSendRow[]> => {
    const names = new Set(wanted.map((row) => JSON.stringify([row.key, row.provider])));
    for (let attempt = 0; attempt < maxLedgerAttempts; attempt += 1) {
      const held = await store.getSend(sendKey);
      if (held === undefined) {
        return [];
      }
      const at = nowMs();
      const taken: NotificationSendRow[] = [];
      const rows = held.send.rows.map((row) => {
        if (!names.has(JSON.stringify([row.key, row.provider])) || !isNotificationRowDue(row, at)) {
          return row;
        }
        const next = takenRow(row, at, leaseMs);
        taken.push(next);
        return next;
      });
      if (taken.length === 0) {
        return [];
      }
      if (
        await store.updateSend({
          key: sendKey,
          version: held.version,
          send: { ...held.send, scheduled: true, rows, changedAt: formatNotificationInstant(at) },
        })
      ) {
        return taken;
      }
    }
    throw busy(sendKey);
  };

  /**
   * The remaining dispatches each provider allows this run: its registry
   * `rate` less the deliveries in the rate window (`t − window < s ≤ t`),
   * read once per run, less every row this run took since. Sends still in
   * flight from earlier runs are not counted, so they may pass it by a few.
   */
  const paceBudgets = () => {
    const budgets = new Map<string, number>();
    return {
      async take(provider: string): Promise<boolean> {
        let left = budgets.get(provider);
        if (left === undefined) {
          const rate = registry.provider(provider)?.entry.rate;
          const at = nowMs();
          left = rate === undefined
            ? Number.POSITIVE_INFINITY
            : rate.count - await store.countHistory({
              provider,
              since: formatNotificationInstant(at - rate.windowSeconds * secondMs + 1),
              // Deliveries dated after now (the clock went back) are outside the window.
              until: formatNotificationInstant(at),
            });
        }
        budgets.set(provider, left - 1);
        return left > 0;
      },
      /** Gives back one `take` that made no delivery after all. */
      refund(provider: string): void {
        const left = budgets.get(provider);
        if (left !== undefined) {
          budgets.set(provider, left + 1);
        }
      },
    };
  };

  /**
   * One batch of due rows. `pace` carries each provider's remaining budget
   * across the batches of one scheduler run, so rows taken in an earlier
   * batch (still in flight, not yet counted as delivered) count too.
   * Answers how many sends were listed and how many of them the pace held
   * back entirely.
   */
  const dispatchDueRows = async (
    options: { readonly limit?: number } = {},
    pace: ReturnType<typeof paceBudgets> = paceBudgets(),
    copies: NotificationCopyCache = new Map(),
  ) => {
    const limit = batchLimit(options.limit);
    const keys = await store.listDueSends({ at: formatNotificationInstant(nowMs()), limit });
    const listed = keys.length;
    // Each listed send's result, in listing order; a failed one has none.
    const slots = new Map<string, NotificationDueResult | undefined>();
    let failed = 0;
    let paced = 0;
    // Sends whose due rows all go to one provider with a bulk path: replayed
    // together through its `sendBatch` (BK1), each row still its own claim,
    // gate check, and answer.
    const gathered = new Map<string, { readonly provider: RegisteredNotificationProvider; readonly sends: { readonly key: string; readonly rows: NotificationSendRow[] }[] }>();
    for (const sendKey of keys) {
      try {
        const held = await store.getSend(sendKey);
        if (held === undefined) {
          continue;
        }
        const at = nowMs();
        // Oldest first within each provider's pace: a row over it stays due for the next run.
        const due: NotificationSendRow[] = [];
        let heldBack = false;
        for (const row of held.send.rows) {
          if (isNotificationRowDue(row, at)) {
            if (await pace.take(row.provider)) {
              due.push(row);
            } else {
              heldBack = true;
            }
          }
        }
        if (due.length === 0) {
          paced += heldBack ? 1 : 0;
          continue;
        }
        if (input.queue !== undefined) {
          const taken = await takeRows(sendKey, due);
          if (taken.length === 0) {
            continue;
          }
          try {
            await input.queue.enqueue(
              taken.map((row) => ({ sendKey, provider: row.provider, rowKey: row.key })),
            );
          } catch (error) {
            // The rows are taken for one lease: the next run takes them again after it.
            failed += 1;
            report(error, 'queue.enqueue', sendKey);
          }
          slots.set(sendKey, { sendKey, outcome: await settle(sendKey, []) });
          continue;
        }
        const only = due.every((row) => row.provider === due[0]?.provider)
          ? registry.provider(due[0]?.provider ?? '')
          : undefined;
        if (only?.delivery.bulk !== undefined && only.delivery.sendBatch !== undefined) {
          const group = gathered.get(only.entry.provider)
            ?? { provider: only, sends: [] };
          group.sends.push({ key: sendKey, rows: due });
          gathered.set(only.entry.provider, group);
          slots.set(sendKey, undefined);
          continue;
        }
        const ran = await runInline(sendKey, due, 'due', copies);
        if (ran.failed > 0) {
          failed += 1;
        }
        slots.set(sendKey, { sendKey, outcome: await settle(sendKey, ran.refusals) });
      } catch (error) {
        failed += 1;
        report(error, 'dispatchDue', sendKey);
      }
    }
    for (const { provider, sends } of gathered.values()) {
      let answers: Awaited<ReturnType<typeof runBulkBatch>>;
      try {
        answers = await runBulkBatch(
          provider,
          sends.map((send) => ({ key: send.key, rows: send.rows, mode: 'due', refusals: [], wasDelivered: false })),
          { batch: 0, single: 0 },
          copies,
        );
      } catch (error) {
        failed += sends.length;
        report(error, 'dispatchDue', sends[0]?.key ?? '');
        continue;
      }
      sends.forEach((send, index) => {
        const answer = answers[index];
        if (answer !== undefined && 'outcome' in answer) {
          slots.set(send.key, { sendKey: send.key, outcome: answer.outcome });
          return;
        }
        failed += 1;
        report(
          answer !== undefined && 'error' in answer ? answer.error : new Error('No answer.'),
          'dispatchDue',
          send.key,
        );
      });
    }
    const results = [...slots.values()].filter(
      (result): result is NotificationDueResult => result !== undefined,
    );
    return { results, failed, listed, paced };
  };

  // Scheduler items.

  /**
   * The send a scheduler item makes, keyed by the item: a new key held by a
   * first-evaluation claim before any row (`created`), the stored send when
   * one with rows exists (`existing`), or `busy` while another run holds the
   * key without rows yet. A key whose holder stopped before storing a row
   * starts over once its lease ends.
   */
  const createItemSend = async (
    request: NotificationStoredSendRequest,
    origin: NotificationSendOrigin,
    at: number,
  ): Promise<
    | { readonly created: { readonly send: NotificationStoredSend; readonly version: string } }
    | { readonly existing: NotificationStoredSend }
    | 'busy'
  > => {
    for (let attempt = 0; attempt < maxLedgerAttempts; attempt += 1) {
      const held = await store.getSend(request.idempotencyKey);
      if (held !== undefined) {
        const { send } = held;
        if (send.rows.length > 0) {
          return { existing: send };
        }
        if (send.claim !== undefined && Date.parse(send.claim.leaseUntil) > at) {
          return 'busy';
        }
        await store.updateSend({ key: send.key, version: held.version, send: undefined });
        continue;
      }
      const send: NotificationStoredSend = {
        key: request.idempotencyKey,
        fingerprint: notificationSendFingerprint(request),
        request,
        origin,
        scheduled: true,
        rows: [],
        claim: { token: newToken(), leaseUntil: formatNotificationInstant(at + leaseMs) },
        changedAt: formatNotificationInstant(at),
      };
      const version = await store.createSend(send);
      if (version !== undefined) {
        return { created: { send, version } };
      }
    }
    throw busy(request.idempotencyKey);
  };

  const releaseQuietly = async (key: string, version: string): Promise<void> => {
    try {
      await store.updateSend({ key, version, send: undefined });
    } catch (error) {
      report(error, 'ledger.release', key);
    }
  };

  /**
   * Plans the rows of a send `createItemSend` made and stores them, due at
   * `dueAt`. Answers the send's result and whether rows were stored (a gate
   * refusal stores none and releases the key); `undefined` when a cancel
   * removed the key meanwhile, so nothing was stored. A caller error
   * releases the key and throws `NOTIFICATIONS_INVALID_INPUT`; any other
   * failure releases it and rethrows.
   */
  const storeItemRows = async (
    created: { readonly send: NotificationStoredSend; readonly version: string },
    at: number,
    dueAt: number,
    copies: NotificationCopyCache = new Map(),
  ): Promise<{ readonly outcome: NotificationDeliveryOutcome; readonly stored: boolean } | undefined> => {
    const { send, version } = created;
    let planned: Awaited<ReturnType<typeof plan>>;
    try {
      planned = await plan(send.request, send.origin, at, Math.min(dueAt, at), copies);
    } catch (error) {
      await releaseQuietly(send.key, version);
      if (error instanceof NotificationSendInputError) {
        throw invalidInput(error.message, error);
      }
      throw error;
    }
    if (planned.rows.length === 0) {
      await releaseQuietly(send.key, version);
      return { outcome: bestNotificationOutcome(planned.refusals) ?? noEndpoint(), stored: false };
    }
    const { claim: _claim, ...unclaimed } = send;
    const stored: NotificationStoredSend = {
      ...unclaimed,
      rows: planned.rows,
      changedAt: formatNotificationInstant(at),
    };
    // A cancel since the key was made removed it: nothing is stored or sent.
    if (!await store.updateSend({ key: send.key, version, send: stored })) {
      return undefined;
    }
    return { outcome: notificationSendOutcome(stored) ?? { status: 'in-flight' }, stored: true };
  };

  /** The content of a reminder's send: kept on a fired reminder, which drops the rest. */
  const reminderFingerprint = (player: string, reminder: NotificationStoredReminder): string =>
    reminder.fingerprint ?? notificationSendFingerprint(reminderRequest(player, reminder));

  /** The send a reminder makes: its request, whose fingerprint names its content. */
  const reminderRequest = (
    player: string,
    reminder: NotificationStoredReminder,
  ): NotificationStoredSendRequest => ({
    idempotencyKey: createNotificationReminderIdempotencyKey({
      player,
      key: reminder.key,
      fireAt: reminder.fireAt,
    }),
    player,
    topic: reminder.topic,
    ...(reminder.templateData === undefined ? {} : { templateData: reminder.templateData }),
    ...(reminder.link === undefined ? {} : { link: reminder.link }),
  });

  /**
   * Stops a reminder's send that still waits: the rows not delivered yet
   * (deferred, queued, or in flight with no live claim) are dropped, and a
   * send the scheduler is still making loses its key, so no row of it is
   * ever stored. A row whose claim lease is still live is left: its holder
   * may already have called the provider, and deleting the row makes
   * `complete` a no-op, which drops the idempotency key and lets the same
   * key and time send again. The holder drops the row itself if the reminder
   * was cancelled or replaced before the call. Only a send of `fingerprint`
   * (the reminder's own content) is stopped, since the send key names only
   * the key and time: a send of other content at the key belongs to the
   * reminder that replaced this one. A send the provider may already have
   * accepted cannot be recalled: a dropped row that was attempted (its
   * answer was ambiguous or never came, and its lease ended) leaves its
   * delivery-history record first (`keepAttempts`), so the frequency caps
   * and provider limits still count it. A row never attempted (deferred or
   * queued) leaves none. Answers whether anything waited.
   */
  const stopReminderSend = async (
    player: string,
    reminder: NotificationStoredReminder,
    fingerprint: string,
  ): Promise<boolean> => {
    let key: string;
    try {
      key =
        createNotificationReminderIdempotencyKey({ player, key: reminder.key, fireAt: reminder.fireAt });
    } catch {
      return false;
    }
    for (let attempt = 0; attempt < maxLedgerAttempts; attempt += 1) {
      const at = nowMs();
      const held = await store.getSend(key);
      if (
        held === undefined ||
        held.send.origin.kind !== 'reminder' ||
        held.send.fingerprint !== fingerprint
      ) {
        return false;
      }
      const { send } = held;
      const kept = send.rows.filter((row) =>
        row.state.status === 'delivered' || liveClaim(row, at));
      if (send.rows.length > 0 && kept.length === send.rows.length) {
        return false;
      }
      const next = kept.length === 0
        ? undefined
        : { ...send, rows: kept, changedAt: formatNotificationInstant(at) };
      await keepAttempts(
        send,
        send.rows.filter((row) => !kept.includes(row)),
      );
      if (await store.updateSend({ key, version: held.version, send: next })) {
        return true;
      }
    }
    throw busy(key);
  };

  sendWasStopped = async (send) => {
    if (send.origin.kind !== 'reminder') {
      return false;
    }
    try {
      const held = await store.getScheduleEntry({
        player: send.request.player,
        id: reminderEntryId(send.origin.key),
      });
      const item = held?.entry.item;
      if (item?.kind !== 'reminder') {
        return true;
      }
      const sameTime = createNotificationReminderIdempotencyKey({
        player: send.request.player,
        key: send.origin.key,
        fireAt: item.fireAt,
      }) === send.key;
      return !sameTime || reminderFingerprint(send.request.player, item) !== send.fingerprint;
    } catch (error) {
      report(error, 'scheduler.reread', send.key);
      return true;
    }
  };

  /** Moves an entry's due time later after a failure, so a broken item does not fill every run. */
  const deferEntry = async (
    held: NotificationVersionedScheduleEntry,
    at: number,
  ): Promise<void> => {
    try {
      await store.updateScheduleEntry({
        player: held.entry.player,
        id: held.entry.id,
        version: held.version,
        entry: { ...held.entry, dueAt: formatNotificationInstant(at + schedulerRetryMs) },
      });
    } catch (error) {
      report(error, 'scheduler.defer');
    }
  };

  const removeEntry = (held: NotificationVersionedScheduleEntry): Promise<boolean> =>
    store.updateScheduleEntry({
      player: held.entry.player,
      id: held.entry.id,
      version: held.version,
      entry: undefined,
    });

  /**
   * A due reminder becomes its `reminder:<player>:<key>:<fireAt>` send to
   * every provider the player has a recipient on, through the gate. The
   * rows are stored first and the reminder is marked fired after (kept until
   * its key's retention ends, so a later set or cancel can still stop the
   * send), so a run that stops between them leaves the reminder pending and
   * the next run finds its rows. A refused send spends the reminder. A set or
   * cancel since the read wins: it stops the send, and so does this run.
   * Answers `busy` while another run is making the send, and `stale` when
   * this run read a reminder a set has replaced since: neither worked it.
   */
  const fireReminder = async (
    held: NotificationVersionedScheduleEntry,
    reminder: NotificationStoredReminder,
    copies: NotificationCopyCache = new Map(),
  ): Promise<NotificationDueResult | 'busy' | 'stale' | undefined> => {
    const { player } = held.entry;
    const at = nowMs();
    let key: string;
    try {
      key =
        createNotificationReminderIdempotencyKey({ player, key: reminder.key, fireAt: reminder.fireAt });
    } catch (error) {
      // A reminder whose send cannot be keyed fails once.
      await removeEntry(held);
      throw invalidInput(describe(error), error);
    }
    const request = reminderRequest(player, reminder);
    const fingerprint = notificationSendFingerprint(request);
    // A fired reminder keeps only what names its send, and the fingerprint
    // of its own content (the canonical request, which the send also keeps).
    const fired: NotificationScheduleEntry = {
      player,
      id: held.entry.id,
      dueAt: formatNotificationInstant(at + keyRetentionMs),
      item: {
        kind: 'reminder',
        key: reminder.key,
        topic: reminder.topic,
        fireAt: reminder.fireAt,
        firedAt: formatNotificationInstant(at),
        fingerprint,
      },
    };
    const markFired = () =>
      store.updateScheduleEntry({ player, id: held.entry.id, version: held.version, entry: fired });
    let made = await createItemSend(request, { kind: 'reminder', key: reminder.key }, at);
    if (made !== 'busy' && 'existing' in made && made.existing.fingerprint !== fingerprint) {
      // The key holds a send of other content. If this reminder is still
      // the current one (as of the re-read), that send is of a reminder it
      // replaced at the same time: what still waits of it goes, and this
      // reminder makes its own. If not, this run read a reminder a set has
      // replaced since, and the send is the newer reminder's: it is left
      // alone. A set that lands between the re-read and the stop stops this
      // reminder's own send and the next run repairs the rest.
      const current = await store.getScheduleEntry({ player, id: held.entry.id });
      if (current?.version !== held.version) {
        return 'stale';
      }
      await stopReminderSend(player, reminder, made.existing.fingerprint);
      made = await createItemSend(request, { kind: 'reminder', key: reminder.key }, at);
      if (made !== 'busy' && 'existing' in made && made.existing.fingerprint !== fingerprint) {
        // A delivered row keeps the key: this reminder cannot have its own
        // under the same key and time. A merely live claim does not. The
        // holder drops that row if the reminder was replaced before the
        // provider call, and marking this one fired would spend it with no
        // delivery. It stays pending until the claim settles or is dropped.
        if (made.existing.rows.some((row) => row.state.status === 'delivered')) {
          report(
            new Error(
              "A delivered send of another reminder holds this reminder's key and time; it is not sent.",
            ),
            'scheduler.reminder',
            key,
          );
          await markFired();
          return undefined;
        }
        return 'busy';
      }
    }
    if (made === 'busy') {
      // Another run is making the send; its lease frees the key if it stops.
      return 'busy';
    }
    if ('existing' in made) {
      // Its rows were stored by a run that stopped before marking it: they carry it.
      await markFired();
      return undefined;
    }
    let result: Awaited<ReturnType<typeof storeItemRows>>;
    try {
      // The rows are due when the entry was: a past fireAt counts from its
      // set time. A pending reminder always has a due time (runScheduler
      // takes only entries with one); fireAt only satisfies the type.
      result =
        await storeItemRows(made.created, at, Date.parse(held.entry.dueAt ?? reminder.fireAt), copies);
    } catch (error) {
      if (error instanceof NotificationError && error.code === 'NOTIFICATIONS_INVALID_INPUT') {
        // A send that cannot be made as asked fails once.
        await removeEntry(held);
      }
      throw error;
    }
    if (result === undefined) {
      return undefined;
    }
    if (!result.stored) {
      // Refused by the gate: the reminder is spent, as a send would be.
      await removeEntry(held);
      return { sendKey: key, outcome: result.outcome };
    }
    if (!await markFired()) {
      // The entry changed since the read. The rows serve it when it is the
      // same reminder (time and content), pending or marked fired by another
      // run that found them. A cancel, or a set to another time or content,
      // stops them: theirs runs before their write, and this one covers a
      // send stored after it. Only this content's send is stopped, so a send
      // the new reminder made at the same key stays. A read that fails stops
      // them too, so a cancel is never outlived by its send.
      let same = false;
      try {
        const now = (await store.getScheduleEntry({ player, id: held.entry.id }))?.entry.item;
        same = now?.kind === 'reminder'
          && now.fireAt === reminder.fireAt
          && reminderFingerprint(player, now) === fingerprint;
      } catch (error) {
        report(error, 'scheduler.reread');
      }
      if (!same) {
        await stopReminderSend(player, reminder, fingerprint);
      }
      return undefined;
    }
    return { sendKey: key, outcome: result.outcome };
  };

  /**
   * A fired reminder whose send key's retention ended is forgotten, unless
   * its send still waits (a long rate-limit or ambiguous replay keeps the
   * key alive): then it looks again a day later.
   */
  const forgetFiredReminder = async (
    held: NotificationVersionedScheduleEntry,
    reminder: NotificationStoredReminder,
  ): Promise<void> => {
    let key: string | undefined;
    try {
      key = createNotificationReminderIdempotencyKey({
        player: held.entry.player,
        key: reminder.key,
        fireAt: reminder.fireAt,
      });
    } catch {
      key = undefined;
    }
    // A read that fails throws, so the entry waits a minute rather than going while its send may wait.
    const waiting = key !== undefined
      && ((await store.getSend(key))?.send.rows.some((row) => row.state.status !== 'delivered') ??
        false);
    if (!waiting) {
      await removeEntry(held);
      return;
    }
    await store.updateScheduleEntry({
      player: held.entry.player,
      id: held.entry.id,
      version: held.version,
      entry: { ...held.entry, dueAt: formatNotificationInstant(nowMs() + dayMs) },
    });
  };

  /** The instant an Asia/Seoul calendar date starts. */
  const seoulMidnight = (date: string): number => Date.parse(`${date}T00:00:00+09:00`);
  const noticeIdentity = (notice: NotificationNotice): NotificationNoticeIdentity => ({
    kind: notice.kind,
    record: { kind: notice.record.kind, at: normalizeNotificationTimestamp(notice.record.at) },
    dueBy: notice.dueBy,
  });
  const carriesNotices = (): boolean =>
    noticePolicy !== undefined
    && noticeTopic !== undefined
    && registry.providers.some((provider) => notificationProviderCarriesNotices(provider.entry));

  /**
   * The player's notice check: each listed notice nobody recorded by the
   * start of the Asia/Seoul day seven days before its `dueBy` becomes its
   * `notice:` send through the notice topic, in the variant it is listed
   * with, filled with `consentDate`. Then the check is due again at the
   * earliest of: the next notice's first send day (a later result notice or
   * re-confirmation), an hour while a push waits in the ledger, and the
   * backoff after a refused push (an hour, doubling to a day). With nothing
   * owed it is removed.
   */
  const checkNotices = async (
    held: NotificationVersionedScheduleEntry,
    check: NotificationNoticeCheck,
    copies: NotificationCopyCache = new Map(),
  ): Promise<NotificationDueResult[]> => {
    const { player } = held.entry;
    if (!carriesNotices() || noticeTopic === undefined) {
      await removeEntry(held);
      return [];
    }
    const at = nowMs();
    const now = formatNotificationInstant(at);
    const today = toSeoulCalendarDate(now);
    try {
      // Only the player can make a notice key fail (an id with a lone surrogate): its check fails once.
      createNotificationNoticeIdempotencyKey({
        kind: 'consent-result',
        record: { kind: 'advertising', at: now },
        dueBy: today,
        player,
      });
    } catch (error) {
      await removeEntry(held);
      report(error, 'scheduler.notice');
      return [];
    }
    const records = await store.listConsent(player);
    const given = await store.listNoticesGiven(player);
    const owed = listNotificationNotices(records, given, now, noticePolicy);
    const failed = new Set(check.failed ?? []);
    const previouslyPushed = new Set(check.pushed ?? []);
    const pushed: string[] = [];
    const results: NotificationDueResult[] = [];
    let waiting = false;
    let refused = false;
    for (const notice of owed) {
      // A notice the policy never pushes stays the game's to show.
      const sendFrom = notificationNoticePushFrom(notice, noticePolicy);
      const identity = noticeIdentity(notice);
      const key = createNotificationNoticeIdempotencyKey({ ...identity, player });
      if (sendFrom === undefined || sendFrom > today || failed.has(key)) {
        continue;
      }
      const existing = await store.getSend(key);
      if (existing === undefined && previouslyPushed.has(key)) {
        // The last check pushed it, and the push is gone while the notice is
        // still owed: the provider refused it when it was sent. It waits out
        // the backoff like a push the gate refused.
        refused = true;
        continue;
      }
      const request: NotificationStoredSendRequest = {
        idempotencyKey: key,
        player,
        topic: noticeTopic,
        templateData: { consentDate: toSeoulCalendarDate(identity.record.at) },
      };
      const made = await createItemSend(
        request,
        { kind: 'notice', notice: identity, variant: notice.variant },
        at,
      );
      if (made === 'busy') {
        // Any waiting push stays this check's push, so a refusal after it backs off.
        waiting = true;
        pushed.push(key);
        continue;
      }
      if ('existing' in made) {
        if (notificationSendOutcome(made.existing)?.status === 'delivered') {
          // Delivered, but its record was not written: it is recorded now (while it is listed), not pushed again.
          if (await noticeListed(player, identity, at)) {
            await store.addNoticeGiven({ ...identity, player, channel: 'push', at: now });
          }
        } else {
          // Still waiting: it stays this check's push, so a later refusal still backs off.
          waiting = true;
          pushed.push(key);
        }
        continue;
      }
      try {
        const result = await storeItemRows(made.created, at, seoulMidnight(sendFrom), copies);
        if (result === undefined) {
          // Another run took the key over: its push is looked at again.
          waiting = true;
        } else {
          results.push({ sendKey: key, outcome: result.outcome });
          if (result.stored) {
            waiting = true;
            pushed.push(key);
          } else {
            refused = true;
          }
        }
      } catch (error) {
        if (!(error instanceof NotificationError && error.code === 'NOTIFICATIONS_INVALID_INPUT')) {
          throw error;
        }
        // A push that cannot render fails once; the game still owes the notice.
        failed.add(key);
        report(error, 'scheduler.notice', key);
      }
    }
    // Every notice still owed, now or next (the next re-confirmation of each consent).
    const ahead = [
      ...owed,
      ...notificationUpcomingReconfirmations(records, given, now, noticePolicy),
    ];
    const owedKeys = new Set(
      ahead.map((notice) =>
        createNotificationNoticeIdempotencyKey({ ...noticeIdentity(notice), player }),
      ),
    );
    const stillFailed = [...failed].filter((key) => owedKeys.has(key));
    let next: number | undefined;
    const consider = (time: number): void => {
      next = next === undefined ? time : Math.min(next, time);
    };
    for (const notice of ahead) {
      const sendFrom = notificationNoticePushFrom(notice, noticePolicy);
      if (sendFrom !== undefined && sendFrom > today) {
        consider(seoulMidnight(sendFrom));
      }
    }
    if (waiting) {
      consider(at + noticeRecheckMs);
    }
    // Refusals in a row: a push that is only waiting proves nothing yet, and
    // nothing left to push ends the series.
    let attempts = 0;
    if (refused) {
      attempts = check.attempts + 1;
    } else if (waiting) {
      attempts = check.attempts;
    }
    if (refused) {
      consider(at + Math.min(noticeBackoffMs * 2 ** Math.min(attempts - 1, 16), dayMs));
    }
    const item: NotificationNoticeCheck = {
      kind: 'notices',
      attempts,
      ...(stillFailed.length === 0 ? {} : { failed: stillFailed }),
      ...(pushed.length === 0 ? {} : { pushed }),
      policy: noticePolicyKey,
    };
    // With nothing to look at again, a check that remembers failed pushes
    // stays without a due time, so they still fail once; a new record makes
    // it due again.
    let settled: NotificationScheduleEntry | undefined;
    if (next !== undefined) {
      settled = { player, id: noticesEntryId, dueAt: formatNotificationInstant(next), item };
    } else if (stillFailed.length > 0) {
      settled = { player, id: noticesEntryId, item };
    }
    // A record written since the check began made it due again: that stands.
    await store.updateScheduleEntry({
      player,
      id: noticesEntryId,
      version: held.version,
      entry: settled,
    });
    return results;
  };

  /**
   * Makes the player's notice check due at `at`, and clears its backoff,
   * always with a new version. With `onlyBackedOff`, it acts only on a check
   * that is backing off after a refused push (a new registration may let
   * the push through).
   */
  const markNoticesDue = async (
    player: string,
    at: number,
    onlyBackedOff = false,
  ): Promise<void> => {
    if (!carriesNotices()) {
      return;
    }
    for (let attempt = 0; attempt < maxLedgerAttempts; attempt += 1) {
      const held = await store.getScheduleEntry({ player, id: noticesEntryId });
      const check: NotificationNoticeCheck = held?.entry.item.kind === 'notices'
        ? held.entry.item
        : { kind: 'notices', attempts: 0 };
      if (onlyBackedOff && (held === undefined || check.attempts === 0)) {
        return;
      }
      const dueAt = held?.entry.dueAt === undefined
        ? at
        : Math.min(Date.parse(held.entry.dueAt), at);
      // Written even when the check is already due: the new version makes a
      // run that read the history before this act lose its settle, so the
      // act's notice is looked at again. A new act or registration starts
      // over: the backoff ends, and the pushes of the last check are not
      // read as refused.
      const { pushed: _pushed, ...kept } = check;
      const entry: NotificationScheduleEntry = {
        player,
        id: noticesEntryId,
        dueAt: formatNotificationInstant(dueAt),
        item: { ...kept, attempts: 0 },
      };
      if (
        held === undefined
          ? (await store.createScheduleEntry(entry)) !== undefined
          : await store.updateScheduleEntry({ player, id: noticesEntryId, version: held.version, entry })
      ) {
        return;
      }
    }
    throw busy(noticesEntryId);
  };

  /**
   * Deletes the records no rule reads any more, once they are a day old (the
   * daily cap still counts younger ones): every record but the latest of its
   * kind and scope, except, where notices are owed, an advertising or night
   * record whose result notice is still owed and the record of its kind
   * before it, which decides whether it reports a refusal. The latest
   * consent of a kind is the latest record of it, so re-confirmations keep
   * their record. A failure is reported; the history only stays longer.
   */
  const compactConsent = async (
    player: string,
    records: readonly NotificationConsentRecord[],
    at: number,
  ): Promise<void> => {
    try {
      const keep = new Set<number>();
      const latest = new Map<string, NotificationConsentRecord>();
      for (const record of records) {
        latest.set(JSON.stringify([record.kind, record.topic ?? null]), record);
      }
      for (const record of latest.values()) {
        keep.add(Date.parse(record.at));
      }
      if (
        noticePolicy !== undefined
        && records.some((record) => record.kind === 'advertising' || record.kind === 'night')
      ) {
        const owed = new Set(
          listNotificationNotices(
            records,
            await store.listNoticesGiven(player),
            formatNotificationInstant(at),
            noticePolicy,
          ).map((notice) => Date.parse(notice.record.at)),
        );
        for (const kind of ['advertising', 'night'] as const) {
          const series = records.filter((record) => record.kind === kind);
          series.forEach((record, index) => {
            if (owed.has(Date.parse(record.at))) {
              keep.add(Date.parse(record.at));
              const before = series[index - 1];
              if (before !== undefined) {
                keep.add(Date.parse(before.at));
              }
            }
          });
        }
      }
      // A per-send provider counts every accepted prompt (gate step 3), so
      // while one is registered the acceptance records are never pruned, and
      // that part of the history grows with every acceptance.
      // The registry refuses per-send providers today; this keeps a
      // registry that serves one from losing acceptances silently.
      const perSend = registry.providers.some(
        (provider) => provider.entry.permission.allowance === 'per-send',
      );
      const prunable = records.filter((record) =>
        Date.parse(record.at) <= at - consentCompactionMs
        && !keep.has(Date.parse(record.at))
        && !(perSend && (record.kind === 'delivery-permission' || record.kind === 'host-agreement')));
      if (prunable.length > 0) {
        await store.pruneConsent({ player, at: prunable.map((record) => record.at) });
      }
    } catch (error) {
      report(error, 'consent.compact');
    }
  };

  /**
   * Makes the player's notice check due now, best effort: after a
   * registration only a check backing off after a refused push (the new
   * device may let it through), after a consent write any.
   */
  const retryNoticePushes = async (
    player: string,
    onlyBackedOff = true,
    phase: 'registration' | 'before-consent' | 'after-consent' = 'registration',
  ): Promise<void> => {
    try {
      if (phase === 'registration' && await seedsRefreshPushes(player)) {
        await markNoticesDue(player, nowMs());
        return;
      }
      await markNoticesDue(player, nowMs(), onlyBackedOff);
    } catch (error) {
      report(error, phase === 'registration' ? 'notices.retry' : `notices.retry.${phase}`);
    }
  };
  /**
   * Whether a registration should make the player's notice check due now:
   * the policy pushes re-confirmations, and the player either has a check
   * that last settled under another policy, or has none and holds a consent
   * the policy re-confirms. A consent written before the deployment added
   * its refresh made no check, so this is how its push gets scheduled for a
   * player who opens the game again; a player who never does gets none.
   */
  const seedsRefreshPushes = async (player: string): Promise<boolean> => {
    if (!refreshPushes || !carriesNotices()) {
      return false;
    }
    const held = await store.getScheduleEntry({ player, id: noticesEntryId });
    if (held !== undefined) {
      // A check settled under another policy (a changed interval or lead)
      // runs again now, so its next push follows the current policy.
      return held.entry.item.kind === 'notices' && held.entry.item.policy !== noticePolicyKey;
    }
    const records = await store.listConsent(player);
    return notificationRefreshedConsentKinds.some((kind) =>
      noticePolicy?.refresh[kind]?.pushLeadDays !== undefined
      && latestNotificationConsent(records, kind)?.state === 'granted');
  };

  /**
   * One round's schedule entries: up to `limit` due ones, each fired,
   * checked, or forgotten, with each send it touched. A schedule that cannot
   * be read is counted and reported, and the round's due rows still go out.
   */
  const runScheduleEntries = async (
    limit: number,
    touched: Map<string, NotificationDeliveryOutcome>,
    copies: NotificationCopyCache = new Map(),
  ): Promise<{
    readonly listed: number;
    readonly handled: number;
    readonly failed: number;
  }> => {
    let failed = 0;
    let due: readonly { readonly player: string; readonly id: string }[] = [];
    try {
      due = await store.listDueScheduleEntries({ at: formatNotificationInstant(nowMs()), limit });
    } catch (error) {
      // The due rows still go out: a schedule that cannot be read must not hold them.
      failed += 1;
      report(error, 'scheduler.list');
    }
    let handled = 0;
    for (const { player, id } of due) {
      let held: NotificationVersionedScheduleEntry | undefined;
      try {
        held = await store.getScheduleEntry({ player, id });
        if (held?.entry.dueAt === undefined || Date.parse(held.entry.dueAt) > nowMs()) {
          continue;
        }
        const { item } = held.entry;
        if (item.kind === 'notices') {
          for (const result of await checkNotices(held, item, copies)) {
            touched.set(result.sendKey, result.outcome);
          }
        } else if (item.firedAt !== undefined) {
          await forgetFiredReminder(held, item);
        } else {
          const result = await fireReminder(held, item, copies);
          if (result === 'busy') {
            // Another run holds its send, or a live claim of other content
            // still occupies the key: it waits a minute, so the next round
            // does not list it again, and it is not progress. The run
            // holding the send then loses its mark to this version, re-reads
            // the same reminder, and keeps its rows; the next run marks it.
            await deferEntry(held, nowMs());
            continue;
          }
          if (result === 'stale') {
            // A set replaced it since the read: the newer entry stands.
            continue;
          }
          if (result !== undefined) {
            touched.set(result.sendKey, result.outcome);
          }
        }
        // Counted once the entry was worked: a failing one is not progress.
        handled += 1;
      } catch (error) {
        failed += 1;
        report(error, 'scheduler', `${encodeURIComponent(player)}:${id}`);
        // A failure that may pass waits a minute; one that already moved or
        // removed the entry (its version changed) is left as it is.
        if (
          held !== undefined &&
          !(error instanceof NotificationError &&
          error.code === 'NOTIFICATIONS_INVALID_INPUT')
        ) {
          await deferEntry(held, nowMs());
        }
      }
    }
    return { listed: due.length, handled, failed };
  };

  /**
   * Each authenticated call carries the session's current end, and the
   * endpoints the session registered move to it when it is later, so a
   * session the identity service extended keeps its devices bound without a
   * new registration. It never fails the call; a failure is reported. It
   * runs before a call's own validation on purpose: the session is
   * authenticated, so even a call refused for its input reports a valid end.
   */
  const authenticated = async (session: NotificationSession): Promise<NotificationSession> => {
    const current = sessionOf(session);
    try {
      await store.extendSessionEndpoints({
        sessionId: current.sessionId,
        ...(current.expiresAt === undefined ? {} : { expiresAt: normalizeNotificationTimestamp(current.expiresAt) }),
      });
    } catch (error) {
      report(error, 'endpoints.extend');
    }
    return current;
  };

  // Bulk sends (RFC open question 5, BK1).

  /**
   * One recipient of a bulk send, made ready the way `deliver` makes a
   * send: answered from its key's state, or created, planned through the
   * gate, and stored with the rows to run now.
   */
  const prepareBulkRecipient = async (
    raw: Readonly<Record<string, unknown>>,
    provider: string,
    pace: ReturnType<typeof paceBudgets>,
    // Recipients this call may still attempt; one answered from the ledger costs none.
    work: { left: number },
    // The call's copy answers, shared by every recipient of a locale group.
    copies: NotificationCopyCache,
    // Resolves the call's locale groups once, when the first recipient needs a send.
    ensureCopies: () => Promise<void>,
  ): Promise<
    | { readonly done: BulkAnswer }
    | {
        readonly key: string;
        readonly rows: readonly NotificationSendRow[];
        readonly mode: RunMode;
        readonly refusals: readonly NotificationDeliveryRefusal[];
        readonly wasDelivered: boolean;
      }
  > => {
    const request = sendRequestOf(raw);
    const fingerprint = notificationSendFingerprint(request);
    const key = request.idempotencyKey;
    for (let attempt = 0; attempt < maxLedgerAttempts; attempt += 1) {
      const at = nowMs();
      const held = await lookup(key, at);
      if (held !== undefined) {
        if (held.send.fingerprint !== fingerprint) {
          throw new NotificationError('NOTIFICATIONS_IDEMPOTENCY_CONFLICT', {
            message: `Key ${key} is stored for another request.`,
          });
        }
        const { send } = held;
        if (send.rows.length === 0) {
          if (send.claim !== undefined && Date.parse(send.claim.leaseUntil) > at) {
            return { done: { outcome: { status: 'in-flight' } } };
          }
          await store.updateSend({ key, version: held.version, send: undefined });
          continue;
        }
        const wasDelivered = notificationSendOutcome(send)?.status === 'delivered';
        // A platform row whose lease ended (a call that stopped mid-way) is
        // this call's to replay, as a retried `deliver` replays it.
        const expired = send.rows.filter((row) => eligible('retry', row, at));
        if (expired.length > 0) {
          if (work.left <= 0) {
            return { done: { notAttempted: 'count-budget' } };
          }
          // Each delivery row is an attempt: a player's devices each cost one.
          work.left -= expired.length;
          for (const row of expired) {
            if (!await pace.take(row.provider)) {
              return { done: { notAttempted: 'provider-rate' } };
            }
          }
          return { key, rows: expired, mode: 'retry', refusals: [], wasDelivered };
        }
        const stored = notificationSendOutcome(send) ?? noEndpoint();
        return {
          done: {
            outcome: stored.status === 'delivered'
              ? { status: 'delivered', alreadyProcessed: true }
              : stored,
          },
        };
      }
      // Spent out of the call's budget only once the gate allowed a row.
      if (work.left <= 0) {
        return { done: { notAttempted: 'count-budget' } };
      }
      // The copy is resolved only once a recipient needs a send, so a retry
      // whose recipients were all sent never asks the resolver; a resolver
      // that fails fails this recipient, retryable, before its key is made.
      await ensureCopies();
      const send: NotificationStoredSend = {
        key,
        fingerprint,
        request,
        origin: { kind: 'send' },
        scheduled: false,
        rows: [],
        claim: { token: newToken(), leaseUntil: formatNotificationInstant(at + leaseMs) },
        changedAt: formatNotificationInstant(at),
      };
      const version = await store.createSend(send);
      if (version === undefined) {
        // A concurrent send created the key first: answer from its state.
        continue;
      }
      let planned: Awaited<ReturnType<typeof plan>>;
      try {
        planned = await plan(send.request, send.origin, at, undefined, copies);
      } catch (error) {
        // Nothing was sent: the key is released so a retry evaluates again.
        await releaseQuietly(key, version);
        if (error instanceof NotificationSendInputError) {
          throw invalidInput(error.message, error);
        }
        throw error;
      }
      if (planned.rows.length === 0) {
        await store.updateSend({ key, version, send: undefined });
        return { done: { outcome: bestNotificationOutcome(planned.refusals) ?? noEndpoint() } };
      }
      // The call's and the provider's app-wide budgets are spent once the gate
      // allowed a delivery, and before any row is stored: a recipient over
      // either leaves nothing behind, and the same call retried sends it once
      // the budget frees. A refused recipient spends neither.
      const allowed = planned.rows.filter((row) => row.state.status === 'in-flight');
      if (allowed.length > 0) {
        // Taken at once, so recipients planned side by side cannot all pass it.
        let over: NotificationBulkNotAttemptedReason | undefined;
        if (work.left <= 0) {
          over = 'count-budget';
        } else {
          work.left -= 1;
          let paced: boolean;
          try {
            paced = await pace.take(provider);
          } catch (error) {
            // The rate could not be read (the store failed): nothing was
            // sent, so the attempt goes back and the key is released.
            work.left += 1;
            await releaseQuietly(key, version);
            throw error;
          }
          if (!paced) {
            work.left += 1;
            over = 'provider-rate';
          }
        }
        if (over !== undefined) {
          await releaseQuietly(key, version);
          return { done: { notAttempted: over } };
        }
      }
      const { claim: _claim, ...unclaimed } = send;
      const stored: NotificationStoredSend = {
        ...unclaimed,
        rows: planned.rows,
        changedAt: formatNotificationInstant(at),
      };
      if (!await store.updateSend({ key, version, send: stored })) {
        // Another caller took the key over: this call delivers nothing for it,
        // so the attempt and the provider's rate it reserved go back.
        if (allowed.length > 0) {
          work.left += 1;
          pace.refund(provider);
        }
        return { done: { outcome: { status: 'in-flight' } } };
      }
      // The first allowed row was counted above; each further device is one
      // more attempt and one more of the provider's rate. A device over
      // either stays queued: the scheduler sends it at its own pace.
      const now: NotificationSendRow[] = allowed.slice(0, 1);
      for (const row of allowed.slice(1)) {
        if (work.left <= 0) {
          break;
        }
        work.left -= 1;
        let paced = false;
        try {
          paced = await pace.take(row.provider);
        } catch (error) {
          // The device's row is stored: it stays queued for the scheduler.
          report(error, 'deliverBulk.pace', {
            sendKey: key,
            provider: row.provider,
            rowKey: row.key,
          });
        }
        if (!paced) {
          work.left += 1;
          break;
        }
        now.push(row);
      }
      return {
        key,
        rows: now,
        mode: 'job',
        refusals: planned.refusals,
        wasDelivered: false,
      };
    }
    throw busy(key);
  };

  /**
   * The flush of one batch: the requests in the provider's call groups
   * (`bulk.callKey`, one title and body a call on Devvit), one `sendBatch`
   * per group and `maxRecipients`, or one `send` per request below
   * `minRecipients` and inside the provider's hold window. The gate runs
   * again for each request as its call starts, and no call starts past the
   * claims' deadline: a request the gate now refuses, or one past the
   * deadline, answers `not-sent` (it is replayed shortly). Every answer is one of the five kinds; a
   * missing or broken one, or a call that threw, is `ambiguous`.
   */
  const flushBulk = async (
    provider: RegisteredNotificationProvider,
    requests: readonly NotificationRemoteDeliveryRequest[],
    calls: { batch: number; single: number },
    // Milliseconds from now in which the last provider call may start, so every claim outlives the calls.
    startWithinMs: number,
    // Each request as the gate allows it at a later instant (undefined: no longer).
    regates: readonly ((when: number) => NotificationRemoteDeliveryRequest | undefined)[] = [],
  ): Promise<NotificationRemoteDeliveryAnswer[]> => {
    const capability = provider.delivery.bulk;
    const startedAt = nowMs();
    const sendBatch = provider.delivery.sendBatch;
    const answers: NotificationRemoteDeliveryAnswer[] = requests.map(() => ({
      status: 'ambiguous',
    }));
    const notSent: NotificationRemoteDeliveryAnswer = { status: 'not-sent' };
    /** The request as the gate allows it at `at`, or `undefined`. */
    const current = (index: number, at: number): NotificationRemoteDeliveryRequest | undefined => {
      const regate = regates[index];
      try {
        return regate === undefined ? requests[index] : regate(at);
      } catch {
        return undefined;
      }
    };
    const singles = async (indexes: readonly number[]): Promise<void> => {
      const limiter = createNotificationLimiter(bulkConcurrency);
      await Promise.all(
        indexes.map(async (index) => {
          await limiter.acquire();
          try {
            const at = nowMs();
            const request = at - startedAt >= startWithinMs ? undefined : current(index, at);
            if (request === undefined) {
              answers[index] = notSent;
              return;
            }
            calls.single += 1;
            answers[index] = await sendOne(provider, request);
          } finally {
            limiter.release();
          }
        }),
      );
    };
    if (
      capability === undefined
      || sendBatch === undefined
      || requests.length < (capability.minRecipients ?? 2)
      || isInsideNotificationHoldWindow(capability.holdWindow, nowMs())
    ) {
      // Fewer than the minimum after the gate, or the hold window opened while the batch gathered.
      await singles(requests.map((_, index) => index));
      return answers;
    }
    const groups = new Map<string, number[]>();
    requests.forEach((request, index) => {
      let key = '';
      try {
        key = capability.callKey?.(request) ?? '';
      } catch {
        key = '';
      }
      const group = groups.get(key) ?? [];
      group.push(index);
      groups.set(key, group);
    });
    for (const group of groups.values()) {
      for (let start = 0; start < group.length; start += capability.maxRecipients) {
        const at = nowMs();
        const left = startWithinMs - (at - startedAt);
        const sending: { readonly index: number; readonly request: NotificationRemoteDeliveryRequest }[] = [];
        for (const index of group.slice(start, start + capability.maxRecipients)) {
          const request = left > 0 ? current(index, at) : undefined;
          if (request === undefined) {
            answers[index] = notSent;
          } else {
            sending.push({ index, request });
          }
        }
        if (sending.length === 0) {
          continue;
        }
        if (sending.length < (capability.minRecipients ?? 2)) {
          await singles(sending.map((entry) => entry.index));
          continue;
        }
        const slice = sending.map((entry) => entry.request);
        calls.batch += 1;
        let raw: unknown;
        try {
          raw = await sendBatch.call(provider.delivery, slice, { startWithinMs: left });
        } catch (error) {
          // The provider may have sent any of them: one rule for every failure it cannot prove.
          report(
            error,
            'provider.sendBatch',
            { sendKey: slice[0]?.sendKey ?? '', provider: provider.entry.provider },
            true,
          );
          continue;
        }
        const list = Array.isArray(raw) ? raw as readonly unknown[] : [];
        if (list.length !== slice.length) {
          report(
            new TypeError(
              `The provider answered ${list.length} answers for a batch of ${slice.length}.`,
            ),
            'provider.sendBatch',
            { sendKey: slice[0]?.sendKey ?? '', provider: provider.entry.provider },
          );
          continue;
        }
        sending.forEach(({ index, request }, position) => {
          const known = deliveryAnswerOf(list[position]);
          if (known === undefined) {
            report(
              new TypeError('The provider answered no known delivery answer.'),
              'provider.sendBatch',
              {
                sendKey: request.sendKey,
                provider: provider.entry.provider,
                rowKey: request.idempotencyKey,
              },
            );
          }
          answers[index] = known ?? { status: 'ambiguous' };
        });
      }
    }
    return answers;
  };

  /**
   * Runs the prepared recipients of one batch: each row through `runRow`
   * (claim, gate, provider call, settle), with their provider calls
   * gathered into `flushBulk` for a provider with a bulk capability. A
   * send's rows run one after the other, in rounds, so two rows of one send
   * never contend for its key. Answers each recipient as `deliver` would.
   */
  const runBulkBatch = async (
    provider: RegisteredNotificationProvider,
    prepared: readonly {
      readonly key: string;
      readonly rows: readonly NotificationSendRow[];
      readonly mode: RunMode;
      readonly refusals: readonly NotificationDeliveryRefusal[];
      readonly wasDelivered: boolean;
    }[],
    calls: { batch: number; single: number },
    copies: NotificationCopyCache,
    // Rows whose ledger and gate work runs at once (`NotificationBulkDeliverOptions.concurrency`).
    concurrency: number = bulkConcurrency,
    // Whether the call's budget is spent: no further round of device rows
    // starts, and the rows left stay queued for the scheduler, unclaimed.
    spent: () => boolean = () => false,
  ): Promise<BulkAnswer[]> => {
    const limiter = createNotificationLimiter(concurrency);
    // Above the default, single provider calls take a slot of their own, so
    // no more than `bulkConcurrency` of them are open at once.
    const callLimiter = concurrency > bulkConcurrency
      ? createNotificationLimiter(bulkConcurrency)
      : undefined;
    const capability = provider.delivery.bulk;
    const state = prepared.map((entry) => ({
      refusals: [...entry.refusals],
      errors: [] as { readonly error: unknown; readonly rowKey: string; readonly provider: string }[],
      callerError: undefined as unknown,
      settleFailed: false,
    }));
    const rounds = Math.max(0, ...prepared.map((entry) => entry.rows.length));
    for (let round = 0; round < rounds; round += 1) {
      if (round > 0 && spent()) {
        break;
      }
      const members = prepared
        .map((entry, index) => ({ entry, index, row: entry.rows[round] }))
        .filter((member): member is typeof member & { readonly row: NotificationSendRow } => member.row !== undefined);
      // Only a provider with a bulk path gathers calls, for a round of at
      // least its minimum and outside its hold window. Any other round sends
      // each recipient as its gate allows it and settles it at once, so no
      // claim waits on a queue of single calls past its lease.
      const gathers = capability !== undefined
        && provider.delivery.sendBatch !== undefined
        && members.length >= (capability.minRecipients ?? 2)
        && !isInsideNotificationHoldWindow(capability.holdWindow, nowMs());
      const barrier = createNotificationBatchBarrier<
        {
          readonly request: NotificationRemoteDeliveryRequest;
          readonly claimedUntil: number;
          /** The request the gate allows at `when`, or `undefined` when it no longer does. */
          readonly regate: (when: number) => NotificationRemoteDeliveryRequest | undefined;
        },
        NotificationRemoteDeliveryAnswer
      >(members.length, async (items) => {
        // A recipient whose claim has less than half a lease left (it may run
        // out before the call answers, and another holder may then own its
        // row) is not sent. Nothing was sent, so it waits a moment and is
        // replayed (its own claim settles only while it still holds the row).
        // The gate runs again for each recipient at the batch's own time
        // (quiet hours or the night window may have begun while it gathered),
        // with the inputs its first check read. A recipient it no longer
        // allows is not sent either: it is replayed, and its replay's gate
        // defers or refuses it.
        const now = nowMs();
        type Checked =
          | { readonly item: (typeof items)[number]; readonly request: NotificationRemoteDeliveryRequest }
          | { readonly item: (typeof items)[number]; readonly reason: string };
        const checked = items.map((item): Checked => {
          if (item.claimedUntil - now < leaseMs / 2) {
            return { item, reason: 'has less than half a claim lease left' };
          }
          let request: NotificationRemoteDeliveryRequest | undefined;
          try {
            request = item.regate(now);
          } catch {
            request = undefined;
          }
          return request === undefined
            ? { item, reason: 'is no longer allowed by the gate, or its gate inputs are too old' }
            : { item, request };
        });
        const fresh = checked.flatMap((entry) => ('request' in entry ? [entry] : []));
        // The last call starts while every fresh claim still has a quarter lease left.
        const startWithinMs = Math.min(...fresh.map((entry) => entry.item.claimedUntil)) - leaseMs / 4 - now;
        const answers = await flushBulk(
          provider,
          fresh.map((entry) => entry.request),
          calls,
          startWithinMs,
          fresh.map((entry) => entry.item.regate),
        );
        let next = 0;
        return checked.map((entry): NotificationRemoteDeliveryAnswer => {
          if ('request' in entry) {
            next += 1;
            return answers[next - 1] ?? { status: 'ambiguous' };
          }
          report(
            new Error(`A bulk recipient ${entry.reason} when its batch is sent; it is not sent now.`),
            'dispatch.stale',
            {
              sendKey: entry.item.request.sendKey,
              provider: provider.entry.provider,
              rowKey: entry.item.request.idempotencyKey,
            },
          );
          return { status: 'not-sent' };
        });
      });
      await Promise.all(members.map(async ({ entry, index, row }) => {
        const slot = state[index];
        if (slot === undefined) {
          return;
        }
        await limiter.acquire();
        let holding = true;
        let arrived = false;
        const release = (): void => {
          if (holding) {
            holding = false;
            limiter.release();
          }
        };
        try {
          const { refusal } = await runRow(entry.key, row.provider, row.key, entry.mode, copies, async (
            recipient,
            request,
            topic,
            decision,
            at,
            claimedUntil,
            regate,
          ) => {
            arrived = true;
            if (!gathers && callLimiter === undefined) {
              calls.single += 1;
              return callProvider(recipient, request, topic, decision, at);
            }
            if (!gathers && callLimiter !== undefined) {
              // The work slot goes back while the row waits for a call slot,
              // and the gate runs again once it has one, as for a batch call.
              release();
              await callLimiter.acquire();
              try {
                const when = nowMs();
                let fresh: NotificationRemoteDeliveryRequest | undefined;
                let reason = 'has less than half a claim lease left';
                if ((claimedUntil ?? at) - when >= leaseMs / 2) {
                  reason = 'is no longer allowed by the gate, or its gate inputs are too old';
                  try {
                    const again = when - at > bulkGateFreshMs ? undefined : regate?.(when);
                    fresh = again?.status === 'allowed'
                      ? deliveryRequestOf(recipient, request, topic, again, when)
                      : undefined;
                  } catch {
                    fresh = undefined;
                  }
                }
                let answer: NotificationRemoteDeliveryAnswer;
                if (fresh === undefined) {
                  report(
                    new Error(`A bulk recipient ${reason} when its call starts; it is not sent now.`),
                    'dispatch.stale',
                    { sendKey: entry.key, provider: provider.entry.provider, rowKey: row.key },
                  );
                  answer = { status: 'not-sent' };
                } else {
                  calls.single += 1;
                  answer = await sendOne(recipient.provider, fresh);
                }
                return answer;
              } finally {
                callLimiter.release();
                await limiter.acquire();
                holding = true;
              }
            }
            // The slot goes back while the batch gathers, so the barrier never waits on a recipient that cannot run.
            release();
            const answer = await barrier.arrive({
              request: deliveryRequestOf(recipient, request, topic, decision, at),
              claimedUntil: claimedUntil ?? at,
              regate: (when) => {
                // The consent, history, and host permission were read at `at`: past a short age
                // they may be stale, so the recipient is replayed with fresh reads instead.
                if (when - at > bulkGateFreshMs) {
                  return undefined;
                }
                const again = regate?.(when);
                return again?.status === 'allowed'
                  ? deliveryRequestOf(recipient, request, topic, again, when)
                  : undefined;
              },
            });
            await limiter.acquire();
            holding = true;
            return answer;
          });
          if (refusal !== undefined) {
            slot.refusals.push(refusal);
          }
        } catch (error) {
          if (error instanceof NotificationError && error.code === 'NOTIFICATIONS_INVALID_INPUT') {
            slot.callerError ??= error;
          } else {
            slot.errors.push({ error, rowKey: row.key, provider: row.provider });
            slot.settleFailed ||= error instanceof NotificationSettleError;
          }
        } finally {
          if (!arrived) {
            barrier.leave();
          }
          release();
        }
      }));
    }
    return Promise.all(prepared.map(async (entry, index): Promise<BulkAnswer> => {
      const slot = state[index];
      // Every row failed before its provider call: the first failure is the
      // recipient's. A row whose answer could not be stored may have been
      // delivered, so it answers from the ledger, as `deliver` does. Every
      // other failure is reported here, as `runInline` reports it.
      const errors = slot?.errors ?? [];
      const thrown = slot?.callerError
        ?? (errors.length > 0 && errors.length === entry.rows.length && slot?.settleFailed !== true
          ? errors[0]?.error
          : undefined);
      for (const failure of errors) {
        if (failure.error !== thrown) {
          report(failure.error, 'dispatch', { sendKey: entry.key, provider: failure.provider, rowKey: failure.rowKey });
        }
      }
      if (thrown !== undefined) {
        return { error: thrown };
      }
      let settled: NotificationDeliveryOutcome;
      try {
        settled = await settle(entry.key, slot?.refusals ?? []);
      } catch (error) {
        // The read failed, not the send: this recipient alone answers it.
        return { error };
      }
      return {
        outcome: entry.wasDelivered && settled.status === 'delivered'
          ? { status: 'delivered', alreadyProcessed: true }
          : settled,
      };
    }));
  };

  const deliverBulk = async (
    raw: unknown,
    options: NotificationBulkDeliverOptions = {},
  ): Promise<NotificationBulkDeliveryResult> => {
    const { input: bulk, keys } = parseNotificationBulkRequest(raw);
    refuseNoticeTopic(bulk.topic);
    const provider = registry.provider(bulk.provider);
    if (provider === undefined) {
      throw invalidInput(`This backend has no notifications provider ${bulk.provider}.`);
    }
    const capability = provider.delivery.bulk;
    const batchSize = Math.min(
      bulk.batchSize ?? capability?.maxRecipients ?? defaultBulkBatchSize,
      capability?.maxRecipients ?? maxNotificationRowsPerBulkBatch,
    );
    const budgetMs = typeof options.budgetMs === 'number' && Number.isFinite(options.budgetMs) && options.budgetMs > 0
      ? options.budgetMs
      : defaultSchedulerBudgetMs;
    const work = {
      left: typeof options.maxRecipients === 'number' && Number.isFinite(options.maxRecipients)
        ? Math.max(0, Math.floor(options.maxRecipients))
        : Number.POSITIVE_INFINITY,
    };
    const lookups = {
      left: typeof options.maxLookups === 'number' && Number.isFinite(options.maxLookups)
        ? Math.max(0, Math.floor(options.maxLookups))
        : Number.POSITIVE_INFINITY,
    };
    const concurrency = typeof options.concurrency === 'number' && Number.isSafeInteger(options.concurrency)
      && options.concurrency >= 1
      ? options.concurrency
      : bulkConcurrency;
    const elapsed = input.elapsedMs ?? (() => globalThis.performance.now());
    const startedAt = elapsed();
    // Recipients are prepared concurrently: their takes are made one at a
    // time, so the budget is read once and never spent twice.
    const budgets = paceBudgets();
    let paced: Promise<unknown> = Promise.resolve();
    const pace: ReturnType<typeof paceBudgets> = {
      take(provider) {
        const taken = paced.then(() => budgets.take(provider));
        paced = taken.catch(() => undefined);
        return taken;
      },
      refund: (provider) => budgets.refund(provider),
    };
    const calls = { batch: 0, single: 0 };
    // One copy answer per locale group for the whole call, shared by
    // planning, the provider calls, and the flush-time gate checks. It is
    // resolved once, when the first recipient needs a send.
    const copies: NotificationCopyCache = new Map();
    const lookupLimit = lookups.left;
    let primed: Promise<void> | undefined;
    const ensureCopies = (): Promise<void> =>
      primed ??= primeBulkCopies(
        provider,
        {
          topic: bulk.topic,
          idempotencyKey: bulk.idempotencyKey,
          ...(bulk.templateData === undefined ? {} : { templateData: bulk.templateData }),
        },
        // Only well-formed locales of recipients within the read budget: a
        // malformed one fails its own recipient's request check, never the
        // whole call through the resolver.
        bulk.recipients
          .slice(0, Number.isFinite(lookupLimit) ? lookupLimit : undefined)
          .filter((recipient) => recipient.templateData === undefined)
          .map((recipient) => recipient.locale ?? bulk.locale)
          .filter((locale): locale is string => isBoundedText(locale)),
        copies,
      );
    const answers: (BulkAnswer | undefined)[] = keys.map(() => undefined);
    const shared = {
      ...(bulk.templateData === undefined ? {} : { templateData: bulk.templateData }),
      ...(bulk.data === undefined ? {} : { data: bulk.data }),
      ...(bulk.locale === undefined ? {} : { locale: bulk.locale }),
      ...(bulk.link === undefined ? {} : { link: bulk.link }),
    };
    for (let start = 0; start < keys.length; start += batchSize) {
      const end = Math.min(start + batchSize, keys.length);
      if (start > 0 && elapsed() - startedAt >= budgetMs) {
        for (let index = start; index < keys.length; index += 1) {
          answers[index] = { notAttempted: 'time-budget' };
        }
        break;
      }
      const ready: { readonly index: number; readonly prepared: Parameters<typeof runBulkBatch>[1][number] }[] = [];
      const limiter = createNotificationLimiter(concurrency);
      await Promise.all(bulk.recipients.slice(start, end).map(async (recipient, offset) => {
        const index = start + offset;
        // Every recipient's key is read once; past the read budget, none is.
        if (lookups.left <= 0) {
          answers[index] = { notAttempted: 'count-budget' };
          return;
        }
        lookups.left -= 1;
        await limiter.acquire();
        try {
          const made = await prepareBulkRecipient(
            {
              ...shared,
              ...recipient,
              idempotencyKey: keys[index] ?? '',
              topic: bulk.topic,
              provider: bulk.provider,
            },
            bulk.provider,
            pace,
            work,
            copies,
            ensureCopies,
          );
          if ('done' in made) {
            answers[index] = made.done;
          } else if (made.rows.length === 0) {
            answers[index] = { outcome: await settle(made.key, [...made.refusals]) };
          } else {
            ready.push({ index, prepared: made });
          }
        } catch (error) {
          answers[index] = { error };
        } finally {
          limiter.release();
        }
      }));
      ready.sort((left, right) => left.index - right.index);
      const ran = await runBulkBatch(
        provider,
        ready.map((entry) => entry.prepared),
        calls,
        copies,
        concurrency,
        () => elapsed() - startedAt >= budgetMs,
      );
      ready.forEach((entry, position) => {
        answers[entry.index] = ran[position] ?? { error: new Error('The batch answered no result.') };
      });
    }
    const recipients = bulk.recipients.map((recipient, index): NotificationBulkRecipientResult => {
      const base = { player: recipient.player, idempotencyKey: keys[index] ?? '' };
      const answer = answers[index] ?? { notAttempted: 'time-budget' };
      if ('outcome' in answer) {
        return { ...base, status: 'answered', outcome: answer.outcome };
      }
      if ('notAttempted' in answer) {
        return { ...base, status: 'not-attempted', reason: answer.notAttempted };
      }
      const { error } = answer;
      if (!(error instanceof NotificationError)) {
        report(error, 'deliverBulk', base.idempotencyKey);
      }
      return {
        ...base,
        status: 'failed',
        error: error instanceof NotificationError
          ? { code: error.code, message: error.message, retryable: error.retryable }
          : {
              code: 'NOTIFICATIONS_TEMPORARILY_UNAVAILABLE',
              message: 'The send failed before an answer could be stored; retry the bulk send.',
              retryable: true,
            },
      };
    });
    return { recipients, summary: bulkSummaryOf(recipients), providerCalls: calls };
  };

  return {
    providers: () => registry.snapshot(),

    async recordConsent(session, record) {
      const { player } = await authenticated(session);
      if (!isPlainObject(record)) {
        throw invalidInput('A consent record is an object.');
      }
      const at = formatNotificationInstant(nowMs());
      // The backend's clock dates the record; a client's `at` is ignored.
      const { at: _clientAt, ...fields } = record;
      let checked: NotificationConsentRecord;
      try {
        checked = assertNotificationConsentRecord({ ...fields, at });
      } catch (error) {
        throw invalidInput(`Invalid consent record: ${describe(error)}`, error);
      }
      if (checked.source === 'provider') {
        throw invalidInput('Provider records are written only by the backend from a provider answer.');
      }
      if (
        (checked.topic !== undefined && notificationKeyIssue(checked.topic) !== undefined)
        || (checked.textVersion !== undefined && !isBoundedText(checked.textVersion))
        || (checked.evidence !== undefined && new TextEncoder().encode(JSON.stringify(checked.evidence)).length > maxEvidenceBytes)
      ) {
        throw invalidInput('A consent record field is out of bounds.');
      }
      const history = await store.listConsent(player);
      // A repeat of the latest permission, agreement, or preference record
      // for the kind and topic is not written again: a client that resends
      // its report changes nothing. Evidence is not compared, so the first
      // record keeps its own. An `advertising` or `night` record is always
      // written, since each is a player's act that may owe a notice (a
      // second refusal, a renewed consent).
      const latest = checked.kind === 'advertising' || checked.kind === 'night'
        ? undefined
        : latestNotificationConsent(history, checked.kind, checked.topic);
      if (
        latest !== undefined && latest.state === checked.state && latest.source === checked.source
      ) {
        return latest;
      }
      const windowStart = Date.parse(at) - dayMs;
      const counted = history.filter((entry) => entry.source !== 'provider' && Date.parse(entry.at) > windowStart);
      const oldest = counted[counted.length - maxClientNotificationConsentRecordsPerDay];
      if (oldest !== undefined) {
        throw new NotificationConsentRateLimitError(
          Math.max(1, Math.ceil((Date.parse(oldest.at) - windowStart) / secondMs)),
        );
      }
      const { at: _at, ...withoutAt } = checked;
      if (checked.kind === 'advertising' || checked.kind === 'night') {
        // Before the write, and again after it: a check that finds nothing new
        // is harmless. Best effort, so the player's consent is recorded even
        // while the schedule cannot be written; the game still lists the
        // notice in game.
        await retryNoticePushes(player, false, 'before-consent');
      }
      const stored = await store.appendConsent({ player, record: withoutAt as NotificationConsentRecordInput, at });
      if (stored.kind === 'advertising' || stored.kind === 'night') {
        // Again after the write: a check that ran between the two found nothing new and settled.
        await retryNoticePushes(player, false, 'after-consent');
      }
      await compactConsent(player, [...history, stored], Date.parse(at));
      return stored;
    },

    async listConsent(session) {
      return store.listConsent((await authenticated(session)).player);
    },

    async registerEndpoint(session, request) {
      const current = await authenticated(session);
      let registration: ReturnType<typeof assertNotificationEndpointRegistration>;
      try {
        registration = assertNotificationEndpointRegistration(request.registration);
      } catch (error) {
        throw invalidInput(`Invalid registration: ${describe(error)}`, error);
      }
      const provider = registry.provider(registration.provider);
      if (provider === undefined) {
        throw invalidInput(`This backend has no notifications provider ${registration.provider}.`);
      }
      if (
        (registration.locale !== undefined && !isBoundedText(registration.locale, 64))
        || (registration.timeZone !== undefined && !isValidNotificationTimeZone(registration.timeZone))
      ) {
        throw invalidInput('The registration locale or time zone is not valid.');
      }
      const registeredAt = formatNotificationInstant(nowMs());
      const { address } = registration;
      if (address.kind === 'platform-user') {
        if (provider.entry.addressing !== 'platform-user') {
          throw invalidInput(`Provider ${provider.entry.provider} sends to devices; it needs a device address.`);
        }
        await store.putPlatformRegistration({
          player: current.player,
          provider: provider.entry.provider,
          ...(registration.locale === undefined ? {} : { locale: registration.locale }),
          ...(registration.timeZone === undefined ? {} : { timeZone: registration.timeZone }),
          registeredAt,
        });
        await retryNoticePushes(current.player);
        return;
      }
      if (provider.entry.addressing !== 'device') {
        throw invalidInput(`Provider ${provider.entry.provider} resolves platform users; it takes no device address.`);
      }
      if (!provider.addressKinds.includes(address.kind)) {
        // No provider sends to a Firebase installation id yet; the kind is
        // reserved for when FCM does (RFC "Delivery providers").
        const reserved = address.kind === 'fcm-installation' && provider.addressKinds.includes('fcm-token')
          ? ` ${fcmInstallationIdRefusal}`
          : '';
        throw invalidInput(`Provider ${provider.entry.provider} cannot send to ${address.kind} addresses.${reserved}`);
      }
      if (address.value.length > maxAddressLength || hasControlCharacter(address.value)) {
        throw invalidInput('The device address is out of bounds.');
      }
      if (request.target === undefined && provider.targets.length > 1) {
        throw invalidInput(
          `Provider ${provider.entry.provider} serves ${provider.targets.join(', ')}; the registration names its target.`,
        );
      }
      if (request.target !== undefined && !provider.targets.includes(request.target)) {
        throw invalidInput(`Provider ${provider.entry.provider} does not serve target ${String(request.target)}.`);
      }
      // Only a target whose pushes need the shell to render advertising keeps
      // the claim, so the FCM provider never sends another device (iOS) a
      // data message it would not show.
      const rendersAdvertising = address.rendersAdvertising === true
        && mayNeedShellRendering(provider, request.target);
      await store.putEndpoint({
        provider: provider.entry.provider,
        installationId: current.installationId,
        player: current.player,
        address: {
          kind: address.kind,
          value: address.value,
          ...(address.environment === undefined ? {} : { environment: address.environment }),
          ...(rendersAdvertising ? { rendersAdvertising: true } : {}),
        },
        permission: address.permission,
        ...(registration.locale === undefined ? {} : { locale: registration.locale }),
        ...(registration.timeZone === undefined ? {} : { timeZone: registration.timeZone }),
        ...(request.target === undefined ? {} : { target: request.target }),
        sessionId: current.sessionId,
        ...(current.expiresAt === undefined ? {} : { sessionExpiresAt: normalizeNotificationTimestamp(current.expiresAt) }),
        lastRegisteredAt: registeredAt,
      });
      await retryNoticePushes(current.player);
    },

    async unregisterEndpoint(session, request = {}) {
      const current = await authenticated(session);
      if (request.provider !== undefined && !isBoundedText(request.provider)) {
        throw invalidInput('provider: expected a non-empty string.');
      }
      await store.removeEndpoints({
        installationId: current.installationId,
        player: current.player,
        ...(request.provider === undefined ? {} : { provider: request.provider }),
      });
    },

    async endSession({ sessionId }) {
      if (!isBoundedText(sessionId)) {
        throw invalidInput('sessionId: expected a non-empty string.');
      }
      await store.removeSessionEndpoints({ sessionId });
    },

    async listNotices(session) {
      return noticesOf((await authenticated(session)).player, nowMs());
    },

    async recordNoticeShown(session, notice, options = {}) {
      const { player } = await authenticated(session);
      let named: NotificationNoticeIdentity;
      try {
        const parsed = assertRecordNotificationNoticeInput(notice);
        named = {
          kind: parsed.kind,
          record: { kind: parsed.record.kind, at: normalizeNotificationTimestamp(parsed.record.at) },
          dueBy: parsed.dueBy,
        };
      } catch (error) {
        throw invalidInput(
          'A notice is a listed notice, or its kind, the kind and time of the record it reports on, '
            + `and its dueBy: ${describe(error)}`,
          error,
        );
      }
      const channel = options.channel === undefined ? 'in-game' : options.channel;
      // Only the backend records a push, once the push is delivered.
      if (channel !== 'in-game' && channel !== 'other') {
        throw invalidInput('channel: a game records a notice it showed, in-game or other.');
      }
      const at = nowMs();
      // Only a listed notice is recorded: one already recorded, not listed
      // yet, or unknown changes nothing, so a retried call is safe.
      if (!await noticeListed(player, named, at)) {
        return;
      }
      await store.addNoticeGiven({ ...named, player, channel, at: formatNotificationInstant(at) });
    },

    async deliver(raw) {
      const request = sendRequestOf(raw);
      refuseNoticeTopic(request.topic);
      const fingerprint = notificationSendFingerprint(request);
      const key = request.idempotencyKey;
      for (let attempt = 0; attempt < maxLedgerAttempts; attempt += 1) {
        const at = nowMs();
        const held = await lookup(key, at);
        if (held !== undefined) {
          if (held.send.fingerprint !== fingerprint) {
            throw new NotificationError('NOTIFICATIONS_IDEMPOTENCY_CONFLICT', {
              message: `Key ${key} is stored for another request.`,
            });
          }
          const { send } = held;
          if (send.rows.length === 0) {
            if (send.claim !== undefined && Date.parse(send.claim.leaseUntil) > at) {
              return { status: 'in-flight' };
            }
            // An evaluation that never finished, or an empty row set: start over.
            await store.updateSend({ key, version: held.version, send: undefined });
            continue;
          }
          const expired = send.rows.filter((row) => eligible('retry', row, at));
          if (expired.length > 0) {
            // A platform row's lease expired: this caller is the next claimer and replays it.
            const wasDelivered = notificationSendOutcome(send)?.status === 'delivered';
            const { refusals } = await runInline(key, expired, 'retry');
            const settled = await settle(key, refusals);
            return wasDelivered && settled.status === 'delivered'
              ? { status: 'delivered', alreadyProcessed: true }
              : settled;
          }
          const stored = notificationSendOutcome(send) ?? noEndpoint();
          return stored.status === 'delivered' ? { status: 'delivered', alreadyProcessed: true } : stored;
        }
        const token = newToken();
        const send: NotificationStoredSend = {
          key,
          fingerprint,
          request,
          origin: { kind: 'send' },
          scheduled: false,
          rows: [],
          claim: { token, leaseUntil: formatNotificationInstant(at + leaseMs) },
          changedAt: formatNotificationInstant(at),
        };
        const version = await store.createSend(send);
        if (version !== undefined) {
          return sendNew(send, version, at);
        }
        // A concurrent send created the key first: answer from its state.
      }
      throw busy(key);
    },

    deliverBulk,

    async dispatch(job) {
      if (
        !isPlainObject(job)
        || !isBoundedText(job.sendKey)
        || !isBoundedText(job.provider)
        || !isBoundedText(job.rowKey, maxRowKeyLength)
      ) {
        throw invalidInput('A dispatch job names its send key, provider, and row key.');
      }
      await runRow(job.sendKey, job.provider, job.rowKey, 'job');
    },

    async dispatchDue(options = {}) {
      const { results, failed } = await dispatchDueRows(options);
      return { results, failed };
    },

    async setReminder(session, raw) {
      const { player } = await authenticated(session);
      const reminder = reminderOf(raw);
      refuseNoticeTopic(reminder.topic);
      if (Date.parse(reminder.fireAt) - nowMs() > notificationReminderHorizonDays * dayMs) {
        throw invalidInput(`Invalid reminder: fireAt is more than ${notificationReminderHorizonDays} days ahead.`);
      }
      let sendKey: string;
      try {
        sendKey = createNotificationReminderIdempotencyKey({ player, key: reminder.key, fireAt: reminder.fireAt });
      } catch (error) {
        throw invalidInput(`Invalid reminder: ${describe(error)}`, error);
      }
      const origin: NotificationSendOrigin = { kind: 'reminder', key: reminder.key };
      // The providers that would deliver the topic remotely, for some target they serve.
      const declaring = registry.providers.filter((provider) =>
        provider.targets.some((target) =>
          catalog.topicsFor(target).some((topic) => topic.id === reminder.topic && topic.channels.includes('remote'))));
      if (declaring.length === 0) {
        throw invalidInput(`Topic ${reminder.topic} is not delivered remotely by this backend.`);
      }
      const advertising = declaring.some((provider) =>
        topicFor(provider, undefined, reminder.topic, origin)?.purpose === 'advertising');
      if (advertising && deployment?.advertisingRules === undefined) {
        // The gate would refuse every send of it, so it is refused now.
        throw invalidInput(`Advertising topic ${reminder.topic} needs the deployment's advertisingRules.`);
      }
      // The same request the scheduler makes, so their fingerprints compare.
      const request = reminderRequest(player, reminder);
      const at = nowMs();
      // Where the player can be reached now, else every declaring provider unresolved.
      const reached = (await recipientsOf(request, at, origin)).filter((recipient) =>
        recipient.resolved && declaring.includes(recipient.provider));
      const candidates: readonly Recipient[] = reached.length > 0
        ? reached
        : declaring.map((provider) => ({ provider, rowKey: sendKey, resolved: false }));
      // Any declaring host-template provider that could deliver the topic,
      // reached now or not: the player may become reachable through it before
      // the reminder fires, and it would take the reminder's templateData as
      // its template context. One whose purposes leave the topic out (or an
      // advertising topic, free-form only) is refused by the gate's first
      // step; the catalog validator refuses such a mapping, so this matters
      // only for a hand-built service catalog.
      const hostTemplate = declaring.some((provider) => {
        if (provider.entry.content !== 'host-template') {
          return false;
        }
        const purpose = topicFor(provider, undefined, reminder.topic, origin)?.purpose;
        return purpose !== undefined && purpose !== 'advertising' && provider.entry.purposes.includes(purpose);
      });
      if (reminder.templateData !== undefined && hostTemplate) {
        throw invalidInput('A host-template provider keeps template context on the server; a reminder takes no templateData.');
      }
      // An uncompilable link rule is the deployment's. Every provider that
      // would deliver the topic is checked, not only until the first
      // candidate passes: registry order, or a player not reached on that
      // provider yet, must not schedule a reminder the deployment cannot take.
      if (reminder.link !== undefined) {
        for (const provider of declaring) {
          const configuration = reminderLinkRuleConfigurationIssue(provider);
          if (configuration !== undefined) {
            throw invalidInput(`Invalid reminder: ${configuration}`);
          }
        }
      }
      // Gate steps 3 to 5 at set time: one candidate that passes is enough.
      const consent = await store.listConsent(player);
      const permissions = new Map<string, Promise<NotificationPermissionState | undefined>>();
      let refusal: keyof typeof reminderRefusalRank | undefined;
      let passed = false;
      let mapped = false;
      let evaluated = false;
      let hostFailure: unknown;
      let linkRefusal: string | undefined;
      for (const recipient of candidates) {
        const topic = topicFor(recipient.provider, recipient.target, reminder.topic, origin);
        if (topic === undefined || !topic.channels.includes('remote')) {
          continue;
        }
        mapped = true;
        // The gate's link step, at set time: a provider whose sends need a
        // link takes the reminder's (by its mapping rule) or the mapping's.
        // A link rule that does not compile is the deployment's, and fails
        // the set even when another provider would pass.
        const linkIssue = reminderLinkIssue(recipient.provider, topic, reminder.link);
        if (linkIssue !== undefined) {
          if (linkIssue.configuration) {
            throw invalidInput(`Invalid reminder: ${linkIssue.message}`);
          }
          linkRefusal ??= linkIssue.message;
          continue;
        }
        const id = recipient.provider.entry.provider;
        let permission = permissions.get(id);
        if (permission === undefined) {
          permission = readServerPermission(recipient.provider, request);
          permissions.set(id, permission);
        }
        let serverPermission: NotificationPermissionState | undefined;
        try {
          serverPermission = await permission;
          evaluated = true;
        } catch (error) {
          if (
            error instanceof NotificationError && error.code === 'NOTIFICATIONS_TEMPORARILY_UNAVAILABLE'
          ) {
            hostFailure ??= error;
            continue;
          }
          throw error;
        }
        const refused = evaluateNotificationReminderConsent({
          entry: recipient.provider.entry,
          topic,
          consent,
          ...(serverPermission === undefined ? {} : { serverPermission }),
          ...(recipient.endpoint === undefined ? {} : { endpointPermission: recipient.endpoint.permission }),
          history: [],
        });
        if (refused === undefined) {
          passed = true;
          break;
        }
        if (refusal === undefined || reminderRefusalRank[refused] > reminderRefusalRank[refusal]) {
          refusal = refused;
        }
      }
      if (!passed) {
        if (refusal !== undefined) {
          return { status: refusal };
        }
        if (linkRefusal !== undefined) {
          throw invalidInput(`Invalid reminder: ${linkRefusal}`);
        }
        if (!evaluated && hostFailure !== undefined) {
          throw hostFailure;
        }
        // Mapped for none of the player's targets (or none reached): nothing could deliver it.
        return { status: mapped ? 'permission-required' : 'unavailable' };
      }
      // A placeholder the fire would throw on is refused now, before the
      // previous reminder's send is stopped or this one is written.
      assertReminderCopyFills(declaring, reminder.topic, reminder.templateData, catalog, !customCopy);
      // One reminder per key: setting it replaces the previous one and, before
      // the write, stops the previous one's send that waits; a scheduler run
      // that fires the previous one meanwhile then fails to mark it and stops
      // its own send. A previous send of this reminder's content at its key
      // (an identical re-set) serves it and stays. A stop that fails fails the
      // set before anything is written, so the set is retried as a whole.
      const id = reminderEntryId(reminder.key);
      // A reminder set for a time already past is due now, not at that time,
      // so a burst of past-dated reminders queues behind those already due.
      const entry: NotificationScheduleEntry = {
        player,
        id,
        dueAt: formatNotificationInstant(Math.max(Date.parse(reminder.fireAt), at)),
        item: reminder,
      };
      const fingerprint = notificationSendFingerprint(request);
      let stopped = false;
      for (let attempt = 0; attempt < maxLedgerAttempts; attempt += 1) {
        const held = await store.getScheduleEntry({ player, id });
        const previous = held?.entry.item.kind === 'reminder' ? held.entry.item : undefined;
        // Replacing a pending reminder is always allowed; a new one counts against the cap.
        if (
          (previous === undefined || previous.firedAt !== undefined)
          && await store.countPendingReminders(player) >= maxPendingNotificationReminders
        ) {
          return { status: 'capacity-exceeded' };
        }
        if (previous !== undefined) {
          const previousFingerprint = reminderFingerprint(player, previous);
          const identical = previous.fireAt === reminder.fireAt && previousFingerprint === fingerprint;
          if (!identical) {
            stopped = (await stopReminderSend(player, previous, previousFingerprint)) || stopped;
          }
        }
        const written = held === undefined
          ? (await store.createScheduleEntry(entry)) !== undefined
          : await store.updateScheduleEntry({ player, id, version: held.version, entry });
        if (written) {
          const pending = previous !== undefined && previous.firedAt === undefined;
          return { status: pending || stopped ? 'replaced' : 'scheduled' };
        }
      }
      throw busy(id);
    },

    async cancelReminder(session, raw) {
      const { player } = await authenticated(session);
      if (
        !isPlainObject(raw) || Object.keys(raw).some((name) => name !== 'key') || typeof raw.key !== 'string'
      ) {
        throw invalidInput('A reminder cancel names only its key.');
      }
      const issue = notificationKeyIssue(raw.key);
      if (issue !== undefined) {
        throw invalidInput(`key: ${issue}.`);
      }
      const id = reminderEntryId(raw.key);
      let stopped = false;
      for (let attempt = 0; attempt < maxLedgerAttempts; attempt += 1) {
        const held = await store.getScheduleEntry({ player, id });
        if (held === undefined || held.entry.item.kind !== 'reminder') {
          return { cancelled: stopped };
        }
        const reminder = held.entry.item;
        const fingerprint = reminderFingerprint(player, reminder);
        // Before the removal, so a failure leaves the cancel to retry; and
        // after it, best effort, for a scheduler run that stored the send in
        // between (its own mark then fails and stops it too). Only this
        // reminder's content is stopped.
        stopped = (await stopReminderSend(player, reminder, fingerprint)) || stopped;
        if (await removeEntry(held)) {
          try {
            stopped = (await stopReminderSend(player, reminder, fingerprint)) || stopped;
          } catch (error) {
            report(error, 'reminders.stop');
          }
          return { cancelled: reminder.firedAt === undefined || stopped };
        }
      }
      throw busy(id);
    },

    async runScheduler(options = {}) {
      const limit = batchLimit(options.limit);
      const budgetMs = typeof options.budgetMs === 'number' && Number.isFinite(options.budgetMs) && options.budgetMs > 0
        ? options.budgetMs
        : defaultSchedulerBudgetMs;
      const elapsed = input.elapsedMs ?? (() => globalThis.performance.now());
      const startedAt = elapsed();
      const touched = new Map<string, NotificationDeliveryOutcome>();
      // One pace for the whole run: rows taken in an earlier round count.
      const pace = paceBudgets();
      // One copy cache for the whole run: a reminder's first check and its
      // dispatch, and recipients that share a locale, share a resolver call.
      const copies: NotificationCopyCache = new Map();
      let failed = 0;
      for (;;) {
        let more: boolean;
        let progressed: boolean;
        try {
          const entries = await runScheduleEntries(limit, touched, copies);
          failed += entries.failed;
          const dispatched = await dispatchDueRows({ limit }, pace, copies);
          failed += dispatched.failed;
          for (const result of dispatched.results) {
            touched.set(result.sendKey, result.outcome);
          }
          // Another round only while one may be due (a batch came back
          // full, and not only with sends the pace holds back) and this
          // round got somewhere. A schedule that cannot be read lists
          // nothing, so its batch is never full.
          more = entries.listed === limit
            || (dispatched.listed === limit && dispatched.paced < dispatched.listed);
          progressed = entries.handled > 0 || dispatched.results.length > 0;
        } catch (error) {
          // A round that fails keeps what earlier rounds did.
          failed += 1;
          report(error, 'scheduler.round');
          break;
        }
        if (!more || !progressed || elapsed() - startedAt >= budgetMs) {
          break;
        }
      }
      return {
        results: [...touched].map(([sendKey, outcome]) => ({ sendKey, outcome })),
        failed,
      };
    },

    async purge() {
      const at = nowMs();
      return store.purge({
        sendsChangedBefore: formatNotificationInstant(at - keyRetentionMs),
        historyBefore: formatNotificationInstant(at - historyRetentionMs),
        invalidEndpointsBefore: formatNotificationInstant(at - endpointPurgeDelayMs),
        staleEndpointsBefore: formatNotificationInstant(at - endpointStaleMs - endpointPurgeDelayMs),
        sessionEndpointsBefore: formatNotificationInstant(at),
      });
    },
  };
}

/**
 * Fills every locale copy a free-form provider would send, and a target
 * mapping's own title and body, with the reminder's template data. A
 * host-template provider skips catalog copy (the host renders that) but not
 * a mapping that supplies its own title and body: that text is what the
 * send renders, ahead of the host template. A placeholder without a value
 * is `NOTIFICATIONS_INVALID_INPUT` now, not a reminder that is stored and
 * then dropped when it fires.
 */
function assertReminderCopyFills(
  providers: readonly RegisteredNotificationProvider[],
  topicId: string,
  templateData: NotificationTemplateData | undefined,
  catalog: NotificationServiceCatalog,
  /** False under a project's copy resolver, whose text replaces the catalog's copy. */
  catalogCopy: boolean,
): void {
  const data = templateData ?? {};
  for (const provider of providers) {
    const hostTemplate = provider.entry.content === 'host-template';
    for (const target of provider.targets) {
      const topic = catalog.topicsFor(target).find((declared) =>
        declared.id === topicId && declared.channels.includes('remote'));
      if (topic === undefined) {
        continue;
      }
      const mappedTitle = topic.mapping?.['title'];
      const mappedBody = topic.mapping?.['body'];
      const mapped = typeof mappedTitle === 'string' && typeof mappedBody === 'string';
      if (hostTemplate && !mapped) {
        continue;
      }
      const texts: string[] = mapped
        ? [mappedTitle, mappedBody]
        : topic.copy === undefined || !catalogCopy
          ? []
          : Object.values(topic.copy).flatMap((localeCopy) => [localeCopy.title, localeCopy.body]);
      for (const text of texts) {
        try {
          fillNotificationTemplate(text, data);
        } catch (error) {
          throw invalidInput(`Invalid reminder: ${describe(error)}`, error);
        }
      }
    }
  }
}

/**
 * What names the attempts a stop kept of one send (`keepAttempts`):
 * `<send key>#attempt:<digest>`, where the digest (cyrb53, base 36) names
 * the send's content (its fingerprint). Apart from the send key, which an
 * acceptance records under, and from the attempts of a send of other
 * content at the same key (a reminder set again at the same time).
 */
function notificationKeptAttemptSend(sendKey: string, fingerprint: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let index = 0; index < fingerprint.length; index += 1) {
    const code = fingerprint.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const digest = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return `${sendKey}#attempt:${digest.toString(36)}`;
}

/**
 * The delivery-history key of one kept attempt: its send's
 * (`notificationKeptAttemptSend`) and the attempt's time (epoch ms, base
 * 36), so a stop that runs again writes the same key, and a later attempt
 * of the same send (set again after a cancel) writes its own.
 */
function notificationKeptAttemptKey(send: string, attemptedAt: number): string {
  return `${send}.${attemptedAt.toString(36)}`;
}

/**
 * The send key and kept-attempt send a history record names if it is a kept
 * attempt. Only the scheduler's own sends leave their attempts kept
 * (`keepsAttempts`): a reminder's and a notice's, whose keys
 * (`createNotificationReminderIdempotencyKey`,
 * `createNotificationNoticeIdempotencyKey`) start with `reminder:` or
 * `notice:`, prefixes no caller's key may have (`sendInputIssue`, and a
 * bulk send's key), and hold no `#` (the player and a reminder's key are
 * percent-encoded; the rest is a notice's kinds and timestamps). So a
 * record of any other send, whatever its key, is never read as one: a
 * caller's `user#attempt:a.1` is a send of its own. `loadHistory` merges a
 * kept attempt into a send in the ledger only when its digest matches that
 * send.
 */
function keptAttemptOf(
  recorded: string,
): { readonly sendKey: string; readonly send: string } | undefined {
  const match = /^(((?:reminder|notice):[^#]+)#attempt:[0-9a-z]+)\.[0-9a-z]+$/su.exec(recorded);
  return match?.[1] === undefined || match[2] === undefined
    ? undefined
    : { send: match[1], sendKey: match[2] };
}

/**
 * Whether a send's attempts are kept when its rows stop being counted
 * (`keepAttempts`): only a send under a key `keptAttemptOf` reads back, a
 * reminder's or a notice's. A caller's send (or a bulk send's) has a key of
 * the caller's own, which a kept-attempt key could not be told from.
 */
function keepsAttempts(sendKey: string): boolean {
  return /^(?:reminder|notice):[^#]+$/su.test(sendKey);
}

/** A holder still owns the row: its claim lease has not ended. */
function liveClaim(row: NotificationSendRow, at: number): boolean {
  return row.state.status === 'in-flight'
    && row.state.claim !== undefined
    && Date.parse(row.state.leaseUntil) > at;
}

/**
 * Why a reminder's `link` cannot reach the player through `provider`, or
 * `undefined`. A provider whose entry needs a link (Devvit) needs the
 * reminder's or the topic mapping's, as the gate does at send time
 * (`link-missing`), and a given link must match the provider's mapping rule
 * for `link`, so a bad one is refused when it is set rather than spent when
 * it fires. A rule that does not compile is a configuration error, not a
 * pass: an uncompilable pattern must not fail open.
 */
function reminderLinkIssue(
  provider: RegisteredNotificationProvider,
  topic: NotificationTopicDeclaration,
  link: string | undefined,
): { readonly configuration: boolean; readonly message: string } | undefined {
  if (link !== undefined) {
    const configuration = reminderLinkRuleConfigurationIssue(provider);
    if (configuration !== undefined) {
      return { configuration: true, message: configuration };
    }
    const pattern = provider.validation.mapping['link']?.pattern;
    if (pattern !== undefined && !new RegExp(pattern, 'u').test(link)) {
      return {
        configuration: false,
        message: `link does not match provider ${provider.entry.provider}'s link rule.`,
      };
    }
    return undefined;
  }
  if (provider.entry.link && typeof topic.mapping?.['link'] !== 'string') {
    return {
      configuration: false,
      message: `provider ${provider.entry.provider} sends need a link, and neither the reminder nor the topic mapping has one.`,
    };
  }
  return undefined;
}

/** An uncompilable link rule, or `undefined`. The pattern is the deployment's. */
function reminderLinkRuleConfigurationIssue(
  provider: RegisteredNotificationProvider,
): string | undefined {
  const pattern = provider.validation.mapping['link']?.pattern;
  if (pattern === undefined) {
    return undefined;
  }
  try {
    new RegExp(pattern, 'u');
    return undefined;
  } catch (error) {
    return `provider ${provider.entry.provider}'s link rule does not compile (${describe(error)}).`;
  }
}

/** A scheduler batch: clamped to 1 to 1000; anything that is not a number is the default, 100. */
function batchLimit(limit: unknown): number {
  const asked = typeof limit === 'number' && Number.isFinite(limit) ? Math.floor(limit) : 100;
  return Math.min(Math.max(asked, 1), 1000);
}

/**
 * A due row taken for the queue: queued (in flight, no holder) for one claim
 * lease. An attempted row stays attempted, and its lease ends before its
 * replay window does, so the take alone never abandons it.
 */
function takenRow(row: NotificationSendRow, at: number, leaseMs: number): NotificationSendRow {
  const leaseUntil = at + leaseMs;
  if (row.state.status !== 'in-flight' || !row.state.attempted) {
    return {
      ...row,
      state: {
        status: 'in-flight',
        leaseUntil: formatNotificationInstant(leaseUntil),
        attempted: false,
      },
    };
  }
  const windowEnd = row.firstAttemptedAt === undefined
    ? Number.POSITIVE_INFINITY
    : Date.parse(row.firstAttemptedAt) + ambiguousReplayMs - 1;
  return {
    ...row,
    state: {
      status: 'in-flight',
      leaseUntil: formatNotificationInstant(
        windowEnd > at ? Math.min(leaseUntil, windowEnd) : leaseUntil,
      ),
      attempted: true,
      ...(row.state.attemptedAt === undefined ? {} : { attemptedAt: row.state.attemptedAt }),
    },
  };
}

/** A well-formed server reminder, with `fireAt` in the canonical form, or `NOTIFICATIONS_INVALID_INPUT`. */
function reminderOf(raw: unknown): NotificationStoredReminder {
  if (!isPlainObject(raw)) {
    throw invalidInput('A reminder is an object.');
  }
  const known = new Set(['key', 'topic', 'fireAt', 'templateData', 'link']);
  const unknown = Object.keys(raw).find((name) => !known.has(name));
  const keyIssue = typeof raw.key === 'string'
    ? notificationKeyIssue(raw.key)
    : 'expected a string';
  const dataIssue = raw.templateData === undefined
    ? undefined
    : notificationTemplateDataIssue(raw.templateData);
  let issue: string | undefined;
  if (unknown !== undefined) {
    issue = `${unknown}: not a reminder field`;
  } else if (keyIssue !== undefined) {
    issue = `key: ${keyIssue}`;
  } else if (!isBoundedText(raw.topic)) {
    issue = 'topic: expected a non-empty string';
  } else if (
    typeof raw.fireAt !== 'string' ||
    raw.fireAt.length > 64 ||
    !isNotificationTimestamp(raw.fireAt)
  ) {
    issue = 'fireAt: expected RFC 3339 with an explicit offset';
  } else if (dataIssue !== undefined) {
    issue = `templateData: ${dataIssue}`;
  } else if (raw.link !== undefined && !isBoundedText(raw.link)) {
    issue = 'link: expected a non-empty string';
  }
  if (issue !== undefined) {
    throw invalidInput(`Invalid reminder: ${issue}.`);
  }
  const input = raw as unknown as NotificationReminderInput;
  return {
    kind: 'reminder',
    key: input.key,
    topic: input.topic,
    fireAt: normalizeNotificationTimestamp(input.fireAt),
    ...(input.templateData === undefined ? {} : { templateData: input.templateData }),
    ...(input.link === undefined ? {} : { link: input.link }),
  };
}

function noEndpoint(): NotificationDeliveryRefusal {
  return { status: 'unavailable', reason: 'no-endpoint' };
}

function invalidInput(message: string, cause?: unknown): NotificationError {
  return new NotificationError('NOTIFICATIONS_INVALID_INPUT', {
    message,
    ...(cause === undefined ? {} : { cause }),
  });
}

function busy(key: string): NotificationError {
  return new NotificationError('NOTIFICATIONS_TEMPORARILY_UNAVAILABLE', {
    message: `The delivery ledger stayed busy for key ${key}; retry the send.`,
  });
}

function sessionOf(session: NotificationSession): NotificationSession {
  if (
    !isPlainObject(session)
    || !isBoundedText(session.player)
    || !isBoundedText(session.sessionId)
    || !isBoundedText(session.installationId)
    || (session.expiresAt !== undefined
      && (typeof session.expiresAt !== 'string' || !isNotificationTimestamp(session.expiresAt)))
  ) {
    throw new TypeError(
      'A notifications session names its player, session id, installation id, and an optional RFC 3339 expiresAt.',
    );
  }
  return session;
}

/** A well-formed send request, or `NOTIFICATIONS_INVALID_INPUT`. */
function sendRequestOf(raw: unknown): NotificationStoredSendRequest {
  if (!isPlainObject(raw)) {
    throw invalidInput('A send is an object.');
  }
  const known = new Set([
    'idempotencyKey',
    'player',
    'topic',
    'provider',
    'templateData',
    'data',
    'locale',
    'link',
  ]);
  const unknown = Object.keys(raw).find((key) => !known.has(key));
  const issue = unknown !== undefined ? `${unknown}: not a send field` : sendInputIssue(raw);
  if (issue !== undefined) {
    throw invalidInput(`Invalid send: ${issue}.`);
  }
  const input = raw as unknown as NotificationDeliverInput;
  return {
    idempotencyKey: input.idempotencyKey,
    player: input.player,
    topic: input.topic,
    ...(input.provider === undefined ? {} : { provider: input.provider }),
    ...(input.templateData === undefined ? {} : { templateData: input.templateData }),
    ...(input.data === undefined ? {} : { data: input.data }),
    ...(input.locale === undefined ? {} : { locale: input.locale }),
    ...(input.link === undefined ? {} : { link: input.link }),
  };
}

function sendInputIssue(request: Readonly<Record<string, unknown>>): string | undefined {
  if (typeof request.idempotencyKey !== 'string') {
    return 'idempotencyKey: expected a string';
  }
  const keyIssue = notificationKeyIssue(request.idempotencyKey);
  if (keyIssue !== undefined) {
    return `idempotencyKey: ${keyIssue}`;
  }
  const reserved = notificationReservedKeyPrefix(request.idempotencyKey);
  if (reserved !== undefined) {
    return `idempotencyKey: the ${reserved} prefix is reserved for the scheduler`;
  }
  for (const name of ['player', 'topic'] as const) {
    if (!isBoundedText(request[name])) {
      return `${name}: expected a non-empty string`;
    }
  }
  if (request.templateData !== undefined) {
    const issue = notificationTemplateDataIssue(request.templateData);
    if (issue !== undefined) {
      return `templateData: ${issue}`;
    }
  }
  if (request.data !== undefined) {
    const issue = notificationTemplateDataIssue(request.data, { stringsOnly: true });
    if (issue !== undefined) {
      return `data: ${issue}`;
    }
    // An open carries its topic and route in these keys; routing data never overrides them.
    const reserved = Object.keys(request.data as object).find(
      (key) => key === 'topic' || key === 'route',
    );
    if (reserved !== undefined) {
      return `data: the key ${reserved} is reserved for the open's own ${reserved}`;
    }
  }
  for (const name of ['provider', 'locale', 'link'] as const) {
    if (request[name] !== undefined && !isBoundedText(request[name])) {
      return `${name}: expected a non-empty string`;
    }
  }
  return undefined;
}

function isBoundedText(value: unknown, maxLength = maxTextLength): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= maxLength
    && !hasControlCharacter(value);
}

function hasControlCharacter(value: string): boolean {
  return /[\u0000-\u001f\u007f]/u.test(value);
}

function isPlainObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function compareText(left: string, right: string): number {
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}

/** Seconds a row waits after its holder failed before the provider call. */
const releaseBackoffMs = 60 * secondMs;

/** Each other send's counted entries, by send key. */
type SendHistory = ReadonlyMap<string, readonly NotificationDeliveryHistoryEntry[]>;

/**
 * The gate's history for a recipient on `provider`: each send once, on
 * `provider` when it reached it there, else at its earliest entry, oldest
 * first.
 */
function historyOn(history: SendHistory, provider: string): NotificationDeliveryHistoryEntry[] {
  return [...history.values()]
    .map((entries) =>
      entries.find((entry) => entry.provider === provider)
      ?? [...entries].sort((left, right) => Date.parse(left.at) - Date.parse(right.at))[0])
    .filter((entry): entry is NotificationDeliveryHistoryEntry => entry !== undefined)
    .sort((left, right) => Date.parse(left.at) - Date.parse(right.at));
}

/**
 * Whether the gate counts a row toward the frequency caps and provider
 * limits: delivered (its acceptance is in the delivery history), or
 * attempted and still in flight (`loadHistory` counts it while it exists).
 * A row that waits deferred, or was never attempted, is not counted.
 */
function isCountedRow(row: NotificationSendRow): boolean {
  return row.state.status === 'delivered'
    || (row.state.status === 'in-flight' && row.state.attempted);
}

/**
 * An attempted in-flight row with the time of its latest attempt written
 * out. A row stored without `attemptedAt` counts from its send's
 * `changedAt` (here the value before the claim), which writing the row
 * back would move.
 */
function withAttemptTime(row: NotificationSendRow, changedAt: string): NotificationSendRow {
  return row.state.status === 'in-flight' && row.state.attempted && row.state.attemptedAt === undefined
    ? { ...row, state: { ...row.state, attemptedAt: changedAt } }
    : row;
}

/**
 * The row as it was before a claim, due no sooner than a short backoff from
 * `at`, but never so late that an ambiguous row's replay window closes on
 * the backoff alone.
 */
function backedOff(row: NotificationSendRow, at: number): NotificationSendRow {
  const notBefore = at + releaseBackoffMs;
  if (row.state.status === 'deferred') {
    return {
      ...row,
      state: {
        ...row.state,
        until: formatNotificationInstant(Math.max(Date.parse(row.state.until), notBefore)),
      },
    };
  }
  if (row.state.status === 'in-flight') {
    // An attempted row's replays end a day after its first attempt; the
    // backoff does not close that window early, unless it already closed.
    const windowEnd = row.state.attempted && row.firstAttemptedAt !== undefined
      ? Date.parse(row.firstAttemptedAt) + ambiguousReplayMs - 1
      : Number.POSITIVE_INFINITY;
    const until = windowEnd > at ? Math.min(notBefore, windowEnd) : notBefore;
    return {
      ...row,
      state: {
        ...row.state,
        leaseUntil: formatNotificationInstant(Math.max(Date.parse(row.state.leaseUntil), until)),
      },
    };
  }
  return row;
}

/**
 * The gate's refusals from the steps before the permission step
 * (`evaluateNotificationDelivery`: topic, channel, purpose, recipient,
 * link), which a send-time permission read cannot change. Typed by the
 * gate's reason unions, so a misspelt reason does not compile; a gate that
 * moved the permission step earlier must update this list (the
 * permission-order test in service.test.ts covers both sides).
 */
const earlyGateReasons: ReadonlySet<NotificationDeliveryRefusal['reason']> = new Set<
  NotificationDeliveryRefusal['reason']
>(['topic-unknown', 'channel-unsupported', 'purpose-unsupported', 'no-endpoint', 'link-missing']);

/**
 * The copy the gate renders while it decides whether a recipient is allowed
 * at all; the resolver's answer replaces it before anything is sent, so the
 * copy resolver is asked only for recipients the gate would allow.
 */
const copyStandIn: NotificationResolvedCopy = Object.freeze({
  copy: Object.freeze({ title: 'copy', body: 'copy' }),
});

/** Writes that must not fail a settled delivery are tried this often. */
const maxSideWriteAttempts = 3;

/** Runs `write` up to `maxSideWriteAttempts` times with a short pause; reports only the last failure and never throws. */
async function withRetries(
  write: () => Promise<void>,
  onFailure: (error: unknown) => void,
): Promise<void> {
  for (let attempt = 0; attempt < maxSideWriteAttempts; attempt += 1) {
    try {
      await write();
      return;
    } catch (error) {
      if (attempt === maxSideWriteAttempts - 1) {
        onFailure(error);
      } else {
        await pause(25 * (attempt + 1));
      }
    }
  }
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** A provider's answer when it is one of the five kinds, else `undefined`. */
function deliveryAnswerOf(answer: unknown): NotificationRemoteDeliveryAnswer | undefined {
  if (!isPlainObject(answer)) {
    return undefined;
  }
  switch (answer.status) {
    case 'accepted':
      return typeof answer.providerMessageId === 'string'
        ? { status: 'accepted', providerMessageId: answer.providerMessageId }
        : { status: 'accepted' };
    case 'unregistered':
      return { status: 'unregistered' };
    case 'not-sent':
      return { status: 'not-sent' };
    case 'rate-limited':
      return typeof answer.retryAfterSeconds === 'number'
        ? { status: 'rate-limited', retryAfterSeconds: answer.retryAfterSeconds }
        : { status: 'rate-limited' };
    case 'rejected':
      if (
        answer.reason !== 'configuration' &&
        answer.reason !== 'recipient' &&
        answer.reason !== 'agreement'
      ) {
        return undefined;
      }
      return typeof answer.providerCode === 'string'
        ? {
            status: 'rejected',
            reason: answer.reason,
            providerCode: answer.providerCode.slice(0, 64),
          }
        : { status: 'rejected', reason: answer.reason };
    case 'ambiguous':
      return {
        status: 'ambiguous',
        ...(typeof answer.providerCode === 'string' ? { providerCode: answer.providerCode.slice(0, 64) } : {}),
        ...(answer.unattributed === true ? { unattributed: true } : {}),
      };
    default:
      return undefined;
  }
}

/** What one bulk recipient came to before it is reported. */
type BulkAnswer =
  | { readonly outcome: NotificationDeliveryOutcome }
  | { readonly notAttempted: NotificationBulkNotAttemptedReason }
  | { readonly error: unknown };

/**
 * Recipients prepared and run at once in a bulk batch (each one's ledger
 * reads and writes) unless the host asks for more, and always the most
 * provider calls made one by one at once.
 */
const bulkConcurrency = 8;
/**
 * How old a bulk recipient's gate inputs (consent, history, host permission)
 * may be when its call starts; an older one is replayed with fresh reads.
 */
const bulkGateFreshMs = 30_000;
/** Recipients per batch for a provider that sends one by one. */
const defaultBulkBatchSize = 100;
/** The most recipients one bulk batch runs for a provider that sends one by one. */
const maxNotificationRowsPerBulkBatch = 1_000;

function bulkSummaryOf(recipients: readonly NotificationBulkRecipientResult[]) {
  const summary = {
    delivered: 0,
    alreadyProcessed: 0,
    deferred: 0,
    inFlight: 0,
    suppressed: 0,
    unavailable: 0,
    notAttempted: 0,
    failed: 0,
  };
  for (const recipient of recipients) {
    if (recipient.status === 'not-attempted') {
      summary.notAttempted += 1;
    } else if (recipient.status === 'failed') {
      summary.failed += 1;
    } else {
      switch (recipient.outcome.status) {
        case 'delivered':
          if (recipient.outcome.alreadyProcessed) {
            summary.alreadyProcessed += 1;
          } else {
            summary.delivered += 1;
          }
          break;
        case 'deferred':
          summary.deferred += 1;
          break;
        case 'in-flight':
          summary.inFlight += 1;
          break;
        case 'suppressed':
          summary.suppressed += 1;
          break;
        case 'unavailable':
          summary.unavailable += 1;
          break;
      }
    }
  }
  return summary;
}
