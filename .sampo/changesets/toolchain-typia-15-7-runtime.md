---
npm/@mpgd/analytics: patch (Changed)
npm/@mpgd/bridge: patch (Changed)
npm/@mpgd/catalog: patch (Changed)
npm/@mpgd/platform: patch (Changed)
npm/@mpgd/target-config: patch (Changed)
---

The runtime `typia` dependency moves from 15.5.0 to 15.7.0, and the shipped validators are rebuilt with typia 15.7.0 through ttsc 0.41.2. They make the same checks: apart from line breaks the built JavaScript is the same program, except that the notification test vectors in `@mpgd/platform` no longer repeat one record check. The notification JSON schemas drop the same duplicates.
