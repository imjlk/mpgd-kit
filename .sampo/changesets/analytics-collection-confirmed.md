---
npm/@mpgd/platform: minor (Added)
npm/@mpgd/adapter-capacitor: patch (Fixed)
---

`PlatformAnalyticsStatus` has `collectionConfirmed`: whether the host SDK has taken the game's `collectionEnabled` choice. The Capacitor gateway reports it for Firebase.

Before, `getStatus()` returned `collectionEnabled: true` while the native call that turns Firebase on was still on its way or had failed (Firebase not configured, a bridge failure), although every log was being dropped; and `collectionEnabled: false` while a refusal had not reached the SDK, although Firebase could still be collecting by its own default. The status now keeps the two apart: `collectionEnabled` is the game's choice and `collectionConfirmed` is `false` until the SDK took it. `readPlatformAnalyticsStatus` keeps the new field only as a boolean next to `collectionEnabled`. Nothing changes for a host that decides collection itself.
