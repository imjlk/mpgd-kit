---
npm/@mpgd/cli: minor (Changed)
---

New games start on Capacitor 9.1.1: the game template pins `@capacitor/core` 9.1.1 and `@capacitor/app` 9.0.2, so `mpgd target init capacitor` generates a Capacitor 9 shell. Capacitor 9 needs Xcode 27 and Android SDK platform 37. The generated deploy workflow runs iOS jobs on the `xcode-27` runner image and installs Android SDK platforms 36 and 37, so it builds both Capacitor 8 and 9 games. Existing games stay on their Capacitor version until they move; see `docs/CAPACITOR_9_MIGRATION.md`.
