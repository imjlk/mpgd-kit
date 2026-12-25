---
npm/@mpgd/adapter-ait: patch (Changed)
npm/@mpgd/cli: patch (Changed)
---

Align the tested Apps in Toss WebView SDK and CLI baseline on 3.13.0 in the adapter, generated AIT hosts and lite/Phaser starters. SDK 3.13.0 adds gyroscope and gravity events, a code scanner and screen brightness, none of which the adapter uses, and groups the ad functions under `Ads`. The adapter keeps calling `loadFullScreenAd`, `showFullScreenAd` and `TossAds`, which the SDK now marks as deprecated but still ships unchanged, so its peer range still admits SDK versions without `Ads`. Existing games upgrade their game and wrapper pins together; Kit upgrades do not silently replace an uploaded game bundle.
