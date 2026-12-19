# Usage statistics choice

Some host analytics waits for the game before it collects: Google Analytics for
Firebase in the Capacitor shells collects nothing until the game calls
`gateway.analytics.setCollectionEnabled(true)`
([platform analytics](PLATFORM_ANALYTICS.md#android-and-ios)). A game that asks
the player first, or lets them turn statistics off in its settings, needs the
same parts around that call. `@mpgd/platform/usage-statistics` provides them:

- it keeps the player's choice on the device;
- it applies the choice to every analytics sink that waits for the game, at
  every start and on every change;
- it keeps every build except the production build out of the production
  analytics;
- it reports the choice apart from what the host SDK confirmed.

The helper is optional. A game that does not use it, or calls
`setCollectionEnabled` itself, works as before. Nothing in it switches the
game's first-party analytics (`@mpgd/analytics`, game-services).

## What the kit does and what the game decides

| The helper | The game |
| --- | --- |
| Keeps `granted`, `denied` or no choice yet on the device | Whether to ask, when, and in which words |
| Switches every sink that has `setCollectionEnabled` | Which devices may collect at all, for example by audience or region (`eligible`) |
| Keeps every build except `production` off (`mode`) | What applies before the player chose (`defaultChoice`) |
| Reports the choice, what was requested, and whether the SDK took it | The settings row and the logs it forwards |
| Sends logs only while this build may collect, and to a switchable sink only while collection is requested | The privacy policy and the store privacy answers |

The kit makes no audience, regional or legal decision. Those rules differ by
game and by store, and the game passes their outcome in.

## Use

Create one handle at start, after the platform gateway:

```ts
import { createCapacitorPlatformGateway } from '@mpgd/adapter-capacitor';
import {
  createUsageStatistics,
  createUsageStatisticsChoiceStore,
  createUsageStatisticsCollectionPreference,
  type UsageStatisticsRequestOptions,
} from '@mpgd/platform/usage-statistics';

const request: UsageStatisticsRequestOptions = {
  store: createUsageStatisticsChoiceStore({ key: 'mygame.usageStatistics' }),
  mode: import.meta.env.MODE,
  // Optional: the outcome of the game's own rules. Defaults to true.
  eligible: true,
  // Optional: what applies before the player chose. Defaults to 'denied'.
  defaultChoice: 'denied',
};

// On a Capacitor target the gateway starts Firebase from the same request.
const gateway = createCapacitorPlatformGateway({
  // ...the gateway's other options
  analytics: { collectionPreference: createUsageStatisticsCollectionPreference(request) },
});

const usage = createUsageStatistics({ ...request, sinks: [gateway.analytics] });

// The game's own question, only where a choice changes anything.
if (usage.gate === 'open' && usage.switchable && usage.choice() === undefined) {
  showUsageStatisticsQuestion();
}

// The player's answer, from the question or the settings screen.
await usage.setChoice(agreed ? 'granted' : 'denied');

// Host logs go through the handle, so a staging build sends none.
void usage.log({ logName: 'mygame_stage_clear', logType: 'event', params: { stage: 3 } });
```

Every method resolves and never throws into game code. `choice()` and
`requested()` answer at once, so a settings screen can draw from them. Create
only one handle per sink: two handles would undo each other's choices.

## The gate

`gate` says whether this build and device may collect:

| `gate` | When | Effect |
| --- | --- | --- |
| `open` | `mode` is `production` and `eligible` is not `false` | The choice decides. |
| `non-production` | `mode` is anything else, whatever `eligible` says | Collection stays off. |
| `ineligible` | `mode` is `production` and `eligible` is `false` | Collection stays off. |

Pass the build's mode, `import.meta.env.MODE`. Only the exact text
`production` opens the gate, as game-services decides its authority mode: a
staging build, a development server and a mode such as `prod` keep collection
off. Do not pass `import.meta.env.PROD` instead. Vite derives it from
`NODE_ENV`, which is a different setting from the mode: `vite build --mode
development` still builds with `NODE_ENV` set to `production`
([Vite: env variables and modes](https://vite.dev/guide/env-and-mode)).

Behind a closed gate the helper turns off, at start, every switchable sink
that does not report collection off, including one whose status cannot be
read, in case an earlier production launch on the same device left it on. `log`
sends nothing, also to a host that decides collection itself. The player's
choice is still kept, so a staging build can try out the question.

## The choice

`createUsageStatisticsChoiceStore({ key })` keeps the choice as the text
`granted` or `denied` in `localStorage`. Use one key per game: games served
from one web origin share its storage. Pass `storage` for another Web Storage
object, or implement `UsageStatisticsChoiceStore` for any other place.

The choice stays on the device. The helper does not send it to a game service,
and it is not part of an account.

| Stored | `choice()` | Collection behind an open gate |
| --- | --- | --- |
| `granted` | `granted` | On |
| `denied` | `denied` | Off; the sink deletes what it kept on the device |
| Nothing | `undefined` | As `defaultChoice` says: off by default |
| Unreadable: no storage, a storage error, or unknown text | `undefined` | Off for this launch, whatever `defaultChoice` says |

`defaultChoice: 'granted'` collects from the first launch until the player
turns it off. Use it only where the game's own rules need no consent first.
When the store cannot be read, the lost choice may have been a refusal, so
collection stays off for that launch. A choice the store cannot keep holds for
the current launch only.

## Status

`getStatus()` keeps the player's choice apart from what reached the SDK:

| Field | Meaning |
| --- | --- |
| `gate` | As above. |
| `choice` | The player's choice, or `undefined`. |
| `requested` | What the helper asked of the switchable sinks: `true` only behind an open gate with `granted` chosen or as the default. |
| `confirmed` | Every switchable sink reports `collectionEnabled` equal to `requested` and has not reported `collectionConfirmed: false`. |
| `switchable` | Whether any sink waits for the game's choice. |
| `sinks` | Each sink's own `PlatformAnalyticsStatus`, or `undefined` where it could not be read. |

`confirmed` is `false` while a switch is on its way to the SDK or a switch
that timed out has not answered, when the player changed the choice or a switch
ran while the statuses were read, after the SDK did not
take it, and when no sink can be switched. A sink that did not take a choice is
asked again with the next log and at the next start (`collectionConfirmed` in
[platform analytics](PLATFORM_ANALYTICS.md#api)). A settings screen that shows
"on" can read both fields, and say that the change is still pending when
`confirmed` is `false`.

## Logs

`log` hands a log to the sinks while the gate is open:

- a sink that decides collection itself gets every log;
- a switchable sink gets a log only while collection is requested, so nothing
  reaches it between a refusal and its SDK taking the refusal. A log for it
  first waits for the sink's start-up check and for a switch of that sink on
  its way, for 10 seconds at most, and is dropped if collection is no longer
  requested then. A log sent right at start therefore reaches a sink the
  helper is still switching on.

While collection is not requested, a switchable sink whose status shows
collection on, or a refusal its SDK did not take, is asked again instead, as
the sink would do on its next log. This also happens behind a closed gate. A
status that shows neither is left alone, and a sink has at most one such
status read at a time. `log` resolves `true` when at least one sink handed the
log to its SDK.

## Hosts

| Host | `switchable` | What the helper does |
| --- | --- | --- |
| Firebase in the Capacitor shells | `true` | Switches collection; `denied` deletes Firebase's data on the device |
| Apps in Toss | `false` | Never switches it: the host decides collection itself. Logs pass while the gate is open |
| Targets without host analytics | `false` | Nothing to ask or switch |

The Capacitor gateway keeps its own copy of the last choice and applies it to
Firebase when the game creates the gateway, which is before the helper exists.
Pass `createUsageStatisticsCollectionPreference`, with the options the helper
gets, as the gateway's `analytics.collectionPreference`, as in the example
above. The gateway then starts Firebase from what the helper will request, so
a closed gate, a refusal or a store that cannot be read never turns Firebase
on, not even for a moment at start. That preference ignores writes: change the
choice through `setChoice` only. Without it, the gateway first applies its own
copy (`mpgd.analytics.collectionEnabled`), and the helper's stored choice
overrules it right after when the two differ.

At start the helper asks each switchable sink for its status and
switches only a sink that reports a different `collectionEnabled` or no status,
so a launch with an unchanged choice adds no call of the helper's own to the
gateway's. Each sink gets one call at a time.

The helper waits at most 10 seconds (`usageStatisticsSinkTimeoutMs`) for a
sink to answer a status read, a switch or a log, so a sink that never answers
cannot hold up the start, a later choice, a status or a log. A status that
comes later counts as unreadable, and a log as dropped; with the wait for a
switch on its way, a log resolves within 20 seconds. `setChoice` resolves
within that time from the call, even when an earlier switch is still on its
way; the new choice reaches the sink after it. A switch that lands later,
after the choice changed, is followed by a switch to the latest choice.

The native project still has to set Firebase's own default to off, so that
nothing is collected before the gateway starts on a device where collection
was never turned on. The CLI writes that default into a shell it generates,
and `mpgd target shell doctor` reports a shell without it
([platform analytics](PLATFORM_ANALYTICS.md#android-and-ios),
[native shell doctor](NATIVE_SHELL_DOCTOR.md)).

That default does not cover a device where the app already turned collection
on. Firebase keeps a value set at run time across launches, and on Apple
platforms it overrides the `Info.plist` default
([Firebase: configure Analytics data collection](https://firebase.google.com/docs/analytics/configure-data-collection)).
Until the gateway applies the choice at the next start, Firebase may then
collect, also in a staging build installed over a production build with the
same app identity. Give a build that must collect nothing, such as staging,
its own application ID or bundle ID, or deactivate Firebase Analytics in that
build's native project.

## Moving from direct calls

A game that already calls `setCollectionEnabled` and keeps its own record of
the player's answer must carry that answer over. Otherwise the helper finds no
choice, applies `defaultChoice`, and turns collection off for players who had
agreed. Either write the old answer into the new key once, before creating
the Capacitor gateway, since the gateway reads the helper's collection
preference when it is created; or pass a `UsageStatisticsChoiceStore` that reads
the old record, and pass that same store to both
`createUsageStatisticsCollectionPreference` and `createUsageStatistics`. A game
that kept no record of its own relied on the Capacitor gateway's copy,
`mpgd.analytics.collectionEnabled` (`true` or `false`), which the gateway no
longer reads once it gets the helper's collection preference.

## Not covered

- The question, its wording and where it appears.
- Audience, regional and legal decisions; the game passes their outcome as
  `eligible` or `defaultChoice`.
- Crash reporting, which has its own switch
  (`gateway.crashReporter.setCollectionEnabled`, see
  [crash reporting](CRASH_REPORTING.md)).
- What a game may send: see
  [what a log may carry](PLATFORM_ANALYTICS.md#what-a-log-may-carry) and the
  [store privacy disclosures](STORE_PRIVACY_DISCLOSURES.md).
