---
npm/@mpgd/cli: patch (Fixed)
---

`mpgd target init capacitor` works again on an existing shell on the day of a kit release. The shell is installed on its own (`pnpm install --ignore-workspace`), which reads no `pnpm-workspace.yaml`, so a shell lockfile that named `@mpgd` versions published within pnpm's `minimumReleaseAge` window stopped with `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION` although the game's own install accepted the same versions. The initializer now passes the `@mpgd` entries of `minimumReleaseAgeExclude` from the `pnpm-workspace.yaml` that installs the game to the shell install. Entries for any other package are not passed on, so the shell keeps pnpm's default window for them.

A shell install that still fails ends with a note that names the release-age cause, how many entries were applied and from which file, and what to add. A `pnpm-workspace.yaml` that pnpm writes into the shell during that install, to record versions it took early, is removed and its entries are printed; a later standalone shell install does not read that file. One the shell already had, or a new one that holds anything else, is left in place.
