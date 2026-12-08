---
npm/@mpgd/adapter-ait: patch (Changed)
npm/@mpgd/game-services: patch (Changed)
---

Move the anonymous authentication helpers to ait-kit 0.8.0: `@ait-kit/sdk` 0.8.0 behind the adapter's auth-code issuer and `@ait-kit/api-core` 0.8.0 behind the partner API client's code exchange. Each call still requests a fresh single-use code and exchanges it exactly once; the new ait-kit features (shared anonymous-key lookups, IAP purchaser checks) are not used.
