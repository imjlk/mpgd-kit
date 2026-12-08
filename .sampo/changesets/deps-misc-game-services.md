---
npm/@mpgd/game-services: patch (Changed)
---

The `@noble/secp256k1` dependency moves from 3.1.0 to 3.2.0. The release binds the recovery id to the message and signature when verifying recovered-format signatures and runs the generic point multiplication over the full 256-bit ladder. The server-side verification here passes compact signatures, so its results are unchanged.
