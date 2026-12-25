---
npm/@mpgd/game-services: patch (Changed)
---

The optional `@apple/app-store-server-library` peer now also accepts 4.x, and 4.0.0 is the version the App Store verifiers are tested with. It uses the built-in `fetch` instead of `node-fetch`, and removes expired entries from its key cache. It also refuses a certificate-status response from Apple that has expired or is dated ahead of the server's clock; 3.1 could not read those times and accepted both. 3.1 still works.

`createAppleSignedTransactionVerifier` and `createAppleServerNotificationVerifier` no longer reject a validly signed purchase or notification because Apple's certificate status could not be confirmed. The library reports a status response that has expired, says "try later" or cannot be read like a forged signature, and a rejected purchase is never verified again. The verifiers now repeat the check without the online status. When only that status is missing, they throw `AppStoreDependencyUnavailableError`: the purchase stays pending, and the notification is answered 503 instead of 400. A revoked certificate ends the same way and grants nothing. Keep the server's clock in sync.
