---
npm/@mpgd/cli: patch (Security)
---

The CLI no longer installs `parse5`, `postcss` and `postcss-value-parser`. No published CLI file imports them; they serve a Devvit check that runs only in the kit repository. Games that install the CLI therefore no longer receive `parse5` 7.3.0, which has a high-severity denial-of-service advisory (GHSA-wp8c-jm64-5g84).
