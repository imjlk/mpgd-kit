# Apps in Toss adapter

The adapter keeps the official Apps in Toss SDK at the host boundary. Games use
`PlatformGateway` rather than importing platform SDKs.

## Anonymous server authentication

```ts
import { createAitAnonymousAuthCode } from '@mpgd/adapter-ait/anonymous-auth';
const { code } = await createAitAnonymousAuthCode();
// Immediately send code to your game authority over HTTPS.
```

This host-only entry delegates to `@ait-kit/sdk/webview` and requires official
WebView SDK 3.6.0 or newer. Each request obtains a fresh, single-use code. It
never substitutes a cached game hash or falls back to Toss Login. Old SDK/runtime
versions reject instead. Do not persist or log codes.

The authority exchanges the code with
`createAppsInTossPartnerApiClient().exchangeAnonymousAuthorizationCode()` from
`@mpgd/game-services/apps-in-toss-partner-api`, then issues its own scoped session.
A client-provided identity hash or a successful key-existence check is not proof
of authentication. Purchase verification and durable grants remain server-owned.

## Notifications v2

The host bridge serves the `notifications.v2.*` bridge methods from an Apps in
Toss provider, and the gateway exposes it as `notificationsV2` whenever the host
offers the notifications event channel, which it does while a topic is mapped.
The game side loads the bridge client and its validators as a separate chunk,
which a game without notifications never loads. Games reach it through the
game-services notifications runtime, never directly (see the
[notifications v2 RFC](../../docs/specs/notifications/notifications-v2-rfc.md#profile-ait)).

```ts
installAitHostBridge({
  appName: 'my-game',
  // The catalog's targets.ait mapping per topic.
  notificationTopics: {
    'energy-full': { templateSetCode: 'my-game-energy-full', agreement: 'required' },
    'purchase-receipt': { templateSetCode: 'my-game-receipt', agreement: 'none' },
  },
});
```

The generated wrapper does not list them by hand: its build config reads the
catalog with `readAitNotificationTopicsFile` from
`@mpgd/adapter-ait/notification-config` (`MPGD_NOTIFICATION_TOPICS_FILE`, else
the game's `notifications/topics.json`) and passes the `targets.ait`
mappings. The catalog goes through `validateNotificationTopicCatalog` from
`@mpgd/catalog` with the Apps in Toss registry entry, which refuses an
advertising topic mapped for Apps in Toss; other targets' mappings and the
deployment are left to `pnpm validate:notifications`, which reads the
backend's settings.
`extractAitNotificationTopicConfig` does the same for an already parsed
catalog.

- **Agreement.** `Notification.requestAgreement` (Toss 5.255.0 or later) shows
  one sheet per topic that needs an agreement. `newAgreement`,
  `alreadyAgreed`, and `agreementRejected` become `granted`,
  `already-granted`, and `denied`; no answer within 120 seconds is
  `dismissed`; `TERMS_DISAGREED_MEMBER` is `action-required` with
  `requiredAction: 'host-settings'`. An older Toss app answers
  `NOTIFICATIONS_HOST_VERSION_UNSUPPORTED`, and a bad template code
  `NOTIFICATIONS_CONFIGURATION_REQUIRED`.
- **No read-back.** Neither the mini-app nor the server can read an agreement,
  and revoking it in Toss settings raises no event. Each decision comes back
  with `apps-in-toss.notification-agreement.v1` evidence for the backend's
  consent record. v2 reads stay `unknown`. For v1, a topic agreed to during
  this bridge's lifetime reads `subscribed` from a v1-only session cache (a
  denial clears it); otherwise `notifications.getStatus` reads
  `not-subscribed` for a topic that needs an agreement (`unsupported` on Toss
  older than 5.255.0). Read through the runtime to see agreements across
  restarts.
- **Templates without agreement.** `agreement: 'none'` topics read `granted`
  and never show a sheet.
- **Opens.** A launch whose referrer is `push` or `inbox` is routed exactly
  once, by whichever comes first: the cold `opened` event with the landing
  route (the console template's landing URL, normalized by
  `normalizeRootRelativeRoute`), when the notifications runtime subscribes
  first, after which `presentation.getLaunchIntent()` answers `home`; or the
  launch intent, when the game asks before subscribing. Start the runtime
  before reading the launch intent to get the `opened` event. Opens apply only
  while `notificationTopics` maps a topic; a game that maps only v1
  `notificationTemplateCodes` keeps routing push launches through the launch
  intent.
- **Not on Apps in Toss.** Local notifications, a settings link, and
  advertising topics (promotional pushes are console campaigns).

The server side is
`createAitFunctionalMessageDeliveryProvider` in
`@mpgd/game-services/notifications/ait-functional-delivery`, which sends
functional messages over the partner API's mTLS certificate.

## Platform analytics

`gateway.analytics` sends a game's bounded logs to the Apps in Toss console
without the game importing the SDK. The gateway sends each log over the host
bridge (`analytics.log`); `installAitHostBridge` checks it again with
`readPlatformAnalyticsLog` and calls `Analytics.screen` for screens and
`Analytics.log` for events, clicks and impressions on Toss 5.208.0 or later.
Older Toss apps fall back to `Analytics.click` and `Analytics.impression` and
drop events. Logs never throw into the game. See
[platform analytics](../../docs/PLATFORM_ANALYTICS.md) for the log rules.

```ts
void gateway.analytics?.log({
  logName: 'mygame_play_clear',
  logType: 'event',
  params: { kind: 'daily', stage: 3 },
});
```

## Haptic feedback

`gateway.haptics` plays a named effect without the game importing the SDK. The
gateway sends it over the host bridge (`haptics.play`), and
`installAitHostBridge` calls `Device.triggerHaptic` with the Toss haptic for
that effect. Games hand it to `createHaptics` from `@mpgd/platform/haptics`,
which adds the player's setting and a limit on rapid calls. Toss plays nothing
while the player has vibration off in the Toss app's settings, and does not
report it. See [haptic feedback](../../docs/HAPTICS.md).

## Promotion outcome observation

Configure `observePromotionGrant` beside the existing authorizer and pending resolver to record a
claim's outcome at your authenticated authority. Observations contain the logical campaign, the
server-issued idempotency key and `status`; native success includes `receiptKey`, explicit failure
includes a bounded `errorCode`. Raw provider messages are deliberately excluded. The observer is
best effort and stops blocking the native response after three seconds. Its failure cannot turn a
successful payment into a failure, so it is also silent: set `onPromotionObservationFailure` to count
rejected observations. It receives the campaign and status, never the receipt.

`receiptKey` is opaque and has been seen as base64 with `+`, `/` and `=`. Check its length and whitespace
at most. An authority that allow-lists characters refuses every real receipt while payments still succeed.

Explicit failures retain the pending marker with their code. A restarted host reports that code
again and returns `failed` without another SDK call. The resolver may still return a verified receipt;
only an explicit authority `retry` decision can remove the marker and reach authorization again.
A stored failure is not short-circuited in memory, so that retry can clear it in the same process.
If storing the code fails, the same host process still treats the claim as an explicit failure and
does not take the retry path. A process restart cannot recover a code that was never stored.
A client-reported failure is **not** independent proof that no payment happened. Neither the observer
nor a timeout should reset the server's monetary dispatch fence. A legacy failure whose marker was
already removed cannot recover its old error code.

<!--
@link src/host.ts#createAitHostBridge Grant and recover share one storage-keyed idempotency lock across bridges, re-read storage before payout, keep undurable receipts and undurable explicit failures fenced, stamp an unbound legacy marker before any scoped copy, write a v1 dispatch fence before a new payout, and leave a failed stamp, an unreadable legacy marker, or a conflicting campaignId pending.
@link src/index.ts#createAitPlatformGateway An older host's unsupported recoverReward method, including a protocol validator rejection, is pending, not an exception.
-->

`gateway.promotions.recoverReward({ campaignId, idempotencyKey })` is an optional recovery-only
capability. It reads a persisted receipt or consults the configured authority resolver, including
a new installation without local state. It never calls the authorizer or native payout API, and
a resolver's `retry` result leaves pending storage untouched. An explicit `grantReward` request
is still required for a newly authorized payment. An unknown provider outcome remains pending;
this API cannot reconstruct a lost provider key or prove non-payment. Grant and recover for the
same idempotency key run one at a time, including when the campaigns differ and when two host
bridges share one storage object. A per-bridge lock is not enough: a legacy v1 marker is not
campaign-scoped. After authorization, and again immediately
before the native payout, grant re-reads storage and the bridge-local receipt cache and returns
a granted receipt instead of paying again.

Recovery does not require current native payout support. A missing local marker has no known
`pendingSince`, so the resolver receives no invented timestamp. A failed local read can fall back
to the authority; that fallback does not run while a grant for the same claim is in flight, and it
writes only a terminal authority receipt. If that write cannot read the legacy marker, cannot
stamp an unbound marker, or finds another campaign's marker, the receipt is not cached or returned.
A failed legacy read stays pending until the marker's absence or binding can be established; that
fail-closed decision is intentional.
Confirmed receipts are cached for later restarts. The receipt contract is the same for markerless
and existing-marker resolution once the legacy marker can be read. New markers are stored
under `mpgd:ait:promotion-grant:v2:<campaignId>:<idempotencyKey>` and include `campaignId`. Before
that copy, and before native payout, the bridge also writes
`mpgd:ait:promotion-grant:v1:<idempotencyKey>` with `campaignId`. Until a granted receipt replaces
it, that v1 record uses status `fenced`, which a rolled-back `@mpgd/adapter-ait` 0.20.1 bridge
treats as already fenced: it does not remove the marker and does not dispatch. If the v1 write
fails, the claim stays pending and nothing is dispatched. A
legacy `mpgd:ait:promotion-grant:v1:<idempotencyKey>` marker is still readable. One with no
`campaignId` is unbound: the first campaign stamps that id onto the marker itself before any
scoped copy, and another campaign does not receive the receipt. If the stamp cannot be stored,
nothing is copied, a reconciled granted answer is not cached or returned, and a second campaign
in the same process still sees the unbound marker. A present `campaignId` that is blank or not a
string is not treated as unbound; every campaign stays pending and the marker is left unchanged. A
v1 marker that already names this campaign is this campaign's record, including one written before
scoped keys. A v1 marker that names a different campaign stays pending and is not overwritten or
paid again. `authorizePromotionGrant`, when configured, remains the primary dispatch fence: these
local markers do not authorize a payout it did not approve and do not skip it. Server-issued idempotency keys should stay unique across campaigns. An
authority `retry` may remove a scoped pending copy. It does not remove a v1 dispatch fence, and it
does not remove a marker that could not be bound. A pending scoped copy does not hide a granted
v1 receipt; a later grant or recover replays that receipt and does not dispatch again.

An older host that does not implement `promotions.recoverReward` answers `{ status: 'pending' }`
instead of throwing. That includes a host whose protocol validator rejects the method and whose
request wrapper reports `AIT_BRIDGE_REQUEST_FAILED`, not only an `UNSUPPORTED_METHOD` fallback.
`grantReward` is unchanged and still throws. Other host failures still throw.

Undefined/malformed SDK responses and exceptions retain a bounded diagnostic code in the pending
marker. They remain ambiguous, not confirmed non-payment. Thrown provider codes are preserved when
safe; raw messages are not persisted. Recovery replays these observations for an unavailable game
server to catch up. Terminal receipts also have a bridge-local fallback when
native storage fails. Entries whose durable write failed are not evicted; other entries stay
bounded at 256. This fallback does not survive host termination, never grants eligibility,
and does not replace durable storage or the server ledger. The observer stops blocking after three
seconds, and a late observer rejection is ignored.

### Avoiding a duplicate promotion finalization

A game-owned host wrapper may attach `authorityConfirmation` to a granted promotion result after its observer has received and validated a successful game-authority finalization response. The adapter passes this optional metadata through; it does not create, validate, persist, or trust the acknowledgement. Keep it bounded, short lived, single-use and scoped to the current account, campaign, claim and receipt. The game validates that complete correlation and the returned state before omitting its duplicate finalization. SDK success alone is insufficient. Missing, stale or invalid acknowledgements, interrupted observers and legacy hosts must use the existing idempotent finalization/recovery path. Do not send this client metadata to the server as grant evidence.

## WebView SDK upgrades

The tested starter baseline is WebView SDK/CLI **3.13.0**. The adapter's compatible
peer range remains `>=3.0.0 <4`; optional APIs still use native support checks.
SDK 3.11.0 adds the foldable `Device.getFoldableDisplayInfo` and
`Device.subscribeHingeState` APIs and moves its internal `@webview-bridge/web`
to 1.9.0; SDK 3.12.0 adds `Transfer` and `Environment.openAppUpdateDialog`; SDK
3.13.0 adds gyroscope and gravity events, a code scanner and screen brightness,
which need Toss app 5.287.0 or later. The adapter uses none of these APIs, and
existing configs keep working
([official release notes](https://developers-apps-in-toss.toss.im/release-note/release-note)).
SDK 3.13.0 also groups the ad functions under `Ads` and marks the forms the
adapter calls (`loadFullScreenAd`, `showFullScreenAd`, `TossAds` and
`isMinVersionSupported`) as deprecated. They behave as before, and the adapter
stays on them because `Ads` does not exist in the older SDKs its peer range admits.
Since 3.12.1 the CLI reads the deploy key from the `AIT_API_KEY` environment
variable, so the generated wrapper's `ait:deploy` script runs plain `ait deploy`
instead of passing the key as `--api-key`, where any local process could read it
from the process list. A token stored with `ait token add` still takes precedence.

For an existing game, check both packages' npm `latest` tags and release notes,
then pin the same reviewed version in the game SDK, AIT wrapper SDK and wrapper
CLI. Update the owning lockfile; do not update unrelated games or silently pick
`latest` during an upload. Run the adapter/host tests, owning game and wrapper
checks, build/smoke, and a private-QR check of changed native flows before review.
Purchase/ad rewards remain server-authoritative. A resolved native review request
is not proof that a prompt appeared or that a review was written.
