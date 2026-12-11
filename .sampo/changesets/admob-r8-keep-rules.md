---
npm/@mpgd/cli: patch (Fixed)
npm/@mpgd/adapter-capacitor: patch (Fixed)
---

A newly generated Capacitor shell no longer crashes at process start in a minified Android release build with AdMob 9; an existing shell needs two keep rules added by hand. AdMob 9's Google Mobile Ads Next-Gen SDK brings WorkManager 2.7.0 with Room 2.2.5, whose keep rules name reflectively created classes without members, and AGP 9 (`android.r8.strictFullModeForKeepRules`, on by default) removes their no-argument constructors. The release build then stopped before any activity with `Failed to create an instance of androidx.work.impl.WorkDatabase`, while debug builds started. `mpgd target init capacitor` now writes two keep rules into `android/app/proguard-rules.pro` of an Android project it generates, with or without AdMob:

```text
-keep class * extends androidx.room.RoomDatabase { <init>(); }
-keep class * extends androidx.work.InputMerger { <init>(); }
```

An existing shell is game-owned and is not rewritten: add the two rules by hand. A native Android build now prints a warning while a shell that installs `@capacitor-community/admob` and minifies its release under AGP 9 has them in no rules file that the `release` build type names in `proguardFiles`; the warning does not stop the build. A shell that sets `android.r8.strictFullModeForKeepRules=false` or `android.enableR8.fullMode=false` in `android/gradle.properties` is not checked, and neither is one whose AGP version, `minifyEnabled` value or rules files cannot be read from its Gradle scripts. The adapter README and `docs/CAPACITOR_9_MIGRATION.md` describe the rules and both failures.
