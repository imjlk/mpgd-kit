---
npm/@mpgd/cli: minor (Security)
---

`mpgd target shell doctor`, `mpgd target build android` and `mpgd target build ios` warn about a shell that ships a Capacitor release with a known security flaw, and name the release to move to. The first entry is [GHSA-7h4g-wwcm-g79w](https://github.com/ionic-team/capacitor/security/advisories/GHSA-7h4g-wwcm-g79w), fixed in 9.2.0 and 8.7.0. `pnpm audit` does not report it, because the advisory is published in Capacitor's own repository only.

The check reads the installed `@capacitor/android` or `@capacitor/ios`, and the exact version the shell's `package.json` lists, which pnpm installs before the build when it differs. It is a warning: production builds go on, and the doctor's exit status does not change.
