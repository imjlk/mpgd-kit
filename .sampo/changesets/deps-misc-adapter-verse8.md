---
npm/@mpgd/adapter-verse8: patch (Changed)
---

The `@verse8/ads` dependency moves from 0.4.0 to 0.5.1. Its type declarations are unchanged. The SDK no longer applies a default 30-second request deadline, so the adapter keeps passing its own `timeoutMs` (`adsTimeoutMs`, 30000 ms by default) on every show call. The SDK also accepts a Capacitor app shell as its parent origin and reports `failed`/`cancelled` for host render results that arrive after a request has ended; the adapter treats those results as unknown, as before.
