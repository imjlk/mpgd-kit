---
npm/@mpgd/cli: patch (Fixed)
---

The CLI reads the game-owned native files by structure instead of matching patterns over their text, and says "could not be read" where it used to guess.

- **Android manifest.** Firebase's collection default (`firebase_analytics_collection_enabled`) is read from the `<meta-data>` that `<application>` itself holds. An entry of the same name on an activity or a service, or outside `<application>`, no longer passes the check, and no longer stops `mpgd target init capacitor --providers analytics` from adding the application's own entry. The entry is placed at the application's end tag, found by structure.
- **Info.plist and entitlements.** A key is read from the root dictionary only. The same key inside a nested dictionary or an array, whichever comes first in the file, is not read and is not replaced when the CLI sets the root key. A new entry goes to the end of the root dictionary even when a comment follows it.
- **`pnpm-workspace.yaml`.** A `minimumReleaseAgeExclude` flow list is read item by item: it ends at its own bracket, not at one in a trailing comment, a comma inside a quoted item stays in that item, and a list written over several lines is read. Before, `['@mpgd/platform'] # reviewed [kit only]` carried nothing to the shell install, and `['left-pad, @mpgd/*, right-pad']` carried a wildcard exclusion the workspace never declared.
- **Unknown instead of a guess.** A manifest or property list that cannot be followed, and a release manifest that may override the main one, are reported as unreadable by `mpgd target init capacitor` and by the production build preflight, in place of "collects by default". An unreadable property list is not edited. A release-age list in a form the reader does not follow carries nothing, and the hint of a failed shell install says so.
