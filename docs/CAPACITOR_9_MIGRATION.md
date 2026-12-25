# Moving a game to Capacitor 9

`@mpgd/adapter-capacitor`, the kit's native plugins and
`mpgd target init capacitor` accept both Capacitor 8 and Capacitor 9. New games
start on Capacitor 9.2.1, the version the game template and the reference
shell pin; `mpgd target init capacitor` installs the shell at the game's
`@capacitor/core` version. This guide moves an existing Capacitor 8 game's
shell (`apps/mobile-capacitor`) to Capacitor 9.

A game that uses the AdMob rewarded provider moves `@capacitor-community/admob`
to 9.1.2 together with Capacitor; see [AdMob](#admob). Each AdMob major
installs only with the Capacitor major of the same number, and the initializer
refuses a mismatch.

## Security floor for both majors

Capacitor 9.2.0 and 8.7.0 fix a critical flaw in the native bridge
([GHSA-7h4g-wwcm-g79w](https://github.com/ionic-team/capacitor/security/advisories/GHSA-7h4g-wwcm-g79w)).
Before them, any frame embedded in an iOS app, a cross-origin or sandboxed
iframe included, could call the app's native plugins and run script at the
app's origin. On both platforms an embedded frame could also write the app's
cookies and be granted the camera and microphone.

| Capacitor line | Vulnerable | Move to |
| --- | --- | --- |
| 9.x | below 9.2.0 | 9.2.0 or later |
| 8.x | below 8.7.0, except 8.3.9 and later 8.3.x releases | 8.7.0 or later |

The kit's peer ranges still accept the vulnerable releases, so installing a
kit update does not move a game off them. `mpgd target shell doctor` and every
`mpgd target build android` and `mpgd target build ios` warn about a shell
that ships one, and name the release to move to; the build goes on.
`pnpm audit` says nothing: the advisory is published in Capacitor's own
repository only.

Raise `@capacitor/core` in the game and `@capacitor/core`,
`@capacitor/android`, `@capacitor/ios` and `@capacitor/cli` in its shell,
install both, run `cap sync`, and ship a new store build: the fix is native
code, so a web update does not deliver it.

The shell `mpgd target init capacitor` generates sets no `server.url` and no
`allowNavigation`, and the page policy a kit build adds blocks frames from
other origins unless the game declares its own `Content-Security-Policy`. A
game that keeps both embeds no page that could use the flaw, and the fix
changes nothing it can see. Upgrade it all the same: one frame added later is
enough. A game that added `allowNavigation` itself has to test those pages: on
iOS, `http` pages lose the native bridge, and on Android, `https` pages get it.

## What Capacitor 9 changes

- **Toolchain.**
  - iOS needs Xcode 27 and a minimum deployment target of iOS 16.
  - Android needs SDK platform 37 (`sdkmanager "platforms;android-37.0"`) and
    a minimum SDK of 26. It builds with AGP 9 and Gradle 9.
  - The 9.x Capacitor plugins compile with a Java 21 toolchain, so point
    `JAVA_HOME` at a JDK 21 when building Android.
- **iOS app structure.** A SwiftUI `App` (`App.swift`) now owns the window, and
  `CapacitorView.swift` hosts the bridge.
  - `App.swift` delivers deep links through `.onOpenURL`.
  - `SceneDelegate` must not create a window or implement
    `scene(_:openURLContexts:)`.
  - `AppDelegate` is no longer the `@main` entry point.
- **Android release builds.** R8 minification is on by default, and the app
  draws edge to edge. Check release builds and safe-area layout on a device.
  AGP 9 also removes the no-argument constructor of a class that a keep rule
  names without members; with AdMob the shell needs two keep rules of its own
  (see [AdMob](#admob)).
- **Android bar icons.** The generated `MainActivity` calls
  `EdgeToEdge.enable(this)`, whose default icon colour follows the system theme.
  AndroidX applies it again on every rotation and theme change, over the
  `SystemBars` style. A game that sets `SystemBars.style` needs the same fixed
  style there (see [System bar icons](#system-bar-icons)).
- **Swift packages.** `cap sync` builds Capacitor from the app's own
  `@capacitor/ios` through `ios/App/CapApp-SPM/symlinks/`. It also rewrites
  each plugin's `Package.swift` inside `node_modules`.

## Versions

Pin exact versions, the same in the game's `package.json` and in
`apps/mobile-capacitor/package.json`:

| Package | Capacitor 9 version |
| --- | --- |
| `@capacitor/core`, `@capacitor/android`, `@capacitor/ios`, `@capacitor/cli` | 9.2.1 |
| `@capacitor/app` | 9.0.3 |
| `@capacitor/local-notifications` (notifications provider) | 9.0.1 |
| `@capacitor/haptics` (haptics provider) | 9.0.0 (8.0.3 on Capacitor 8) |
| `@capacitor-firebase/messaging`, `@capacitor-firebase/crashlytics` | stay on 8.7.0 |
| `@capawesome/capacitor-app-review` | stays on 8.1.0 |
| `@capacitor-community/admob` (AdMob rewarded provider) | 9.1.2 |

The Firebase and app-review 8.x plugins install and build in a Capacitor 9
app. `cap sync` warns that they are "built for Capacitor 8"; the warning is
expected.

Use a kit release that includes Capacitor 9 support for `@mpgd/cli` and the
`@mpgd/*` packages.

## AdMob

AdMob 9 keeps the JavaScript API that the rewarded provider uses, so the
game's code does not change. The native side does:

- **Android** moves to the Google Mobile Ads Next-Gen SDK (1.7.0 with AdMob
  9.1.2).
  - Remove any direct `com.google.android.gms:play-services-ads` dependency
    and the `playServicesAdsVersion` variable from `variables.gradle`.
  - To keep release builds reproducible, set `mobileAdsNextGenVersion` and
    `nativeUIEngineVersion` in `variables.gradle` to the versions you tested.
    AdMob 9.1.0 and later need `mobileAdsNextGenVersion` 1.7.0 or later: with
    an older pin the Android build fails. AdMob 9.1.2 needs
    `nativeUIEngineVersion` 1.2.3 or a later 1.x.
  - Mediation adapters must support the Next-Gen SDK.
  - The SDK has no app-wide mute or volume; the plugin's mute and volume calls
    resolve without effect.
  - A minified release build needs two keep rules; see
    [Keep rules for the minified release](#keep-rules-for-the-minified-release).
- **iOS** moves to Google Mobile Ads 13.13.0. Commit the updated
  `Package.resolved`.
- The application IDs, the advertising ID permission and the SKAdNetwork list
  stay where they are, and production builds check them as before.

Test a rewarded ad on a device on both platforms, with test ads, before
release. On Android, test it in the minified release build.

### Keep rules for the minified release

The Next-Gen SDK brings WorkManager (`androidx.work:work-runtime` 2.7.0) with
Room (`androidx.room:room-runtime` 2.2.5). Both create classes by reflection,
and their own keep rules name those classes without members. AGP 9 turns
`android.r8.strictFullModeForKeepRules` on, so R8 removes the no-argument
constructor of a class kept that way. The shell's
`android/app/proguard-rules.pro` must keep it:

```text
-keep class * extends androidx.room.RoomDatabase { <init>(); }
-keep class * extends androidx.work.InputMerger { <init>(); }
```

- Without the first rule the release build stops at process start, before any
  activity:

  ```text
  java.lang.RuntimeException: Unable to get provider androidx.startup.InitializationProvider: ...
  Caused by: java.lang.RuntimeException: Failed to create an instance of androidx.work.impl.WorkDatabase
  ```

- Without the second, the app starts but WorkManager jobs fail with
  `Could not create Input Merger androidx.work.OverwritingInputMerger`.
- Debug builds are not minified, so only a release build on a device or an
  emulator shows either failure.
- AdMob 9.0.2 and later bring a Next-Gen SDK whose own rules keep the Room
  constructor. They have no rule for `InputMerger`, so the shell still needs
  the second one.

`mpgd target init capacitor` writes both rules into an Android project it
generates, with or without AdMob; they match nothing in an app without
WorkManager. A shell generated by an earlier kit release, or migrated in
place, gets them from `mpgd target shell migrate --apply` (step
`android-keep-rules`; see
[Checking and migrating a game's native shell](NATIVE_SHELL_DOCTOR.md)), or by
hand.

A native Android build (`mpgd target build android`, any profile) prints a
warning while all of these hold:

- the shell's `package.json` installs `@capacitor-community/admob`;
- the last `minifyEnabled` setting of the `release` build type in
  `android/app/build.gradle` is `true`;
- AGP is 9 or later, read from the root `build.gradle`, and
  `android/gradle.properties` sets neither
  `android.r8.strictFullModeForKeepRules=false` nor
  `android.enableR8.fullMode=false`;
- neither the rules files that the `release` build type names in
  `proguardFiles` nor a file they `-include` carries the two rules. A release
  that names no rules file of its own is told to name one.

The check accepts the rules as written above, or with `<init>(...)`,
`<methods>` or `*` as the member. A rule for one named class, for a package or
for annotated classes does not count, and neither does a rule under `-if`, so
add the two lines next to it.

The warning does not stop the build, a production build included: the check
reads the shell's files, not the Gradle model or the resolved dependencies, so
it can misread a script. It reads `minifyEnabled` and `proguardFiles` where it
can tell which build type they configure:
`android { buildTypes { release { } } }`, `defaultConfig { }`, a block for
every build type, or a dotted statement such as
`android.buildTypes.release.minifyEnabled = false`. It reports nothing where it
cannot read the shell:

- an AGP version that is not declared in the root `build.gradle` (a version
  catalog, for example);
- a `minifyEnabled` or `proguardFiles` statement inside an `if`, a product
  flavor, a callback such as `afterEvaluate`, or any other block;
- a script applied with `apply from:` that sets `minifyEnabled` or
  `proguardFiles`, whose path is not a plain string, or that is applied inside
  a block such as `subprojects { }`;
- a release build type that copies another one with `initWith`;
- a `minifyEnabled` value that is not `true` or `false`;
- a build script with a triple-quoted string, or with a quote that a slashy
  string leaves open;
- a `proguardFiles` argument other than a string, `file("...")` or
  `rootProject.file("...")`, or a `proguardFiles = ...` assignment that
  follows an earlier statement;
- a rules file that uses `-basedirectory`, or a rules file or Gradle file that
  cannot be read.

Test the release build of such a shell on a device.
A shell that resolves a WorkManager or Room version whose own rules keep these
constructors is still asked for the two rules; they change nothing there.

## System bar icons

Skip this section if the game leaves `SystemBars.style` at its default: both
sides then follow the system theme.

A game with a fixed background usually sets a fixed style in
`capacitor.config`, for example `plugins: { SystemBars: { style: 'DARK' } }`
for light icons over a dark scene. Capacitor applies it at start and on each
configuration change. AndroidX then applies the style given to
`EdgeToEdge.enable` as well, so with the default call the icons turn dark on a
device in light mode after the first rotation or theme change, until the app
starts again. Pass the same style in the shell's `MainActivity`:

```java
import android.graphics.Color;
import androidx.activity.EdgeToEdge;
import androidx.activity.SystemBarStyle;

// In onCreate, after super.onCreate(savedInstanceState):
SystemBarStyle bars = SystemBarStyle.dark(Color.TRANSPARENT);
EdgeToEdge.enable(this, bars, bars);
```

For `style: 'LIGHT'` (dark icons over a light scene) use
`SystemBarStyle.light(scrim, darkScrim)`. `MainActivity` belongs to the game, so
port this edit when you regenerate the Android project. To check it, put the
device in light mode, start the app, then rotate it and switch the theme.

## Regenerate the native projects (recommended)

`mpgd target init capacitor` applies all of the kit's native edits when it
generates a platform. Regenerating gives you the Capacitor 9 project layout
with those edits in place.

1. Commit the game. Then list any native edits the game made by hand, such as
   signing, extra Info.plist keys, Gradle changes or native code. You will port
   them in step 6.
2. Bump the versions above in both manifests, then run `pnpm install` at the
   game root.
3. Move `apps/mobile-capacitor/android` and `apps/mobile-capacitor/ios`
   outside the shell. Keep them; you will copy files back from them.
4. Rerun the initializer with the providers the game already uses:

   ```bash
   pnpm exec mpgd target init capacitor --game . --app-id <app id> --display-name "<name>" --providers <same providers>
   ```

5. Check that the initializer did the following. It installs the shell
   outside the workspace with pnpm's global virtual store turned off, then
   runs `cap add` and `cap sync`. After that it reapplies the kit's edits:
   - the Android manifest and Gradle changes;
   - the WorkManager keep rules in `android/app/proguard-rules.pro`;
   - push forwarding in `AppDelegate.swift`;
   - cold-start notification forwarding in the SwiftUI `SceneDelegate.swift`;
   - the push entitlement, the privacy manifest, the shared scheme and the
     smoke Info.plist.
6. Copy back what the game owns, from the old projects:
   - `android/app/google-services.json`;
   - `ios/App/App/GoogleService-Info.plist`, added to the App target in Xcode;
   - the hand-made edits from step 1.

   Port Swift code to the SwiftUI structure: URL handling belongs in
   `App.swift`, not in the scene delegate.
7. Build both platforms and test on devices:

   ```bash
   pnpm exec mpgd target build android <profile>
   pnpm exec mpgd target build ios <profile> --variant simulator
   ```

   On the devices, test the following:
   - purchases and their restore;
   - a notification tap that launches the app;
   - deep links;
   - the layout under the system bars;
   - a release build with R8.

## Migrating in place with `npx cap migrate`

`cap migrate` also produces a project that builds, but it is not written for
workspaces. Expect three issues:

- **Version ranges.** It rewrites the shell's pins to `^` ranges, and the
  initializer refuses ranges. Restore the exact versions before rerunning it.
- **Workspace install.** It installs dependencies in workspace mode, which
  points the native projects at the game root's `node_modules`. Rerunning the
  initializer reinstalls the shell on its own and repairs those paths.
- **Old scene delegate.** It keeps a scene delegate that has code of its own.
  A Capacitor 8 scene delegate creates a second window and takes URL delivery
  away from `App.swift`. The initializer warns when it finds one; remove the
  window setup and the URL handlers, or regenerate the iOS project instead.

## pnpm's global virtual store

With pnpm's global virtual store enabled, packages in `node_modules` are links
into a store shared by every project on the machine. Capacitor 9's `cap sync`
edits plugin files in `node_modules`, so it would change those shared copies.

- pnpm can also hard-link package files from its content store, which every
  project shares in the same way. The initializer installs the shell and runs
  its `cap` commands with the global virtual store off and with copy-on-write
  or copied package files (`packageImportMethod: clone-or-copy`).
- Target builds run `cap sync` on a staged copy of the shell, which gets its
  own copy of each Capacitor plugin.
- A game whose workspace includes the shell links the shell's packages on
  every root `pnpm install` too. Set both for the game in its
  `pnpm-workspace.yaml`:

  ```yaml
  enableGlobalVirtualStore: false
  packageImportMethod: clone-or-copy
  ```

- A shell installed earlier with hard links keeps them: pnpm reports it is
  up to date and does not reimport its files. The initializer gives each
  plugin's `Package.swift` a file of its own before it runs `cap`. Before you
  run `cap sync` yourself on such a shell, delete
  `apps/mobile-capacitor/node_modules` and install again.
- If you install the shell yourself, pass the same setting:

  ```bash
  pnpm --dir apps/mobile-capacitor install --ignore-workspace --config.enable-global-virtual-store=false --config.package-import-method=clone-or-copy
  ```

  A shell whose `package.json` takes versions from a catalog (`catalog:`)
  cannot be installed this way, because `--ignore-workspace` reads no
  catalog: rerun `mpgd target init capacitor`, which passes those entries to
  the shell install (see [Game development](GAME_DEVELOPMENT.md)).
