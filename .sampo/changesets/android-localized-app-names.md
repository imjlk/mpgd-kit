---
npm/@mpgd/cli: minor (Added)
---

An Android game can show another launcher name in some languages. Declare each name in `mpgd.targets.json` as `metadata.localizedDisplayNames` of the android target, keyed by locale (`{ "ja": "...", "pt-BR": "..." }`), and put the same text in the matching `res/values-<locale>` folder. Until now a production Android build refused every label that differed by language. It still refuses a language name that is not declared, one that differs from its declaration, and a declared one that the project does not contain; adding a native shell checks the same. A game that declares nothing builds as before. iOS has no names by language yet, and a production iOS build rejects the setting on the ios target.
