---
npm/@mpgd/adapter-devvit: patch (Changed)
---

`@devvit/web` is now pinned to 0.15.9, the current stable Devvit SDK, so a game target that pins Devvit 0.15.9 resolves one SDK version and passes `mpgd kit devvit-check`. The SDK now pins `protobufjs` 7.6.6, which fixes two advisories about malformed protobuf input (GHSA-vr58-973w-rrxh, moderate, and GHSA-85hq-9rm8-3w8q, low).
