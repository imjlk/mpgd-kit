---
npm/@mpgd/adapter-capacitor: minor (Added)
npm/@mpgd/capacitor-game-services: minor (Added)
npm/@mpgd/capacitor-play-billing: minor (Added)
npm/@mpgd/capacitor-storekit: minor (Added)
---

The Capacitor adapter and the native plugins now accept Capacitor 9 as well as Capacitor 8. The `@capacitor/core` peer range is `^8.5.1 || ^9.0.0`, and the adapter's optional `@capacitor/local-notifications` peer accepts 9.x. The Firebase messaging and Crashlytics 8.x plugins and the app-review 8.x plugin also install and build in a Capacitor 9 app, so their optional peers are unchanged; the AdMob rewarded provider still needs Capacitor 8, because the AdMob 8.x plugin peers only on Capacitor 8. The plugins' Swift packages accept `capacitor-swift-pm` `8.5.1..<10.0.0`, which a Capacitor 9 `cap sync` replaces with the app's own Capacitor source package. The StoreKit plugin declares its iOS platform once, because Capacitor 9 raises only the first declaration to iOS 16 and the build failed on the one it left behind. The Android build files read SDK levels and the Kotlin version from the root project explicitly and use assignment syntax, removing the deprecation warnings that Gradle 9 turns into errors in Gradle 10. Library modules no longer set `targetSdk`. The plugins build in Capacitor 8.6.3 and 9.1.1 apps on Android, including R8 release builds, and on iOS.
