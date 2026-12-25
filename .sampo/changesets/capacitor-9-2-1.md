---
npm/@mpgd/cli: patch (Security)
---

New games start on Capacitor 9.2.1 (from 9.1.1), which fixes a critical flaw in the native bridge ([GHSA-7h4g-wwcm-g79w](https://github.com/ionic-team/capacitor/security/advisories/GHSA-7h4g-wwcm-g79w)): on iOS, a frame embedded in the app could call its native plugins and run script at the app's origin. The game template pins `@capacitor/core` 9.2.1 and `@capacitor/app` 9.0.3, so `mpgd target init capacitor` generates the shell at 9.2.1.

An existing game keeps the Capacitor version it pins, so it has to move by itself: to 9.2.0 or later on Capacitor 9, and on Capacitor 8 to 8.7.0 or later (8.3.9 or later on 8.3). The fix is native code and needs a new store build. See "Security floor for both majors" in `docs/CAPACITOR_9_MIGRATION.md`.

`--providers notifications` now adds `@capacitor/local-notifications` 9.0.1 on Capacitor 9 and 8.3.2 on Capacitor 8 (from 9.0.0 and 8.3.1) when the game does not list it yet. These releases wake an Android device for a scheduled notification, where the earlier ones held it until the device woke for another reason. When a game mixes AdMob and Capacitor majors, the initializer now names `@capacitor-community/admob` 9.1.2 as the version to pin for Capacitor 9.
