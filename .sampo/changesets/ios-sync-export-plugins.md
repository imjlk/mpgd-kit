---
npm/@mpgd/cli: patch (Fixed)
---

The iOS `sync` export of `mpgd target build ios --variant sync` now vendors every local Swift package that the staged `CapApp-SPM` manifest lists, rather than only `@capacitor/app` and `@mpgd/capacitor-game-services`. With the StoreKit, Firebase or other Capacitor plugins installed, the export used to point outside itself, which made `mpgd target smoke ios --variant sync` fail. The exported project now resolves its Swift packages without the stage or the game's `node_modules`, on Capacitor 8 and Capacitor 9, where every vendored plugin is rebased onto the vendored Capacitor source.
