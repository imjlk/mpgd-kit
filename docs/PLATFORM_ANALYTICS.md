# Platform analytics

Some hosts build their own analytics from logs the game sends through the
host SDK. The Apps in Toss console, for example, charts events and key or
conversion metrics only from `Analytics` logs of `@apps-in-toss/web-framework`.
`PlatformGateway.analytics` hands a game's logs to that host analytics, so a
game never imports a platform SDK to send them.

It is a mirror, not a pipeline. The game's first-party analytics
([`@mpgd/analytics`](MONETIZATION_OBSERVABILITY.md), game-services) keeps every
event and stays the source of truth. A host log never grants, ranks or verifies
anything, and forward only the product moments worth a console metric or a
funnel step.

## API

The port lives in `@mpgd/platform/analytics`, which has no SDK or DOM imports.

```ts
import type { PlatformAnalyticsLog } from '@mpgd/platform/analytics';

const log: PlatformAnalyticsLog = {
  logName: 'mygame_play_clear',
  logType: 'event', // 'screen' | 'event' | 'click' | 'impression'
  params: { kind: 'daily', stage: 3 },
};

// Never throws; resolves true when the host handed the log to its SDK.
void gateway.analytics?.log(log);

// { provider: 'apps-in-toss' | 'firebase-analytics' | 'none',
//   state: 'available' | 'unsupported', logTypes,
//   collectionEnabled?, collectionConfirmed? }
const status = await gateway.analytics?.getStatus();

// Only on a host that waits for the game (Firebase on Android and iOS).
await gateway.analytics?.setCollectionEnabled?.(playerAgreed);
```

`analytics` is optional on `PlatformGateway`, so a gateway from outside the
kit may leave it out; every kit adapter provides it. Branch on
`getStatus()`, not on the target name. `log` resolves `false` when it drops a
log: the log is invalid, the host does not send that `logType`, the target has
no host analytics, collection is switched off, or the SDK failed. A game does
not need to wait for it.

Some hosts decide collection themselves, as Apps in Toss does. Others wait for
the game: there the sink has `setCollectionEnabled`, the status carries
`collectionEnabled`, and nothing is collected until the game calls
`setCollectionEnabled(true)`. The choice is kept for later launches, and
`false` also deletes what the host analytics kept on the device. Where the
method is missing there is nothing to switch.

`collectionEnabled` is the game's choice. `collectionConfirmed` says whether
the host SDK has taken it: it is `false` while the choice is on its way and
after the SDK refused it, and logs are dropped until it is `true`. A settings
screen that shows "on" should read both; a refusal that is not confirmed means
the SDK may still be doing what it did before.

The optional [usage statistics choice](USAGE_STATISTICS.md) helper
(`@mpgd/platform/usage-statistics`) keeps the player's choice on the device,
applies it to the sinks at every start, keeps builds other than the production
build off, and reports the choice apart from what the SDK confirmed. How and
when to ask stays with the game.

## What a log may carry

`readPlatformAnalyticsLog` checks every log, in the game's gateway and again in
the host before the SDK call. Any invalid part drops the whole log; a log is
never forwarded with a parameter removed.

| Part | Rule |
| --- | --- |
| `logName` | Lowercase snake_case, 2 to 64 characters, starting with a letter. Prefix it with the game, such as `nem_play_start`. |
| `logType` | `screen`, `event`, `click` or `impression`. |
| `params` | A plain object of at most 8 entries; optional. |
| Parameter name | Lowercase snake_case, up to 32 characters. Not `log_name`, `log_type` or `params`. No `id`, `ids`, `uid`, `uuid`, `key(s)`, `token(s)`, `email` or `score(s)` as a `_`-separated part (`room_id`, `user_id_hash`, `anonymous_key`, `score_band`), no name ending in `score(s)` (`highscore`), and no `userid`, `roomid` or similar. |
| Parameter value | A finite number, a boolean, or a string of up to 64 characters without a control character, `@`, `://`, a run of 16 or more hex digits and `-` that contains a digit, or a 32-character run of letters, digits, `_` and `-` that contains a digit. Numbers must stay below 1e15 in magnitude; nothing else about them is checked. |

