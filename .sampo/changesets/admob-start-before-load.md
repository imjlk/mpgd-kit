---
npm/@mpgd/adapter-capacitor: minor (Added)
---

`createCapacitorAdMobRewardedProvider` accepts `sdkStart: 'before-load'`. With it `requestConsent()` only asks Google's privacy message, and Google Mobile Ads is started, or configured again for a different audience, right before an ad is requested, so a player who never watches an ad never starts the ad SDK. A start that fails, or does not finish in the time a load is given, ends that show as `failed` with no ad presented, and the next show calls the SDK's start again; `showPrivacyOptions()` opens the message without starting the SDK. The default, `'with-consent'`, is unchanged: the SDK starts inside `requestConsent()`, before the privacy message is asked.

On iOS `'before-load'` needs `@capacitor-community/admob` 8.2.0 or newer: an earlier plugin can present the privacy message only after the SDK was started. Android has no such limit.
