# Haptic feedback

`@mpgd/platform/haptics` lets a game vibrate the phone by naming what happened:
a tile was selected, something was hit, the stage was cleared. Each target
plays its own closest vibration, and a target without one plays nothing.

| Target | Vibration comes from | What the game does |
| --- | --- | --- |
| Apps in Toss | The Toss SDK's `Device.triggerHaptic` | Nothing; rebuild the game and its Toss wrapper on this kit version |
| Android, iOS | The official plugin `@capacitor/haptics` | `mpgd target init capacitor --providers haptics` ([Android and iOS](#android-and-ios)) |
| Phone browser (web preview, Cloudflare Pages, CrazyGames, ONE play) | The Vibration API | Nothing; Safari has no such API and plays nothing |
| Reddit, Verse8, WeChat mini games | None | Nothing; `gateway.haptics` is absent |

## Use

Create one handle at start, after the platform gateway:

```ts
import { createHaptics } from '@mpgd/platform/haptics';

const haptics = createHaptics({
  provider: gateway.haptics, // undefined on some targets, which is fine
  enabled: settings.vibration, // the player's stored setting
});

haptics.play('impact-light');
```

`play` returns at once and never throws, so it can be called from a scene's
update loop as it is. It does nothing while the player's setting is off, on a
target without vibration, and for a call that comes too soon after another
([rapid calls](#rapid-calls)).

**Vibration is decoration.** A tablet, a phone with vibration turned off and a
desktop browser play none, and the platforms do not report it. Show or sound
the same thing too.

## Effects

| Effect | When | Apps in Toss | iOS | Android | Browser |
| --- | --- | --- | --- | --- | --- |
| `selection` | A value or a focus moved | `tickWeak` | Selection | Light impact | 10 ms |
| `impact-light` | A small hit, a button | `tap` | Light impact | Light impact | 20 ms |
| `impact-medium` | A piece landed | `tickMedium` | Medium impact | Medium impact | 40 ms |
| `impact-heavy` | An explosion, a boss hit | `basicMedium` | Heavy impact | Heavy impact | 60 ms |
| `success` | A stage was cleared, a purchase finished | `success` | Success | Success | 2 pulses |
| `warning` | Time or lives are running out | `wiggle` | Warning | Warning | 3 pulses |
| `error` | A move was refused, the run ended | `error` | Error | Error | 2 pulses |

- On Android `selection` plays the light impact, because the plugin's own
  selection there is a longer buzz (100 ms) than a light impact (50 ms).
- Toss publishes the names of its haptics but not how each one feels. Compare
  the strengths on a phone before release.
- On Android and in a browser a new effect replaces one that is still playing.
  `success`, `warning` and `error` take up to about 0.2 seconds, so do not play
  a lighter effect right behind them.

## The player's setting

Players expect to be able to turn vibration off. Show the switch only where it
changes something:

```ts
if (await haptics.isAvailable()) {
  showVibrationSwitch({
    value: haptics.enabled,
    onChange(on: boolean) {
      haptics.setEnabled(on);
      saveSettings({ ...settings, vibration: on });
      haptics.play('impact-medium'); // felt only when it was just turned on
    },
  });
}
```

The kit does not store the setting; keep it with the game's sound settings.
Vibration is on unless `enabled` is `false`. `isAvailable()` says that the
target can be asked to vibrate, whatever the setting is. It cannot say whether
the player turned vibration off in the phone's or the Toss app's settings.

## Rapid calls

Two effects are at least 50 ms apart (`hapticsMinimumIntervalMs`). Within that
time a second effect plays only when it is stronger than the first, in the
order of the table, with the three results equally strong. A hundred hits in
one frame are felt as one, and the hit that also clears the stage is felt as
`success`.

A held effect is dropped, not queued.

## Android and iOS

```sh
mpgd target init capacitor --app-id <id> --display-name <name> --providers haptics
```

That installs `@capacitor/haptics` into the game-owned shell (9.0.0 with
Capacitor 9, 8.0.3 with Capacitor 8), records the provider in
`mpgd.native-shell.json`, and syncs both native projects. Add `haptics` to the
providers the shell already has (`--providers play-billing,storekit,haptics`);
the list replaces the recorded one. The game's `package.json` is not changed:
the gateway reaches the plugin by its registered name.

- The plugin needs no setup. On Android it adds the
  `android.permission.VIBRATE` permission, which Android grants without asking
  the player.
- The plugin is native code. An installed app gets it with the next store
  build, not with a web update; until then `gateway.haptics` answers
  `unsupported` and the game plays nothing.
- A shell without the plugin, and an iPad, which has no vibration motor, answer
  `unsupported`, so `isAvailable()` hides the switch there.
- iOS decides whether a requested effect is played: only on a device that has a
  Taptic Engine, with the app in front and System Haptics turned on
  ([Apple](https://developer.apple.com/documentation/uikit/uifeedbackgenerator)).
- To stop using it, remove `@capacitor/haptics` from the shell package and run
  the initializer without `haptics`; it warns while the package is still there
  and never removes a plugin itself.

## Apps in Toss

The game's gateway names the effect over the host bridge (`haptics.play`), and
the wrapper's `installAitHostBridge` calls the SDK, so the game bundle does not
import it. A wrapper built with an earlier kit does not know the method, and
the gateway answers `unsupported`.

Toss plays nothing while the player has vibration (진동) off in the Toss app's
settings, and the SDK does not report it. The Toss launch checklist asks that
the game keeps working as intended then, which a game that treats vibration as
decoration does.

## Browsers

`navigator.vibrate` exists on Android phones in Chrome and browsers built on
it. The gateway reports `unsupported` without the API and on a device whose
main pointer is not a finger, because a desktop browser accepts the call and
does nothing. A browser refuses to vibrate before the player touched the page,
so the first effect that can be felt is the one after the first tap.

## Testing

Pass a provider that records what was played:

```ts
import { createHaptics, type PlatformHapticEffect } from '@mpgd/platform/haptics';

const played: PlatformHapticEffect[] = [];
const haptics = createHaptics({
  provider: {
    getStatus: async () => ({ provider: 'test', state: 'available' }),
    play: async (effect) => {
      played.push(effect);
      return true;
    },
  },
});
```

The iOS Simulator and the Android emulator do not vibrate. On a phone, check:

- each effect the game uses, on Apps in Toss, Android and iOS, since their
  strengths differ;
- the game with its own switch off, and with vibration off in the phone's or
  the Toss app's settings: nothing else may change.

## A provider of the game's own

`createHaptics` takes any `PlatformHapticsProvider`, so a game can add a target
the kit does not cover, or rumble a gamepad, without changing where it calls
`play`. `getStatus` and `play` must resolve; `play` answers whether the effect
was handed over, which does not say that the device vibrated.
