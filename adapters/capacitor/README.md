# @mpgd/adapter-capacitor

The base adapter uses `@mpgd/capacitor-game-services` for bounded local JSON
storage and a small fail-closed bridge. It does **not** install a store, ad,
identity, leaderboard, or push SDK. Pass separately installed modules through
`createCapacitorPlatformGateway({ providers })`; each module declares its
owned bridge methods, provider features, and current availability. Duplicate
method/feature registrations and attempts to replace base storage are errors.

```ts
import {
  createCapacitorPlatformGateway,
  type CapacitorServiceProvider,
} from '@mpgd/adapter-capacitor';

export function createGameGateway(providers: readonly CapacitorServiceProvider[]) {
  return createCapacitorPlatformGateway({
    target: 'android',
    appVersion: '1.0.0',
    buildId: 'game-build',
    providers,
    classifyIncomingUrl(url) {
      const incoming = new URL(url);
      // Replace this example scheme with one registered by your native host.
      if (incoming.protocol !== 'mygame:') return null;
      if (incoming.hostname === 'oauth') return 'oauth';
      if (incoming.hostname === 'game') return 'game';
      return null;
    },
  });
}
```

`getCapabilities()` reports a fresh boolean snapshot, optional
`providerAvailability` detail, and the `commerce` capability block. The
possible states are `unsupported`, `configuration-required`, `action-required`,
`temporarily-unavailable`, and `available`. A target's `features` configuration
is an upper bound, **not** proof that a provider is installed or ready.
Commerce is not a provider feature: the `commerce` block (see below) is the
only commerce source, and the retired `nativeIap` and `subscriptionIap` flags
are never reported, even when a native shell built before commerce v2 still
sends them. Rewarded, interstitial, and banner ads and native versus remote
leaderboards remain distinct. Target-config applies the configured upper
bound to this live provider state.

When native and remote leaderboard routes coexist, the target-config wrapper
selects a `route` on score/open calls; direct adapter callers can request
`route: 'remote'` to use the base remote bridge instead of the native provider.
When one ads provider handles multiple formats, pass `format` to `ads.preload`
so its readiness check cannot use an available format for an unavailable one.

Provider initialization failures and availability reads stalled beyond three
seconds leave the base bridge and local guest boot available. A registered
provider never silently falls back for purchase, ad, or native leaderboard
operations; an explicit remote leaderboard route is a separate path. Errors
retain a stable code and retry hint. The
provider bridge must return a method-shaped response. In particular, an ad
`rewardGranted: true` result requires a backend ledger entry. The AdMob SDK
provider always returns `rewardGranted: false`, even after the SDK fires a
reward callback. Its explicitly non-authoritative evidence envelope only lets
the game-services client request a grant; the server must independently verify
a signed SSV callback before writing its ledger. A native callback alone is
never a grant. Game-specific product, consent, entitlement, and
identity policy belongs to the consuming game and its backend.

The source tests and installed-tarball consumer validate composition, types,
error paths, and fallback behavior. They do not establish that any optional
SDK works on a physical device or that a store/ad setup is release-ready.

## Shared native plugin state

This rule is for contributors who write or change a provider in this package.

