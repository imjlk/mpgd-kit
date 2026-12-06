// The pure-package lint entry. It is a file of its own because a lint config
// file holds one entry, and a `files`-scoped entry has to come after the
// source entry it extends. lint.source.config.ts defines it.
import { purePackageLint } from './lint.source.config.ts';

export default purePackageLint;
