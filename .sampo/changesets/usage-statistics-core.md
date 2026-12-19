---
npm/@mpgd/platform: minor (Added)
---

`@mpgd/platform/usage-statistics` is an optional helper for games that turn host analytics on or off from the player's choice. `createUsageStatistics` keeps the choice (`granted`, `denied`, or none yet) on the device, applies it to every `PlatformAnalyticsSink` that has `setCollectionEnabled` at start and on each change, and keeps every build whose mode (`import.meta.env.MODE`) is not `production` off, with no logs sent. Such a sink receives logs only while collection is requested, and no sink that stops answering can hold up the helper for more than `usageStatisticsSinkTimeoutMs` (10 seconds). `createUsageStatisticsChoiceStore` keeps the choice in `localStorage` under the game's key; a choice it cannot read keeps collection off for the launch.

`getStatus()` reports the gate, the player's choice, what was requested of the sinks, and whether the host SDKs took it, from each sink's `collectionConfirmed`. Whether, when and how to ask, audience and regional rules, and the wording stay with the game, which passes their outcome as `eligible` and `defaultChoice`. Nothing changes for a game that does not use the helper. The guide is `docs/USAGE_STATISTICS.md`.
