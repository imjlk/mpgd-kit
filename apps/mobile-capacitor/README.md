# MPGD Capacitor Shell

This shell receives the Phaser web build in `www/`.

The committed `android/` and `ios/` projects are Capacitor 9.1.1 `cap add`
output with the kit's native edits, the same ones `mpgd target init capacitor`
applies to a game's shell: backup and device-transfer opt-outs, the game app
category, the R8 keep rules for WorkManager, the iOS privacy manifest and
export-compliance key, and the cold-start notification forwarder in
`SceneDelegate.swift`.
`pnpm validate:capacitor-alignment` checks them.

Build and sync with `pnpm build:target android staging` or
`pnpm build:target ios staging --variant simulator`, which sync a staged copy.
Do not run `cap sync ios` here: Capacitor 9 rewrites each plugin's
`Package.swift` to a local path, and in this workspace that is the kit's own
`native-plugins/capacitor-game-services/Package.swift`.

## Notifications

This reference shell bundles no notification plugin, so a Capacitor gateway
running in it registers no notifications v2 provider and answers
`NOTIFICATIONS_V2_UNAVAILABLE`.
To try `@mpgd/adapter-capacitor/notifications` here (see the
[adapter README](../../adapters/capacitor/README.md#notifications-v2)):

- Install `@capacitor-firebase/messaging` (with `firebase`) and
  `@capacitor/local-notifications` 9.x, never `@capacitor/push-notifications`,
  then sync. Add the Firebase project files (`google-services.json`,
  `GoogleService-Info.plist`) and, on iOS, the Push Notifications capability.
- In `capacitor.config.ts`, set `plugins.FirebaseMessaging.presentationOptions`
  (for example `['badge', 'sound', 'alert']`) and
  `plugins.LocalNotifications.smallIcon`.
- This shell's Android manifest already drops the `SCHEDULE_EXACT_ALARM`
  permission that the local-notifications plugin merges into it
  (`<uses-permission android:name="android.permission.SCHEDULE_EXACT_ALARM" tools:node="remove" />`):
  the provider schedules inexact reminders only.
  `mpgd target init capacitor --providers notifications` adds the same line to
  a game-owned shell's newly generated Android project, and warns about an
  existing one that lacks it.
- To render Android advertising pushes with the opt-out action, declare the
  kit's messaging service in place of the messaging plugin's, inside
  `<application>` of `android/app/src/main/AndroidManifest.xml` (the
  manifest root already binds `xmlns:tools`):

  ```xml
  <service android:name="dev.mpgd.capacitor.AdvertisingMessagingService" android:exported="false">
      <intent-filter>
          <action android:name="com.google.firebase.MESSAGING_EVENT" />
      </intent-filter>
      <meta-data android:name="dev.mpgd.notifications.advertising_renderer" android:value="true" />
  </service>
  <service android:name="io.capawesome.capacitorjs.plugins.firebase.messaging.MessagingService" tools:node="remove" />
  ```

  This shell does not declare it, because it bundles no messaging plugin
  for the service to forward to. `mpgd target init capacitor --providers
  notifications` writes these lines into a newly generated Android project.
- This shell's `SceneDelegate` forwards a killed-app notification tap
  (`connectionOptions.notificationResponse`) to the notification-center
  delegate on the first `capacitorViewDidAppear`. Capacitor's stock scene
  delegate is empty and does not. `mpgd target init capacitor --providers
  notifications` adds the same forwarder to a game's shell.

A game created with `mpgd game create --providers notifications` is wired
already, and `mpgd target init capacitor --providers notifications` installs
the plugins into its game-owned shell; see the
[Firebase setup guide](../../docs/FIREBASE_NOTIFICATIONS.md).
