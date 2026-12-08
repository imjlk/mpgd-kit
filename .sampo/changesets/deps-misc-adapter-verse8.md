---
npm/@mpgd/adapter-verse8: patch (Changed)
---

The `@verse8/ads` dependency moves from 0.4.0 to 0.5.1. Its type declarations are unchanged. The SDK no longer applies a default 30-second request deadline, so the adapter keeps passing its own `timeoutMs` (`adsTimeoutMs`, 30000 ms by default) on every show call. The SDK also accepts a Capacitor app shell as its parent origin, and its H5 listener now answers a render request for an already-ended show request with `{outcome: 'failed', reason: 'cancelled'}` to the parent host so the host can clear its tracking. That answer goes to the host, not to the adapter's show call, so the adapter's results are unchanged.
