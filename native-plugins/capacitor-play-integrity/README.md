# @mpgd/capacitor-play-integrity

Android-only, opt-in [Play Integrity](https://developer.android.com/google/play/integrity)
token requests for Capacitor 8 and 9, over Google's
`com.google.android.play:integrity` 1.7.0 and its **Standard API**. The plugin
warms up a token provider and asks it for one integrity token per protected
request. That is all it does: it never decodes a token, reads a verdict, or
decides anything. The game's server sends each token to Google, reads the
verdict, and decides (`@mpgd/game-services/play-integrity`).

The full setup, from Play Console to the server check, is in
[Play Integrity](../../docs/PLAY_INTEGRITY.md).

Kit's checks compile the plugin, run its policy tests on the JVM, and assemble
its release AAR. They do not establish a real verdict: that takes a device
with Google Play and an app linked to a Google Cloud project. Validate it in a
game-owned Play Console project before relying on it, with a build Play
distributed as the install that should pass.

## Install

A game does not import this package. `mpgd target init capacitor --app-id <id>
--display-name <name> --providers play-integrity` installs it into the
game-owned shell, `cap sync android` registers it, and `@mpgd/adapter-capacitor` reaches it by its registered name
`CapacitorPlayIntegrity`:

```ts
import { createCapacitorPlatformGateway } from '@mpgd/adapter-capacitor';

const gateway = createCapacitorPlatformGateway({
  target: 'android',
  appVersion: '1.0.0',
  buildId: 'game-build',
  // The number of the Google Cloud project linked in Play Console. Not a secret.
  integrity: { cloudProjectNumber: '123456789012' },
});

const result = await gateway.integrity?.requestToken(requestHash);
```

iOS has no implementation: the package declares Android as its only Capacitor
platform, and the gateway answers `unsupported` there.

## Plugin API

For a shell that calls the plugin itself:

```ts
import { CapacitorPlayIntegrity, readPlayIntegrityError } from '@mpgd/capacitor-play-integrity';

await CapacitorPlayIntegrity.prepare({ cloudProjectNumber: '123456789012' });
try {
  const { token } = await CapacitorPlayIntegrity.requestToken({ requestHash });
} catch (error) {
  const { code, retryable } = readPlayIntegrityError(error);
}
```

- `prepare({ cloudProjectNumber, refresh? })` warms up the token provider
  (`StandardIntegrityManager.prepareIntegrityToken`). Call it ahead of the
  first protected request: it can take several seconds. A second call with the
  same number resolves from the prepared provider; `refresh: true` prepares a
  new one. Preparations count against the app's daily Play Integrity quota.
- `requestToken({ requestHash, cloudProjectNumber? })` resolves `{ token }`
  for one request (`StandardIntegrityTokenProvider.request`). `requestHash`
  binds the token to that request: a digest of its parameters, at most 500
  bytes, never plain personal data. With `cloudProjectNumber` the call needs
  no earlier `prepare` and the token comes from that project: a provider that
  is ready for another project is replaced first. Without it the call uses
  the project of the last `prepare`. When Play reports the provider invalid
  or expired, the plugin prepares a new one and asks once more before failing.

Both calls settle within 60 seconds.

## Error codes

A rejected call carries a stable `code` and `data.retryable`.
`playIntegrityErrorCodes` lists them; `readPlayIntegrityError` reads them from
a rejection.

| Code | Meaning | Retry |
| --- | --- | --- |
| `PLAY_INTEGRITY_INVALID_ARGUMENT` | Malformed project number or request hash | No |
| `PLAY_INTEGRITY_NOT_PREPARED` | `requestToken` without a project number, before any `prepare` named one | No |
| `PLAY_INTEGRITY_UNAVAILABLE` | No plugin in this shell, or not Android | No |
| `PLAY_INTEGRITY_TIMEOUT` | No answer within 60 seconds | Yes |
| `PLAY_INTEGRITY_INTERRUPTED` | The activity was destroyed mid-call, or another call changed the project while this one waited | Yes |
| `PLAY_INTEGRITY_UNKNOWN_ERROR` | A failure Play did not classify | No |
| `PLAY_INTEGRITY_API_NOT_AVAILABLE` | Play Integrity is not available on this device | No |
| `PLAY_INTEGRITY_PLAY_STORE_NOT_FOUND` | No official Play Store app | No |
| `PLAY_INTEGRITY_NETWORK_ERROR` | No network | Yes |
| `PLAY_INTEGRITY_APP_NOT_INSTALLED` | Play does not know the calling app as installed | No |
| `PLAY_INTEGRITY_PLAY_SERVICES_NOT_FOUND` | Play services missing or disabled | No |
| `PLAY_INTEGRITY_APP_UID_MISMATCH` | The calling app's UID does not match its package | No |
| `PLAY_INTEGRITY_TOO_MANY_REQUESTS` | Throttled, or the daily quota is used up | Yes |
| `PLAY_INTEGRITY_CANNOT_BIND_TO_SERVICE` | Could not bind to the Play Store service | No |
| `PLAY_INTEGRITY_GOOGLE_SERVER_UNAVAILABLE` | Google's servers failed | Yes |
| `PLAY_INTEGRITY_PLAY_STORE_VERSION_OUTDATED` | The Play Store app needs an update | No |
| `PLAY_INTEGRITY_PLAY_SERVICES_VERSION_OUTDATED` | Play services need an update | No |
| `PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER_IS_INVALID` | The project number is wrong or not linked | No |
| `PLAY_INTEGRITY_REQUEST_HASH_TOO_LONG` | The request hash exceeds 500 bytes | No |
| `PLAY_INTEGRITY_CLIENT_TRANSIENT_ERROR` | A transient failure on the device | Yes |
| `PLAY_INTEGRITY_TOKEN_PROVIDER_INVALID` | The provider expired and a new one failed too | Yes |
| `PLAY_INTEGRITY_INTERNAL_ERROR` | An internal Play error | Yes |

Retry a retryable failure with a growing delay and give up after a few tries,
as Google's guide asks; the plugin does not retry on its own beyond the one
provider refresh.

## Privacy

The plugin sends nothing by itself and logs only exception class names. A
token request makes Play collect the request hash, the app's package, version
and signing certificate, the device's attestation, and the account's Play
license status, which the app's Data safety form must declare. See
[Play Integrity](../../docs/PLAY_INTEGRITY.md#privacy-and-data-safety).