Never send account ids, player ids, room or match ids, invite codes, scores,
or free text a player typed. The checks above refuse the common shapes of those
values, but they cannot recognise every identifier: a short invite code or a
score under a neutral name passes. The game decides what it sends; send
categories such as a mode, a theme, a stage number or an outcome.

## Targets

| Target | `getStatus()` | Behaviour |
| --- | --- | --- |
| Apps in Toss | `apps-in-toss`, `available` | See below. |
| Browser, Microsoft Store, CrazyGames, OnePlay | `none`, `unsupported` | Every log is dropped. |
| Android, iOS (Capacitor) | `firebase-analytics`, `available` with the Firebase plugin in the shell; otherwise `none`, `unsupported` | See [below](#android-and-ios). Crash reports use [crash reporting](CRASH_REPORTING.md). |
| Reddit (Devvit) | `none`, `unsupported` | Every log is dropped. |
| Verse8 | `none`, `unsupported` | Every log is dropped. |
| WeChat (private adapter) | `none`, `unsupported` | Every log is dropped. |

### Apps in Toss

The game's gateway (`createAitPlatformGateway`) sends each log to the
wrapper's host bridge over `analytics.log`; the host bridge
(`installAitHostBridge` from `@mpgd/adapter-ait/host`) re-validates it and
calls `Analytics` from `@apps-in-toss/web-framework`:

| `logType` | Toss 5.208.0 or later | Older Toss app |
| --- | --- | --- |
| `screen` | `Analytics.screen({ log_name, ...params })` | same |
| `event` | `Analytics.log({ log_name, log_type: 'event', params })` | dropped |
| `click` | `Analytics.log({ log_name, log_type: 'click', params })` | `Analytics.click({ log_name, ...params })` |
| `impression` | `Analytics.log({ log_name, log_type: 'impression', params })` | `Analytics.impression({ log_name, ...params })` |

`Analytics.log` is ignored without an error before Toss 5.208.0, so the host
checks `isMinVersionSupported` and `getStatus()` lists only the types the app
sends. The host calls the SDK without waiting for it, and a thrown or rejected
call only drops the log. The SDK adds the player's `anonymous_key` to every log
itself; the game does not send it. In the Toss sandbox the SDK prints logs to
the console instead of sending them. The kit's local SDK mock (`pnpm dev:ait`
in a browser) acts as a Toss app older than 5.208.0: it prints `screen`,
`click` and `impression` logs with `console.debug` and drops `event` logs.

A host bridge from a release before platform analytics answers the
`analytics.*` methods with an error, which the gateway reads as `unsupported`.
Update the game and the wrapper together.

Register the log names and parameters you send in the Apps in Toss console
before you build metrics on them.

### Android and iOS

Google Analytics for Firebase is optional. It is what Google Ads and AdMob read
to attribute installs and report revenue per user; counts of installs and
uninstalls are already in the store consoles. Turn it on in the game-owned
shell:

```sh
mpgd target init capacitor --app-id <id> --display-name <name> --providers analytics
```

That installs `@capacitor-firebase/analytics` into the shell and records the
provider in `mpgd.native-shell.json`. The game is not changed: the gateway
(`createCapacitorPlatformGateway`) reaches the native plugin by its registered
name, so the game does not depend on the npm package, and a shell without the
plugin answers `none`, `unsupported` as before. Firebase needs the same files
as notifications: `android/app/google-services.json` and
`GoogleService-Info.plist` in the iOS App target. A production build fails
without the file of its platform.

