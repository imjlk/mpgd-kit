---
npm/@mpgd/cli: patch (Changed)
---

Generated games now pin `@capacitor/core` 8.6.3 (from 8.6.2), so `mpgd target init capacitor` gives a new shell `@capacitor/android`, `@capacitor/ios`, and `@capacitor/cli` 8.6.3. `--providers notifications` adds `@capacitor-firebase/messaging` 8.7.0 and `--providers crash-reporting` adds `@capacitor-firebase/crashlytics` 8.7.0 (from 8.6.0) when the game or shell does not list them yet. An existing game keeps the Capacitor and plugin versions it already pins.
