---
npm/@mpgd/cli: patch (Fixed)
---

`mpgd target init capacitor` and `mpgd target shell doctor` no longer report false warnings for game-owned Capacitor shells.

- **Gateways in other files.** When the template's gateway file (`src/platform/buildGateways/capacitorAndroid.ts` or `capacitorIos.ts`) is missing, the play-billing, StoreKit, notifications and Play Integrity checks now read the game's own files under `src/` that call `createCapacitorPlatformGateway`. A gateway that registers the provider, or passes `cloudProjectNumber`, gets no warning. One that does not gets a warning naming the files read, and is never rewritten. "Missing" is reported only when no gateway is found.
- **Local notifications alone.** When notifications are not requested, a shell that keeps `@capacitor/local-notifications` without `@capacitor-firebase/messaging` is no longer told to remove it, since local reminders without push are the game's own setup. The leftover warning still lists both plugins while the messaging plugin remains.
- **Shell lockfile drift.** The doctor's shell install check now warns when the shell's own `pnpm-lock.yaml` no longer matches its `package.json`, for example after a version edited by hand. A rerun of the initializer fixes it (`fix: init`), since that rerun installs the shell on its own and rewrites the lockfile. A shell without a lockfile, or with one laid out in a form other than pnpm 9's `importers`, is not compared.
- **iOS package links.** The doctor's migration copy now leaves out the links `cap sync ios` makes in `ios/App/CapApp-SPM/symlinks`. They are generated and ignored by git, and before this every iOS step reported that it "could not be checked".