The initializer installs the plugin's 8.x line unless the shell package
already pins another version; a Capacitor 9 shell can pin 9.x. Move the
shell's other `@capacitor-firebase/*` plugins, and those of other projects in
the same pnpm workspace, to the same major: the two lines need different
`firebase` versions, and a workspace that mixes them can break the bundle of
a game that imports one of the plugins
([details](FIREBASE_NOTIFICATIONS.md#one-major-line-for-the-firebase-plugins)).

**Collection waits for the game.** With the plugin installed the gateway keeps
Firebase off until the game calls `setCollectionEnabled(true)`:

```ts
// After the player agreed, or at start where no consent is needed.
await gateway.analytics?.setCollectionEnabled?.(true);
// The player withdrew: stops collection and deletes Firebase's data on the device.
await gateway.analytics?.setCollectionEnabled?.(false);
```

A game that asks the player can let the
[usage statistics choice](USAGE_STATISTICS.md) helper keep the answer and make
these calls.

The choice is kept in the WebView's `localStorage`
(`mpgd.analytics.collectionEnabled`; pass `analytics: { collectionPreference }`
to keep it elsewhere) and applied to the SDK at every start. With no choice or a
refusal the gateway turns Firebase's collection off and resets its data, so the
events Firebase logs on its own, such as `first_open`, `session_start` and
`user_engagement`, wait for the game too. When the SDK does not take a choice
(Firebase is not configured, the bridge failed), the gateway tries again with
the next log and at the next start, and drops logs meanwhile;
`getStatus()` then reports `collectionConfirmed: false`.

Firebase keeps one collection setting for the app, so every gateway in the
WebView shares one choice: a choice made through one gateway's `analytics`
holds for the others, and a gateway created later takes the current choice
instead of the stored one.

The gateway runs after the app has started. So that Firebase collects nothing
before that, the native project sets Firebase's own default to off:

- Android, `AndroidManifest.xml` inside `<application>`:
  `<meta-data android:name="firebase_analytics_collection_enabled" android:value="false" />`.
  An entry in `src/release/AndroidManifest.xml` overrides the main one, so
  the checks read the value the release build ends up with.
- iOS, `Info.plist`: `<key>FIREBASE_ANALYTICS_COLLECTION_ENABLED</key><false/>`,
  and the same key in `Info-Smoke.plist`, which a simulator build reads in
  place of the release plist.

The initializer writes both into a native project it generates. When a
generated project has a layout it cannot edit, it finishes the rest of the
shell and ends with the line to add. An existing project is game-owned and is
not rewritten: the initializer and the build preflight print the line to add.
Firebase documents these keys, and the ones
that stop it from reading the advertising ID, under
[configure data collection](https://firebase.google.com/docs/analytics/configure-data-collection).

A game that runs Firebase itself passes `analytics: false` to
`createCapacitorPlatformGateway`: the gateway then drops every log and never
calls the plugin.

How a log reaches Firebase (`toFirebaseAnalyticsEvent`):

| `logType` | Firebase event |
| --- | --- |
| `screen` | `screen_view` with `screen_name` set to the log name, plus the parameters |
| `event` | The log name, with the parameters |
| `click`, `impression` | The log name, with the parameters and `log_type` |

Booleans go as the text `true` or `false`. Firebase is stricter than the port
in three places, and the gateway drops such a log instead of sending it cut or
renamed:

- An event name is at most 40 characters. A `screen` log name is a parameter
  value, so it may be longer.
- Event and parameter names must not start with `firebase_`, `google_` or `ga_`.
- A `screen` log must not carry its own `screen_name` or `screen_class`.

Firebase also reserves whole event names such as `first_open` and
`session_start` and drops them itself, and it counts at most 500 distinct event
names per app, so prefix log names with the game and keep the list short. To
watch logs arrive, turn on DebugView for the device
(`adb shell setprop debug.firebase.analytics.app <application id>`).

Once collection is on, Firebase sends its own identifiers and automatic events
with the game's logs. See the
[store privacy disclosures](STORE_PRIVACY_DISCLOSURES.md) before a release.

## Adding a target

An adapter whose host has analytics implements `PlatformAnalyticsSink` and
calls `readPlatformAnalyticsLog` before the SDK. Where the SDK lives outside
the game bundle, as in Apps in Toss, the game side sends the log over the host
bridge and the host validates it again. An adapter without host analytics
returns `createUnsupportedPlatformAnalyticsSink()`.
