# Store privacy disclosures

Google Play's **Data safety** form and the App Store's **App Privacy** answers
describe what the shipped app collects, including data its SDKs and its own
backend collect. The kit cannot answer them for a game: the answers depend on
which features the game turns on and on the game's own server. This page lists
what each kit feature sends off the device, so the answers can be filled in from
facts rather than guesses. Re-check it whenever the game adds an SDK.

Official references:

- Google Play: [Data safety section](https://support.google.com/googleplay/android-developer/answer/10787469)
  and [account deletion requirements](https://support.google.com/googleplay/android-developer/answer/13327111).
- Apple: [App privacy details](https://developer.apple.com/app-store/app-privacy-details/)
  and [privacy manifest files](https://developer.apple.com/documentation/bundleresources/privacy-manifest-files).

"Collected" means sent off the device to the developer or a third party. Data
the game keeps only on the device (local saves, the native secure credential
store) is not collected. Data processed only in memory still has to be entered
on Play, which marks it ephemeral. Every kit network call uses HTTPS, so
"encrypted in transit" is **yes** for kit features.

## Feature map

| Kit feature | Data sent off the device | Play Data safety type | App Store data type | Purpose | Linked to the player |
| --- | --- | --- | --- | --- | --- |
| Game services guest session (`@mpgd/game-services`, game-owned identity service) | Server-issued guest player ID, refresh token family, and the client-generated installation ID sent when the guest is issued | Personal info › **User IDs**; Device or other IDs for the installation ID | Identifiers › **User ID**; Identifiers › Device ID for the installation ID | App functionality | Yes |
| Sign-in (game-owned, later) | Provider account ID, maybe name or email | Personal info › User IDs (and Name / Email address if received) | Identifiers › User ID; Contact info › Name / Email Address if received | App functionality | Yes |
| Saves, progress, leaderboards (game services) | Save data, scores, leaderboard entries | App activity › **Other user-generated content** or **Other actions** | User Content › **Gameplay Content**; Usage Data › **Product Interaction** for scores | App functionality | Yes |
| Purchases (Play Billing / StoreKit plugins, backend ledger) | Product IDs, store transaction IDs, Google Play purchase tokens (verified with Google, stored only as a digest), obfuscated account ID or app account token | Financial info › **Purchase history** | Purchases › **Purchase History** | App functionality, fraud prevention | Yes |
| Rewarded ads ledger (AdMob SSV) | Reward claim records, placement, player ID | App activity › Other actions | Usage Data › Product Interaction | App functionality, fraud prevention | Yes |
| Google Mobile Ads SDK (AdMob, opt-in) | Advertising ID (Android, unless removed), IP address, device and app information, ad interactions | Device or other IDs; App activity › App interactions; App info and performance › Diagnostics; disclose **shared** with Google | Identifiers › **Device ID** whenever the shipped SDK collects a device identifier (the IDFA after ATT consent, or the app- or developer-scoped identifiers Google lists), not only with ATT; Usage Data › **Advertising Data**; Diagnostics | Advertising or marketing, analytics, fraud prevention | Depends on consent and ATT; see Google's [Play](https://developers.google.com/admob/android/privacy/play-data-disclosure) and [App Store](https://developers.google.com/admob/ios/privacy/data-disclosure) disclosure guides |
| UMP consent (AdMob) | Consent choice | Not separately listed | Not separately listed | Compliance | — |
| Push notifications (FCM, `@capacitor-firebase/messaging`) | FCM registration token, Firebase installation ID, notification consent records on the game server | Device or other IDs; App activity › Other actions for consent records | Identifiers › Device ID; Usage Data › Other Usage Data for consent records | App functionality; Developer's advertising or marketing for advertising topics | Yes |
| Game server logs (Cloudflare Worker) | IP address, user agent, request metadata | App info and performance › Diagnostics; mark it ephemeral if it is only processed in memory and not stored | Diagnostics › Other Diagnostic Data if stored | Security, fraud prevention | Usually no |
| Crash reporting (Firebase Crashlytics, opt-in `--providers crash-reporting`) | Stack traces and app state at a crash, device and OS metadata, the Crashlytics installation UUID, the Firebase installation ID (from the Firebase installations SDK that Crashlytics depends on), non-fatal JavaScript error reports, and the custom keys and breadcrumbs the game adds (the kit adds target, build id, app version and adapter; never the player ID) | App info and performance › **Crash logs**, **Diagnostics** for non-fatal reports; **Device or other IDs** for the Firebase installation ID and the Crashlytics installation UUID, in every shell with Crashlytics | Diagnostics › **Crash Data**, **Other Diagnostic Data** for non-fatal reports; Identifiers › Device ID for the Firebase installation ID, as for push | Play: Analytics; App Store: App Functionality (Apple lists "minimize app crashes" there) | No, while no user ID is set; see below |
| Analytics (`@mpgd/analytics`) | **Nothing by default**: the package defines events and sinks but sends nothing until the game adds a transport. | Depends on the transport | Depends on the transport | Analytics | Depends |
| Platform analytics (`gateway.analytics`) | **Nothing by default**: a target without host analytics drops the logs. On Apps in Toss, the log names and the bounded parameters the game sends (never a player, account or room id, or a score; see [platform analytics](PLATFORM_ANALYTICS.md)); the Toss SDK adds the player's anonymous key | Not a Play or App Store target | Not a Play or App Store target | Analytics | Apps in Toss: through the anonymous key the SDK adds, not a kit player ID |
| Platform analytics on Android and iOS (Google Analytics for Firebase, opt-in `--providers analytics`) | **Nothing until the game turns collection on.** Then the game's log names and bounded parameters, the events Firebase logs on its own (first open, sessions, screens, engagement), device and app information, Firebase's app instance ID and installation ID, and the advertising ID unless the shell turns that off | Device or other IDs; App activity › **App interactions**; check Firebase's list for the rest | Identifiers › **Device ID**; Usage Data › **Product Interaction**; check Firebase's list for the rest | Analytics; Advertising or marketing when the property is linked to Google Ads or AdMob | Not to a kit player ID: the kit never sets a user ID. Firebase's own identifiers apply |
| Play Integrity (Android, opt-in `--providers play-integrity`) | **Nothing until the game requests a token.** Then Google Play receives the request hash the game chose, the app's package name, version and signing certificate, a device attestation, and the Play licence status of the signed-in account; the game server receives the encrypted token and has Google decode it | Follow Google's data safety guidance for the Play Integrity API; the kit adds no data of its own | Not an App Store feature (Android only) | Security, fraud prevention | Not by the kit: the token is bound to a request hash, and the kit's log event carries no player ID |
| Haptic feedback (opt-in `--providers haptics`) | **Nothing.** On Android the plugin adds the `VIBRATE` permission, which is granted without a prompt | Not listed | Not listed | — | — |

Notes:

- **Account deletion.** Play requires deletion in the app and through a web
  link entered in the Data safety form for apps that let players create an
  account; Apple requires in-app deletion and says automatically created
  ("guest") accounts count. The kit's server-issued guest is such an
  account. The kit ships the route, the starter's Delete account entry, and
  `legal/delete-account.html`
  ([account deletion](./GAME_SERVICES_BACKEND.md#account-deletion)). For the
  Data safety form's deletion questions:
  - "Users can request that data be deleted": **yes**, in the app and at the
    Delete account URL (`https://<legal site>/delete-account/`).
  - What is deleted: the player account and sessions, scores and
    leaderboard entries, rewarded-ad records, notification tokens, settings
    and consent records. Only the stores with a registered
    `PlayerDataEraser` are erased (the kit registers one for each store it
    ships): a game that keeps its own player data (saves, profiles, chat,
    its own tables) must register an eraser for each such dataset before it
    answers this question for them, or list them as kept.
  - What is kept, why, and for how long: purchase records (product, store
    transaction and order ids, dates) for **5 years** from the purchase or
    its last refund, whichever is later, for payment and supply record
    obligations (the kit's default follows Korea's E-Commerce Act decree
    art. 6(1); confirm with counsel whether and how it applies to the
    game's developer) and to stop the same store purchase from being used
    twice; kept separately and without the player id, then purged. Kept
    records are detached, not anonymous: the store's order id still
    identifies the purchase. Server logs for the host's log retention.
  For App Privacy, Apple asks no separate deletion question; the in-app
  entry and the privacy policy's deletion section cover the guideline.
- **Crash reporting.** Firebase lists what Crashlytics collects for
  [Play](https://firebase.google.com/docs/android/play-data-disclosure) and
  [App Store](https://firebase.google.com/docs/ios/app-store-data-collection)
  answers, and leaves the category choice to the developer; the row above is
  the kit's reading of Play's
  [data types](https://support.google.com/googleplay/android-developer/answer/10787469)
  and Apple's [definitions](https://developer.apple.com/app-store/app-privacy-details/).
  Firebase states that Crashlytics depends on the Firebase installations
  SDK, which generates and collects a per-installation identifier (the
  Firebase installation ID), and that Crashlytics uses it only to rotate its
  own installation UUID
  ([Play data disclosure](https://firebase.google.com/docs/android/play-data-disclosure)).
  Because that SDK ships in every shell with Crashlytics, declare
  "Device or other IDs" for the Firebase installation ID and the
  installation UUID whether or not the game also sends notifications, and
  answer the App Store's Identifiers › Device ID for the Firebase
  installation ID the same way the push row does. The kit never calls Crashlytics `setUserId` and redacts
  messages ([crash reporting](./CRASH_REPORTING.md#what-a-report-carries)),
  so reports are not linked to the player; a game that adds a user ID or
  player data to keys or logs must answer "linked" and list that data. When
  the game turns collection off until the player agrees
  ([consent](./CRASH_REPORTING.md#the-players-choice)), the Play form may
  mark crash data as optional.
- **Platform analytics on Android and iOS.** Firebase lists what Google
  Analytics collects for
  [Play](https://firebase.google.com/docs/android/play-data-disclosure) and
  [App Store](https://firebase.google.com/docs/ios/app-store-data-collection)
  answers; the row above is the kit's reading and names only the types every
  such app has, so read Firebase's list for the SDK version the shell ships.
  The gateway keeps collection off until the game calls
  `setCollectionEnabled(true)`
  ([platform analytics](PLATFORM_ANALYTICS.md#android-and-ios)), so a game
  that asks first may mark the data optional on Play. Linking the Firebase
  property to Google Ads or AdMob adds an advertising purpose, and the
  advertising ID answer then follows the shell's manifest, not the kit.
- **Play Integrity.** Google describes what the API collects in its
  [overview](https://developer.android.com/google/play/integrity/overview);
  the row above is the kit's reading, and the Data safety form is the
  developer's to answer. The request hash must be a digest, never an
  identifier in the clear, and Google's terms forbid using verdicts to
  fingerprint or track a player or a device, so act on a verdict for the
  request at hand and keep only aggregate counts
  ([Play Integrity](PLAY_INTEGRITY.md#privacy-and-data-safety)).
- **App Store tracking.** The kit does no tracking and never shows the App
  Tracking Transparency prompt, so "Used to track you" is **no** for kit
  features. A game that turns on personalized AdMob ads using the IDFA, or any
  other cross-app tracking, must add ATT and answer the tracking questions.
- **Advertising ID on Play.** A shell without AdMob removes
  `com.google.android.gms.permission.AD_ID` from the merged manifest, so the
  Play Console advertising ID question is "no". With AdMob the permission is
  declared and the answer is "yes" (see the [AdMob guide](https://github.com/imjlk/mpgd-kit/blob/main/adapters/capacitor/README.md#opt-in-admob-rewarded-ads)).

## iOS privacy manifest

Kit shells bundle an app-level `PrivacyInfo.xcprivacy` (`ios/App/App/`) that
declares no tracking, no tracking domains, no collected data types, and no
required-reason APIs, because the App target's own code (AppDelegate,
SceneDelegate) uses none. Capacitor core ships its own manifest, and
`@mpgd/capacitor-game-services` declares its `UserDefaults` use (reason
`CA92.1`) in the plugin's manifest. Xcode merges these into the app's privacy
report (Product › Archive, then Generate Privacy Report in the Organizer).

When the game's own native code calls a
[required-reason API](https://developer.apple.com/documentation/bundleresources/describing-use-of-required-reason-api)
(file timestamps, system boot time, disk space, active keyboards,
`UserDefaults`), add it to the app manifest with its reason. Third-party SDKs
(Firebase, Google Mobile Ads) ship their own manifests for their own
collection; Apple requires them for the SDKs on its commonly used SDK list.
For the data the game itself collects (for example the player ID, purchase
history, and gameplay data its server receives), add an entry to the app
manifest's `NSPrivacyCollectedDataTypes` for each type, as Apple's
[describing data use](https://developer.apple.com/documentation/bundleresources/describing-data-use-in-privacy-manifests)
asks. The kit's manifest leaves that array empty only because the kit-owned
shell code collects nothing; a game that uses game services fills it in. Then
compare Xcode's privacy report with the App Store answers.

## What the kit does not decide

- Age rating questionnaires (IARC on Play, App Store age rating), the Play
  target audience and Families program, and whether the game is directed at
  children.
- The legal entity in the privacy policy, and retention periods beyond the
  kit's own (purchase records: 5 years; everything else: deleted with the
  account).
- Region-specific rules beyond the Korean advertising-message consent the
  notifications runtime implements (see [notifications](./NOTIFICATIONS.md)).
