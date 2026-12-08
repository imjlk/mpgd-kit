---
npm/@mpgd/capacitor-storekit: patch (Changed)
---

Bump the pinned OpenIAP Apple core to `4.4.1` (from `4.0.7`; the SwiftPM pin stays exact). The releases in between add external purchase link, Alternative Billing Only, and IAPKit APIs the plugin does not call, make `verifyPurchase` reject revoked or lapsed transactions (not called either), and register the iOS 15-16.3 promoted-purchase observer asynchronously when the module is created off the main thread. Purchase, the update listener, finishing, sync, and the purchase and product types the plugin reads are unchanged, so purchases, recovery, revocation events, and the finish gate behave as before; both compatibility shims stay. A game rebuilding its iOS app resolves the new tag through SwiftPM on the next `cap sync ios`.
