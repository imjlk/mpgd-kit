import assert from 'node:assert/strict';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createNativeShellStage } from './native-build-stage';

const root = mkdtempSync(path.join(tmpdir(), 'mpgd-native-stage-test-'));
const shell = path.join(root, 'apps/mobile-capacitor');
const web = path.join(shell, 'www');
const packageRoot = path.join(root, 'node_modules/.pnpm/example');

try {
  mkdirSync(web, { recursive: true });
  mkdirSync(path.join(shell, 'android/app'), { recursive: true });
  mkdirSync(path.join(shell, 'android/build'), { recursive: true });
  mkdirSync(path.join(shell, 'node_modules/@example'), { recursive: true });
  mkdirSync(packageRoot, { recursive: true });
  writeFileSync(path.join(web, 'index.html'), 'source-game');
  writeFileSync(path.join(shell, 'android/app/build.gradle'), 'source-native');
  writeFileSync(path.join(shell, 'android/build/stale.bin'), 'stale-output');
  writeFileSync(path.join(packageRoot, 'package.json'), '{}');
  symlinkSync(
    '../../../../node_modules/.pnpm/example',
    path.join(shell, 'node_modules/@example/example'),
    'dir',
  );

  // A linked Capacitor plugin with a Swift package gets private files in the
  // stage, so the stage's cap sync cannot rewrite the source's manifest.
  const pluginRoot = path.join(root, 'node_modules/.pnpm/plugin');
  mkdirSync(pluginRoot, { recursive: true });
  writeFileSync(path.join(pluginRoot, 'package.json'), '{"capacitor":{"ios":{"src":"ios"}}}');
  writeFileSync(path.join(pluginRoot, 'Package.swift'), 'source-manifest');
  symlinkSync(
    '../../../../node_modules/.pnpm/plugin',
    path.join(shell, 'node_modules/@example/plugin'),
    'dir',
  );

  const first = createNativeShellStage({ shellApp: shell, webDir: web });
  const second = createNativeShellStage({ shellApp: shell, webDir: web });
  try {
    assert.notEqual(first.shellApp, second.shellApp);
    assert.equal(readFileSync(path.join(first.webDir, 'index.html'), 'utf8'), 'source-game');
    assert.equal(existsSync(path.join(first.shellApp, 'android/build/stale.bin')), false);
    assert.equal(
      existsSync(path.join(first.shellApp, 'node_modules/@example/example/package.json')),
      true,
    );
    const stagedPlugin = path.join(first.shellApp, 'node_modules/@example/plugin');
    assert.equal(lstatSync(stagedPlugin).isSymbolicLink(), false);
    writeFileSync(path.join(stagedPlugin, 'Package.swift'), 'staged-manifest');
    assert.equal(readFileSync(path.join(pluginRoot, 'Package.swift'), 'utf8'), 'source-manifest');
    assert.equal(
      lstatSync(path.join(first.shellApp, 'node_modules/@example/example')).isSymbolicLink(),
      true,
      'a package that is not a Capacitor Swift plugin stays linked',
    );
    writeFileSync(path.join(first.webDir, 'index.html'), 'android-target');
    writeFileSync(path.join(second.webDir, 'index.html'), 'ios-target');
    assert.equal(readFileSync(path.join(web, 'index.html'), 'utf8'), 'source-game');
    assert.equal(readFileSync(path.join(first.webDir, 'index.html'), 'utf8'), 'android-target');
    assert.equal(readFileSync(path.join(second.webDir, 'index.html'), 'utf8'), 'ios-target');
  } finally {
    first.dispose();
    second.dispose();
  }
  assert.equal(existsSync(first.shellApp), false);
  assert.equal(existsSync(second.shellApp), false);
  const missingWeb = path.join(shell, 'future-web');
  const missingStage = createNativeShellStage({ shellApp: shell, webDir: missingWeb });
  try {
    assert.equal(existsSync(missingStage.webDir), false);
  } finally {
    missingStage.dispose();
  }
  assert.throws(
    () =>
      createNativeShellStage({
        shellApp: shell,
        webDir: root,
      }),
    /inside/u,
  );
  // Capacitor 9's SPM link to the app's @capacitor/ios is left to the stage's
  // own cap sync; a link elsewhere under ios/ is still refused.
  mkdirSync(path.join(shell, 'ios/App/CapApp-SPM/symlinks'), { recursive: true });
  writeFileSync(path.join(shell, 'ios/App/CapApp-SPM/Package.swift'), 'spm');
  symlinkSync(
    '../../../../node_modules/@example/example',
    path.join(shell, 'ios/App/CapApp-SPM/symlinks/capacitor-ios'),
    'dir',
  );
  const spmStage = createNativeShellStage({ shellApp: shell, webDir: web });
  try {
    assert.equal(
      existsSync(path.join(spmStage.shellApp, 'ios/App/CapApp-SPM/Package.swift')),
      true,
    );
    assert.equal(
      existsSync(path.join(spmStage.shellApp, 'ios/App/CapApp-SPM/symlinks/capacitor-ios')),
      false,
    );
  } finally {
    spmStage.dispose();
  }
  symlinkSync(
    '../../../node_modules/@example/example',
    path.join(shell, 'ios/App/CapApp-SPM/capacitor-ios'),
    'dir',
  );
  assert.throws(
    () => createNativeShellStage({ shellApp: shell, webDir: web }),
    /symlink is unsupported in mutable project inputs: ios\/App\/CapApp-SPM\/capacitor-ios/u,
  );
  rmSync(path.join(shell, 'ios/App/CapApp-SPM/capacitor-ios'));
  mkdirSync(path.join(shell, 'android/app/src/main'), { recursive: true });
  symlinkSync(path.join(shell, 'android/app'), path.join(shell, 'android/app/src/main/res'), 'dir');
  assert.throws(
    () => createNativeShellStage({ shellApp: shell, webDir: web }),
    /symlink is unsupported/u,
  );
  // A shell whose node_modules is itself a link keeps the shared directory
  // untouched while the stage privatizes its plugins.
  const linkedShell = path.join(root, 'apps/linked-shell');
  const sharedModules = path.join(root, 'shared-modules');
  mkdirSync(path.join(linkedShell, 'www'), { recursive: true });
  mkdirSync(path.join(sharedModules, '@example'), { recursive: true });
  symlinkSync(pluginRoot, path.join(sharedModules, '@example/plugin'), 'dir');
  symlinkSync(sharedModules, path.join(linkedShell, 'node_modules'), 'dir');
  const linkedStage = createNativeShellStage({
    shellApp: linkedShell,
    webDir: path.join(linkedShell, 'www'),
  });
  try {
    const stagedPlugin = path.join(linkedStage.shellApp, 'node_modules/@example/plugin');
    assert.equal(lstatSync(stagedPlugin).isSymbolicLink(), false);
    writeFileSync(path.join(stagedPlugin, 'Package.swift'), 'staged-manifest');
    assert.equal(lstatSync(path.join(sharedModules, '@example/plugin')).isSymbolicLink(), true);
    assert.equal(readFileSync(path.join(pluginRoot, 'Package.swift'), 'utf8'), 'source-manifest');
  } finally {
    linkedStage.dispose();
  }
  assert.equal(existsSync(path.join(sharedModules, '@example/plugin')), true);
  console.info('Native shell staging isolation passed.');
} finally {
  rmSync(root, { recursive: true, force: true });
}
