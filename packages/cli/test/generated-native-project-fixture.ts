import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// The native projects a Capacitor shell test materializes, without Capacitor.

export interface GeneratedNativeProjectIdentity {
  readonly appId: string;
  readonly displayName: string;
}

/** What `cap add` leaves behind, as far as the initializer checks it. */
function writeGeneratedNativeProject(
  shellRoot: string,
  platform: string,
  { appId, displayName }: GeneratedNativeProjectIdentity,
): void {
  const files: Record<string, string> = platform === 'android'
    ? {
        'android/gradlew': 'generated-native-project',
        'android/build.gradle': 'apply from: "variables.gradle"',
        'android/variables.gradle': 'generated-native-project',
        'android/gradle/wrapper/gradle-wrapper.jar': 'generated-native-project',
        'android/gradle/wrapper/gradle-wrapper.properties': 'generated-native-project',
        'android/settings.gradle': "include ':app'\napply from: 'capacitor.settings.gradle'",
        'android/capacitor.settings.gradle': 'generated-native-project',
        'android/app/build.gradle': [
          `namespace "${appId}"`,
          `applicationId "${appId}"`,
          "apply from: 'capacitor.build.gradle'",
        ].join('\n'),
        'android/app/capacitor.build.gradle':
          'apply from: "../capacitor-cordova-android-plugins/cordova.variables.gradle"',
        'android/app/proguard-rules.pro': '# Add project specific ProGuard rules here.\n',
        'android/capacitor-cordova-android-plugins/cordova.variables.gradle': 'generated-native-project',
        'android/app/src/main/AndroidManifest.xml': [
          `<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="${appId}">`,
          '<application android:label="@string/app_name" android:theme="@style/AppTheme">',
          '<activity android:name=".MainActivity" android:exported="true"><intent-filter>',
          '<action android:name="android.intent.action.MAIN"/>',
          '<category android:name="android.intent.category.LAUNCHER"/>',
          '</intent-filter></activity></application></manifest>',
        ].join(''),
        'android/app/src/main/res/values/strings.xml':
          `<resources><string name="app_name">${displayName}</string></resources>`,
        'android/app/src/main/res/values/styles.xml':
          '<resources><style name="AppTheme" /></resources>',
        [`android/app/src/main/java/${appId.replaceAll('.', '/')}/MainActivity.java`]:
          `package ${appId}; import com.getcapacitor.BridgeActivity; public class MainActivity extends BridgeActivity {}`,
      }
    : {
        'ios/App/App.xcodeproj/project.pbxproj': [
          'AAAAAAAA /* App */ = { isa = PBXNativeTarget; name = App; buildConfigurationList = BBBBBBBB; buildPhases = (11111111 /* Sources */); productReference = 77777777 /* App.app */; productType = "com.apple.product-type.application"; };',
          '77777777 /* App.app */ = { isa = PBXFileReference; explicitFileType = wrapper.application; path = App.app; sourceTree = BUILT_PRODUCTS_DIR; };',
          '11111111 /* Sources */ = { isa = PBXSourcesBuildPhase; files = (22222222 /* SceneDelegate.swift in Sources */); };',
          '22222222 /* SceneDelegate.swift in Sources */ = { isa = PBXBuildFile; fileRef = 33333333 /* SceneDelegate.swift */; };',
          '33333333 /* SceneDelegate.swift */ = { isa = PBXFileReference; path = SceneDelegate.swift; sourceTree = "<group>"; };',
          'BBBBBBBB /* App configurations */ = { isa = XCConfigurationList; buildConfigurations = (',
          '  CCCCCCCC /* Debug */, DDDDDDDD /* Release */,); };',
          `CCCCCCCC /* Debug */ = { isa = XCBuildConfiguration; buildSettings = { PRODUCT_BUNDLE_IDENTIFIER = ${appId}; }; };`,
          `DDDDDDDD /* Release */ = { isa = XCBuildConfiguration; buildSettings = { PRODUCT_BUNDLE_IDENTIFIER = ${appId}; INFOPLIST_FILE = App/Info.plist; }; };`,
          '/* SceneDelegate.swift in Sources */',
          '/* Main.storyboard in Resources */',
          '/* LaunchScreen.storyboard in Resources */',
          '/* Assets.xcassets in Resources */',
        ].join('\n'),
        'ios/App/App/AppDelegate.swift': 'generated-native-project',
        'ios/App/App/SceneDelegate.swift': 'class SceneDelegate: UIResponder, UIWindowSceneDelegate {}',
        'ios/App/App/Info.plist': [
          '<plist><dict>',
          `<key>CFBundleDisplayName</key><string>${displayName}</string>`,
          '<key>CFBundleExecutable</key><string>$(EXECUTABLE_NAME)</string>',
          '<key>CFBundleIdentifier</key><string>$(PRODUCT_BUNDLE_IDENTIFIER)</string>',
          '<key>CFBundleName</key><string>$(PRODUCT_NAME)</string>',
          '<key>CFBundlePackageType</key><string>APPL</string>',
          '<key>CFBundleShortVersionString</key><string>$(MARKETING_VERSION)</string>',
          '<key>CFBundleVersion</key><string>$(CURRENT_PROJECT_VERSION)</string>',
          '</dict></plist>',
        ].join(''),
        'ios/App/App/Base.lproj/Main.storyboard': 'generated-native-project',
        'ios/App/App/Base.lproj/LaunchScreen.storyboard': 'generated-native-project',
        'ios/App/App/Assets.xcassets/Contents.json': 'generated-native-project',
        'ios/App/CapApp-SPM/Package.swift': 'generated-native-project',
      };
  for (const [relative, content] of Object.entries(files)) {
    const file = path.join(shellRoot, relative);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
  if (platform === 'android') {
    chmodSync(path.join(shellRoot, 'android/gradlew'), 0o755);
  }
}

/** A runner that records its commands, and whose `cap add` leaves the generated project. */
export function createCapacitorRunner(
  root: string,
  identity: GeneratedNativeProjectIdentity,
): {
  readonly commands: string[];
  run(command: string, args: readonly string[], cwd: string): void;
} {
  const shellRoot = path.join(root, 'apps/mobile-capacitor');
  const commands: string[] = [];
  return {
    commands,
    run(command: string, args: readonly string[], cwd: string): void {
      assert.equal(cwd, realpathSync(root));
      commands.push(`${command} ${args.join(' ')}`);
      if (args[0] === 'install') {
        const cli = path.join(shellRoot, 'node_modules/.bin/cap');
        mkdirSync(path.dirname(cli), { recursive: true });
        writeFileSync(cli, 'pinned-capacitor-cli');
      }
      if (args.at(-2) === 'add') {
        writeGeneratedNativeProject(shellRoot, String(args.at(-1)), identity);
      }
    },
  };
}

/** The platforms the recorded commands synced, in order. */
export const syncedPlatforms = (commands: readonly string[]): (string | undefined)[] =>
  commands.filter((command) => / cap sync (?:android|ios)$/u.test(command))
    .map((command) => command.split(' ').at(-1));
