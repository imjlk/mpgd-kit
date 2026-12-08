---
npm/@mpgd/capacitor-play-billing: patch (Changed)
---

Bump the pinned OpenIAP Google core to `io.github.hyochan.openiap:openiap-google:4.4.1` (from `4.0.8`). OpenIAP now refuses a second purchase request while its own flow is open with `PurchaseInProgress` instead of a developer error; the plugin maps that refusal to `PLAY_BILLING_BUSY` (it previously would have surfaced as `PLAY_BILLING_CONFIGURATION_ERROR`), although its own busy check normally answers first. A purchase update for a product the connection has not fetched can now wait up to five seconds while OpenIAP asks Play whether it is a subscription, and updates arrive in Play's order; the plugin still never finishes on the device. Play Billing stays at 9.1.0 and the other transitive dependencies are unchanged.
