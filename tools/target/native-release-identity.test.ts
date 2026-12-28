import assert from 'node:assert/strict';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';

import {
  assertNativeReleaseIdentity,
  resolveNativeVersionSource,
  runNativeSyncWithIdentityCheck,
  stampAndroidGradleVersions,
  stampIosProjectVersions,
  stampNativeReleaseVersions,
} from './native-release-identity';
import { hasGradleTaskAction } from '../../packages/cli/src/native-shell-identity.js';

const shellRoot = mkdtempSync(join(os.tmpdir(), 'mpgd-native-release-'));

try {
  writeShellFiles(shellRoot);

  assert.doesNotThrow(() =>
    assertNativeReleaseIdentity({
      environment: {
        APP_VERSION: '1.4.0',
        MPGD_TARGET_VERSION_CODE: '42',
        MPGD_TARGET_VERSION_NAME: '1.4.0',
      },
      metadata: { packageId: 'dev.example.game' },
      platform: 'android',
      required: false,
      shellApp: shellRoot,
    }),
  );
  const groovy = join(shellRoot, 'android/app/build.gradle');
  const kotlin = `${groovy}.kts`;
  renameSync(groovy, kotlin);
  writeFileSync(kotlin, [
    'defaultConfig {',
    '  applicationId = "dev.example.game"',
    '  versionCode = 42',
    '  versionName = "1.4.0"',
    '}',
  ].join('\n'));
  assert.doesNotThrow(() =>
    assertNativeReleaseIdentity({
      environment: {
        APP_VERSION: '1.4.0',
        MPGD_TARGET_VERSION_CODE: '42',
        MPGD_TARGET_VERSION_NAME: '1.4.0',
      },
      metadata: { packageId: 'dev.example.game' },
      platform: 'android',
      required: false,
      shellApp: shellRoot,
    }),
  );
  writeFileSync(kotlin, [
    'defaultConfig { applicationId = "dev.example.game"; versionCode = 42;',
    '  versionName = "1.4.0" }',
    'buildTypes { getByName("release").applicationIdSuffix = ".store" }',
  ].join('\n'));
  assert.throws(
    () =>
      assertNativeReleaseIdentity({
        environment: {
          APP_VERSION: '1.4.0',
          MPGD_TARGET_VERSION_CODE: '42',
          MPGD_TARGET_VERSION_NAME: '1.4.0',
        },
        metadata: { packageId: 'dev.example.game' },
        platform: 'android',
        required: false,
        shellApp: shellRoot,
      }),
    /does not support applicationIdSuffix/u,
  );
  writeFileSync(kotlin, [
    'defaultConfig { applicationId = "dev.example.game"; versionCode = 42;',
    '  versionName = "1.4.0" }',
    'buildTypes { val release by getting { applicationIdSuffix = ".store" } }',
  ].join('\n'));
  assert.throws(
    () =>
      assertNativeReleaseIdentity({
        environment: {
          APP_VERSION: '1.4.0',
          MPGD_TARGET_VERSION_CODE: '42',
          MPGD_TARGET_VERSION_NAME: '1.4.0',
        },
        metadata: { packageId: 'dev.example.game' },
        platform: 'android',
        required: false,
        shellApp: shellRoot,
      }),
    /does not support applicationIdSuffix/u,
  );
  renameSync(kotlin, groovy);
  writeShellFiles(shellRoot);
  const appliedIdentity = join(shellRoot, 'android/app/identity.gradle');
  writeFileSync(appliedIdentity, 'applicationId "dev.other.game"');
  writeFileSync(groovy, `${readFileSync(groovy, 'utf8')}\napply from: 'identity.gradle'\n`);
  const appliedIdentityInput = {
    environment: {
      APP_VERSION: '1.4.0',
      MPGD_TARGET_VERSION_CODE: '42',
      MPGD_TARGET_VERSION_NAME: '1.4.0',
    },
    metadata: { packageId: 'dev.example.game' },
    platform: 'android' as const,
    required: false,
    shellApp: shellRoot,
  };
  assert.throws(
    () => assertNativeReleaseIdentity(appliedIdentityInput),
    /identity override in applied Gradle script/u,
  );
  for (const mutation of [
    'applicationId rootProject.ext.gameAppId',
    'applicationId(project.findProperty("id"))',
    'setApplicationId("dev.other.game")',
    "android.defaultConfig['versionName'] = '9.9.9'",
    'versionCode(computeCode())',
    "android.defaultConfig.setProperty('versionCode', 99)",
    "def key = 'versionName'; android.defaultConfig.setProperty(key, '9.9.9')",
  ]) {
    writeFileSync(appliedIdentity, mutation);
    assert.throws(
      () => assertNativeReleaseIdentity(appliedIdentityInput),
      /identity override in applied Gradle script/u,
    );
  }
  writeFileSync(appliedIdentity, 'versionCode 99');
  assert.throws(
    () => assertNativeReleaseIdentity(appliedIdentityInput),
    /identity override in applied Gradle script/u,
  );
  const readOnlyGradle = 'println(android.defaultConfig.versionName)\nprintln("versionName")';
  writeFileSync(appliedIdentity, readOnlyGradle);
  assert.doesNotThrow(() => assertNativeReleaseIdentity(appliedIdentityInput));
  writeFileSync(appliedIdentity, 'println("apply from: \'legacy.gradle\'")');
  assert.doesNotThrow(() => assertNativeReleaseIdentity(appliedIdentityInput));
  writeFileSync(appliedIdentity, 'android { productFlavors { demo {} } }');
  assert.throws(() => assertNativeReleaseIdentity(appliedIdentityInput), /product flavors/u);
  rmSync(appliedIdentity);
  writeShellFiles(shellRoot);
  for (const target of ['rootProject.buildDir', 'rootProject.layout.buildDirectory']) {
    assert.equal(
      hasGradleTaskAction(`task clean(type: Delete) {\n    delete ${target}\n}\n`),
      false,
    );
  }
  assert.equal(
    hasGradleTaskAction(
      'task clean(type: Delete) {\n  delete rootProject.layout.buildDirectory\n  doLast {}\n}',
    ),
    true,
  );
  // A game-owned unsigned-release guard must decide at configuration time.
  const configurationTimeGuard = [
    'def releaseTaskRequested = gradle.startParameter.taskNames.any { name ->',
    "    name.toLowerCase(java.util.Locale.ROOT).contains('release')",
    '}',
    'if (releaseTaskRequested && !uploadSigningConfigured) {',
    "    throw new GradleException('Release AAB signing is required.')",
    '}',
  ].join('\n');
  assert.equal(hasGradleTaskAction(configurationTimeGuard), false);
  assert.equal(hasGradleTaskAction('gradle.taskGraph.whenReady { graph -> println(graph) }'), true);
  // A clean Capacitor 8 checkout: the committed app/capacitor.build.gradle applies a
  // script that only `cap sync` generates, in a git-ignored directory.
  const capacitorBuild = join(shellRoot, 'android/app/capacitor.build.gradle');
  const cordovaPlugins = join(shellRoot, 'android/capacitor-cordova-android-plugins');
  const cordovaVariables = join(cordovaPlugins, 'cordova.variables.gradle');
  const applyCordovaVariables =
    'apply from: "../capacitor-cordova-android-plugins/cordova.variables.gradle"';
  const writeCapacitorBuild = (applied: string): void =>
    writeFileSync(capacitorBuild, [
      '// DO NOT EDIT THIS FILE! IT IS GENERATED EACH TIME "capacitor update" IS RUN',
      'android {',
      '  compileOptions {',
      '      sourceCompatibility JavaVersion.VERSION_21',
      '      targetCompatibility JavaVersion.VERSION_21',
      '  }',
      '}',
      applied,
      'dependencies {',
      "    implementation project(':capacitor-app')",
      '}',
      "if (hasProperty('postBuildExtras')) {",
      '  postBuildExtras()',
      '}',
      '',
    ].join('\n'));
  const syncCordovaVariables = (): void => {
    mkdirSync(cordovaPlugins, { recursive: true });
    writeFileSync(cordovaVariables, [
      'ext {',
      "  cdvMinSdkVersion = project.hasProperty('minSdkVersion') ? rootProject.ext.minSdkVersion : 24",
      '  cdvPluginPostBuildExtras = []',
      '  cordovaConfig = [:]',
      '}',
      '',
    ].join('\n'));
  };
  const beforeSyncInput = { ...appliedIdentityInput, beforeSync: true };
  writeFileSync(groovy, `${readFileSync(groovy, 'utf8')}\napply from: 'capacitor.build.gradle'\n`);
  writeCapacitorBuild(applyCordovaVariables);
  assert.doesNotThrow(() => assertNativeReleaseIdentity(beforeSyncInput));
  assert.throws(
    () => assertNativeReleaseIdentity(appliedIdentityInput),
    /Missing applied Android Gradle script: .*cordova\.variables\.gradle/u,
  );
  // After sync the staged shell must hold the generated script.
  assert.throws(
    () => runNativeSyncWithIdentityCheck(beforeSyncInput, () => {}),
    /Missing applied Android Gradle script: .*cordova\.variables\.gradle/u,
  );
  assert.doesNotThrow(() => runNativeSyncWithIdentityCheck(beforeSyncInput, syncCordovaVariables));
  // A generated script that is present is still inspected before sync.
  writeFileSync(cordovaVariables, 'versionCode 99');
  assert.throws(
    () => assertNativeReleaseIdentity(beforeSyncInput),
    /identity override in applied Gradle script/u,
  );
  rmSync(cordovaPlugins, { recursive: true });
  // A dangling link is not an unsynced path, even when the link is the directory.
  symlinkSync(join(shellRoot, 'android/not-there'), cordovaPlugins, 'dir');
  assert.throws(
    () => assertNativeReleaseIdentity(beforeSyncInput),
    /Missing applied Android Gradle script: .*cordova\.variables\.gradle/u,
  );
  rmSync(cordovaPlugins);
  // Only the sync-generated directory may be missing before sync.
  for (const applied of [
    'apply from: "missing.gradle"',
    'apply from: "../capacitor-cordova-android-plugins/../missing.gradle"',
  ]) {
    writeCapacitorBuild(applied);
    assert.throws(
      () => assertNativeReleaseIdentity(beforeSyncInput),
      /Missing applied Android Gradle script: .*missing\.gradle/u,
    );
  }
  rmSync(capacitorBuild);
  writeShellFiles(shellRoot);
  const productionInput = {
    ...appliedIdentityInput,
    metadata: { packageId: 'dev.example.game', displayName: 'Puzzle Game' },
    required: true,
  };
  assert.doesNotThrow(() => assertNativeReleaseIdentity(productionInput));
  const appNameFile = join(shellRoot, 'android/app/src/main/res/values/strings.xml');
  let androidSynced = false;
  const mismatchedAppName = '<resources><string name="app_name">Other Game</string></resources>';
  const mutateNameOnSync = (): void => {
    androidSynced = true;
    writeFileSync(appNameFile, mismatchedAppName);
  };
  const recheckAfterSync = (): void => runNativeSyncWithIdentityCheck(
    productionInput,
    mutateNameOnSync,
  );
  assert.throws(recheckAfterSync, /application label differs/u);
  assert.equal(androidSynced, true);
  writeShellFiles(shellRoot);
  writeFileSync(appNameFile, '<resources><string name="app_name">Other Game</string></resources>');
  assert.throws(() => assertNativeReleaseIdentity(productionInput), /application label differs/u);
  writeShellFiles(shellRoot);
  const qualifiedValues = join(shellRoot, 'android/app/src/main/res/values-en/strings.xml');
  mkdirSync(join(shellRoot, 'android/app/src/main/res/values-en'), { recursive: true });
  writeFileSync(qualifiedValues, mismatchedAppName);
  assert.throws(() => assertNativeReleaseIdentity(productionInput), /configuration-qualified/u);
  const localizedInput = (localizedDisplayNames: Readonly<Record<string, string>>) => ({
    ...productionInput,
    metadata: { ...productionInput.metadata, localizedDisplayNames },
  });
  assert.doesNotThrow(() => assertNativeReleaseIdentity(localizedInput({ en: 'Other Game' })));
  assert.throws(
    () => assertNativeReleaseIdentity(localizedInput({ en: 'Third Game' })),
    /configuration-qualified.*app_name in values-en/u,
  );
  assert.throws(
    () => assertNativeReleaseIdentity(localizedInput({ ja: 'Other Game' })),
    /configuration-qualified/u,
  );
  assert.throws(
    () => assertNativeReleaseIdentity(localizedInput({ en: 'Other Game', ja: 'Other Game' })),
    /no app_name for ja/u,
  );
  const appGradle = join(shellRoot, 'android/app/build.gradle');
  const unfilteredGradle = readFileSync(appGradle, 'utf8');
  writeFileSync(appGradle, `${unfilteredGradle}\nandroid { resConfigs 'ko' }\n`);
  assert.throws(
    () => assertNativeReleaseIdentity(localizedInput({ en: 'Other Game' })),
    /filters the packaged languages/u,
  );
  writeFileSync(appGradle, unfilteredGradle);
  rmSync(qualifiedValues);
  writeShellFiles(shellRoot);
  const launcherManifest = join(shellRoot, 'android/app/src/main/AndroidManifest.xml');
  const validLauncherManifest = readFileSync(launcherManifest, 'utf8');
  writeFileSync(
    launcherManifest,
    validLauncherManifest.replace('android:exported="true"', 'android:exported="false"'),
  );
  assert.throws(() => assertNativeReleaseIdentity(productionInput), /android:exported/u);
  writeShellFiles(shellRoot);
  const launcherSource = join(
    shellRoot,
    'android/app/src/main/java/dev/example/game/MainActivity.java',
  );
  writeFileSync(launcherSource, 'package dev.example.game; public class MainActivity {}');
  assert.throws(() => assertNativeReleaseIdentity(productionInput), /not an Android Activity/u);
  writeShellFiles(shellRoot);
  const missingApplicationManifest = validLauncherManifest.replace(
    '<application android:label=',
    '<application android:name=".MissingApplication" android:label=',
  );
  writeFileSync(launcherManifest, missingApplicationManifest);
  assert.throws(() => assertNativeReleaseIdentity(productionInput), /Application class.*missing/u);
  writeShellFiles(shellRoot);
  const releaseManifest = join(shellRoot, 'android/app/src/release/AndroidManifest.xml');
  mkdirSync(join(shellRoot, 'android/app/src/release'), { recursive: true });
  writeFileSync(releaseManifest, [
    '<manifest xmlns:android="http://schemas.android.com/apk/res/android">',
    '<application android:label="Other Game"/></manifest>',
  ].join(''));
  assert.throws(
    () => assertNativeReleaseIdentity(productionInput),
    /Release application label differs/u,
  );
  writeFileSync(releaseManifest, [
    '<manifest xmlns:android="http://schemas.android.com/apk/res/android">',
    '<application android:name=".MissingApplication"/></manifest>',
  ].join(''));
  assert.throws(() => assertNativeReleaseIdentity(productionInput), /Application class.*missing/u);
  writeFileSync(launcherManifest, [
    '<manifest xmlns:android="http://schemas.android.com/apk/res/android"',
    ' package="dev.example.game"><application android:label="@string/app_name">',
    '<activity android:name=".MainActivity"/>',
    '<activity-alias android:name=".Alias" android:targetActivity=".MainActivity"',
    ' android:exported="true"><intent-filter>',
    '<action android:name="android.intent.action.MAIN"/>',
    '<category android:name="android.intent.category.LAUNCHER"/>',
    '</intent-filter></activity-alias></application></manifest>',
  ].join(''));
  writeFileSync(releaseManifest, [
    '<manifest xmlns:android="http://schemas.android.com/apk/res/android">',
    '<application><activity-alias android:name=".Alias"',
    ' android:targetActivity=".MissingActivity"/></application></manifest>',
  ].join(''));
  assert.throws(() => assertNativeReleaseIdentity(productionInput), /alias target override/u);
  rmSync(releaseManifest);
  writeShellFiles(shellRoot);
  const flavoredGradle = `${readFileSync(groovy, 'utf8')}\nproductFlavors { demo {} }\n`;
  writeFileSync(groovy, flavoredGradle);
  assert.throws(() => assertNativeReleaseIdentity(appliedIdentityInput), /product flavors/u);
  writeShellFiles(shellRoot);
  writeFileSync(groovy, [
    readFileSync(groovy, 'utf8'),
    "android.defaultConfig['versionName'] = '9.9.9'",
  ].join('\n'));
  assert.throws(
    () => assertNativeReleaseIdentity(appliedIdentityInput),
    /bracket identity writes/u,
  );
  writeShellFiles(shellRoot);
  writeFileSync(groovy, [
    readFileSync(groovy, 'utf8'),
    'buildTypes { release { resValue "string", "app_name", "Other Game" } }',
  ].join('\n'));
  assert.throws(() => assertNativeReleaseIdentity(appliedIdentityInput), /generated app_name/u);
  writeShellFiles(shellRoot);
  for (const suffixSetter of [
    'setApplicationIdSuffix(".store")',
    'setVersionNameSuffix("-store")',
  ]) {
    writeFileSync(groovy, [
      readFileSync(groovy, 'utf8'),
      `buildTypes { release { ${suffixSetter} } }`,
    ].join('\n'));
    assert.throws(() => assertNativeReleaseIdentity(appliedIdentityInput), /Suffix/u);
    writeShellFiles(shellRoot);
  }
  writeFileSync(groovy, [
    readFileSync(groovy, 'utf8'),
    'buildTypes["release"].applicationIdSuffix = ".store"',
  ].join('\n'));
  assert.throws(() => assertNativeReleaseIdentity(appliedIdentityInput), /applicationIdSuffix/u);
  writeShellFiles(shellRoot);
  writeFileSync(groovy, [
    readFileSync(groovy, 'utf8'),
    'buildTypes["release"].apply { applicationIdSuffix = ".store" }',
  ].join('\n'));
  assert.throws(() => assertNativeReleaseIdentity(appliedIdentityInput), /applicationIdSuffix/u);
  writeShellFiles(shellRoot);
  writeFileSync(groovy, [
    readFileSync(groovy, 'utf8'),
    'buildTypes.named("release").configure { applicationIdSuffix = ".store" }',
  ].join('\n'));
  assert.throws(
    () => assertNativeReleaseIdentity(appliedIdentityInput),
    /applicationIdSuffix/u,
    'configure release suffix must fail',
  );
  writeShellFiles(shellRoot);
  writeFileSync(groovy, [
    readFileSync(groovy, 'utf8'),
    'sourceSets.release.res.srcDirs = ["src/store/res"]',
  ].join('\n'));
  assert.throws(
    () => assertNativeReleaseIdentity(appliedIdentityInput),
    /custom resource sourceSets/u,
    'release resource sourceSets must fail',
  );
  writeShellFiles(shellRoot);
  writeFileSync(groovy, [
    readFileSync(groovy, 'utf8'),
    'sourceSets.main.manifest.srcFile("src/store/AndroidManifest.xml")',
  ].join('\n'));
  assert.throws(
    () => assertNativeReleaseIdentity(appliedIdentityInput),
    /custom manifest sourceSets/u,
  );
  writeShellFiles(shellRoot);
  writeFileSync(groovy, [
    readFileSync(groovy, 'utf8'),
    'preBuild.doLast { file("src/main/res/values/strings.xml").text = "Other Game" }',
  ].join('\n'));
  assert.throws(() => assertNativeReleaseIdentity(appliedIdentityInput), /task actions/u);
  writeShellFiles(shellRoot);
  writeFileSync(groovy, [
    readFileSync(groovy, 'utf8'),
    'tasks.matching { it.name == "preBuild" }.all {',
    '  file("src/main/res/values/strings.xml").text = "Other Game"',
    '}',
  ].join('\n'));
  assert.throws(() => assertNativeReleaseIdentity(appliedIdentityInput), /task actions/u);
  writeShellFiles(shellRoot);
  writeFileSync(groovy, [
    readFileSync(groovy, 'utf8'),
    'task mutateInputs { file("src/main/res/values/strings.xml").text = "Other Game" }',
  ].join('\n'));
  assert.throws(() => assertNativeReleaseIdentity(appliedIdentityInput), /task actions/u);
  writeShellFiles(shellRoot);
  const androidRootGradle = join(shellRoot, 'android/build.gradle');
  writeFileSync(androidRootGradle, 'task clean(type: Delete) { delete rootProject.buildDir }');
  assert.doesNotThrow(() => assertNativeReleaseIdentity(appliedIdentityInput));
  writeFileSync(androidRootGradle, [
    'task clean(type: Delete) {',
    '  delete rootProject.buildDir',
    '  file("app/src/main/res/values/strings.xml").text = "Other Game"',
    '}',
  ].join('\n'));
  assert.throws(() => assertNativeReleaseIdentity(appliedIdentityInput), /task actions/u);
  writeFileSync(androidRootGradle, 'apply(mapOf("from" to "missing.gradle"))');
  assert.throws(
    () => assertNativeReleaseIdentity(appliedIdentityInput),
    /applied Gradle script/u,
    'map-based Gradle apply must fail',
  );
  writeShellFiles(shellRoot);
  const nestedGradleRoot = join(shellRoot, 'android/gradle');
  mkdirSync(nestedGradleRoot, { recursive: true });
  const nestedScript = join(nestedGradleRoot, 'one.gradle');
  const harmlessNested = join(nestedGradleRoot, 'two.gradle');
  const executedNested = join(shellRoot, 'android/app/two.gradle');
  writeFileSync(nestedScript, "apply from: 'two.gradle'");
  writeFileSync(harmlessNested, 'println("safe")');
  writeFileSync(executedNested, 'applicationId "dev.other.game"');
  writeFileSync(groovy, `${readFileSync(groovy, 'utf8')}\napply from: '../gradle/one.gradle'`);
  assert.throws(
    () => assertNativeReleaseIdentity(appliedIdentityInput),
    /identity override in applied Gradle script/u,
  );
  rmSync(nestedScript);
  rmSync(harmlessNested);
  rmSync(executedNested);
  writeShellFiles(shellRoot);
  const androidSettingsGradle = join(shellRoot, 'android/settings.gradle');
  writeFileSync(androidSettingsGradle, [
    'include ":app"',
    'findProject(":app")?.projectDir = file("elsewhere")',
  ].join('\n'));
  assert.throws(
    () => assertNativeReleaseIdentity(appliedIdentityInput),
    /without remapping/u,
    'findProject remap must fail',
  );
  writeShellFiles(shellRoot);
  writeFileSync(groovy, `${readFileSync(groovy, 'utf8')}\nprintln("productFlavors")\n`);
  assert.doesNotThrow(() => assertNativeReleaseIdentity(appliedIdentityInput));
  writeShellFiles(shellRoot);
  writeFileSync(groovy, [
    readFileSync(groovy, 'utf8'),
    'buildTypes { release { println("applicationIdSuffix") } }',
    'println("setProperty(\'versionCode\', 99)")',
  ].join('\n'));
  assert.doesNotThrow(() => assertNativeReleaseIdentity(appliedIdentityInput));
  writeShellFiles(shellRoot);
  writeFileSync(
    groovy,
    readFileSync(groovy, 'utf8').replace(
      'applicationId "dev.example.game"',
      'applicationId "dev.example.game" + ".beta"',
    ),
  );
  assert.throws(() => assertNativeReleaseIdentity(appliedIdentityInput), /cannot read every/u);
  writeShellFiles(shellRoot);
  const originalGradle = readFileSync(groovy, 'utf8');
  const incrementedCode = originalGradle.replace('versionCode 42', 'versionCode 42 + 1');
  writeFileSync(groovy, incrementedCode);
  assert.throws(() => assertNativeReleaseIdentity(appliedIdentityInput), /cannot read every/u);
  writeShellFiles(shellRoot);
  const androidRootBuild = join(shellRoot, 'android/build.gradle');
  const rootCallback = 'project(":app") { afterEvaluate { android.defaultConfig.versionName = "9.0.0" } }';
  writeFileSync(androidRootBuild, rootCallback);
  assert.throws(
    () => assertNativeReleaseIdentity(appliedIdentityInput),
    /root Gradle app callbacks/u,
  );
  writeFileSync(androidRootBuild, 'println("afterEvaluate android")');
  assert.doesNotThrow(() => assertNativeReleaseIdentity(appliedIdentityInput));
  writeShellFiles(shellRoot);
  const androidSettings = join(shellRoot, 'android/settings.gradle');
  writeFileSync(androidSettings, [
    'include ":app"',
    'gradle.beforeProject { project ->',
    '  if (project.path == ":app") project.android.defaultConfig.versionName = "9.0.0"',
    '}',
  ].join('\n'));
  assert.throws(
    () => assertNativeReleaseIdentity(appliedIdentityInput),
    /settings Gradle project callbacks/u,
  );
  writeShellFiles(shellRoot);
  writeFileSync(androidSettings, 'include ":other"\n');
  assert.throws(() => assertNativeReleaseIdentity(appliedIdentityInput), /include :app/u);
  writeShellFiles(shellRoot);
  writeFileSync(androidSettings, [
    'include(":app")',
    'project(":app").projectDir = file("elsewhere")',
  ].join('\n'));
  assert.throws(() => assertNativeReleaseIdentity(appliedIdentityInput), /without remapping/u);
  writeShellFiles(shellRoot);
  writeFileSync(androidSettings, 'include ":app"\napply { from "settings-extra.gradle" }');
  assert.throws(() => assertNativeReleaseIdentity(appliedIdentityInput), /applied Gradle script/u);
  writeShellFiles(shellRoot);
  const appliedSettings = join(shellRoot, 'android/settings-extra.gradle');
  writeFileSync(appliedSettings, 'project(":app").projectDir = file("elsewhere")');
  writeFileSync(androidSettings, 'include ":app"\napply from: "settings-extra.gradle"\n');
  assert.throws(() => assertNativeReleaseIdentity(appliedIdentityInput), /without remapping/u);
  writeShellFiles(shellRoot);
  writeFileSync(groovy, [
    readFileSync(groovy, 'utf8'),
    'println(android.defaultConfig.versionName)',
    'println("versionCode")',
  ].join('\n'));
  assert.doesNotThrow(() => assertNativeReleaseIdentity(appliedIdentityInput));
  writeShellFiles(shellRoot);
  writeFileSync(groovy, [
    readFileSync(groovy, 'utf8'),
    'android.defaultConfig.versionName = releaseName',
  ].join('\n'));
  assert.throws(
    () => assertNativeReleaseIdentity(appliedIdentityInput),
    /cannot read every versionName assignment/u,
  );
  writeShellFiles(shellRoot);
  writeFileSync(groovy, `${readFileSync(groovy, 'utf8')}\nversionCode releaseCode\n`);
  assert.throws(
    () => assertNativeReleaseIdentity(appliedIdentityInput),
    /cannot read every versionCode assignment/u,
  );
  writeShellFiles(shellRoot);

  writeAndroidWithCommentedIdentity(shellRoot);
  assert.doesNotThrow(() =>
    assertNativeReleaseIdentity({
      environment: {
        APP_VERSION: '1.4.0',
        MPGD_TARGET_VERSION_CODE: '42',
        MPGD_TARGET_VERSION_NAME: '1.4.0',
      },
      metadata: { packageId: 'dev.example.game' },
      platform: 'android',
      required: false,
      shellApp: shellRoot,
    }),
  );
  writeShellFiles(shellRoot);

  assert.throws(
    () =>
      assertNativeReleaseIdentity({
        environment: {
          APP_VERSION: '1.4.0',
          MPGD_TARGET_VERSION_CODE: '43',
          MPGD_TARGET_VERSION_NAME: '1.4.0',
        },
        metadata: { packageId: 'dev.example.game' },
        platform: 'android',
        required: false,
        shellApp: shellRoot,
      }),
    /Native release identity mismatch/u,
  );

  assert.doesNotThrow(() =>
    assertNativeReleaseIdentity({
      environment: {
        APP_VERSION: '1.4.0',
        MPGD_TARGET_BUILD_NUMBER: '42',
        MPGD_TARGET_MARKETING_VERSION: '1.4.0',
      },
      metadata: { bundleId: 'dev.example.game' },
      platform: 'ios',
      required: false,
      shellApp: shellRoot,
    }),
  );

  writeIosInheritedReleaseSettings(shellRoot);
  assert.doesNotThrow(() =>
    assertNativeReleaseIdentity({
      environment: {
        APP_VERSION: '1.4.0',
        MPGD_TARGET_BUILD_NUMBER: '42',
        MPGD_TARGET_MARKETING_VERSION: '1.4.0',
      },
      metadata: { bundleId: 'dev.example.game' },
      platform: 'ios',
      required: false,
      shellApp: shellRoot,
    }),
  );
  const iosProject = join(shellRoot, 'ios/App/App.xcodeproj/project.pbxproj');
  const inheritedIosSource = readFileSync(iosProject, 'utf8');
  const iosInput = {
    environment: {
      APP_VERSION: '1.4.0',
      MPGD_TARGET_BUILD_NUMBER: '42',
      MPGD_TARGET_MARKETING_VERSION: '1.4.0',
    },
    metadata: { bundleId: 'dev.example.game' },
    platform: 'ios' as const,
    required: false,
    shellApp: shellRoot,
  };
  const productionIosInput = {
    ...iosInput,
    metadata: { bundleId: 'dev.example.game', displayName: 'Puzzle Game' },
    required: true,
  };
  assert.doesNotThrow(() => assertNativeReleaseIdentity(productionIosInput));
  assert.throws(
    () =>
      assertNativeReleaseIdentity({
        ...productionIosInput,
        metadata: { ...productionIosInput.metadata, localizedDisplayNames: { ja: 'パズル' } },
      }),
    /applies to the android target only/u,
  );
  const disabledExpansionProject = readFileSync(iosProject, 'utf8').replace(
    'INFOPLIST_FILE = App/Info.plist;',
    'INFOPLIST_EXPAND_BUILD_SETTINGS = NO; INFOPLIST_FILE = App/Info.plist;',
  );
  writeFileSync(iosProject, disabledExpansionProject);
  assert.throws(
    () => assertNativeReleaseIdentity(productionIosInput),
    /INFOPLIST_EXPAND_BUILD_SETTINGS/u,
  );
  for (const setting of ['INFOPLIST_PREPROCESS = YES;', 'SKIP_INSTALL = YES;']) {
    const configured = inheritedIosSource.replace(
      'INFOPLIST_FILE = App/Info.plist;',
      `${setting} INFOPLIST_FILE = App/Info.plist;`,
    );
    writeFileSync(iosProject, configured);
    assert.throws(
      () => assertNativeReleaseIdentity(productionIosInput),
      /Info.plist preprocessing|SKIP_INSTALL/u,
    );
  }
  writeFileSync(iosProject, inheritedIosSource);
  const sceneDelegateSource = join(shellRoot, 'ios/App/App/SceneDelegate.swift');
  writeFileSync(
    sceneDelegateSource,
    'class Holder { class SceneDelegate: UIResponder, UIWindowSceneDelegate {} }',
  );
  assert.throws(
    () => assertNativeReleaseIdentity(productionIosInput),
    /Release scene delegate.*App Sources/u,
  );
  writeFileSync(sceneDelegateSource, 'class SceneDelegate {}');
  assert.throws(
    () => assertNativeReleaseIdentity(productionIosInput),
    /Release scene delegate.*App Sources/u,
  );
  writeFileSync(sceneDelegateSource, 'class SceneDelegate: UIResponder, UIWindowSceneDelegate {}');
  const compiledIosProject = readFileSync(iosProject, 'utf8');
  const scriptedIosProject = compiledIosProject.replace(
    'buildPhases = (00000009 /* Sources */);',
    'buildPhases = (00000009 /* Sources */, 00000011 /* Script */);',
  ) + '\n00000011 /* Script */ = { isa = PBXShellScriptBuildPhase; shellScript = "echo hi"; };';
  writeFileSync(iosProject, scriptedIosProject);
  assert.throws(
    () => assertNativeReleaseIdentity(productionIosInput),
    /shell script build phases/u,
  );
  writeFileSync(iosProject, compiledIosProject);
  const dependentScriptProject = compiledIosProject.replace(
    'buildPhases = (00000009 /* Sources */);',
    'buildPhases = (00000009 /* Sources */); dependencies = (00000012 /* Helper */);',
  ) + '\n' + [
    '00000012 /* Helper */ = { isa = PBXTargetDependency; target = 00000013 /* Helper */; };',
    '00000013 /* Helper */ = { isa = PBXNativeTarget;',
    'name = Helper; buildPhases = (00000014 /* Script */); };',
    '00000014 /* Script */ = { isa = PBXShellScriptBuildPhase;',
    'shellScript = "echo hi"; };',
  ].join('\n');
  writeFileSync(iosProject, dependentScriptProject);
  assert.throws(
    () => assertNativeReleaseIdentity(productionIosInput),
    /shell script build phases/u,
  );
  writeFileSync(iosProject, compiledIosProject);
  const scriptedRuleProject = compiledIosProject.replace(
    'buildPhases = (00000009 /* Sources */);',
    'buildPhases = (00000009 /* Sources */); buildRules = (00000015 /* Script */);',
  ) + '\n00000015 /* Script */ = { isa = PBXBuildRule; '
    + 'compilerSpec = com.apple.compilers.proxy.script; script = "echo hi"; };';
  writeFileSync(iosProject, scriptedRuleProject);
  assert.throws(() => assertNativeReleaseIdentity(productionIosInput), /build rules/u);
  writeFileSync(iosProject, compiledIosProject);
  const uncompiledIosProject = compiledIosProject.replace(
    'files = (00000008 /* SceneDelegate.swift in Sources */);',
    'files = ();',
  );
  writeFileSync(iosProject, uncompiledIosProject);
  assert.throws(
    () => assertNativeReleaseIdentity(productionIosInput),
    /scene delegate.*App Sources/u,
    'uncompiled SceneDelegate must fail release preflight',
  );
  writeFileSync(iosProject, compiledIosProject);
  const localizedNameFile = join(shellRoot, 'ios/App/App/en.lproj/InfoPlist.strings');
  mkdirSync(join(shellRoot, 'ios/App/App/en.lproj'), { recursive: true });
  writeFileSync(localizedNameFile, '"CFBundleDisplayName" = "Other Game";');
  assert.throws(
    () => assertNativeReleaseIdentity(productionIosInput),
    /localized InfoPlist.strings/u,
  );
  rmSync(localizedNameFile);
  const releaseIosPlist = join(shellRoot, 'ios/App/App/Info.plist');
  const originalReleaseIosPlist = readFileSync(releaseIosPlist, 'utf8');
  let iosSynced = false;
  assert.throws(() => runNativeSyncWithIdentityCheck(productionIosInput, () => {
    iosSynced = true;
    writeFileSync(releaseIosPlist, originalReleaseIosPlist.replace('Puzzle Game', 'Other Game'));
  }), /display name differs/u);
  assert.equal(iosSynced, true);
  writeFileSync(releaseIosPlist, originalReleaseIosPlist);
  writeFileSync(releaseIosPlist, originalReleaseIosPlist.replace('Puzzle Game', 'Other Game'));
  assert.throws(() => assertNativeReleaseIdentity(productionIosInput), /display name differs/u);
  writeFileSync(releaseIosPlist, originalReleaseIosPlist);
  const schemeDir = join(shellRoot, 'ios/App/App.xcodeproj/xcshareddata/xcschemes');
  const schemeFile = join(schemeDir, 'App.xcscheme');
  const originalScheme = readFileSync(schemeFile, 'utf8');
  const validBlueprint = 'BlueprintIdentifier="001"';
  const invalidScheme = originalScheme.replace(validBlueprint, 'BlueprintIdentifier="999"');
  writeFileSync(schemeFile, invalidScheme);
  assert.throws(
    () => assertNativeReleaseIdentity(productionIosInput),
    /archive scheme.*App target/u,
  );
  writeFileSync(schemeFile, originalScheme);
  const customProductName = inheritedIosSource.replace(
    'CURRENT_PROJECT_VERSION = "$(inherited)";',
    'CURRENT_PROJECT_VERSION = "$(inherited)"; PRODUCT_NAME = CustomGame;',
  );
  writeFileSync(iosProject, customProductName);
  assert.throws(() => assertNativeReleaseIdentity(iosInput), /PRODUCT_NAME must build App.app/u);
  const duplicatedBundleId = inheritedIosSource.replace(
    'PRODUCT_BUNDLE_IDENTIFIER = "$(inherited)";',
    'PRODUCT_BUNDLE_IDENTIFIER = dev.example.game; PRODUCT_BUNDLE_IDENTIFIER = "$(inherited)";',
  );
  writeFileSync(iosProject, duplicatedBundleId);
  assert.throws(
    () => assertNativeReleaseIdentity(iosInput),
    /ambiguous App Release PRODUCT_BUNDLE_IDENTIFIER/u,
  );
  writeFileSync(iosProject, inheritedIosSource);
  const iosPlist = join(shellRoot, 'ios/App/App/Info.plist');
  const originalPlist = readFileSync(iosPlist, 'utf8');
  const invalidPlistIdentities: readonly [string, string, string][] = [
    ['$(EXECUTABLE_NAME)', 'MissingExecutable', 'CFBundleExecutable'],
    ['$(PRODUCT_BUNDLE_IDENTIFIER)', 'dev.other.game', 'CFBundleIdentifier'],
    ['$(PRODUCT_NAME)', 'Other Game', 'CFBundleName'],
    ['<string>APPL</string>', '<string>FMWK</string>', 'CFBundlePackageType'],
    ['$(MARKETING_VERSION)', '9.0.0', 'CFBundleShortVersionString'],
    ['$(CURRENT_PROJECT_VERSION)', '99', 'CFBundleVersion'],
  ];
  for (const [macro, literal, key] of invalidPlistIdentities) {
    writeFileSync(iosPlist, originalPlist.replace(macro, literal));
    assert.throws(
      () => assertNativeReleaseIdentity(iosInput),
      new RegExp(`Release Info.plist ${key}`, 'u'),
    );
  }
  writeFileSync(iosPlist, originalPlist);
  for (const [key, invalid] of [
    ['PRODUCT_BUNDLE_IDENTIFIER', 'dev.other.game'],
    ['MARKETING_VERSION', '2.0.0'],
    ['CURRENT_PROJECT_VERSION', '99'],
  ]) {
    writeFileSync(
      iosProject,
      inheritedIosSource.replace(`${key} = "$(inherited)";`, `"${key}" = ${invalid};`),
    );
    assert.throws(() => assertNativeReleaseIdentity(iosInput), /Native release identity mismatch/u);
  }
  writeFileSync(iosProject, inheritedIosSource);
  writeFileSync(iosProject, inheritedIosSource.replace(
    'PRODUCT_BUNDLE_IDENTIFIER = "$(inherited)";',
    '"PRODUCT_BUNDLE_IDENTIFIER[sdk=iphoneos*]" = dev.other.game;\n    PRODUCT_BUNDLE_IDENTIFIER = "$(inherited)";',
  ));
  assert.throws(
    () =>
      assertNativeReleaseIdentity({
        environment: {
          APP_VERSION: '1.4.0',
          MPGD_TARGET_BUILD_NUMBER: '42',
          MPGD_TARGET_MARKETING_VERSION: '1.4.0',
        },
        metadata: { bundleId: 'dev.example.game' },
        platform: 'ios',
        required: false,
        shellApp: shellRoot,
      }),
    /does not support conditional PRODUCT_BUNDLE_IDENTIFIER/u,
  );
  writeFileSync(iosProject, inheritedIosSource.replace(
    'PRODUCT_BUNDLE_IDENTIFIER = "$(inherited)";',
    '"PRODUCT_BUNDLE_IDENTIFIER[sdk=iphoneos*][arch=arm64]" = dev.other.game;\n    PRODUCT_BUNDLE_IDENTIFIER = "$(inherited)";',
  ));
  assert.throws(
    () =>
      assertNativeReleaseIdentity({
        environment: {
          APP_VERSION: '1.4.0',
          MPGD_TARGET_BUILD_NUMBER: '42',
          MPGD_TARGET_MARKETING_VERSION: '1.4.0',
        },
        metadata: { bundleId: 'dev.example.game' },
        platform: 'ios',
        required: false,
        shellApp: shellRoot,
      }),
    /does not support conditional PRODUCT_BUNDLE_IDENTIFIER/u,
  );
  const conditionalProjectSource = inheritedIosSource.replace(
    'PRODUCT_BUNDLE_IDENTIFIER = dev.example.game;',
    '"PRODUCT_BUNDLE_IDENTIFIER[sdk=iphoneos*]" = dev.other.game;\n    PRODUCT_BUNDLE_IDENTIFIER = dev.example.game;',
  );
  writeFileSync(iosProject, conditionalProjectSource);
  assert.throws(
    () =>
      assertNativeReleaseIdentity({
        environment: {
          APP_VERSION: '1.4.0',
          MPGD_TARGET_BUILD_NUMBER: '42',
          MPGD_TARGET_MARKETING_VERSION: '1.4.0',
        },
        metadata: { bundleId: 'dev.example.game' },
        platform: 'ios',
        required: false,
        shellApp: shellRoot,
      }),
    /does not support conditional PRODUCT_BUNDLE_IDENTIFIER/u,
  );
  writeFileSync(
    iosProject,
    conditionalProjectSource.replace(
      'PRODUCT_BUNDLE_IDENTIFIER = "$(inherited)";',
      'PRODUCT_BUNDLE_IDENTIFIER = dev.example.game;',
    ),
  );
  assert.doesNotThrow(() =>
    assertNativeReleaseIdentity({
      environment: {
        APP_VERSION: '1.4.0',
        MPGD_TARGET_BUILD_NUMBER: '42',
        MPGD_TARGET_MARKETING_VERSION: '1.4.0',
      },
      metadata: { bundleId: 'dev.example.game' },
      platform: 'ios',
      required: false,
      shellApp: shellRoot,
    }),
  );
  writeFileSync(iosProject, inheritedIosSource.replace(
    '003 /* Release */ = {\n  isa = XCBuildConfiguration;',
    '003 /* Release */ = {\n  isa = XCBuildConfiguration;\n  baseConfigurationReference = 99999999;',
  ));
  assert.throws(
    () =>
      assertNativeReleaseIdentity({
        environment: {
          APP_VERSION: '1.4.0',
          MPGD_TARGET_BUILD_NUMBER: '42',
          MPGD_TARGET_MARKETING_VERSION: '1.4.0',
        },
        metadata: { bundleId: 'dev.example.game' },
        platform: 'ios',
        required: false,
        shellApp: shellRoot,
      }),
    /Release.*xcconfig/u,
  );
  writeShellFiles(shellRoot);
  const inlineIosSource = readFileSync(iosProject, 'utf8');
  for (const [key, value] of [
    ['MARKETING_VERSION', '2.0.0'],
    ['CURRENT_PROJECT_VERSION', '99'],
  ]) {
    for (const conditions of ['[sdk=iphoneos*]', '[sdk=iphoneos*][arch=arm64]']) {
      writeFileSync(iosProject, inlineIosSource.replace(
        `${key} = ${key === 'MARKETING_VERSION' ? '1.4.0' : '42'};`,
        `${key} = ${key === 'MARKETING_VERSION' ? '1.4.0' : '42'};\n    "${key}${conditions}" = ${value};`,
      ));
      assert.throws(
        () =>
          assertNativeReleaseIdentity({
            environment: {
              APP_VERSION: '1.4.0',
              MPGD_TARGET_BUILD_NUMBER: '42',
              MPGD_TARGET_MARKETING_VERSION: '1.4.0',
            },
            metadata: { bundleId: 'dev.example.game' },
            platform: 'ios',
            required: false,
            shellApp: shellRoot,
          }),
        new RegExp(`does not support conditional ${key}`, 'u'),
      );
    }
  }
  writeFileSync(iosProject, inlineIosSource);

  assert.throws(
    () =>
      assertNativeReleaseIdentity({
        environment: {},
        metadata: { packageId: 'dev.example.game' },
        platform: 'android',
        required: true,
        shellApp: shellRoot,
      }),
    /MPGD_TARGET_VERSION_CODE is required/u,
  );

  assert.doesNotThrow(() =>
    assertNativeReleaseIdentity({
      environment: {
        MPGD_TARGET_VERSION_CODE: '42',
        MPGD_TARGET_VERSION_NAME: '1.4.0',
      },
      metadata: { packageId: 'dev.example.game' },
      platform: 'android',
      required: false,
      shellApp: shellRoot,
    }),
  );

  assert.throws(
    () =>
      assertNativeReleaseIdentity({
        environment: {
          APP_VERSION: '0.0.0',
          MPGD_TARGET_VERSION_CODE: '42',
          MPGD_TARGET_VERSION_NAME: '1.4.0',
        },
        metadata: { packageId: 'dev.example.game' },
        platform: 'android',
        required: true,
        shellApp: shellRoot,
      }),
    /APP_VERSION must be a non-default final SemVer/u,
  );

  assert.throws(
    () =>
      assertNativeReleaseIdentity({
        environment: {
          APP_VERSION: '1.5.0',
          MPGD_TARGET_VERSION_CODE: '42',
          MPGD_TARGET_VERSION_NAME: '1.4.0',
        },
        metadata: { packageId: 'dev.example.game' },
        platform: 'android',
        required: false,
        shellApp: shellRoot,
      }),
    /Native release version mismatch/u,
  );

  writeAndroidReleaseSuffix(shellRoot);
  assert.throws(
    () =>
      assertNativeReleaseIdentity({
        environment: {
          APP_VERSION: '1.4.0',
          MPGD_TARGET_VERSION_CODE: '42',
          MPGD_TARGET_VERSION_NAME: '1.4.0',
        },
        metadata: { packageId: 'dev.example.game' },
        platform: 'android',
        required: false,
        shellApp: shellRoot,
      }),
    /does not support applicationIdSuffix or versionNameSuffix/u,
  );
  writeShellFiles(shellRoot);

  writeAndroidQualifiedReleaseSuffix(shellRoot);
  assert.throws(
    () =>
      assertNativeReleaseIdentity({
        environment: {
          APP_VERSION: '1.4.0',
          MPGD_TARGET_VERSION_CODE: '42',
          MPGD_TARGET_VERSION_NAME: '1.4.0',
        },
        metadata: { packageId: 'dev.example.game' },
        platform: 'android',
        required: false,
        shellApp: shellRoot,
      }),
    /does not support applicationIdSuffix or versionNameSuffix/u,
  );
  writeShellFiles(shellRoot);

  writeAndroidNamedReleaseSuffix(shellRoot);
  assert.throws(
    () =>
      assertNativeReleaseIdentity({
        environment: {
          APP_VERSION: '1.4.0',
          MPGD_TARGET_VERSION_CODE: '42',
          MPGD_TARGET_VERSION_NAME: '1.4.0',
        },
        metadata: { packageId: 'dev.example.game' },
        platform: 'android',
        required: false,
        shellApp: shellRoot,
      }),
    /does not support applicationIdSuffix or versionNameSuffix/u,
  );
  writeShellFiles(shellRoot);

  writeAndroidSigningConfigSuffix(shellRoot);
  assert.doesNotThrow(() =>
    assertNativeReleaseIdentity({
      environment: {
        APP_VERSION: '1.4.0',
        MPGD_TARGET_VERSION_CODE: '42',
        MPGD_TARGET_VERSION_NAME: '1.4.0',
      },
      metadata: { packageId: 'dev.example.game' },
      platform: 'android',
      required: false,
      shellApp: shellRoot,
    }),
  );
  writeShellFiles(shellRoot);

  assert.throws(
    () =>
      assertNativeReleaseIdentity({
        environment: {
          APP_VERSION: '1.5.0',
          MPGD_TARGET_BUILD_NUMBER: '42',
          MPGD_TARGET_MARKETING_VERSION: '1.4.0',
        },
        metadata: { bundleId: 'dev.example.game' },
        platform: 'ios',
        required: false,
        shellApp: shellRoot,
      }),
    /Native release version mismatch/u,
  );
  verifyVersionStamping(shellRoot);
} finally {
  rmSync(shellRoot, { force: true, recursive: true });
}