A native plugin is shared; an adapter instance is not. Capacitor reaches a
plugin through one object per registered name: `registerPlugin` gives a
second caller the object it registered first. An adapter factory can run more
than once in one WebView (every `createCapacitorPlatformGateway` call creates
its own sink, reporter and providers), so several adapter instances can drive
one plugin. The SDK behind a plugin keeps its state for the app, not for a
caller: Firebase keeps its collection setting across launches
([Analytics](https://firebase.google.com/docs/analytics/configure-data-collection),
[Crashlytics](https://firebase.google.com/docs/crashlytics/android/customize-crash-reports)),
and the UMP SDK uses the consent status of the previous session
([UMP](https://developers.google.com/admob/android/privacy)).

- State that describes the plugin or its SDK belongs to the plugin: a
  prepared or initialized flag, the configuration last applied, a collection
  or consent choice, a native call in flight that other callers must wait
  for. Keep it in a module-level `WeakMap` or `WeakSet` keyed by the plugin
  object, so every instance over that plugin reads and changes one record and
  a reloaded WebView starts fresh. Or let the native side check every request,
  and keep only a hint in the instance.
- When the native call behind that state fails or its outcome is unknown,
  drop what the call would have confirmed (a prepared flag, the configuration
  taken as applied), so the next call asks again instead of repeating an
  earlier success. A choice the game or the player made stays, marked as not
  yet taken by the SDK, so it keeps gating and is tried again.
- Read shared state again after every wait: another instance may have changed
  it meanwhile, and an older value must not reach the SDK after a newer one.
- Keep in the instance what is its own: the options the game created it with,
  its listeners and subscriptions, the answers to its own calls (keyed by an
  id it created), and values it reads from the native side on each use.
- Register a plugin by name once per module (`registered ??=
  registerPlugin(name)`): Capacitor warns about a second registration.
- Test a change with two adapter instances over one plugin stub.

Where it applies:

| Provider | State of the plugin | Kept |
| --- | --- | --- |
| Analytics | the game's collection choice, the choice the SDK has not taken, the queue of native calls | per plugin; the first sink reads the stored choice, a later one takes the live one |
| Crash reporting | the player's collection choice and the choice the SDK has not taken | per plugin; `requireConsent` and the context keys stay with each reporter |
| AdMob rewarded | the request configuration, a show in progress, an ad whose outcome or load is unknown | per SDK. The consent answer stays with each provider: it answers for that provider's audience, and before each load the provider checks that the SDK still carries that audience's configuration |
| Integrity | the project the native token provider was prepared for | checked by the native plugin: each token request names the project, and the provider's `prepared` flag is only a hint |

## Commerce providers

Commerce ([RFC](../../docs/specs/commerce/commerce-v2-rfc.md)) has one
surface: the `CommerceProvider` from `@mpgd/platform/commerce`, exposed as
`gateway.commerce` and served over the six `commerce.v2.*` bridge methods. A
store plugin exposes an in-process `StoreSdk`, the adapter turns it into a
`CommerceProvider`, and the provider registry serves it. The four v1
`commerce.*` bridge methods and the v1 gateway object are removed.

`StoreSdk` is shaped like the OpenIAP Client Protocol so a future Capacitor
IAP plugin over the OpenIAP cores is a drop-in: `fetchProducts({ skus, type })`,
`requestPurchase({ sku, offerId?, quantity?, accountBinding? })` answering
`launched`, `purchased`, `cancelled`, or `failed`, `getAvailablePurchases`
listing unfinished store purchases, optional `finishTransaction` and
`restorePurchases`, `addListener('purchaseUpdated' | 'purchaseError')`, an
optional `getAvailability`, and a static `capabilities` declaration (purchase
kinds, quantity, pending, restore, finish owner). The SDK speaks store SKUs
and its own error codes only. B2 adapts `@mpgd/capacitor-play-billing` and B3
adapts `@mpgd/capacitor-storekit` to this interface; B1 ships no plugin
change.

```ts
import {
  createCapacitorPlatformGateway,
  createCommerceServiceProvider,
  createStoreCommerceProvider,
  type StoreSdk,
} from '@mpgd/adapter-capacitor';

export function createStoreGateway(sdk: StoreSdk) {
  const commerce = createStoreCommerceProvider({
    sdk,
    products: [
      { logicalId: 'gems_small', storeSku: 'gems.small', kind: 'consumable' },
      { logicalId: 'remove_ads', storeSku: 'remove.ads', kind: 'durable' },
    ],
    evidenceSchema: 'google-play.product-purchase.v2',
    evidencePayload: (purchase) => ({ purchaseToken: purchase.token }),
    accountBinding: async () => ({ kind: 'obfuscated-account-id', value: 'player-1' }),
    authority: { evidence: 'client-token', accountBinding: 'required' },
    mapError: { PLAY_BILLING_OFFER_REQUIRED: 'CONFIGURATION_REQUIRED' },
  });
  return createCapacitorPlatformGateway({
    target: 'android',
    appVersion: '1.0.0',
    buildId: 'game-build',
    providers: [createCommerceServiceProvider({ id: 'play-billing', commerce })],
  });
}
```

`createStoreCommerceProvider` maps logical ids to store SKUs both ways (an
unknown SKU is still reported, with `logicalId` undefined; an unknown logical
id fails with `ITEM_UNAVAILABLE`), rejects unsupported kinds and quantities
with `assertRequestPurchaseSupported` before any store UI opens, refuses to
open the store while `getAvailability` is not `available`, builds every
`StorePurchase` with the store `token` and the `{ schema: evidenceSchema,
payload }` envelope, buffers SDK events until the first `subscribe` with
`createCommerceEventBuffer`, composes `CommerceCapabilities` from the SDK
declaration plus `capabilities` overrides and a fresh `availability` read
(three-second timeout, degraded to `temporarily-unavailable`), validates every
SDK answer with the platform typia asserts (`INVALID_RESPONSE` otherwise), and
normalizes every SDK failure through `mapError` into a `CommerceError` whose
`storeCode` keeps the store's own code. It never grants and never sets
`settlement`; the backend ledger decides.

`purchaseGate` is an optional sales switch for new purchases, separate from
the account binding (and from StoreKit's `appAccountToken`). It is asked once
per `requestPurchase`, after the product, availability, and kind checks and
before `accountBinding`, with `{ store, logicalId, storeSku, kind, source }`,
and answers `{ allowed: true }` or `{ allowed: false, storeCode?, message?,
retryable? }`. A refusal never opens the store UI and is answered as data:
`{ outcome: 'failed', error: { code: 'ITEM_UNAVAILABLE', storeCode:
'PURCHASES_PAUSED' } }` (or the gate's own `storeCode`), `retryable` false
unless the gate says otherwise. A gate that could not answer refuses too,
with `PURCHASE_GATE_FAILED` and always retryable, whether it threw, returned
something malformed, or did not answer within `purchaseGateTimeoutMs` (three
seconds): the sales flag is unknown rather than closed. An answer that
arrives after the timeout is ignored and never opens the store. A thrown
`CommerceError` keeps its own code, except a code that claims a launched or
cancelled sheet (`OUTCOME_UNKNOWN`, `ALREADY_OWNED`, `USER_CANCELLED`), which
becomes `PURCHASE_GATE_FAILED` because nothing was launched. Over an SDK
with sheet facts (below), a refusal is reported `not-started` before the
answer, so the reconciler keeps a retryable refusal's key reusable and the
same key asks again; without sheet facts the reconciler journals the refused
attempt as terminal `failed`, and a later try uses a new idempotency key. The gate runs while the gateway already holds the
purchase's external activity (the game is paused, with no sheet shown), so it
should answer from a flag the game already holds rather than a slow network
call; the timeout bounds that pause. Recovery, restore, finishing, events, `fetchProducts`, and
`getAvailablePurchases` never
ask the gate, so purchases already paid for keep reconciling while new sales
are refused. A failed or missing account binding is a `failed` result too,
not a throw: a thrown `CommerceError` keeps its code (with the same exception
for launched or cancelled codes), and anything else is
`ACCOUNT_BINDING_REQUIRED` with `ACCOUNT_BINDING_LOOKUP_FAILED`, retryable.
Over the bridge a thrown error keeps only `code`, `message`, and
`retryable`, while a result keeps `storeCode`, so the game can tell
`PURCHASES_PAUSED` from `PLAY_BILLING_ACCOUNT_LOOKUP_FAILED`. The gate is not
reflected in `getCapabilities()`: `availability` describes the store and
gates the reconciler (a paused gate there would read as `STORE_UNAVAILABLE`
and lose the reason), and a capability read stays free of server round trips.
A shop hides its buy buttons from the same server flag it hands the gate,
for example the sales flag of its account binding response.

Two failure classes are not terminal. When `requestPurchase` throws or
returns a code that normalizes to `OUTCOME_UNKNOWN` (for example
`PLAY_BILLING_TIMEOUT`, `PLAY_BILLING_INTERRUPTED`,
`STOREKIT_PURCHASE_UNCERTAIN`) or `ALREADY_OWNED`, an unfinished purchase may
exist, so the provider answers `{ outcome: 'launched' }` instead of `failed`
and does not forward a `purchaseError` event carrying those codes
(`recoverableErrorCodes`). The attempt stays open and the reconciler resolves
it from `getAvailablePurchases`; the store UI is never reopened blindly. A
`capabilities.lifecycle` override may hide `restore` or `finish`, but it
cannot advertise one the SDK lacks: `restore: true` without
`sdk.restorePurchases`, like `finish: 'client' | 'host'` without
`sdk.finishTransaction`, is rejected when the provider is created.

### Store sheet facts

A `StoreSdk` that declares `purchasePresentation` reports, for a
`requestPurchase` call that carries a `presentationId`, when the store sheet
opens and when it is gone (`open`, then `closed`), or that none opened
(`not-started`). The Play Billing and StoreKit SDKs declare it by default.
Only then does the provider offer `CommerceProvider.presentation`, so a new
adapter over an SDK from before the facts keeps the behavior below, and an
SDK never receives a `presentationId` from an adapter that predates them.

The provider answers every `requestPurchase` with facts keyed by its
idempotency key, numbered with one increasing `sequence`:

- `not-started`, delivered before the answer, for a call that opened no
  sheet: a purchase gate or account binding refusal, an unavailable store,
  any throw, the SDK's own `not-started`, or an SDK that settled without a
  fact.
- `unknown` when the SDK answers while its native flow still runs and has
  observed nothing (a call timeout): the call keeps waiting for the SDK's
  `open`, `closed`, or `not-started`, bounded by the safety timeout below,
  instead of reading the answer as either.
- Otherwise `open`, then exactly one `closed`: the SDK's, or after
  `purchasePresentationTimeoutMs` (15 minutes, `reason: 'timeout'`), or on
  `dispose()` (`reason: 'disposed'`). A `not-started` after `open` becomes
  `closed`. A result, a pending purchase, an Ask to Buy, or a purchase event
  is never a `closed` fact.

`createCommerceProviderBridge` serves the facts through
`subscribePresentation` as `{ protocol: 'mpgd.commerce.presentation.v1',
sequence, event }` envelopes, apart from the commerce envelopes of
`subscribe`, so a commerce listener (and the host's buffering of purchase
events for its first listener) is unchanged. `createBridgeCommerceProvider`
offers `presentation` only when its input has `subscribePresentation`; it
validates and renumbers the facts and adds `not-started` for a request the
bridge refused before the host's provider ran. The gateway passes
`subscribePresentation` only from a provider bridge that has it. With facts,
the game runtime's purchase coordination turns on by itself
(`createGamePlatformRuntime`: `createCoordinatedPlatformGateway` with an ad
provider, `createCoordinatedCommerceProvider` without one), and the gateway
keeps a purchase's pause (`beginExternalActivity()`) until the sheet's
`closed` or `not-started`, whatever the answer, with
`presentedPurchaseActivityTimeoutMs` as a safety net: an Ask to Buy whose
sheet closed holds nothing.

`createCommerceServiceProvider({ id, commerce })` wraps the provider as a
`CapacitorServiceProvider` whose `commerce` field the registry recognizes. It
declares no `features` and no `methods`: the six `commerce.v2.*` bridge methods
are implied (declaring one, or a retired v1 `commerce.*` method, is an error),
the bridge must implement `subscribe`, and the in-process bridge delivers
events as `{ protocol: 'mpgd.commerce.v2', sequence, event }` with a
per-session sequence starting at 0. `CapacitorServiceProvider.features` lists
non-commerce features only (`PlatformProviderFeature` has no IAP names), and a
second commerce provider is a registration error.

The gateway exposes the provider as `gateway.commerce` (served through the same
validated bridge path, which the conformance test exercises for every store
vector) and omits the property when no provider is registered. The
`commerce` block of `getCapabilities()` is always present and is a fresh copy
on every read: the provider's validated capability block, or
`createUnsupportedCommerceCapabilities()` when no commerce provider is
registered. A native `runtime.getCapabilities` answer is only the base: its
`nativeIap` and `subscriptionIap` keys are stripped and its `commerce` block,
whatever it says, is replaced. The block comes from the registry's one bounded
read per snapshot (`getCapabilitySnapshot` returns `{ availability, commerce }`,
three-second timeout, shape validated): a stalled, failing, or invalid
provider yields a degraded block (`createDegradedCommerceCapabilities`:
`availability: 'temporarily-unavailable'`, nothing sold) and never rejects the
capability read. Without sheet facts, a `launched` purchase keeps
`beginExternalActivity()` open after the request returns, since the store UI
may still be up: the gateway releases it when the provider reports that
product (`purchaseUpdated` or `purchaseError`), after
`launchedPurchaseActivityTimeoutMs` (two minutes), or on `lifecycle.dispose`.
With facts, the sheet's own `closed` ends the pause (see above). The registry does not gate a commerce method by a
snapshot: the provider reads its own `availability` and fails closed before any
store UI opens. A `commerce.v2.*` request that reaches a transport without a
provider still answers `COMMERCE_V2_UNAVAILABLE`.

Games do not call the provider from a scene: `createGameServicesClient` from
`@mpgd/game-services` purchases through `createCommerceReconciler` over
`gateway.commerce`, and nothing is granted from a client callback.

## Notifications v2

`@mpgd/adapter-capacitor/notifications` is the Android and iOS provider of the
[notifications RFC](../../docs/specs/notifications/notifications-v2-rfc.md#profile-capacitor).
Only this subpath loads the notifications validators and the two plugins, so a
game without notifications bundles neither.

```ts
import { resolveNotificationTopicsForTarget } from '@mpgd/catalog';
import {
  createCapacitorNotificationServiceProvider,
  loadCapacitorNotificationSdks,
  openCapacitorNotificationSettings,
} from '@mpgd/adapter-capacitor/notifications';

const sdks = await loadCapacitorNotificationSdks();
const notifications = createCapacitorNotificationServiceProvider({
  platform: 'android',
  topics: resolveNotificationTopicsForTarget(catalog, 'android'),
  ...sdks,
  // Opens this app's notification settings (see below).
  openSettings: openCapacitorNotificationSettings,
});
const gateway = createCapacitorPlatformGateway({ ..., providers: [notifications] });
```

<!--
@link src/notifications-provider.ts#createCapacitorNotificationProvider Android declares advertising like the FCM registry and registers rendersAdvertising with the shell's renderer, waits for channels before register, refuses a token when channels cannot be created, ignores a dismiss, confirms an iOS schedule by content, and keeps a Doze-deferred alarm visible to cancellation.
@evidence ../../docs/specs/notifications/notifications-v2-rfc.md#profile-capacitor An Android FCM notification message cannot carry the opt-out action, and a killed-app tap is only in connectionOptions.notificationResponse.
-->
Create it once, early in startup: it registers its native listeners when it
is created, which is how a cold-start open reaches it.

- **Plugins.** Install `@capacitor-firebase/messaging` and
  `@capacitor/local-notifications` in the shell, 8.x or 9.x, both optional
  peers of this package. Do not also install
  `@capacitor/push-notifications`: on iOS both claim Capacitor's single push
  handler. `loadCapacitorNotificationSdks` takes the push plugin by the name
  it registers with Capacitor and imports the local plugin's package
  dynamically; it leaves one out when the app is not native or the shell has
  no native implementation, and the local one also when the import fails. The
  game bundle never imports `@capacitor-firebase/messaging`, so a game
  without push does not need that package or the `firebase` SDK its web
  fallback imports (pass `importPush` to import the package yourself). With
  messaging 9.x, leave Firebase Installation IDs off: they stop `getToken`
  and `tokenReceived`, which the provider registers with. Keep every
  `@capacitor-firebase/*` plugin of a workspace on one major line
  ([why](../../docs/FIREBASE_NOTIFICATIONS.md#one-major-line-for-the-firebase-plugins)).
  Without both the provider is `unsupported`; without the
  push plugin it declares no remote delivery; without the local plugin it
  declares no local reminders and reads the permission through the push
  plugin, which answers `granted` on Android 12 and lower whatever the setting
  is. **Advertising needs both plugins:** the opt-out action every advertising
  push carries is registered through the local plugin, so a push-only shell
  whose catalog maps an advertising topic is `configuration-required` (its
  reads, requests, and `register()` throw `NOTIFICATIONS_CONFIGURATION_REQUIRED`).
  iOS remote notifications go through FCM, which relays to APNs.
- **Gateway.** `createCapacitorNotificationServiceProvider` (or
  `createNotificationServiceProvider` over another provider) registers the
  nine `notifications.v2.*` methods. The gateway then exposes
  `notificationsV2`, validates every payload and answer on both sides of its
  in-process bridge, pauses the game under `requestPermission` and until the
  player is back from `openSettings`, and serves the v1 `notifications`
  adapter from the same provider. `getCapabilities()` carries the provider's
  `notifications` block, and `providerAvailability.pushNotifications` equals
  its availability. A v1 `pushNotifications` provider cannot be registered
  next to it. Without a notifications service the gateway exposes no
  `notificationsV2` and answers every `notifications.v2.*` request with
  `NOTIFICATIONS_V2_UNAVAILABLE` before it pauses the game.
- **Permission.** One OS permission for the app. The provider reads it through
  the local plugin, which reflects the system setting on Android 12 and lower
  where the push plugin answers `granted` regardless. On Android 13+ a granted
  `POST_NOTIFICATIONS` with notifications turned off in settings
  (`areNotificationsEnabled() == false`) reads `blocked`. iOS provisional and
  ephemeral authorization, when a shell reports them instead of collapsing
  them to `granted`, read `prompt` so a full prompt can still upgrade them.
  The OS `denied` reads
  `blocked`: after one denial on iOS (`promptLimit` 1) and after the second on
  Android 13+ (`promptLimit` 2; pass `androidPromptLimit: 1` for an app that
  targets SDK 32 or lower). Only `requestPermission` shows the dialog, and a
  request made while the dialog is up shares its answer. A change made in
  system settings is read on the next read and announced as
  `permission-changed` when the app returns to the foreground.
- **Local reminders.** `scheduleLocal` answers `unsupported` for a topic
  outside the resolved catalog and for an advertising topic, which never
  schedules locally. Otherwise it reads the permission first and answers
  `permission-required` without calling the plugin, whose own `schedule` would
  prompt on Android 13+.
  iOS `schedule` resolves before `center.add` finishes, so the provider
  checks `getPending` for the reminder's key, topic, `fireAt`, and route — not only
  its id — and waits with a bounded backoff before it answers. An add still
  missing when that wait ends is not a failure: `center.add` has no deadline,
  and failing it would restore a reminder evicted to make room while the new
  add may still be in flight. Android `listLocal` omits a stored row only
  when `getDeliveredNotifications` shows it in the shade. A past `fireAt`
  that is not delivered stays listed: Doze can defer an inexact alarm past
  its time while it is still pending, and cancellation reads `listLocal`.
  - Reminders are inexact (`isExactNotification: false`; the plugin's default
    would open the exact-alarm settings screen) but may fire in Android's Doze
    mode (`allowWhileIdle: true`; Android lets such alarms fire about once per
    nine minutes per app). Remove `SCHEDULE_EXACT_ALARM`, which the
    plugin's manifest adds, from the merged manifest (`tools:node="remove"`).
  - Each is keyed by a stable 32-bit native id, replaced by key, and posted on
    the topic's Android channel. Operations run one at a time, in call order.
  - iOS keeps at most 64 pending, so the provider keeps the nearest: at the
    ceiling it cancels the farthest of its reminders before it schedules a
    nearer one, and puts the farthest back when that schedule is rejected.
    An add the plugin accepted but that is not yet pending is not a rejection,
    so the farthest is not put back then. Android declares no ceiling, but its
    alarm manager refuses an app with about 500 pending alarms.
- **Channels.** Each topic posts to its mapping's `channelId`, or to
  `mpgd-service`, `mpgd-requested`, or `mpgd-advertising` by purpose
  (`capacitorNotificationChannelId`). Creating the provider throws when a
  channel would mix advertising with other topics, so a player can always turn
  advertising off in system settings. Name the channels with the `channels`
  option. A push-only Android shell whose messaging plugin has no
  `createChannel` is `configuration-required` when the catalog names a
  channel: `register()` throws and a token is not announced.
- **Topics.** Only topics this target maps count. A topic the catalog does
  not declare, or declares without a mapping for the target, reads
  `unsupported`, answers `unavailable` to a request and `unsupported` to
  `scheduleLocal`, gets no channel, and an open naming it carries no topic.
- **Opens.** A tap becomes one `opened` event, kept whenever no listener is
  attached (before the first subscriber, and between two) for the next
  subscriber, as are endpoint and permission changes; a receipt that arrives
  between two subscribers is dropped. A push carries its topic and route in
  the data keys `topic` and `route` (`capacitorNotificationDataKeys`); its
  other string entries, except
  the transport's own keys (`from`, `collapse_key`, `google.*`, `gcm.*`, and
  the like), reach the game as untrusted `data`. A route is kept only when
  `isRootRelativeNotificationRoute` accepts it, and a topic only when the
  catalog declares it. Nothing is granted from an open. An open that arrives
  before the first subscriber is marked `cold`. A killed-app tap on iOS is
  only in `UIScene.ConnectionOptions.notificationResponse`. The reference
  shell's `SceneDelegate` forwards it to the notification-center delegate
  once the bridge has loaded plugins (`capacitorViewDidAppear`); Capacitor
  8.5's scene proxy does not. Capacitor then replays that tap to the first
  native listener, so one replayed after the game subscribed reads `warm`.
- **Advertising opt-out.** For a catalog with an advertising topic, the
  provider registers the action type `mpgd-advertising`
  (`capacitorAdvertisingActionTypeId`) with the `advertising-opt-out` action
  (title `advertisingOptOutTitle`, '수신거부' by default) through the local
  plugin.
  - On iOS that sets the app's notification categories, all at once, so it
    replaces categories the shell registered through the same plugin. An FCM
    send names the category in `apns.payload.aps.category`.
  - The action opens the `optOutRoute` of the advertising topic the push names
    in its `topic` data key; without that key it opens nothing.
  - An Android FCM notification message cannot carry actions, so the shell
    renders Android advertising pushes itself (AR1): the backend sends them
    as data messages, and `dev.mpgd.capacitor.AdvertisingMessagingService`
    from `@mpgd/capacitor-game-services`, declared as the shell's messaging
    service in place of the messaging plugin's, posts them with the action.
    Pass `advertisingRenderer: readCapacitorAdvertisingPushRenderer`: on
    Android, with a catalog that maps an advertising topic, the provider
    reads it once and registers `rendersAdvertising: true` when that service
    is installed, and it announces its registration once the read answers,
    so an app update that adds or removes the renderer reaches the backend
    at its first start (once a player is signed in). Under the Korean rules the backend sends Android
    advertising only to such an installation, and
    `validateNotificationTopicCatalog` accepts an
    advertising topic mapped to `android` only when the deployment sets
    `shellRendersAdvertising: true`. Both taps open the game through the
    messaging plugin as any push does; the plugin reports the action as a
    `tap` with `mpgd.action: advertising-opt-out` in its data, which the
    provider reads as the opt-out action. A read that fails or takes more
    than five seconds counts as no renderer. The manifest lines are in the
    [Firebase setup guide](../../docs/FIREBASE_NOTIFICATIONS.md#3-android).
- **Settings.** Neither plugin opens the notification settings, so the
  provider takes an `openSettings` opener; without one `permission.settings`
  is `false` and `openSettings` answers `unavailable`.
  `openCapacitorNotificationSettings` is the kit's opener: it calls
  `openNotificationSettings` of `@mpgd/capacitor-game-services` (Android 8+
  `Settings.ACTION_APP_NOTIFICATION_SETTINGS`, iOS 16+
  `UIApplication.openNotificationSettingsURLString`, and each app's settings
  page on older versions) and throws when the screen did not open. A shell
  built with a plugin older than the method rejects the call, and the
  provider then answers `unavailable` and reports the error.
  The provider resolves `openSettings` only once the app is back in the
  foreground, after at most two minutes (`settingsReturnTimeoutMs`), or after
  five seconds when the app never left.
- **Endpoints.** `register()` answers the FCM token with the device
  permission, locale, and time zone, or `null` while Firebase cannot issue one
  yet; a token Firebase issues later arrives as `endpoint-changed`. On
  Android it waits until the topic channels exist, and does not return a
  token if creating them failed: FCM sets `android.notification.channel_id`,
  so a push that arrives before the channel exists is dropped. A rotated
  token is announced at once with the last permission read, then replaced if
  a fresh read differs (a settings change has no event). It
  registers FCM tokens only: `fcm-installation` addresses are reserved,
  because FCM HTTP v1 cannot send to a Firebase installation id and the
  game-services FCM sender refuses them.

## Crash reporting

`createCapacitorPlatformGateway` exposes `gateway.crashReporter`
(`@mpgd/platform/crash-reporting`), backed by Firebase Crashlytics when the
shell has `@capacitor-firebase/crashlytics` 8.x or 9.x
(`mpgd target init capacitor --providers crash-reporting`). The adapter
reaches the native plugin by its registered name, so the game does not
depend on the npm package; without the plugin the reporter reports
`not-installed` and does nothing. With it, uncaught WebView errors and
unhandled rejections are reported as non-fatal (once each, at most 8 per
session).

```ts
const gateway = createCapacitorPlatformGateway({
  target: 'android',
  appVersion,
  buildId,
  // Optional: extra non-personal keys, or turn the WebView capture off.
  crashReporting: { context: { content_version: 12 }, captureGlobalErrors: true },
});
await gateway.crashReporter?.recordError(error);
await gateway.crashReporter?.setCollectionEnabled(playerAllowsCrashReports);
```

`crashReporting: false` leaves `crashReporter` out; `crashReporting: { reporter }`
uses another `CrashReporter`; `crashReporting: { requireConsent: true }` holds
JavaScript reports until `setCollectionEnabled(true)`. Setup, symbols, consent and the store privacy
answers are in the [crash reporting guide](../../docs/CRASH_REPORTING.md).

## Analytics

`gateway.analytics` (`@mpgd/platform/analytics`) hands a game's bounded logs to
Google Analytics for Firebase when the shell has
`@capacitor-firebase/analytics` 8.x or 9.x
(`mpgd target init capacitor --providers analytics`). The adapter reaches the
native plugin by its registered name, so the game does not depend on the npm
package; without the plugin the sink answers `none`, `unsupported` and drops
every log.

Collection is off until the game turns it on. The gateway applies that to the
SDK at every start, so Firebase's automatic events wait for the game as well:

```ts
const gateway = createCapacitorPlatformGateway({ target: 'android', appVersion, buildId });
await gateway.analytics?.setCollectionEnabled?.(playerAgreed);
void gateway.analytics?.log({ logName: 'mygame_play_clear', logType: 'event', params: { stage: 3 } });
```

`setCollectionEnabled(false)` stops collection and deletes Firebase's data on
the device. Pass `analytics: false` to leave the plugin alone, or
`analytics: { collectionPreference }` to keep the choice outside the WebView's
`localStorage`. The Firebase files, the shell keys that keep Firebase off
before the game starts, and the event mapping are in
[platform analytics](../../docs/PLATFORM_ANALYTICS.md#android-and-ios).

## Integrity

`gateway.integrity` (`@mpgd/platform/integrity`) asks Google Play for an
integrity token bound to one request, when the Android shell has
`@mpgd/capacitor-play-integrity`
(`mpgd target init capacitor --providers play-integrity`) and the game passes
the number of the Google Cloud project linked in Play Console. The adapter
reaches the native plugin by its registered name, so the game does not depend
on the npm package.

```ts
import { createPlatformIntegrityRequestHash } from '@mpgd/platform/integrity';

const gateway = createCapacitorPlatformGateway({
  target: 'android',
  appVersion,
  buildId,
  integrity: { cloudProjectNumber: '123456789012' },
});
const requestHash = await createPlatformIntegrityRequestHash(['claim-reward', nonce]);
const integrity = await gateway.integrity?.requestToken(requestHash);
// Send `integrity` with the request, whether it holds a token or a failure.
```

The provider never throws and never decides: the game's server has Google
decode the token and reads the verdict (`@mpgd/game-services/play-integrity`).
It answers `play-integrity`, `available` when configured, `not-configured`
without a project number, and `none`, `unsupported` on iOS or in a shell
without the plugin. Nothing is asked of Play until the game calls `prepare`
or `requestToken`. Pass `integrity: false` to leave `gateway.integrity` out.
Setup, request binding, the observe-only start and the privacy answers are in
[Play Integrity](../../docs/PLAY_INTEGRITY.md).

## Haptic feedback

`gateway.haptics` (`@mpgd/platform/haptics`) plays a named effect through the
official `@capacitor/haptics` when the shell has it
(`mpgd target init capacitor --providers haptics`). The adapter reaches the
native plugin by its registered name, so the game does not depend on the npm
package.

```ts
import { createHaptics } from '@mpgd/platform/haptics';

const haptics = createHaptics({ provider: gateway.haptics, enabled: settings.vibration });
haptics.play('success');
```

It answers `capacitor-haptics`, `available` with the plugin, and `none`,
`unsupported` in a shell without it and on an iPad, which has no vibration
motor; `getCapabilities().haptics` says the same. The effects, the player's
setting and what to check on a device are in
[haptic feedback](../../docs/HAPTICS.md).

## App Store server-side transaction signatures

The server-side verifier lives in `@mpgd/game-services/app-store-server`
(see the [game-services README](../../packages/game-services/README.md)):
install the optional `@apple/app-store-server-library@4.0.0` peer next to
`@mpgd/game-services` and import `createAppleSignedTransactionVerifier` from
there. The former `@mpgd/adapter-capacitor/app-store-server` subpath, a
deprecated re-export, was removed. Supply DER-encoded Apple root certificates from the
[Apple PKI](https://www.apple.com/certificateauthority/), the game's bundle
ID, environment, and production App Apple ID. Use the result as
`signedTransactionVerifier` in `createAppStoreGameServicesEvidenceVerifier`.
Keep App Store API credentials, trust roots, and this verifier on the backend,
not in the Capacitor game; the adapter itself no longer peers on Apple's
library.

The server fetches the transaction from Apple's API, verifies its JWS, checks
the product, bundle, environment, account token and transaction ID, then
writes the game-services grant. A StoreKit device callback is only provisional
evidence; it never grants a product. A purchase stays pending while Apple's
certificate status cannot be confirmed, and an invalid signature is rejected.
Mock verification does not prove a real App Store purchase or device delivery.

### Migrating from v1

Commerce v2 PR C4 removed the v1 surface in one major release.

| Removed | Replacement |
| --- | --- |
| `gateway.commerce.getProducts / purchase / restore / getEntitlements` (v1 `CommerceAdapter`) | `gateway.commerce` is now the `CommerceProvider` (`fetchProducts`, `requestPurchase`, `getAvailablePurchases`, `finishTransaction?`, `restorePurchases?`, `subscribe`); games purchase through `@mpgd/game-services` |
| `gateway.commerceV2` | `gateway.commerce` |
| `commerce.getProducts`, `commerce.purchase`, `commerce.restore`, `commerce.getEntitlements` bridge methods and `toCommerceAdapter` | the six `commerce.v2.*` methods |
| `nativeIap`, `subscriptionIap` in `getCapabilities()` and `providerAvailability` | `capabilities.commerce` (`purchase.consumable`, `purchase.durable`, `purchase.subscription`, `availability`) |
| `'nativeIap'` / `'subscriptionIap'` in `CapacitorServiceProvider.features`; the `features` input of `createCommerceServiceProvider`; `CapacitorCommerceFeature`; `deriveCommerceFeatureStates` | omit `features`: a provider with `commerce` declares none, and its readiness is its capability block |
| the `productType` parameter of `assertMethodReady`; `NATIVE_PROVIDER_PRODUCT_UNKNOWN`, `NATIVE_PROVIDER_PRODUCT_TYPE_REQUIRED` | none: product routing belongs to the commerce provider |
| `CapacitorProviderCapabilitySnapshot.commerce?` (optional) | always present: the provider block, the degraded block, or the unsupported block |
| `@mpgd/adapter-capacitor/app-store-server` | `@mpgd/game-services/app-store-server` |

## Opt-in AdMob rewarded ads

Install `@capacitor-community/admob` in the game-owned Capacitor project, at
the major of the shell's Capacitor: 8.5.1 on Capacitor 8, 9.1.2 on Capacitor 9;
configure the distinct AdMob **application ID** in AndroidManifest.xml and
Info.plist, and run `cap sync`. Use the [plugin installation and native setup
guide](https://github.com/capacitor-community/admob#installation) for the exact
Android and iOS keys, SKAdNetwork list, and tracking disclosure. The optional
`@mpgd/adapter-capacitor/admob` subpath does not load from the base adapter;
games that do not install AdMob retain their existing SDK-free gateway.
On Capacitor 8 the community plugin targets Google Mobile Ads Android 25.4.x
and iOS 13.11.0. Its Android default uses a dynamic patch selector; set
`playServicesAdsVersion = '25.4.0'` in the game-owned `variables.gradle` to
keep release builds reproducible until the plugin adopts a newer tested SDK.
Since 8.5.0 the plugin also depends on the WebView Native UI Engine
(`io.github.webview-native-ui:engine` `[1.0.10,2.0.0)` on Android, and
`from: "1.0.10"` through Swift Package Manager or CocoaPods on iOS). Set
`nativeUIEngineVersion` in the same `variables.gradle` to the engine version
you tested, and commit the iOS `Package.resolved` or `Podfile.lock`, so a new
engine release does not enter a release build unreviewed.

AdMob 9, for Capacitor 9, moves Android to the Google Mobile Ads Next-Gen SDK
(1.7.0 with AdMob 9.1.2) and iOS to Google Mobile Ads 13.13.0. Drop
`playServicesAdsVersion` and any direct `play-services-ads` dependency, pin
`mobileAdsNextGenVersion` and `nativeUIEngineVersion` (1.2.3 or a later 1.x
with AdMob 9.1.2) in `variables.gradle` instead, and check mediation adapters
for Next-Gen support. From AdMob 9.1.0 a `mobileAdsNextGenVersion` below 1.7.0
fails the Android build. The Next-Gen SDK has no app-wide mute or volume.
`docs/CAPACITOR_9_MIGRATION.md` lists the move.

A Capacitor 9 shell minifies its release build with R8, and a release build
with AdMob 9 needs two keep rules in `android/app/proguard-rules.pro`:

```text
-keep class * extends androidx.room.RoomDatabase { <init>(); }
-keep class * extends androidx.work.InputMerger { <init>(); }
```

The Next-Gen SDK brings WorkManager 2.7.0 with Room 2.2.5. Both create
classes by reflection that their own keep rules name without members, and
AGP 9 (`android.r8.strictFullModeForKeepRules`, on by default) removes the
no-argument constructor of a class kept that way.

- Without the first rule the release build stops at process start, before any
  activity: `Unable to get provider androidx.startup.InitializationProvider`,
  caused by `Failed to create an instance of androidx.work.impl.WorkDatabase`.
- Without the second, WorkManager jobs fail with `Could not create Input
  Merger androidx.work.OverwritingInputMerger`.
- Debug builds are not minified, so only a release build shows either.

`mpgd target init capacitor` writes both rules into an Android project it
generates. Add them by hand to a shell generated by an earlier kit release or
migrated in place. Under AGP 9, a native build of a shell that installs
AdMob and minifies its release prints a warning until a rules file named in
its `proguardFiles` carries them; the warning does not stop the build
([details](../../docs/CAPACITOR_9_MIGRATION.md#keep-rules-for-the-minified-release)).

The rewarded provider supports every 8.x release from 8.1.0, and 9.x from
9.0.0, except that `sdkStart: 'before-load'` needs 8.2.0 or newer on iOS
([Audience and personalized ads](#audience-and-personalized-ads)). From 8.3.2 the plugin rejects a rewarded show that ends without a
reward, or fails to present, just before it reports the dismissal or the
failure; the provider waits briefly for that report, so an early close still
reads as a closed show and a failure to present as a show that never started.

Store declarations that come with AdMob:

- **Advertising ID (Android).** A shell generated without AdMob removes
  `com.google.android.gms.permission.AD_ID` from the merged manifest
  (`tools:node="remove"`). After installing AdMob, replace that line with
  `<uses-permission android:name="com.google.android.gms.permission.AD_ID" />`
  and answer "yes" to the Play Console advertising ID question; a production
  build fails while the shell installs AdMob and still removes the permission,
  unless `mpgd.game.json` records a deliberate no-advertising-ID policy with
  `"ads": { "admob": { "advertisingId": "removed" } }` (for example a
  child-directed game).
- **Application IDs.** A production build also fails when the Android
  `com.google.android.gms.ads.APPLICATION_ID` meta-data or the iOS
  `GADApplicationIdentifier` is missing (the SDK stops the app at launch), and
  warns when `SKAdNetworkItems` lacks Google's `cstr6suwn9.skadnetwork`; copy
  the current list from Google's
  [SKAdNetwork page](https://developers.google.com/admob/ios/3p-skadnetworks).
- **app-ads.txt.** Set `ads.admob.publisherId` (`pub-` and 16 digits) in
  `mpgd.game.json`, or keep a game-owned `legal/app-ads.txt` for mediation
  lines, and `mpgd legal build` serves it at the legal site's root (and
  removes an earlier `app-ads.txt` from the output once neither source
  exists). The file
  must sit at the root of the domain in the store listing (Play: developer
  website; App Store: marketing URL), so serve the legal site from that
  domain, not a subpath.
- **App Tracking Transparency.** The kit does no tracking and never shows the
  ATT prompt. A game that adds tracking (IDFA, cross-app attribution) must add
  `NSUserTrackingUsageDescription` and request ATT before it tracks, and answer
  the App Store privacy questions accordingly.

```ts
import { createCapacitorPlatformGateway } from '@mpgd/adapter-capacitor';
import { createCapacitorAdMobRewardedProvider } from '@mpgd/adapter-capacitor/admob';

const admob = createCapacitorAdMobRewardedProvider({
  adUnits: { CONTINUE_AFTER_FAIL: 'ca-app-pub-1234567890123456/1234567890' },
  getPlayerId: () => authenticatedPlayerId,
});
const gateway = createCapacitorPlatformGateway({
  target: 'android', appVersion: '1.0.0', buildId: 'game-build',
  providers: [admob],
});
const consentAllowsAds = await admob.requestConsent();
if (!consentAllowsAds) {
  // Keep the ad action disabled; never bypass the privacy choice.
}
```

Use target-specific ad unit IDs for Android and iOS; the logical placement
ID must match the game catalog and backend config. `getPlayerId()` must return
the same authenticated player ID as `GameServicesClient`, not a device ID or
an unverified local guest label. Re-check consent when the game resumes or
the privacy choice changes, and expose `admob.showPrivacyOptions()` from game
settings while `admob.privacyOptionsRequired()` is true. `getCapabilities()` reports `action-required` until
consent is ready and `temporarily-unavailable` during a show. A timed-out
native load or presentation reports `action-required` and quarantines that
SDK instance to avoid overlapping shows. A timed-out load fails before display
and remains quarantined until that original preparation settles; it never
opens an ad later. A display timeout returns pending even if an SDK reward was
observed, because earning does not prove closure. The provider retains native
terminal listeners and clears presentation uncertainty after a confirmed late
close. Listener registration/cleanup failures remain quarantined until native
app restart. Recreating a Kit provider with the same SDK does not clear these
guards. Do not
show rewarded ads through another direct SDK caller concurrently: the plugin's
reward and dismissal events are global, not tagged with a Kit operation ID.

`gateway.ads.preload()` validates the logical placement but deliberately does
not load an ad: this SDK attaches SSV data at load time, whereas the Kit's
operation ID exists only at show time. `gateway.ads.showRewarded()` therefore
loads a fresh ad with SSV `userId` and encoded player/placement/operation
binding, waits for native dismissal, then returns SDK reward evidence. Call
`GameServicesClient.claimRewardedAd()` rather than award currency from that
result; `rewardGranted` remains `false` in that provisional platform result.
If dismissal arrives without an observed reward, the provider returns
`pending` with the same non-authoritative binding. The backend can then look
for a later signed SSV callback without replaying the ad UI; a genuinely
skipped ad may remain pending until game-owned support or expiry policy
settles it. Mediation and asynchronous bridge delivery have no safe universal
250 ms reward-event cutoff.

The gateway exposes `ads.provider` with protocol `mpgd.ads.v2`. Its rewarded
preparation is `deferred`, since the operation's SSV binding must be attached to
the fresh load. Missing placements are `configuration-required`, consent is
`action-required`, and interstitials are explicitly unsupported by this provider.
Native `Showed`, `Dismissed`, and `FailedToShow` events establish presentation
facts; the original `showRewardVideoAd` Promise establishes per-call SDK
eligibility. Global `Rewarded` events carry no invocation identity and cannot
bind a late reward to a new show. A requested event carries
`claimEvidence` for server proof lookup under the original idempotency key;
this does not assert local eligibility or a grant. Pass this actual provider to
the shared [game runtime](../../packages/game-runtime/README.md#native-presentation-and-financial-settlement)
to coordinate execution and deadlines above all scenes. Removing SDK listeners
and disposing a view cannot establish native closure.
The receiver and ledger described in [AdMob SSV](../../docs/ADMOB_SSV.md)
remain mandatory. A late SSV callback can leave the claim pending for
reconciliation. `isTesting: true` is for SDK test ads only; [the plugin notes
that test ads do not invoke the SSV endpoint](https://github.com/capacitor-community/admob/blob/main/docs/rewarded.md#server-side-verification),
so they cannot prove a production grant.

### Audience and personalized ads

The provider sends no audience tag unless the game names an audience. Pass
`audience` when who is playing changes how an ad may be requested; the provider
asks the player nothing and only applies the game's answer.

| `audience()` | SDK request configuration | Privacy message | Ad request |
| --- | --- | --- | --- |
| `'child'` | child-directed, General rating | under the age of consent | non-personalized |
| `'under-age-of-consent'` | under the age of consent | under the age of consent | non-personalized |
| `'general'` | neither tag | not under age | personalization follows the player's consent |

```ts
import { MaxAdContentRating } from '@capacitor-community/admob';

const admob = createCapacitorAdMobRewardedProvider({
  adUnits: { CONTINUE_AFTER_FAIL: 'ca-app-pub-1234567890123456/1234567890' },
  getPlayerId: () => authenticatedPlayerId,
  // The game's own stored answer; restricted until the player says otherwise.
  audience: () => (playerSaidAdult ? 'general' : 'under-age-of-consent'),
  maxAdContentRating: MaxAdContentRating.Teen,
});
```

A game for a general audience that has not asked answers
`'under-age-of-consent'`, and `'general'` once the player has said they are old
enough; a game that learns it is talking to a child answers `'child'`. Any
answer other than `'general'` is treated as restricted, and so is a callback
that throws. With either restricted
audience Google does not personalize ads and [does not transmit the Android
advertising ID](https://developers.google.com/admob/android/targeting), even
when the permission is declared. The two SDK tags are never both set, as
Google asks.

`audience` is read when consent is requested and again before an ad is shown.
After a different answer, rewarded ads report `action-required` until
`requestConsent()` runs again; that call configures the SDK and asks the
privacy message for the new audience, so the next ad is requested for it. An
answer that changes while a show is still getting ready, or while its ad is
loading, ends that show as `action-required` with no ad presented. The request configuration is the
SDK's own: when two providers share one SDK and name different audiences, each
is `action-required` after the other configured it, until its own
`requestConsent()` runs again.
`maxAdContentRating` excludes ads rated above it for every audience, and a
`'child'` audience is held to General whatever it says.

By default `requestConsent()` starts Google Mobile Ads and applies the request
configuration before it asks the privacy message. Pass
`sdkStart: 'before-load'` to leave Mobile Ads alone until an ad is about to
load. `requestConsent()` then only asks the privacy message, and the SDK is
started, or configured again for a different audience, right before that ad
is requested: a player who never watches an ad never starts it. A start that
fails, or does not finish in the time a load is given, ends that show as
`failed` with no ad presented, and the next show calls the SDK's start again
rather than waiting behind a call that may never answer.
`showPrivacyOptions()` opens the message without starting the SDK.
Providers that share one SDK and all start it this way need no
`requestConsent()` between each other's ads: each applies its own
configuration, in turn, right before its own load.

On iOS `'before-load'` needs `@capacitor-community/admob` 8.2.0 or newer. An
earlier plugin connects its privacy message to the app's view only inside
`initialize()`, so without a started SDK `requestConsent()` and
`showPrivacyOptions()` reject there where a message is due. Keep the default
order with such a plugin. Android has no such limit.

`privacyOptionsRequired()` is true when the last consent answer says the game
must keep the privacy message reachable: show a settings entry that calls
`showPrivacyOptions()` then, and hide it otherwise.

Personalized ads on Android need the advertising ID permission, so keep
`ads.admob.advertisingId` out of `mpgd.game.json` (or `"declared"`), and give
the Play Console advertising ID and data safety answers that go with it. The
age question, where the answer is stored and how a player changes it are the
game's: the Kit has no screen for it.

The Kit tests cover consent, per-operation binding, reward versus dismissal,
and bridge contracts with an injected SDK. Seven shared presentation vectors
run through this real provider, the installed Capacitor gateway, and the common
runtime: consent/action, configuration, policy, deferred preparation, deadline
with late closure, full-screen arbitration, and background ownership. This is
presentation coverage, not complete certification of the server-ledger vector
matrix. The fixtures are not evidence of a real
AdMob account, live callback delivery, native device behavior, or store policy
approval.

`gateway.secureCredentials` uses dedicated native Keychain/Keystore methods for
opaque session credentials. Its absence or a native error must not be hidden by
writing the secret into `gateway.storage`. Keys are bounded, values are
size-limited, and malformed bridge responses fail closed. This is a storage
boundary, not proof of server authentication: an installation ID or local
`playerId` is never a server principal by itself.

## App lifecycle and native entry

The adapter uses the official Capacitor App plugin for foreground state,
Android back navigation, and incoming URLs. Install `@capacitor/app` in the
native shell and run `cap sync` so the native plugin is present. The reference
shell and generated game template include it. A `classifyIncomingUrl` callback
must explicitly return `game` or `oauth`; unknown URLs are discarded rather
than being delivered to gameplay. Register your URL scheme or App/Universal
Links in the native host separately. See the [Capacitor App API](https://capacitorjs.com/docs/apis/app).

`lifecycle.onPause` and `onResume` deduplicate App and web visibility events.
Purchases, ads, and identity upgrades keep execution paused until their
provider operation settles. Use `beginExternalActivity` for other external UI.
On Android, a back handler returns `true` if the game consumed the event;
otherwise the adapter navigates browser history when possible or exits the
app. Cold URLs are read through `getInitialGameUrl` or
`getInitialOAuthRedirect`; warm URLs use separate `onGameUrlOpen` and
`onOAuthRedirect` callbacks. OAuth responses never enter the game-link
callback. Call `lifecycle.dispose()` when the host tears down this gateway;
the adapter removes only its own listener handles, never every App listener.

A game link is untrusted input. The adapter checks the link's path, query, and
fragment with `normalizeRootRelativeRoute` from `@mpgd/platform/routes` and
discards a link that rule refuses, such as `mygame://game//evil.example/x` or
`https://game.example/%2F%2Fevil.example/x`, because a client could read its
path as another host. A delivered event carries the checked path as `route`:
`/daily` for `mygame://game/daily`, as in the example above, where the host
only names the link kind. The host is never part of `route`, so
`mygame://level/3` gives `/3`, and a query or fragment alone after the host
reads as `/` (`mygame://game?entry=daily` gives `/?entry=daily`). A router
that routes by path opens `event.route` rather than parsing `event.url`. A
link with no route to check, such as `mygame://daily`, arrives without
`route`. A router that builds its route from anything else in the URL, such
as the host, checks that route with `normalizeRootRelativeRoute` and opens only
what it returns.

Save progress at checkpoints and transaction boundaries. A pause callback can
request a best-effort save, but neither pause nor back is guaranteed to run
before the operating system terminates a process. The lifecycle tests use an
injected App API and do not claim device-level lifecycle verification.

For example, let the game's checkpoint flow own durability; the native pause
event is only an additional opportunity to flush the latest checkpoint:

```ts
import type { PlatformGateway } from '@mpgd/platform';

export function attachCheckpointSaving(
  gateway: PlatformGateway,
  saveCheckpoint: () => Promise<void>,
): () => void {
  return gateway.lifecycle.onPause(() => {
    void saveCheckpoint().catch((error: unknown) => {
      console.error('Best-effort pause save failed.', error);
    });
  });
}

// The game also awaits saveCheckpoint() at level and transaction boundaries;
// it must never defer its only save until a close, back, or pause event.
```

## Scoped native JSON HTTP

`createCapacitorNativeJsonTransport` uses the explicit `CapacitorHttp.request`
helper from `@capacitor/core`; it does not enable global `fetch` or XHR patching.
Use it with the HTTP JSON path of `createGameServicesRuntime`, not the oRPC
path. The game imports only public kit APIs:

```ts
import { createCapacitorNativeJsonTransport } from '@mpgd/adapter-capacitor';
import { createGameServicesRuntime } from '@mpgd/game-services/runtime';

const baseUrl = 'https://api.example.com';
const httpTransport = createCapacitorNativeJsonTransport({
  target: 'android',
  baseUrl,
  allowedOrigin: 'https://api.example.com',
});
const runtime = createGameServicesRuntime({
  gateway,
  playerId,
  authorityMode: 'production',
  baseUrl,
  transport: 'http',
  httpTransport,
  getHeaders: () => ({ authorization: `Bearer ${currentAccessToken()}` }),
});
```

The game supplies its real gateway, player ID, and token resolver. The native
transport permits only its configured HTTPS origin and relative JSON API paths;
it rejects 3xx responses and changed routes while tolerating equivalent native
URL encoding of the same path or query. It requests
`disableRedirects: true` from Capacitor. A native implementation that ignored
that option could have followed a redirect before JS sees the result, so
redirect and credential handling still require native integration testing.
The transport owns `Accept: application/json` and POST `Content-Type`; callers
supplying either header are rejected instead of having it silently rewritten.
It supports GET and POST JSON only, not streaming, file uploads, or arbitrary
Fetch semantics. `AbortSignal` and the overall timeout stop the
JS wait; they do **not** prove the native request or server operation was
canceled. Reconcile purchases and reward claims before retrying them.

Request size is checked before calling the native bridge. The response size
limit is checked **after** Capacitor returns data to JS; it is not a native
receive-memory cap. The injected Http tests and platform staging builds cover
the contract, not real network behavior on both physical OSes. See the
[Capacitor HTTP API](https://capacitorjs.com/docs/apis/http) for the native
helper and its redirect/timeout options.

## Usable viewport and native occupied surfaces

`gateway.viewport` reports the full WebView size and separate safe-area,
system-bar, keyboard, and named occupied-surface measurements in **CSS pixels**.
Pass the state to `resolveTargetViewportUsableArea` from `@mpgd/target-config`;
it takes the furthest intrusion per edge rather than summing overlapping
safe-area, system-bar, keyboard, and banner values. The default host reads the
starter's `--mpgd-safe-area-*` CSS variables, Capacitor SystemBars'
`--safe-area-inset-*` fallback, and `visualViewport` changes. On Android,
SystemBars injects fallback CSS variables for older WebViews whose CSS `env`
safe-area values are incorrect. The injected `--safe-area-inset-*` values must
be valid CSS lengths on `documentElement` (`:root`); putting them only on
`body` or a nested container does not update the root aliases. See the
[SystemBars API](https://capacitorjs.com/docs/apis/system-bars).
Keyboard behavior also depends on the native [Keyboard resize mode](https://capacitorjs.com/docs/apis/keyboard),
so inspect the actual device layout before promising a particular inset.

Choose **one layout owner**. The starter's existing CSS padding already
reserves safe-area space; do not apply `usableArea.contentBounds` to that
already-padded `#game` element. For a JS-owned full-viewport canvas and DOM
overlay, remove the host's safe-area padding and apply the same rectangle to
both elements:

```ts
import { resolveTargetViewportUsableArea } from '@mpgd/target-config';
import type { PlatformGateway } from '@mpgd/platform';

export function mountUsableViewport(
  gateway: PlatformGateway,
  canvasHost: HTMLElement,
  overlayHost: HTMLElement,
): () => void {
  const viewport = gateway.viewport;
  if (viewport === undefined) return () => undefined;
  const apply = () => {
    const state = viewport.getState();
    const bounds = resolveTargetViewportUsableArea(state, state).contentBounds;
    for (const element of [canvasHost, overlayHost]) {
      element.style.position = 'absolute';
      element.style.left = `${bounds.x}px`;
      element.style.top = `${bounds.y}px`;
      element.style.width = `${bounds.width}px`;
      element.style.height = `${bounds.height}px`;
    }
  };
  apply();
  return viewport.onChange(apply);
}

// Call the returned unsubscribe during game teardown. lifecycle.dispose()
// tears down the gateway-owned native viewport listeners.
```

Future banner providers can call `createCapacitorViewport()` and pass that
controller to `createCapacitorPlatformGateway({ viewport })`, then report
actual `surfaceId` bounds with `setOccupiedSurface`. For physical-pixel
measurements, the provider supplies `pixelsPerCssPixel`; the game never guesses
device pixel ratio. A caller-injected controller remains caller-owned and must
be disposed separately. Tests cover layout, rotation, multiple surfaces, and
unsubscribe, but do not establish physical-device inset or keyboard accuracy.
