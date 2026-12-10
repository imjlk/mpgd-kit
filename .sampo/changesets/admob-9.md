---
npm/@mpgd/adapter-capacitor: minor (Changed)
npm/@mpgd/cli: minor (Changed)
---

The AdMob rewarded provider now accepts `@capacitor-community/admob` 9.0.0, the release for Capacitor 9, next to the 8.x line. `mpgd target init capacitor` no longer refuses a Capacitor 9 game that uses AdMob. Instead it requires AdMob on the same major as Capacitor, in the game and in an existing shell, and names the version to pin when they differ. AdMob 9 moves Android to the Google Mobile Ads Next-Gen SDK; the adapter README and `docs/CAPACITOR_9_MIGRATION.md` describe the native changes.
