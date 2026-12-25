---
npm/@mpgd/cli: patch (Changed)
---

The Phaser game template now pins `phaser` 4.3.0 (from 4.2.1). In WebGL, shapes and `Graphics` are drawn with signed distance fields, so circles, rounded rectangles and stroke joins look smoother and slightly different. A camera's follow `lerp` no longer depends on the frame rate, the Loader waits before it retries a file and tries up to five times, and Matter bodies with `restitution` bounce for longer. Phaser's type declarations now pass without `skipLibCheck`. The engine is larger: its minified build grows from 1.38 MB to 1.56 MB, about 56 KB more after gzip. Existing games keep their own pin: read the breaking changes in Phaser's 4.3.0 release notes before moving it.
