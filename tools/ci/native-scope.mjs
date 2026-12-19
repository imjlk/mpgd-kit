// @ts-check
// Runs before dependency installation in CI; keep this entry dependency-free.
import { fileURLToPath } from 'node:url';

const nativeRoots = [
  'adapters/capacitor/',
  'native-plugins/capacitor-game-services/',
  'native-plugins/capacitor-play-billing/',
  'native-plugins/capacitor-play-integrity/',
  'native-plugins/capacitor-storekit/',
  'apps/mobile-capacitor/',
];

/** @param {readonly string[]} files */
export function isNativeOnlyChange(files) {
  let hasNativeChange = false;
  for (const file of files) {
    if (nativeRoots.some((root) => file.startsWith(root))) {
      hasNativeChange = true;
      continue;
    }
    if (/^\.sampo\/changesets\/[^/]+\.md$/.test(file)) {
      continue;
    }
    return false;
  }
  return hasNativeChange;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.stdout.write(isNativeOnlyChange(process.argv.slice(2)) ? 'true\n' : 'false\n');
}
