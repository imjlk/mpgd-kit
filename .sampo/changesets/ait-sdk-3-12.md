---
npm/@mpgd/adapter-ait: patch (Changed)
npm/@mpgd/cli: patch (Changed)
---

Align the tested Apps in Toss WebView SDK and CLI baseline on 3.12.1 in the adapter, generated AIT hosts and lite/Phaser starters. SDK 3.11.0 adds the foldable `Device` hinge APIs and moves the SDK's internal WebView bridge to 1.9.0, and SDK 3.12.0 adds `Transfer` and `Environment.openAppUpdateDialog`; the adapter uses none of them, and existing configs keep working. CLI 3.12.1 reads the deploy key from `AIT_API_KEY`, so the generated AIT wrapper's `ait:deploy` script now runs `ait deploy` without `--api-key`, keeping the key out of the process list; a token stored with `ait token add` still wins as before. Existing games upgrade their game and wrapper pins together; Kit upgrades do not silently replace an uploaded game bundle.
