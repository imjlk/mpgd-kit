# Mobile launch checklist (Google Play and the App Store)

For a game made with the kit that ships through the Capacitor shell to Google
Play and the App Store (iPhone and iPad) at the same time. Work top to bottom;
each step says what the kit does, what you do in a console, and what to answer
where the kit knows the answer. Items marked **(open: …)** are not covered by
the kit yet and name the change that will cover them.

Facts below were checked against the stores' documentation on 2026-10-25;
the stores change their rules, so re-check the linked pages before you submit.

## 0. Requirements that change over time

- **Android target API.** From 31 August 2026 new apps and updates must target
  API 36 ([Play target API](https://support.google.com/googleplay/android-developer/answer/11926878)).
  The kit shell, on Capacitor 9, targets and compiles against 37
  (`android/variables.gradle`); a Capacitor 8 shell uses 36.
- **Xcode and SDK.** From 28 April 2026 App Store uploads need Xcode 26 and the
  iOS 26 SDK ([Apple upcoming requirements](https://developer.apple.com/news/upcoming-requirements/)).
  The kit's CI and generated workflow use the `xcode-27` image (Xcode 27,
  which Capacitor 9 needs).
- **Android 16 large screens.** Apps targeting API 36 lose orientation locks on
  tablets and foldables unless they declare themselves games
  ([behavior changes](https://developer.android.com/about/versions/16/behavior-changes-16)).
  New kit shells set `android:appCategory="game"`.
- **iPadOS 26.** `UIRequiresFullScreen` is deprecated; Apple asks iPad apps to
  support every orientation ([TN3192](https://developer.apple.com/documentation/technotes/tn3192-migrating-your-app-from-the-deprecated-uirequiresfullscreen-key)).
  Kit shells list all four iPad orientations.
- **16 KB memory pages (Android).** Apps targeting API 35+ that ship native
  code must support 16 KB pages on Google Play; from 1 February 2027 updates
  that do not cannot be released ([page sizes](https://developer.android.com/guide/practices/page-sizes)).
  The shell has no native libraries of its own, but AdMob or Firebase may add
  some. Check the release AAB's zip alignment with
  `bundletool dump config --bundle=app-release.aab | grep alignment`
  (`PAGE_ALIGNMENT_16K` is what you want; `PAGE_ALIGNMENT_4K` means the
  native libraries are 4 KB aligned) and the libraries' ELF alignment with
  the APK Analyzer. The kit does not check this. A `rehearsal-archive` build
  names its unsigned bundle `app-rehearsal-unsigned.aab`.

## 1. Accounts and keys

Keep every key out of Git (the generated `.gitignore` ignores `*.p12`, `*.p8`,
`*.mobileprovision`, `*.keystore`, `*.jks`, `*.pepk`) and supply them through
`mise` or CI secrets ([native deploy run](./NATIVE_DEPLOY_RUN.md#credential-references)).

Google:

- [ ] Google Play developer account, identity verified. Personal accounts
      created after 13 November 2023 must run a **closed test with at least 12
      testers opted in for 14 days in a row** before they can apply for
      production access ([testing requirements](https://support.google.com/googleplay/android-developer/answer/14151465)).
      Start it early.
- [ ] Upload keystore (`MPGD_ANDROID_UPLOAD_*`) and its certificate SHA-256
      (`MPGD_ANDROID_UPLOAD_CERT_SHA256`). Enrol the app in Play App Signing
      in the console; Google keeps the app-signing key.
- [ ] A Google Cloud service account added to Play Console users: release
      manager rights for uploads, plus financial data for purchase
      verification (the Worker's `GAME_SERVICES_GOOGLE_PLAY_PUBLISHER_AUTH`
      service binding, see [game services backend](./GAME_SERVICES_BACKEND.md)).
- [ ] Firebase project with the Android and iOS apps, `google-services.json`
      and `GoogleService-Info.plist` committed, an FCM service-account key in
      the Worker ([Firebase notifications](./FIREBASE_NOTIFICATIONS.md)).
- [ ] AdMob account, app IDs and ad units per platform, publisher ID for
      `app-ads.txt` (only if the game shows ads).

Apple:

- [ ] Apple Developer Program membership, Team ID, an App ID with Push
      Notifications and In-App Purchase.
- [ ] Apple Distribution certificate (.p12 and password) and an App Store
      provisioning profile for the bundle ID.
- [ ] App Store Connect app record (numeric app ID), an internal TestFlight
      group ID, and an App Store Connect API key (.p8, key ID, issuer ID).
- [ ] In-App Purchase key for the App Store Server API, `appAppleId`, and
      Apple root certificates in the Worker ([game services backend](./GAME_SERVICES_BACKEND.md)).
- [ ] APNs auth key uploaded to Firebase.
- [ ] Paid Apps agreement, tax and banking in App Store Connect.

Cloudflare:

- [ ] Worker with a D1 database and the cron trigger (Workers Paid plan),
      secrets set ([Cloudflare Worker deploy](./CLOUDFLARE_WORKER_DEPLOY.md)).
- [ ] Legal site (privacy, terms, support) on the domain you will enter as the
      developer website / marketing URL, so `app-ads.txt` sits at its root.

## 2. Game configuration

- [ ] `mpgd.game.json` → `native.orientation`: the game's design orientation
      (`portrait`, `landscape` or `any`). It drives the iPhone orientations
      and the Android launcher's `screenOrientation`.
- [ ] `mpgd.targets.json` → ios `metadata.iosDeviceFamily`: `universal`
      (default, iPhone and iPad) or `iphone`. With iPad you must upload iPad
      screenshots and test on an iPad (layout, letterboxing, rotation
      prompt); App Review uses an iPad for universal apps.
- [ ] `mpgd.targets.json` → android `metadata.packageId`, ios
      `metadata.bundleId`, `displayName` for both. A game with another
      launcher name in some languages declares each one in the android
      target's `metadata.localizedDisplayNames`
      ([Android names by language](./GAME_DEVELOPMENT.md#android-names-by-language)).
- [ ] Catalog products (`packages/catalog/catalog.json` or the game's copy)
      with the store SKUs, and `mpgd.store-listings.json` with each
      product's titles, descriptions and prices. `mpgd store products plan`
      then `apply --approve` creates the Google Play one-time products and
      the App Store Connect in-app purchases (`--store google-play`,
      `--store app-store`; [store product sync](./STORE_PRODUCT_SYNC.md)).
- [ ] Ads: `ads.admob.publisherId` in `mpgd.game.json` if AdMob is used;
      `ads.admob.advertisingId: "removed"` only for a deliberate
      no-advertising-ID policy such as a child-directed game. Decide who the
      ads are for: the AdMob provider's `audience` option tags requests for a
      child or a player under the age of consent, and personalized ads need the
      advertising ID permission and a game-owned age question
      ([audience](https://github.com/imjlk/mpgd-kit/blob/main/adapters/capacitor/README.md#audience-and-personalized-ads)).

## 3. Native shell

```sh
pnpm exec mpgd target init capacitor --game . \
  --app-id dev.example.mygame --display-name "My Game" \
  --icon-source public/icon.png \
  --backend-url https://api.example.com \
  --providers play-billing,storekit,notifications
```

A newly generated shell gets the store settings below. A shell generated
before this kit version keeps its files; `mpgd target build android|ios
production` prints what it lacks and fails on contradictions
([store-facing shell settings](./GAME_DEVELOPMENT.md#store-facing-shell-settings)).
`mpgd target shell doctor` lists the same gaps without building, and
`mpgd target shell migrate --apply` writes the edits a new shell gets
([checking and migrating a native shell](./NATIVE_SHELL_DOCTOR.md)).

- [ ] iOS `Info.plist`: `ITSAppUsesNonExemptEncryption` = `false` (the kit
      only uses HTTPS and OS crypto,
      [exempt](https://developer.apple.com/documentation/security/complying-with-encryption-export-regulations);
      set `true` and answer the questions if the game adds its own
      encryption), `arm64` device capability, orientations.
- [ ] iOS `PrivacyInfo.xcprivacy` bundled in the App target.
- [ ] Android: launcher orientation, `android:appCategory="game"`, and the
      advertising ID permission declared with AdMob or removed without it.
- [ ] Crash reporting (add `crash-reporting` to `--providers`): the
      Crashlytics plugin in the shell, the Crashlytics Gradle plugin in the
      Android project (an existing project gets the two lines by hand), and
      the iOS dSYM upload: `mpgd deploy run` records and uploads the dSYMs of
      each App Store build; check `symbolUploads` in `mpgd deploy status` and
      retry a failure with `mpgd deploy symbols`
      ([crash reporting](./CRASH_REPORTING.md#symbols)).
- [ ] Analytics (optional; add `analytics` to `--providers`): the Firebase
      Analytics plugin in the shell, Firebase's collection default off in both
      native projects (an existing project gets the line by hand), a consent
      step that calls `setCollectionEnabled`, and the analytics rows of the
      privacy answers
      ([platform analytics](./PLATFORM_ANALYTICS.md#android-and-ios)).
- [ ] Play Integrity (optional, Android; add `play-integrity` to
      `--providers`): the Cloud project linked in Play Console, its number in
      the Android gateway, the service-account key as a Worker secret, the
      server verifying in observe-only mode with its log event recorded, a
      check on a Play-installed build, and the Data safety answer
      ([Play Integrity](./PLAY_INTEGRITY.md)).
- [ ] Vibration (optional; add `haptics` to `--providers`): the Haptics plugin
      in the shell, a switch in the game's settings, and each effect felt on an
      Android phone and an iPhone ([haptic feedback](./HAPTICS.md)).
- [ ] Capacitor is 9.2.0 or later, 8.7.0 or later on 8.4 to 8.6, or 8.3.9 or
      later on 8.0 to 8.3, in the game and in the shell. Older releases let an
      embedded frame call the native bridge
      ([details](./CAPACITOR_9_MIGRATION.md#security-floor-for-both-majors));
      `mpgd target shell doctor` warns about one.
- [ ] R8 (Capacitor 9 shells, or a Capacitor 8 game that turns
      `minifyEnabled` on): test the release build on a device, since R8 can
      strip what a plugin reaches by reflection; `mpgd deploy run`
      records `mapping.txt` with the build and sends it to Play; do not pass
      another `--mapping-file` to `deploy submit`
      ([R8 mapping](./GOOGLE_PLAY_RELEASES.md#r8-mapping-deobfuscation-file)).
      With AdMob, `android/app/proguard-rules.pro` keeps the constructors
      WorkManager creates by reflection, or the release build crashes at
      process start; a newly generated shell has the two rules, an older one
      needs them by hand, and under AGP 9 `mpgd target build android`
      warns without them
      ([keep rules](./CAPACITOR_9_MIGRATION.md#keep-rules-for-the-minified-release)).
- [ ] AdMob only: Android `com.google.android.gms.ads.APPLICATION_ID`
      meta-data, iOS `GADApplicationIdentifier` and `SKAdNetworkItems`
      ([AdMob setup](https://github.com/imjlk/mpgd-kit/blob/main/adapters/capacitor/README.md#opt-in-admob-rewarded-ads)).
      The kit never shows the ATT prompt; add it only if the game tracks.
- [ ] Push: Firebase files (`google-services.json`,
      `GoogleService-Info.plist` in the App target) and the APNs key in
      Firebase. On iOS, a shell generated with `--providers notifications`
      has the `aps-environment` entitlement, the AppDelegate token
      forwarding and the cold-start tap forwarder; an older shell needs the
      steps the initializer prints, and `mpgd target build ios production`
      fails until it has all three
      ([Firebase notifications](./FIREBASE_NOTIFICATIONS.md#4-ios)).
- [ ] Android advertising push (only if a topic is `advertising` and maps
      to `android`): the manifest declares the kit's
      `dev.mpgd.capacitor.AdvertisingMessagingService` and removes the
      messaging plugin's service, `notifications/deployment.json` sets
      `shellRendersAdvertising: true`, and the Capacitor provider gets
      `advertisingRenderer` (a shell newly generated with `--providers notifications`
      has all three, and `mpgd target build` does not check them;
      [Firebase notifications](./FIREBASE_NOTIFICATIONS.md#3-android)).
      Without them the backend sends Android installations no advertising
      under the Korean rules.

## 4. Backend

- [ ] Worker deployed with D1 and the cron, the guest identity Worker
      deployed and bound ([Guest Identity Worker](./CLOUDFLARE_WORKER_DEPLOY.md#guest-identity-worker)),
      purchase verification for Play and the App Store, AdMob
      SSV if ads grant rewards ([game services backend](./GAME_SERVICES_BACKEND.md),
      [AdMob SSV](./ADMOB_SSV.md)).
- [ ] App Review buys with sandbox accounts against your production backend:
      build the iOS verifier Worker's purchase verifier with
      `sandboxPurchases: { mode: 'grant', signedTransactionVerifier }` (a
      sandbox-scoped Apple verifier). Sandbox grants keep
      `appStoreEnvironment: 'Sandbox'`; leave them out of revenue reports
      ([App Review and TestFlight purchases](./GAME_SERVICES_BACKEND.md#app-review-and-testflight-purchases-on-a-production-backend)).
      Leave Family Sharing off for the game's In-App Purchases in App Store
      Connect: family-shared transactions are refused.
- [ ] Apply D1 migration `0009_store_server.sql` before deploying the Worker
      version that has the store server code, and enable the cron trigger
      `* * * * *` (Workers Paid): it retries owed Play acknowledges and
      consumes within Play's 3-day window and sweeps Play voided purchases
      every `MPGD_GOOGLE_PLAY_VOIDED_SWEEP_MINUTES` (60)
      ([runbook](./CLOUDFLARE_WORKER_DEPLOY.md#store-refunds-and-play-finalization)).
      Both need the in-Worker Play boundary
      (`GAME_SERVICES_GOOGLE_PLAY_PACKAGE_NAME` with
      `GAME_SERVICES_GOOGLE_PLAY_PUBLISHER_AUTH`).
- [ ] App Store Connect → App Information → App Store Server Notifications:
      Version 2, Production Server URL
      `https://<worker>/app-store/notifications/v2`, Sandbox Server URL
      `https://<worker>/app-store/notifications/v2/sandbox`. Bind
      `GAME_SERVICES_APP_STORE_NOTIFICATION_VERIFIER` (the iOS verifier
      Worker's `AppStoreNotificationVerifier` entrypoint) and set
      `GAME_SERVICES_APP_STORE_BUNDLE_ID`; allow `17.0.0.0/8` if the host
      filters by IP. Refunds revoke grants; a refund reversal is logged at
      warn for support to re-grant
      ([re-granting](./GAME_SERVICES_BACKEND.md#re-granting-after-a-refund-reversal)).
- [ ] App Store refund registry: apply D1 migration
      `0011_app_store_revocations.sql`, then set
      `GAME_SERVICES_APP_STORE_REVOCATION_REGISTRY = "true"` so the
      notifications route records every refund (recommended in the default
      `server-api` mode too). Required before the iOS verifier Worker runs
      `offline-only`: bind it to this Worker's
      `GameServicesAppStoreRevocations` entrypoint, pass
      `createAppStoreRevocationLookupOverBinding` as `revocations`, and
      keep `clockSkewMs` (5 minutes by default) above the clock difference
      to Apple. Optionally set
      `GAME_SERVICES_APP_STORE_REVOCATION_RETENTION_MS` (at least
      `maxSignedAgeMs + clockSkewMs`) so the cron prunes old rows
      ([revocation registry](./CLOUDFLARE_WORKER_DEPLOY.md#app-store-revocation-registry-offline-only-purchases)).
- [ ] Play Console → Users and permissions: give the publisher service
      account financial access ("View financial reports" in Google's API
      docs; the Console label may differ) for the Voided Purchases API, and
      "Manage orders and subscriptions" for server-side acknowledge and
      consume.
- [ ] Optional, faster Play refunds: Google Play real-time developer
      notifications to `POST https://<worker>/google-play/rtdn`. A Pub/Sub
      topic with Pub/Sub Publisher granted to
      `google-play-developer-notifications@system.gserviceaccount.com`, an
      authenticated push subscription (service account and audience set,
      exponential retry), the topic under Play Console → Monetize →
      Monetization setup → Real-time developer notifications, then
      **Send Test Message** answered `200`. Set
      `GAME_SERVICES_GOOGLE_PLAY_RTDN_AUDIENCE` and
      `GAME_SERVICES_GOOGLE_PLAY_RTDN_SERVICE_ACCOUNT` to the subscription's
      ([setup](./CLOUDFLARE_WORKER_DEPLOY.md#google-play-real-time-developer-notifications)).
      It needs the in-Worker Play boundary above: each void is confirmed
      with the Voided Purchases API before it is revoked (one query per
      voided notification, from the same daily quota as the sweep). Keep the
      voided purchases sweep on: RTDN is the fast path, the sweep the
      backstop for a lost push.

## 5. Identity and account deletion

- [ ] A server session for purchases: StoreKit and Play purchases are bound
      to the server player, and the native shell's local player binds
      nothing. Deploy the reference guest identity Worker
      (`apps/game-identity-worker`: D1, the `IDENTITY_ISSUE_RATE_LIMITER`
      binding, and the hourly purge cron, all commented in its
      `wrangler.toml`), bind
      the game-services Worker's `GAME_SERVICES_INGRESS_AUTH`,
      `GAME_SERVICES_NOTIFICATIONS_AUTH` and
      `GAME_SERVICES_GOOGLE_PLAY_ACCOUNT_BINDING` to it, have the iOS verifier
      Worker resolve `appAccountToken` through its `AppStoreAccountBinding`,
      and set `VITE_MPGD_IDENTITY_URL` in the game's production build
      ([Guest Identity Worker](./CLOUDFLARE_WORKER_DEPLOY.md#guest-identity-worker)).
      A guest who logs out, or stays away longer than the inactivity window
      (`IDENTITY_REFRESH_IDLE_DAYS`, 180 by default), comes back as a new player: restored non-consumables are granted to it too (below),
      consumables and progress do not until account linking exists; say so in
      the game's support copy.
- [ ] Before selling non-consumables, keep restore sharing on (the
      reference Worker's default): a reinstall on Android, a new device, a
      second device, or a logout makes a new guest, the store returns the
      purchase bound to the buyer's guest, and a verified restore grants
      `REMOVE_ADS` to the new guest too, up to
      `GAME_SERVICES_RESTORE_MAX_HOLDERS` guests per purchase (5 by default).
      Consumables and subscriptions are never shared; say in the support copy
      that consumables and progress stay with the old guest until account
      linking exists
      ([reinstalls and new devices](./CLOUDFLARE_WORKER_DEPLOY.md#reinstalls-and-new-devices-restore-sharing)).
      With `GAME_SERVICES_RESTORE_SHARING = "refuse"` the restore is refused as
      another account's purchase (409 `PURCHASE_BOUND_TO_ANOTHER_ACCOUNT`,
      reason `GOOGLE_PLAY_ACCOUNT_MISMATCH` / `APP_STORE_ACCOUNT_TOKEN_MISMATCH`):
      then do not sell non-consumables.
- [ ] Account deletion. Play requires deletion in the app and through a
      web link for apps that create accounts
      ([Play account deletion](https://support.google.com/googleplay/android-developer/answer/13327111));
      the App Store requires in-app deletion (guideline 5.1.1(v)), guest
      accounts included
      ([Apple](https://developer.apple.com/support/offering-account-deletion-in-your-app/)).
      The kit provides the route, the starter's Delete account entry, and the
      web page ([account deletion](./GAME_SERVICES_BACKEND.md#account-deletion)):
      - [ ] Apply migration `0010_account_deletion.sql` (and the identity
            Worker's `0002_account_deletion.sql`) and bind
            `GAME_SERVICES_ACCOUNT_DELETION` to the identity Worker's
            `AccountDeletion` entrypoint, and set the secret
            `GAME_SERVICES_ACCOUNT_DELETION_TOMBSTONE_KEY`; the route
            answers `503` without either.
            The same binding verifies the deletion confirmation the client
            sends, so a stolen access token alone cannot delete an account.
            The cron (above) finishes pending erasures and purges kept
            purchase records after five years; without it neither happens.
      - [ ] Register a `PlayerDataEraser` for every player dataset the game
            adds on its server (only registered erasers run).
      - [ ] Fill in `legal/delete-account.html` (every `[REPLACE: …]`: the
            developer name as on the store listing, the in-game path, how a
            player without the game asks, and your processing time), run
            `pnpm exec mpgd legal build`, and deploy the site.
      - [ ] Play Console → App content → Data safety → Delete account URL:
            `https://<legal site>/delete-account/`.
      - [ ] Decide how support handles a web request (the operator calls the
            Worker's `GameServicesAccountDeletion` entrypoint) and how a
            player without a player ID or order number is identified.

## 6. Legal pages and privacy answers

- [ ] Fill in `legal/privacy.html` (every `[REPLACE: …]`, and delete what
      the game does not do), `terms.html`, `support.html`; run
      `pnpm exec mpgd legal build` (it warns while `[REPLACE:` markers remain)
      and deploy the site.
      `app-ads.txt` is served from `ads.admob.publisherId` or
      `legal/app-ads.txt`.
- [ ] Answer Play **Data safety** and App Store **App Privacy** from
      [store privacy disclosures](./STORE_PRIVACY_DISCLOSURES.md).

## 7. Build, version, upload

```sh
pnpm exec mpgd deploy init --game .   # once: writes mpgd.deploy.json (credential variable names only)
pnpm exec mpgd deploy plan --game . --profile beta --targets android,ios --out ../release-plan.json
pnpm exec mpgd deploy doctor --game . --profile beta
pnpm exec mpgd deploy run --plan ../release-plan.json \
  --game-id mygame --game-version 1.0.0 --release beta-001 \
  --initial-ledger ./initial-ledger.json --approve   # first release only
pnpm exec mpgd deploy status --game . --game-id mygame --release beta-001
```

- [ ] `deploy run` reserves the next `versionCode` / build number on the
      `release-state` branch and stamps them into the build; you do not commit
      them ([versioning](./MULTI_TARGET_RELEASE_VERSIONING.md#stamping-the-reserved-version-numbers)).
- [ ] Android goes to the **internal** track by default. `--track`,
      `--status draft|completed|inProgress`, `--user-fraction`,
      `--release-notes` and `--confirm-production` target closed, open and
      production tracks; `mpgd deploy rollout` updates, halts, resumes or
      completes a staged rollout ([Play releases](./GOOGLE_PLAY_RELEASES.md)).
- [ ] Production gets the build that passed closed testing:
      `mpgd deploy promote --from <closed track> --to production` releases
      that version code without uploading or rebuilding
      ([promote](./GOOGLE_PLAY_RELEASES.md#promoting-a-tested-release-deploy-promote)).
- [ ] The first upload of a never-published app is committed as a **draft**
      (Play accepts nothing else); roll that draft out once in Play Console
      ([draft apps](./GOOGLE_PLAY_RELEASES.md#draft-apps)).
- [ ] iOS goes to an internal TestFlight group. The submission reports
      `action-required` while TestFlight waits for the export-compliance
      answer ([TestFlight](./TESTFLIGHT_INTERNAL_SUBMISSION.md)). Once it is
      `testflight-ready`, `mpgd deploy testflight distribute --groups
      <ids or names> --what-to-test <file> --beta-review <file> --approve`
      adds external groups, sets What to Test, and submits the build for
      TestFlight App Review; `mpgd deploy testflight status` reports
      `waiting-for-review`, `approved`, `rejected` or `not-needed`
      ([external testing](./TESTFLIGHT_INTERNAL_SUBMISSION.md#external-testing-and-testflight-app-review)).
- [ ] Push (shells with `--providers notifications`): the iOS store build
      reads the signed IPA's entitlements and fails unless `aps-environment`
      is `production`. The shell's entitlements file says `development`, and
      Xcode signs the value from the App Store profile. When the build fails,
      either the profile lacks Push Notifications (enable it on the App ID,
      then regenerate the profile) or the export used a development profile
      ([Firebase notifications](./FIREBASE_NOTIFICATIONS.md#4-ios)).
- [ ] CI: `pnpm exec mpgd deploy workflow init` writes a game-owned workflow
      ([native deploy CI](./GAME_NATIVE_DEPLOY_CI.md)).

## 8. Console-only steps

Google Play Console:

- [ ] Create the app. Store listing (title, descriptions, icon, feature
      graphic, phone and tablet screenshots, contact website = the legal
      site): `mpgd store presence plan --store google-play --out <plan>` and
      `apply --plan <plan> --approve` write them from
      `mpgd.store-presence.json` after the first bundle is uploaded
      ([store page sync](./STORE_PRESENCE_SYNC.md)); the privacy policy URL
      under App content stays in the console. Clear the plan's `warning`
      lines first: Play's default language needs an icon, a feature graphic
      and at least 2 screenshots to publish (the sync asks for 2 phone
      screenshots), and tablet screenshots are recommended. They warn but
      do not block `apply`.
- [ ] Content rating (IARC questionnaire), target audience and content,
      ads declaration ("contains ads" if AdMob), advertising ID declaration
      (matches the manifest, see above), app access (instructions if review
      needs a sign-in), data safety, government apps / financial features /
      health declarations ("no" for a typical game).
- [ ] In-app products with prices: `mpgd store products apply` creates and
      activates them ([store product sync](./STORE_PRODUCT_SYNC.md)); the
      payments profile and license testers stay in the console.
- [ ] Closed test with 12+ testers opted in for 14 days in a row (personal
      accounts created after 13 November 2023): create the closed track and
      its testers in the console, ship builds to it with `--track <name>`,
      apply for production access, then `deploy promote` the tested build
      ([closed testing](./GOOGLE_PLAY_RELEASES.md#closed-testing-for-new-personal-accounts)).

App Store Connect:

- [ ] Create the version and submit it: `mpgd store release plan
      --marketing-version <x.y.z> --out <plan>` (or `--game-id <id>
      --release <release>` for the build `deploy run` recorded) and
      `apply --plan <plan> --approve`. A version that does not exist yet is
      created alone; the next plan, after
      the store page below, attaches the processed build, writes What's New,
      the copyright line and App Review information (contact, notes, a demo
      account read from the environment variables the file names), sets
      manual / after-approval / scheduled release and phased release, adds
      every in-app purchase that is ready to submit (the first consumable and
      first non-consumable must go with a version) and submits for review.
      The plan refuses until the build is processed with export compliance
      answered, every locale is on the version, the iPhone and (universal
      app) 13-inch iPad screenshots exist and the age rating is answered
      ([App Store releases](./APP_STORE_RELEASES.md)).
- [ ] Name, subtitle, privacy policy URL, description, keywords, support and
      marketing URLs (the legal site) and screenshots (the iPhone sets App
      Store Connect asks for and, for a universal app, the 13-inch iPad set):
      `mpgd store presence plan --store app-store --out <plan>` and
      `apply --plan <plan> --approve` write them from
      `mpgd.store-presence.json` to the version in preparation
      ([store page sync](./STORE_PRESENCE_SYNC.md)), after `store release`
      created it.
- [ ] In-app purchases: `mpgd store products apply --store app-store`
      creates and prices them, with localizations, availability and review
      screenshots ([store product sync](./STORE_PRODUCT_SYNC.md));
      `store release` submits them with the version.
- [ ] Export compliance: answered by `ITSAppUsesNonExemptEncryption`.
- [ ] TestFlight external testing: create the external groups and add
      testers (or a public link), and fill the app's test information (beta
      app description, feedback email). Distribution, What to Test, review
      contact and notes, and the TestFlight App Review submission are
      `mpgd deploy testflight distribute`
      ([external testing](./TESTFLIGHT_INTERNAL_SUBMISSION.md#external-testing-and-testflight-app-review)).
- [ ] After approval: `mpgd store release status` reports where the review
      stands, `mpgd store release publish --marketing-version <x.y.z>
      --approve` releases a manually released version, and `mpgd store
      release phased --action pause|resume|complete` changes a phased
      release.
- [ ] Still by hand in App Store Connect: the age rating questionnaire (the
      plan only checks that it was answered), the App Privacy answers (the
      public App Store Connect API has no resource for them, so the kit
      cannot check them either), sandbox testers, the review notes of each
      in-app purchase (the products plan lists them), the app's price,
      availability, category and content rights, and replying to App Review
      and resubmitting a version it returned.

## 9. Before you press release

- [ ] One full run on real devices: install from the internal track and
      TestFlight, buy with a license tester and a sandbox account, see the
      grant from the ledger, restore on a second install, receive a push.
      For iPhone and iPad QA outside the team, the build goes to the external
      groups once `mpgd deploy testflight status` shows `approved` or
      `not-needed`.
- [ ] The [purchase device acceptance](./PURCHASE_DEVICE_ACCEPTANCE.md)
      checklist on a Play device, an iPhone and an iPad: cancel, complete,
      pending and Ask to Buy purchases, a sheet left up while backgrounded or
      rotated, a stale native build, and another player's purchase on the
      same device. The game must stay paused from the purchase request until
      the store sheet is gone. None of it is run by the kit.
- [ ] Crash reporting: `mpgd target init capacitor --providers
      crash-reporting`, the Firebase files in both projects, the iOS dSYM
      upload recorded as `uploaded` for the release,
      a forced test crash seen in the Crashlytics console from each
      platform, and the crash rows of the privacy answers
      ([crash reporting](./CRASH_REPORTING.md)). Without it, at least watch
      Play Console vitals and Xcode Organizer crashes.
- [ ] Korea: advertising messages need the 광고성 정보 수신동의 consent and
      "(광고)" prefix the notifications runtime enforces; GRAC rating and
      loot-box odds disclosure if the game sells random items.
- [ ] Android advertising push on a device, on the **minified release
      build** you ship: it shows the "(광고)" label, the sender and the free
      opt-out line, and a 수신거부 button that opens the opt-out screen (warm
      and cold start); nothing shows in the foreground or after 21:00 KST
      without night consent; ordinary pushes and token refreshes still
      reach the game ([notifications live test](./NOTIFICATIONS_LIVE_TEST.md#android-advertising),
      including its required "Minified release" step).
- [ ] iOS push on a TestFlight build: a push arrives in the background, and
      a tap opens the topic's route from a warm start and from a killed app
      (the cold-start forwarder; [notifications live test](./NOTIFICATIONS_LIVE_TEST.md#ios)).

## Related

- [Native deployment](./NATIVE_DEPLOYMENT.md) and [native deploy run](./NATIVE_DEPLOY_RUN.md)
- [Google Play internal submission](./GOOGLE_PLAY_INTERNAL_SUBMISSION.md) and
  [Google Play releases](./GOOGLE_PLAY_RELEASES.md)
- [Store product sync](./STORE_PRODUCT_SYNC.md)
- [Purchase device acceptance](./PURCHASE_DEVICE_ACCEPTANCE.md)
- [Store page sync](./STORE_PRESENCE_SYNC.md)
- [TestFlight submission and external testing](./TESTFLIGHT_INTERNAL_SUBMISSION.md)
  and [App Store releases](./APP_STORE_RELEASES.md)
- [Game services backend](./GAME_SERVICES_BACKEND.md)
- [Store privacy disclosures](./STORE_PRIVACY_DISCLOSURES.md)
- [Public release checklist](./PUBLIC_RELEASE_CHECKLIST.md) (publishing the kit itself)
