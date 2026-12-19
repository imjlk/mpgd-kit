import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { isNativeOnlyChange } from './native-scope.mjs';

test('native source, package metadata, and its Sampo changeset stay native-only', () => {
  assert.equal(isNativeOnlyChange([
    'adapters/capacitor/src/index.ts',
    'native-plugins/capacitor-game-services/ios/Plugin.swift',
    'native-plugins/capacitor-play-billing/android/build.gradle',
    'native-plugins/capacitor-play-integrity/android/build.gradle',
    'native-plugins/capacitor-storekit/ios/Sources/CapacitorStoreKit/CapacitorStoreKitPlugin.swift',
    'apps/mobile-capacitor/android/build.gradle',
    'adapters/capacitor/package.json',
    '.sampo/changesets/native-fix.md',
  ]), true);
});

test('a changeset or empty diff alone never qualifies', () => {
  assert.equal(isNativeOnlyChange([]), false);
  assert.equal(isNativeOnlyChange(['.sampo/changesets/native-fix.md']), false);
});

test('shared contracts, lockfiles, workflow, other adapters, and docs require broader CI', () => {
  for (const file of [
    'packages/platform/src/index.ts',
    'packages/bridge/src/index.ts',
    'packages/game-services/src/runtime.ts',
    'packages/release-manifest/src/index.ts',
    'tools/target/native-build-stage.ts',
    'pnpm-lock.yaml',
    'package.json',
    '.github/workflows/ci.yml',
    'adapters/ait/src/index.ts',
    'native-plugins/other/index.ts',
    'docs/guides/native.md',
  ]) {
    assert.equal(isNativeOnlyChange(['adapters/capacitor/src/index.ts', file]), false, file);
  }
});

test('lookalike paths cannot qualify', () => {
  assert.equal(isNativeOnlyChange(['adapters/capacitor-extra/src/index.ts']), false);
  assert.equal(isNativeOnlyChange(['apps/mobile-capacitor-extra/src/index.ts']), false);
  assert.equal(isNativeOnlyChange(['native-plugins/capacitor-game-services-extra/src/index.ts']), false);
  assert.equal(isNativeOnlyChange(['native-plugins/capacitor-play-billing-extra/src/index.ts']), false);
  assert.equal(isNativeOnlyChange(['native-plugins/capacitor-play-integrity-extra/src/index.ts']), false);
  assert.equal(isNativeOnlyChange(['native-plugins/capacitor-storekit-extra/src/index.ts']), false);
});

test('CI wires native classification to both platform jobs and the required gate', () => {
  const workflow = readFileSync(fileURLToPath(new URL('../../.github/workflows/ci.yml', import.meta.url)), 'utf8');
  assert.match(workflow, /run_native: \$\{\{ steps\.release-pr-meta\.outputs\.run_native \}\}/);
  assert.match(workflow, /node tools\/ci\/native-scope\.mjs "\$\{changed_files\[@\]\}"/);
  assert.match(workflow, /EVENT_NAME\}" == "pull_request" && "\$\{metadata_only\}" == "false"/);
  for (const name of ['build-android', 'build-ios']) {
    const job = workflow.split(new RegExp(`\\r?\\n  ${name}:\\r?\\n`))[1]?.split(/\r?\n  [a-z0-9][a-z0-9_-]*:\r?\n/)[0];
    assert.match(job ?? '', /needs\.prepare\.outputs\.run_native == 'true'/);
  }
  assert.match(workflow, /RUN_NATIVE: \$\{\{ needs\.prepare\.outputs\.run_native \}\}/);
  const nativeStep = workflow.split(/\r?\n      - name: Verify native adapter contracts\r?\n/)[1]
    ?.split(/\r?\n(?:      - |  [a-z0-9][a-z0-9_-]*:\r?\n)/)[0];
  assert.match(nativeStep ?? '', /pnpm pack:packages:prepared/);
  assert.match(nativeStep ?? '', /pnpm smoke:native-packed-consumer/);
  assert.match(workflow, /- run: pnpm smoke:native-packed-consumer/);
  const iosJob = workflow.split(/\r?\n  build-ios:\r?\n/)[1]
    ?.split(/\r?\n  [a-z0-9][a-z0-9_-]*:\r?\n/)[0];
  assert.match(iosJob ?? '', /pnpm smoke:native-packed-swift/);
  assert.match(iosJob ?? '', /Compile opt-in StoreKit collector/);
  // The store plugins run on the OpenIAP native cores: their native policy
  // tests and packed-consumer builds are part of each platform job.
  assert.match(iosJob ?? '', /MPGD_STOREKIT_BRIDGE_TESTS: '1'\r?\n\s+run: swift test/);
  assert.match(iosJob ?? '', /pnpm smoke:native-packed-store-plugins ios/);
  const androidJob = workflow.split(/\r?\n  build-android:\r?\n/)[1]
    ?.split(/\r?\n  [a-z0-9][a-z0-9_-]*:\r?\n/)[0];
  assert.match(
    androidJob ?? '',
    /:mpgd-capacitor-play-billing:testDebugUnitTest :mpgd-capacitor-play-billing:assembleRelease/,
  );
  assert.match(androidJob ?? '', /pnpm smoke:native-packed-store-plugins android/);
  assert.match(
    androidJob ?? '',
    /:mpgd-capacitor-play-integrity:testDebugUnitTest :mpgd-capacitor-play-integrity:assembleRelease/,
  );
  assert.match(workflow, /run: node tools\/ci\/verify-coverage\.mjs/);
});
