---
npm/@mpgd/game-services: minor (Added)
npm/@mpgd/platform: minor (Added)
---

Purchase verification can now carry a Play Integrity token without game-written wiring. `@mpgd/game-services/purchase-integrity` binds a token to a verify request (`createPurchaseIntegrityRequestHash`, by default over the store, player, product, store transaction and idempotency key) and carries it in the `x-mpgd-purchase-integrity` header. `createGameServicesHttpBackendApi({ integrity: { provider } })` sends it for each store whose capabilities row carries `integrity`, waits at most `waitMs` (1.5 seconds) for the token, and never lets it fail a verification: a request with the header that fails with a `TypeError` (a refused CORS preflight) is sent once more without it. Without the option nothing changes.

On the server, `withCommerceStoreIntegrity` publishes the capability, `observePurchaseIntegrity` checks the token after a granted purchase (observe-only unless the verifier has `blockOn`), and `createPlayIntegrityVerifierSource` builds and caches a verifier from a service-account key secret, refusing a key of another Cloud project. `@mpgd/platform/commerce` adds the optional `integrity` field (`CommerceServiceIntegrityCapability`) to a `CommerceServiceStoreCapabilities` row; older clients ignore it. The guide is the "Purchases" section of `docs/PLAY_INTEGRITY.md`.
