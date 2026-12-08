---
npm/@mpgd/cli: patch (Changed)
---

Refresh the CLI's runtime dependencies within their current major or 0.x line: `gunshi` and its completion, i18n, and resources plugins 0.35.1 → 0.37.3, `@aws-sdk/client-s3` 3.1147.0 → 3.1185.0 with `@smithy/node-http-handler` 4.12.1 → 4.14.2, `@googleapis/androidpublisher` 42.0.0 → 42.4.0, `postcss` 8.5.28 → 8.5.34, `acorn` 8.17.0 → 8.19.0, `esbuild` ^0.28.2, `sharp` 0.35.6, `semver` ^7.8.6, `entities` ^8.1.0, and `undici` ^7.30.5. Command help output is unchanged. An unknown subcommand of a command group, such as `mpgd kit nope`, used to run the group's own handler, print its usage guidance, and exit 0; it now prints `Command not found: <name>` and exits 1. An unknown top-level command still exits 1 and now prints the same message first. The generated fish, zsh, and PowerShell completion scripts pick up upstream fixes for empty trailing arguments and multi-segment paths.
