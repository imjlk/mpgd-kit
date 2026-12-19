---
npm/@mpgd/adapter-capacitor: patch (Fixed)
---

Analytics sinks and crash reporters over the same native plugin now share one collection choice. Each `createCapacitorPlatformGateway` call creates its own sink and reporter, and before each kept its own copy of the choice, although Firebase keeps one setting for the app. With two gateways in one WebView, a player who turned collection off through one was still reported through the other: its sink kept sending logs and answering `true`, its status said collection was on, and its reporter kept recording JavaScript errors. A sink created later over a store without a choice turned Firebase off and deleted its data although the player had turned collection on, and the native calls of two sinks or two reporters could cross: data or unsent reports were deleted after collection was turned on again, and a reporter that had waited for its start could send the SDK an older choice after a newer one.

The choice, the choice the SDK has not taken yet, and the queue of native calls now belong to the plugin: the first sink or reporter reads the stored choice, later ones take the live one, and a choice made through any of them holds for all. `requireConsent` and the crash context keys stay with each reporter. The adapter also registers the analytics, crash-reporting and integrity plugins once, so a second gateway no longer makes Capacitor warn about a second registration.

The package README states the rule for contributors under "Shared native plugin state": state that describes a native plugin or its SDK is kept per plugin object, or checked by the native side on each request, and is cleared when the native call behind it fails.
