---
npm/@mpgd/platform: minor (Added)
npm/@mpgd/bridge: minor (Added)
npm/@mpgd/adapter-ait: minor (Added)
npm/@mpgd/adapter-browser: minor (Added)
npm/@mpgd/adapter-capacitor: minor (Added)
npm/@mpgd/cli: minor (Added)
---

Haptic feedback on Apps in Toss, Android, iOS and phone browsers. A game names what happened and each target plays its own closest vibration:

```ts
import { createHaptics } from '@mpgd/platform/haptics';

const haptics = createHaptics({ provider: gateway.haptics, enabled: settings.vibration });
haptics.play('success');
```

- `@mpgd/platform/haptics` has the seven effects (`selection`, `impact-light`, `impact-medium`, `impact-heavy`, `success`, `warning`, `error`), the `PlatformHapticsProvider` port behind the new optional `gateway.haptics`, and `createHaptics`, which adds the player's setting and a limit on rapid calls. It does nothing where a target has no vibration, and never throws.
- Apps in Toss plays them through the SDK over the host bridge (`haptics.getStatus`, `haptics.play`); rebuild the game and its wrapper together. Browsers use the Vibration API on phones that have it.
- `mpgd target init capacitor --providers haptics` installs the official `@capacitor/haptics` into the shell for Android and iOS. The game's `package.json` does not change.

`getCapabilities().haptics` now follows the provider: on Android and iOS it is `true` only when the shell has the plugin and the device is not an iPad, on Apps in Toss it is `true`, and in a browser it is `true` on phones that can vibrate.

Setup, the effect table and what to check on a device are in [haptic feedback](https://github.com/imjlk/mpgd-kit/blob/main/docs/HAPTICS.md).
