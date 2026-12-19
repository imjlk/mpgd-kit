---
npm/@mpgd/cli: minor (Added)
---

Two commands read a game-owned Capacitor shell against the installed CLI release, for a shell that an earlier release generated.

- **`mpgd target shell doctor`** reports and never writes. It lists what a rerun of `mpgd target init capacitor` would do, which of the initializer's native project edits the shell lacks, what a production build would report, and whether the shell's own install can carry the game's `minimumReleaseAgeExclude` list. Each finding says what resolves it: a rerun of the initializer, the migration, or the game's own edit. It exits with status 1 when a finding would fail a production build; `--json` prints the report as one document.
- **`mpgd target shell migrate`** prints the edits a newly generated project gets and this one lacks, as a unified diff, and writes nothing. `--apply` writes exactly that plan, all of it or none, after checking that no file changed since it was made. `--only <ids>` selects steps.
- The steps are the initializer's own (backup policy, store-facing manifest and `Info.plist` settings, R8 keep rules, the Crashlytics Gradle plugin, push wiring, the archive scheme, the analytics collection default), run on a copy of the shell in the order the initializer runs them. A `manual` step changes nothing and names what to do by hand; a `pending` step can carry a note for the part of its edit it could not make. A file kept as a symbolic link is read and never written through, and a directory kept as one is not read: the steps it leaves unchecked say so.
- `mpgd target init capacitor` still never rewrites an existing native project. When a generated Android project already has its own backup or data extraction rules, they are kept as before, and the initializer now warns when they do not exclude every data domain.

See `docs/NATIVE_SHELL_DOCTOR.md`.
