# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# If your project uses WebView with JS, uncomment the following
# and specify the fully qualified class name to the JavaScript interface
# class:
#-keepclassmembers class fqcn.of.javascript.interface.for.webview {
#   public *;
#}

# Uncomment this to preserve the line number information for
# debugging stack traces.
#-keepattributes SourceFile,LineNumberTable

# If you keep the line number information, uncomment this to
# hide the original source file name.
#-renamesourcefileattribute SourceFile

# Added by mpgd target init capacitor. WorkManager, which the Google Mobile Ads
# SDK of the AdMob plugin depends on, creates these classes by reflection.
# AGP 9 (android.r8.strictFullModeForKeepRules) removes the no-argument
# constructor of a class that a library keeps without naming members. A
# minified release build then stops at process start with "Failed to create an
# instance of androidx.work.impl.WorkDatabase", or fails its WorkManager jobs.
-keep class * extends androidx.room.RoomDatabase { <init>(); }
-keep class * extends androidx.work.InputMerger { <init>(); }