/**
 * Stamping: the source keeps its committed numbers (42 / 1.4.0), the reserved
 * ones (43 / 1.5.0) are written into a copy, the copy then passes the strict
 * check, and the source still fails it.
 */
function verifyVersionStamping(root: string): void {
  writeShellFiles(root);
  const androidReserved = {
    APP_VERSION: '1.5.0',
    MPGD_TARGET_VERSION_CODE: '43',
    MPGD_TARGET_VERSION_NAME: '1.5.0',
  };
  const iosReserved = {
    APP_VERSION: '1.5.0',
    MPGD_TARGET_BUILD_NUMBER: '43',
    MPGD_TARGET_MARKETING_VERSION: '1.5.0',
  };
  assert.equal(resolveNativeVersionSource({}), 'source');
  assert.equal(resolveNativeVersionSource({ MPGD_NATIVE_VERSION_STAMP: '0' }), 'source');
  assert.equal(resolveNativeVersionSource({ MPGD_NATIVE_VERSION_STAMP: '1' }), 'stamped');
  assert.throws(
    () => resolveNativeVersionSource({ MPGD_NATIVE_VERSION_STAMP: 'yes' }),
    /must be 1 or 0, received yes/u,
  );
  for (const [platform, environment, metadata] of [
    ['android', androidReserved, { packageId: 'dev.example.game' }],
    ['ios', iosReserved, { bundleId: 'dev.example.game' }],
  ] as const) {
    const input = { environment, metadata, platform, required: false, shellApp: root };
    assert.throws(() => assertNativeReleaseIdentity(input), /identity mismatch/u);
    assert.doesNotThrow(() => assertNativeReleaseIdentity({ ...input, versionSource: 'stamped' }));
    assert.throws(
      () =>
        assertNativeReleaseIdentity({
          ...input,
          metadata: platform === 'android'
            ? { packageId: 'dev.other.game' }
            : { bundleId: 'dev.other.game' },
          versionSource: 'stamped',
        }),
      /identity mismatch/u,
    );
    assert.throws(
      () =>
        assertNativeReleaseIdentity({
          ...input,
          environment: {},
          versionSource: 'stamped',
        }),
      /requires the reserved native version numbers/u,
    );
    const stage = mkdtempSync(join(os.tmpdir(), 'mpgd-native-stamp-'));
    try {
      cpSync(root, stage, { recursive: true });
      stampNativeReleaseVersions({ platform, stagedShellApp: stage, environment });
      assert.doesNotThrow(() => assertNativeReleaseIdentity({ ...input, shellApp: stage }));
      assert.throws(() => assertNativeReleaseIdentity(input), /identity mismatch/u);
    } finally {
      rmSync(stage, { force: true, recursive: true });
    }
  }

  const gradle = stampAndroidGradleVersions(
    [
      'android {',
      '  defaultConfig {',
      '    applicationId = "dev.example.game"',
      '    versionCode = 1',
      "    versionName = '1.0'",
      '  }',
      '}',
    ].join('\n'),
    { versionCode: '43', versionName: '1.5.0' },
    'build.gradle.kts',
  );
  assert.match(gradle, /versionCode = 43\n/u);
  assert.match(gradle, /versionName = '1\.5\.0'\n/u);
  const commented = stampAndroidGradleVersions(
    [
      'defaultConfig {',
      '  applicationId "dev.example.game"',
      '  // versionCode 9',
      '  versionCode 1 // bumped by the release tool',
      '  /* versionName "9.9.9" */',
      '  versionName "1.0" /* display */',
      '}',
    ].join('\r\n'),
    { versionCode: '43', versionName: '1.5.0' },
    'build.gradle',
  );
  assert.match(commented, /\/\/ versionCode 9\r\n/u);
  const urls = stampAndroidGradleVersions(
    [
      'repositories { maven { url "https://example.invalid/m2" } }',
      "def note = '/* not a comment'",
      'defaultConfig {',
      '  versionCode 1',
      "  versionName '1.0'",
      '}',
      'versionName "1.0\'',
    ].join('\n'),
    { versionCode: '43', versionName: '1.5.0' },
    'build.gradle',
  );
  assert.match(urls, /url "https:\/\/example\.invalid\/m2"/u);
  assert.match(urls, /versionCode 43\n/u);
  assert.match(urls, /versionName '1\.5\.0'\n/u);
  // A mismatched quote pair is not a literal the tool rewrites.
  assert.match(urls, /versionName "1\.0'$/u);
  assert.match(commented, /versionCode 43 \/\/ bumped/u);
  assert.match(commented, /\/\* versionName "9\.9\.9" \*\//u);
  assert.match(commented, /versionName "1\.5\.0" \/\* display/u);
  assert.throws(
    () =>
      stampAndroidGradleVersions(
        'defaultConfig { applicationId "dev.example.game"\n// versionCode 1\nversionName "1.0"\n}',
        { versionCode: '43', versionName: '1.5.0' },
        'build.gradle',
      ),
    /no literal versionCode and versionName/u,
  );
  assert.throws(
    () =>
      stampAndroidGradleVersions(
        'defaultConfig { applicationId "dev.example.game" }',
        { versionCode: '43', versionName: '1.5.0' },
        'build.gradle',
      ),
    /no literal versionCode and versionName/u,
  );

  // A target that inherits its numbers from the project level gets its own
  // Release settings, which take precedence over the project and xcconfig.
  writeIosInheritedReleaseSettings(root);
  const inherited = readFileSync(join(root, 'ios/App/App.xcodeproj/project.pbxproj'), 'utf8');
  const stampedInherited = stampIosProjectVersions(
    inherited,
    { marketingVersion: '1.5.0', buildNumber: '43' },
    'project.pbxproj',
  );
  assert.match(stampedInherited, /003 \/\* Release \*\/ = \{[^}]*MARKETING_VERSION = 1\.5\.0;/u);
  assert.match(stampedInherited, /003 \/\* Release \*\/ = \{[^}]*CURRENT_PROJECT_VERSION = 43;/u);
  // The project-level Release configuration stays as committed.
  assert.match(stampedInherited, /006 \/\* Release \*\/ = \{[^}]*CURRENT_PROJECT_VERSION = 42;/u);
  const withoutTargetVersions = inherited
    .replace(/\n\s*MARKETING_VERSION = "\$\(inherited\)";/u, '')
    .replace(/\n\s*CURRENT_PROJECT_VERSION = "\$\(inherited\)";/u, '');
  const added = stampIosProjectVersions(
    withoutTargetVersions,
    { marketingVersion: '1.5.0', buildNumber: '43' },
    'project.pbxproj',
  );
  assert.match(added, /003 \/\* Release \*\/ = \{[^}]*CURRENT_PROJECT_VERSION = 43;/u);
  assert.match(added, /003 \/\* Release \*\/ = \{[^}]*MARKETING_VERSION = 1\.5\.0;/u);
  const quoted = stampIosProjectVersions(
    inherited
      .replace('MARKETING_VERSION = "$(inherited)";', 'MARKETING_VERSION = "1.0"; /* x; */')
      .replace(
        'CURRENT_PROJECT_VERSION = "$(inherited)";',
        '/* CURRENT_PROJECT_VERSION = 9; */',
      ),
    { marketingVersion: '1.5.0', buildNumber: '43' },
    'project.pbxproj',
  );
  assert.match(quoted, /MARKETING_VERSION = 1\.5\.0; \/\* x; \*\//u);
  assert.match(quoted, /\/\* CURRENT_PROJECT_VERSION = 9; \*\//u);
  assert.match(quoted, /003 \/\* Release \*\/ = \{[^}]*\n\s*CURRENT_PROJECT_VERSION = 43;/u);
  // In stamped mode a project that defines no numbers at either level passes
  // the source check: the stamp adds them to the App target.
  writeFileSync(
    join(root, 'ios/App/App.xcodeproj/project.pbxproj'),
    withoutTargetVersions
      .replace(/\n\s*MARKETING_VERSION = 1\.4\.0;/u, '')
      .replace(/\n\s*CURRENT_PROJECT_VERSION = 42;/u, ''),
  );
  const iosStampInput = {
    environment: iosReserved,
    metadata: { bundleId: 'dev.example.game' },
    platform: 'ios' as const,
    required: false,
    shellApp: root,
  };
  assert.throws(() => assertNativeReleaseIdentity(iosStampInput), /could not find/u);
  assert.doesNotThrow(() =>
    assertNativeReleaseIdentity({ ...iosStampInput, versionSource: 'stamped' }),
  );
  const bare = mkdtempSync(join(os.tmpdir(), 'mpgd-native-stamp-'));
  try {
    cpSync(root, bare, { recursive: true });
    stampNativeReleaseVersions({ platform: 'ios', stagedShellApp: bare, environment: iosReserved });
    assert.doesNotThrow(() => assertNativeReleaseIdentity({ ...iosStampInput, shellApp: bare }));
  } finally {
    rmSync(bare, { force: true, recursive: true });
  }
  writeFileSync(
    join(root, 'ios/App/App.xcodeproj/project.pbxproj'),
    inherited.replace(
      'MARKETING_VERSION = "$(inherited)";',
      'MARKETING_VERSION = "$(inherited)";\n    "MARKETING_VERSION[sdk=iphoneos*]" = 2.0.0;',
    ),
  );
  assert.throws(
    () => assertNativeReleaseIdentity({ ...iosStampInput, versionSource: 'stamped' }),
    /does not support conditional MARKETING_VERSION/u,
  );
  writeFileSync(
    join(root, 'ios/App/App.xcodeproj/project.pbxproj'),
    inherited.replace(
      'MARKETING_VERSION = 1.4.0;',
      'MARKETING_VERSION = 1.4.0;\n    "MARKETING_VERSION[sdk=iphoneos*]" = 2.0.0;',
    ),
  );
  assert.throws(
    () => assertNativeReleaseIdentity({ ...iosStampInput, versionSource: 'stamped' }),
    /does not support conditional MARKETING_VERSION/u,
  );
  writeFileSync(
    join(root, 'ios/App/App.xcodeproj/project.pbxproj'),
    inherited.replace(
      'MARKETING_VERSION = "$(inherited)";',
      'MARKETING_VERSION = 1.0;\n    MARKETING_VERSION = 1.1;',
    ),
  );
  assert.throws(
    () => assertNativeReleaseIdentity({ ...iosStampInput, versionSource: 'stamped' }),
    /ambiguous App Release MARKETING_VERSION/u,
  );
  writeShellFiles(root);
  // Debug and other targets keep their own numbers.
  const stampedApp = stampIosProjectVersions(
    readFileSync(join(root, 'ios/App/App.xcodeproj/project.pbxproj'), 'utf8'),
    { marketingVersion: '1.5.0', buildNumber: '43' },
    'project.pbxproj',
  );
  assert.match(stampedApp, /MARKETING_VERSION = 1\.4\.0-debug;/u);
  assert.match(stampedApp, /CURRENT_PROJECT_VERSION = 99;/u);
}

function writeShellFiles(root: string): void {
  const android = join(root, 'android/app/build.gradle');
  const androidRoot = join(root, 'android/build.gradle');
  const androidSettings = join(root, 'android/settings.gradle');
  const ios = join(root, 'ios/App/App.xcodeproj/project.pbxproj');
  const iosPlist = join(root, 'ios/App/App/Info.plist');
  mkdirSync(join(root, 'android/app'), { recursive: true });
  mkdirSync(join(root, 'android/app/src/main/res/values'), { recursive: true });
  mkdirSync(join(root, 'android/app/src/main/java/dev/example/game'), { recursive: true });
  mkdirSync(join(root, 'ios/App/App.xcodeproj'), { recursive: true });
  mkdirSync(join(root, 'ios/App/App.xcodeproj/xcshareddata/xcschemes'), { recursive: true });
  mkdirSync(join(root, 'ios/App/App'), { recursive: true });
  writeFileSync(
    android,
    `defaultConfig {\n  applicationId "dev.example.game"\n  versionCode 42\n  versionName "1.4.0"\n}\n`,
  );
  writeFileSync(androidRoot, '// Standard root Gradle build.\n');
  writeFileSync(androidSettings, 'include ":app"\n');
  writeFileSync(
    join(root, 'android/app/src/main/AndroidManifest.xml'),
    '<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="dev.example.game"><application android:label="@string/app_name"><activity android:name=".MainActivity" android:exported="true"><intent-filter><action android:name="android.intent.action.MAIN"/><category android:name="android.intent.category.LAUNCHER"/></intent-filter></activity></application></manifest>',
  );
  writeFileSync(
    join(root, 'android/app/src/main/java/dev/example/game/MainActivity.java'),
    'package dev.example.game; import com.getcapacitor.BridgeActivity; public class MainActivity extends BridgeActivity {}',
  );
  writeFileSync(
    join(root, 'android/app/src/main/res/values/strings.xml'),
    '<resources><string name="app_name">Puzzle Game</string></resources>',
  );
  writeFileSync(iosPlist, [
    '<plist><dict>',
    '<key>CFBundleDisplayName</key><string>Puzzle Game</string>',
    '<key>CFBundleExecutable</key><string>$(EXECUTABLE_NAME)</string>',
    '<key>CFBundleIdentifier</key><string>$(PRODUCT_BUNDLE_IDENTIFIER)</string>',
    '<key>CFBundleName</key><string>$(PRODUCT_NAME)</string>',
    '<key>CFBundlePackageType</key><string>APPL</string>',
    '<key>CFBundleShortVersionString</key><string>$(MARKETING_VERSION)</string>',
    '<key>CFBundleVersion</key><string>$(CURRENT_PROJECT_VERSION)</string>',
    '<key>UIApplicationSceneManifest</key><dict>',
    '<key>UISceneDelegateClassName</key><string>$(PRODUCT_MODULE_NAME).SceneDelegate</string>',
    '</dict>',
    '</dict></plist>',
  ].join(''));
  writeFileSync(
    join(root, 'ios/App/App/SceneDelegate.swift'),
    'class SceneDelegate: UIResponder, UIWindowSceneDelegate {}',
  );
  writeFileSync(
    join(root, 'ios/App/App.xcodeproj/xcshareddata/xcschemes/App.xcscheme'),
    '<Scheme><BuildAction><BuildActionEntries><BuildActionEntry buildForArchiving="YES"><BuildableReference BlueprintIdentifier="001" BlueprintName="App" BuildableName="App.app" ReferencedContainer="container:App.xcodeproj"/></BuildActionEntry></BuildActionEntries></BuildAction><ArchiveAction buildConfiguration="Release"/></Scheme>',
  );
  writeFileSync(
    ios,
    `001 /* App */ = {\n  isa = PBXNativeTarget;\n  buildConfigurationList = 002 /* Build configuration list for PBXNativeTarget \"App\" */;\n  name = \"App\";\n};\n\n002 /* Build configuration list for PBXNativeTarget \"App\" */ = {\n  isa = XCConfigurationList;\n  buildConfigurations = (\n    003 /* Debug */,\n    004 /* Release */,\n  );\n};\n\n003 /* Debug */ = {\n  isa = XCBuildConfiguration;\n  buildSettings = {\n    PRODUCT_BUNDLE_IDENTIFIER = dev.example.game.debug;\n    MARKETING_VERSION = 1.4.0-debug;\n    CURRENT_PROJECT_VERSION = 7;\n  };\n};\n\n004 /* Release */ = {\n  isa = XCBuildConfiguration;\n  buildSettings = {\n    PRODUCT_BUNDLE_IDENTIFIER = dev.example.game;\n    MARKETING_VERSION = 1.4.0;\n    CURRENT_PROJECT_VERSION = 42;\n    INFOPLIST_FILE = App/Info.plist;\n  };\n};\n\n005 /* ShareExtension */ = {\n  isa = PBXNativeTarget;\n  buildConfigurationList = 006 /* Build configuration list for PBXNativeTarget \"ShareExtension\" */;\n  name = ShareExtension;\n};\n\n006 /* Build configuration list for PBXNativeTarget \"ShareExtension\" */ = {\n  isa = XCBuildConfiguration;\n  buildSettings = {\n    PRODUCT_BUNDLE_IDENTIFIER = dev.example.game.share;\n    MARKETING_VERSION = 9.9.9;\n    CURRENT_PROJECT_VERSION = 99;\n  };\n};\n`,
  );
  writeIosAppProductReference(root);
}

function writeIosInheritedReleaseSettings(root: string): void {
  writeFileSync(
    join(root, 'ios/App/App.xcodeproj/project.pbxproj'),
    `001 /* App */ = {\n  isa = PBXNativeTarget;\n  buildConfigurationList = 002 /* Build configuration list for PBXNativeTarget \"App\" */;\n  name = \"App\";\n};\n\n002 /* Build configuration list for PBXNativeTarget \"App\" */ = {\n  isa = XCConfigurationList;\n  buildConfigurations = (\n    003 /* Release */,\n  );\n};\n\n003 /* Release */ = {\n  isa = XCBuildConfiguration;\n  buildSettings = {\n    PRODUCT_BUNDLE_IDENTIFIER = \"$(inherited)\";\n    MARKETING_VERSION = \"$(inherited)\";\n    CURRENT_PROJECT_VERSION = \"$(inherited)\";\n    INFOPLIST_FILE = App/Info.plist;\n  };\n};\n\n004 /* Project object */ = {\n  isa = PBXProject;\n  buildConfigurationList = 005 /* Build configuration list for PBXProject \"App\" */;\n};\n\n005 /* Build configuration list for PBXProject \"App\" */ = {\n  isa = XCConfigurationList;\n  buildConfigurations = (\n    006 /* Release */,\n  );\n};\n\n006 /* Release */ = {\n  isa = XCBuildConfiguration;\n  buildSettings = {\n    PRODUCT_BUNDLE_IDENTIFIER = dev.example.game;\n    MARKETING_VERSION = 1.4.0;\n    CURRENT_PROJECT_VERSION = 42;\n  };\n};\n`,
  );
  writeIosAppProductReference(root);
}

function writeIosAppProductReference(root: string): void {
  const projectFile = join(root, 'ios/App/App.xcodeproj/project.pbxproj');
  const source = readFileSync(projectFile, 'utf8');
  const appTarget = [
    'name = "App";',
    'buildPhases = (00000009 /* Sources */);',
    'productReference = 007 /* App.app */;',
    'productType = "com.apple.product-type.application";',
  ].join('\n  ');
  const product = '007 /* App.app */ = { isa = PBXFileReference; explicitFileType = wrapper.application; path = App.app; sourceTree = BUILT_PRODUCTS_DIR; };';
  const compiledScene = [
    '00000008 /* SceneDelegate.swift in Sources */ = { isa = PBXBuildFile;',
    'fileRef = 00000010 /* SceneDelegate.swift */; };',
    '00000009 /* Sources */ = { isa = PBXSourcesBuildPhase;',
    'files = (00000008 /* SceneDelegate.swift in Sources */); };',
    '00000010 /* SceneDelegate.swift */ = { isa = PBXFileReference;',
    'path = SceneDelegate.swift; sourceTree = "<group>"; };',
  ].join('\n');
  const updated = `${source.replace('name = "App";', appTarget)}\n${product}\n${compiledScene}\n`;
  writeFileSync(projectFile, updated);
}

function writeAndroidReleaseSuffix(root: string): void {
  writeFileSync(
    join(root, 'android/app/build.gradle'),
    `android {\n  defaultConfig {\n    applicationId \"dev.example.game\"\n    versionCode 42\n    versionName \"1.4.0\"\n  }\n  buildTypes {\n    getByName(\"release\") {\n      applicationIdSuffix = \".store\"\n    }\n  }\n}\n`,
  );
}

function writeAndroidQualifiedReleaseSuffix(root: string): void {
  writeFileSync(
    join(root, 'android/app/build.gradle'),
    `defaultConfig {\n  applicationId \"dev.example.game\"\n  versionCode 42\n  versionName \"1.4.0\"\n}\n\nbuildTypes.release.applicationIdSuffix = \".store\"\n`,
  );
}

function writeAndroidNamedReleaseSuffix(root: string): void {
  writeFileSync(
    join(root, 'android/app/build.gradle'),
    `defaultConfig {\n  applicationId "dev.example.game"\n  versionCode 42\n  versionName "1.4.0"\n}\n\nbuildTypes.getByName("release").applicationIdSuffix = ".store"\n`,
  );
}

function writeAndroidSigningConfigSuffix(root: string): void {
  writeFileSync(
    join(root, 'android/app/build.gradle'),
    `defaultConfig {\n  applicationId "dev.example.game"\n  versionCode 42\n  versionName "1.4.0"\n}\n\nsigningConfigs {\n  release {\n    applicationIdSuffix = ".ignored"\n  }\n}\n`,
  );
}

function writeAndroidWithCommentedIdentity(root: string): void {
  writeFileSync(
    join(root, 'android/app/build.gradle'),
    `defaultConfig {\n  applicationId \"dev.example.game\"\n  versionCode 42\n  // versionName \"1.3.0\"\n  versionName \"1.4.0\"\n}\n`,
  );
}
