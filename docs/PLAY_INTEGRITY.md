# Play Integrity

Google Play can vouch for the request an Android game sends to its server:
that it comes from the unmodified app, installed from Play, on a device that
passes Android's compatibility checks. The
[Play Integrity API](https://developer.android.com/google/play/integrity/overview)
puts that statement in an encrypted token the game requests on the device and
only Google decodes, on the server's behalf.

The kit adds the pieces, all optional:

| Piece | Where | What it does |
| --- | --- | --- |
| `@mpgd/capacitor-play-integrity` | The game-owned Capacitor shell, Android only | Wraps the Standard API of `com.google.android.play:integrity` 1.7.0: warm up a token provider, request a token |
| `gateway.integrity` (`@mpgd/platform/integrity`) | The game | Asks for a token bound to one request; never throws, never decides |
| `@mpgd/game-services/play-integrity` | The game's Cloudflare Worker | Has Google decode the token, checks it against the request, reports findings |
| `@mpgd/game-services/purchase-integrity` | The game and its Worker | Binds a token to each purchase verification and carries it in a header ([Purchases](#purchases)) |
| `mpgd target init capacitor --providers play-integrity` | The CLI | Installs the plugin into the shell |

**It starts observe-only.** The server reports what it found and refuses
nothing until the game names the findings that refuse a request. Start by
logging, read the numbers for a few releases, and enforce only what the data
supports: an integrity verdict is a signal, and a missing or failing one is
common on legitimate devices (an old Play Store, no network, a custom ROM, a
build installed from a file).

The kit's checks compile the plugin, run its tests, and exercise the server
code against sample payloads. None of them produces a real verdict: that takes
a device with Google Play and an app linked to a Google Cloud project. Run the
[device check](#on-a-device) in a game-owned Play Console project before
relying on it, with a build Play distributed as the install that should pass.

## How a request is protected

```text
game                         shell plugin            Play            game server              Google
 │  requestHash = H(nonce)        │                    │                  │                      │
 │── gateway.integrity ──────────▶│── request(hash) ──▶│                  │                      │
 │◀────────── token ──────────────│◀───── token ───────│                  │                      │
 │── request + token ────────────────────────────────────────────────────▶│── decode(token) ────▶│
 │                                                                        │◀──── verdict ────────│
 │                                                       findings: bound to this request? fresh? │
 │◀───────────────────────────── answer (observe-only: never refused) ────│   app, device, licence
```

1. The game computes a **request hash**: a digest that ties the token to this
   one request.
2. `gateway.integrity.requestToken(requestHash)` returns Play's token, or a
   failure. Either way the game sends the result along with the request.
3. The server recomputes the request hash from what it knows, has Google
   decode the token, and compares. Only a verdict that belongs to this request
   is worth reading.

## Setup

### 1. Play Console and Google Cloud

1. In [Play Console](https://play.google.com/console), open the app, then
   **Protected with Play**, **Get started** next to **Play Integrity API**, and
   **Link Cloud project**
   ([Google's setup page](https://developer.android.com/google/play/integrity/setup)).
   Linking enables the Play Integrity API in that project when it is not
   enabled yet. An app can link up to five projects.
2. Note the project's **number** (digits, not the project ID), from the Cloud
   console's project page. It is the `cloudProjectNumber` below and is not a
   secret.
3. In that Cloud project, create a **service account** and a JSON key for it.
   The server uses the key to call
   `https://playintegrity.googleapis.com/v1/{packageName}:decodeIntegrityToken`
   with the scope `https://www.googleapis.com/auth/playintegrity`. Google's
   guide asks for a service account "within the Google Cloud project that's
   linked to your app" and names no role; if the decode call answers 403,
   check that the API is enabled in that project and that the project is the
   linked one.
4. Optional: under **Protected with Play › Play Integrity API › Manage ›
   Change responses**, choose which device labels and optional signals the
   verdict carries.

The default quota is 10,000 requests a day, tied to the Cloud project number:
10,000 token requests, which Google counts as classic requests plus Standard
API token preparations, and 10,000 token decryptions on Google's servers. A
higher maximum is requested from Google. See [Quotas](#quotas) for how the kit
spends them.

### 2. The shell

```sh
mpgd target init capacitor --app-id <id> --display-name <name> --providers play-integrity
```

That installs `@mpgd/capacitor-play-integrity` into the game-owned shell,
records the provider in `mpgd.native-shell.json` for Android, and syncs the
Android project. Add `play-integrity` to the providers the shell already has
(`--providers play-billing,analytics,play-integrity`); the list replaces the
recorded one. The game's `package.json` is not changed: the gateway reaches the
native plugin by its registered name, so the game does not depend on the npm
package. iOS is untouched; the plugin has no iOS code.

The plugin adds no permission and no manifest entry. It needs Android API
level 24, which the shell already targets.

### 3. The game

Pass the Cloud project number where the game creates its Android gateway
(`src/platform/buildGateways/capacitorAndroid.ts` in the template):

```ts
import { createCapacitorPlatformGateway } from '@mpgd/adapter-capacitor';

export const gateway = createCapacitorPlatformGateway({
  target: 'android',
  appVersion,
  buildId,
  integrity: { cloudProjectNumber: '123456789012' },
});
```

`gateway.integrity` then reports one of three states:

| `getStatus()` | When | `requestToken` |
| --- | --- | --- |
| `play-integrity`, `available` | Android, plugin in the shell, project number set | Asks Play |
| `play-integrity`, `not-configured` | Android, plugin in the shell, no valid project number | `unsupported`, asks nothing |
| `none`, `unsupported` | iOS, or a shell without the plugin | `unsupported`, asks nothing |

`integrity: false` leaves `gateway.integrity` out altogether. Other targets
(web, Apps in Toss, and so on) have no `gateway.integrity`; write
`gateway.integrity?.…` and send what comes back.

Request a token for each protected request:

```ts
import { createPlatformIntegrityRequestHash } from '@mpgd/platform/integrity';

// Ahead of the first protected action (optional): Play needs a few seconds.
void gateway.integrity?.prepare();

// For the request itself:
const { nonce } = await api.beginClaim();
const requestHash = await createPlatformIntegrityRequestHash(['claim-reward', nonce]);
const integrity = await gateway.integrity?.requestToken(requestHash);
await api.claimReward({ nonce, integrity });
```

`requestToken` always resolves: `{ ok: true, provider, token }` or
`{ ok: false, provider, reason, code? }` with `reason` one of `unsupported`,
`invalid-request`, `transient`, `unavailable`. Send the result whichever it
is; the server records a failure as a finding. Do not branch game logic on it,
and never treat a client-side result as proof of anything.

Scenes do not call the gateway for this. Put the call next to the game-services
client that sends the protected request.

### 4. The server

Store the service-account key as a Worker secret:

```sh
wrangler secret put PLAY_INTEGRITY_SERVICE_ACCOUNT < service-account.json
```

Create the client and the verifier once per isolate, and verify in the handler
of each protected request:

```ts
import { parseGoogleServiceAccount } from '@mpgd/game-services/google-access-token';
import {
  createPlayIntegrityAccessTokenSource,
  createPlayIntegrityClient,
  createPlayIntegrityVerifier,
} from '@mpgd/game-services/play-integrity';
import {
  createPlatformIntegrityRequestHash,
  readPlatformIntegrityTokenResult,
} from '@mpgd/platform/integrity';

const tokens = createPlayIntegrityAccessTokenSource({
  serviceAccount: parseGoogleServiceAccount(env.PLAY_INTEGRITY_SERVICE_ACCOUNT),
});
const verifier = createPlayIntegrityVerifier({
  packageName: 'com.example.game',
  client: createPlayIntegrityClient({
    getAccessToken: tokens.get,
    invalidateAccessToken: tokens.invalidate,
  }),
  onVerification: (event) => console.info(JSON.stringify({ type: 'play-integrity', ...event })),
});

// In the handler, after the nonce was checked and consumed:
const verification = await verifier.verify({
  result: readPlatformIntegrityTokenResult(body.integrity),
  requestHash: await createPlatformIntegrityRequestHash(['claim-reward', nonce]),
  action: 'claim-reward',
});
if (!verification.allowed) {
  return new Response(null, { status: 403 });
}
```

`verify` always resolves. With the configuration above it is observe-only:
`verification.allowed` is always `true`, and the `if` is there for the day the
game opts in. Decode each token once: Google clears the verdicts of a token it
has already decoded, and every decode counts against the quota.

Authoritative grants still go through `@mpgd/game-services`. An integrity
verdict is an extra input to the handler, never a grant by itself.

## Binding a token to a request

A token proves nothing about a request unless the request hash ties them
together. Two rules:

- **The server computes the expected hash itself**, from the nonce it issued
  or from the request it received. It never trusts a hash the client sends.
- **The hash is a digest, not data.** Play and Google see it. The port
  accepts only 16 to 128 characters of hex or base64 so that an e-mail address
  or a JSON body cannot be passed by mistake, and Play's own limit is 500
  bytes.

`createPlatformIntegrityRequestHash(parts)` is SHA-256 over the parts, each
prefixed with its byte length, as unpadded base64url. The game and the server
call it with the same parts. Start the list with a fixed action name so a token
for one action cannot serve another.

| Binding | Parts | Replay protection |
| --- | --- | --- |
| A nonce the server issued for this action | `['claim-reward', nonce]` | The server accepts each nonce once, so a copied token has no request to ride on |
| The request itself | `['submit-score', playerId, exactBodyText]` | Needs a `replayStore`, or the same request can be sent again with the same token |

The verifier then checks, and reports as findings:

| Check | Finding when it fails |
| --- | --- |
| The token was requested for, and by, this package | `PACKAGE_NAME_MISMATCH` |
| The decoded request hash equals the expected one | `REQUEST_HASH_MISMATCH` |
| The token has a timestamp that is not in the future (30 s tolerance) | `TOKEN_TIMESTAMP_INVALID` |
| The token is at most two minutes old (`maxTokenAgeMs`) | `TOKEN_STALE` |
| The replay store has not seen the token (`replayStore`, optional) | `TOKEN_REPLAYED`, or `REPLAY_CHECK_UNAVAILABLE` when the store fails |

`verification.requestBound` is `true` only when all of them hold. Read the
verdict's content only then.

**Freshness.** Google gives no number for how old a token may be; the default
of two minutes covers a slow network and a retry, and `maxTokenAgeMs` changes
it. A shorter window narrows what a captured token is good for.

**Replay.** Google Play prevents a token "from being reused many times" and
clears the verdicts of a token it has decoded before, but that is not a
guarantee per request. Bind to a single-use nonce
where the flow has one. Otherwise pass a `replayStore`: an object with
`claim(key, ttlSeconds)` that records a key once and answers `false` the second
time, backed by storage every isolate shares (a Durable Object, or D1 with a
unique key). The key is a digest of the token, never the token, and the time
to live is the acceptance window plus a minute. A store that fails, or does not
answer within `timeoutMs`, is reported as `REPLAY_CHECK_UNAVAILABLE`.
`createMemoryPlayIntegrityReplayStore()` is for tests and local runs only.

## Purchases

Purchase verification has this wiring built in, so a game writes no transport
wrapper, header, or binding of its own. The backend says it reads a token for
a store, the client then sends one with each verify request of that store, and
the server observes it after the grant. A backend that says nothing, and a
client without the option, work exactly as before.

**The client.** Give the HTTP backend API the gateway's provider:

```ts
import { createGameServicesHttpBackendApi } from '@mpgd/game-services';

const backend = createGameServicesHttpBackendApi({
  transport,
  ...(gateway.integrity === undefined ? {} : { integrity: { provider: gateway.integrity } }),
});
```

Once `getCommerceCapabilities()` names a store whose row carries `integrity`
(the commerce reconciler reads it at start), the API calls `prepare()` once.
For each `verifyPurchase` of that store it asks for a token bound to the
request and sends what comes back, a failure too, as JSON in the
`x-mpgd-purchase-integrity` header (`purchaseIntegrityHeader`). It waits at
most `waitMs` (1.5 seconds by default), then sends a `PLAY_INTEGRITY_TIMEOUT`
failure instead. A request it cannot bind, a result over 8 KiB, or any error
sends no header. A token never makes a verification fail.

**The capability.** The backend adds `integrity` to the store's row of its
commerce capabilities, where it answers `getCommerceCapabilities`:

```ts
import { withCommerceStoreIntegrity } from '@mpgd/game-services/purchase-integrity';

const capabilities = withCommerceStoreIntegrity(registry.getCapabilities(), 'google-play', {
  provider: 'play-integrity',
  mode: 'observe',
});
```

The row then promises that the backend reads the header with that store's
purchase verifications and allows it from other origins; `mode: 'enforce'`
says a verdict may refuse one. Clients built before the field, and clients
without the option, ignore it as long as they read the answer without strict
validation (an older `assertCommerceServiceCapabilities` rejects the unknown
key), and the reconciler's capability check does not read it. It is a helper over the published value rather than a backend option
because the promise is about the Worker's HTTP layer (its CORS headers and
the observing route), which the evidence registry does not know.

**CORS first.** The game's WebView is another origin than the Worker, so a
request with a custom header needs a preflight that allows it. Add
`purchaseIntegrityHeader` to `Access-Control-Allow-Headers`, deploy that, and
only then publish the capability.

**Rolling back.** When the request with the header fails with a `TypeError`
(how `fetch` reports a refused preflight, or no network), the client sends it
once more without the header. If that resend succeeds, the header was the
cause and none is sent until the next capabilities read; if it fails too, it
was the network, the failure is the caller's, and the header stays on.
Rolling back to a server that does not allow the header costs each client one
resend, not a purchase; a verify request is idempotent by its
`idempotencyKey`. The fetch transport sends a request with the header with
`redirect: 'error'`, so a redirect cannot take the token to another origin;
`fetch` reports that refusal as a `TypeError` too, so serve the verify route
without a redirect (no trailing-slash or host canonicalisation in front of it),
or each capabilities read buys one refused attempt and a resend before the
header stops again. A custom `fetch` that ignores `redirect`, or a custom
transport, gives no such guarantee.

**The server.** Build a verifier source once per isolate, and observe in the
verify route after the grant:

```ts
import {
  createPlayIntegrityVerifierSource,
  observePurchaseIntegrity,
} from '@mpgd/game-services/play-integrity';
import { purchaseIntegrityHeader } from '@mpgd/game-services/purchase-integrity';

const integrity = createPlayIntegrityVerifierSource({
  expectedProjectId: 'example-project',
  packageName: 'com.example.game',
  onVerification: (event) => console.info(JSON.stringify({ type: 'play-integrity', ...event })),
});

// In the verify route, after the session was checked:
const verified = await backend.purchases.verifyPurchase(body);
const verifier = verified.verified && !verified.alreadyProcessed
  ? integrity.get(env.PLAY_INTEGRITY_SERVICE_ACCOUNT)
  : undefined;
if (verifier !== undefined) {
  ctx.waitUntil(observePurchaseIntegrity(verifier, {
    playerId: session.playerId,
    request: body,
    header: request.headers.get(purchaseIntegrityHeader),
  }));
}
return Response.json(verified);
```

`get` takes the secret on every request and parses it only when it changes.
A missing key, one over 16 KiB, one that is not a service-account key, one
whose `project_id` is not `expectedProjectId`, or options the verifier refuses
give no verifier; `get` never throws, so a bad secret stops observation, not
purchases. `observePurchaseIntegrity` never rejects. A request that names
another player than the session's, or lacks a bound field, is not decoded; one
without the header is `TOKEN_MISSING`. Observe only a purchase this request
granted: a retry or an `alreadyProcessed` answer was observed with its grant,
and each decode counts against the quota. To enforce, give the source a
`blockOn`, await the observation before the grant, refuse when it resolves
`undefined` (the token was never checked) or `allowed` is `false`, and publish
`mode: 'enforce'`.

**The binding.** By default a token is bound to `['mpgd-purchase-verify-v1',
store, playerId, productId, platformTransactionId, idempotencyKey]` of the
verify request, the store being `store` or, for a v1 request, the one its
`target` names. Both ends compute it from the same body, so there is no nonce
round trip, and a copied token fits only the verification it was made for,
which the ledger grants once. A game that already shipped its own binding
passes the same `action` and `requestHashParts` to the client option and to
`observePurchaseIntegrity`:

```ts
import type { VerifyPurchaseRequest } from '@mpgd/game-services';

const binding = {
  action: 'example-purchase-v1',
  requestHashParts: (request: VerifyPurchaseRequest) => {
    const token = request.evidence?.payload.purchaseToken;
    return typeof token === 'string' && token.length > 0
      ? [request.playerId, request.productId, token]
      : undefined;
  },
};
```

A token bound one way reads as `REQUEST_HASH_MISMATCH` when checked the other
way, so keep a deployed binding while installed clients still use it.

## Observe first, then enforce

Every verification answers with:

| Field | Meaning |
| --- | --- |
| `outcome` | `passed`: bound to the request, and app, device, and licence are all good. `flagged`: decoded, with findings. `unavailable`: no verdict |
| `findings` | Everything found, in a fixed order |
| `mode`, `allowed`, `blockedBy` | `observe` and `true` until the game sets `blockOn` |
| `requestBound` | Whether the verdict belongs to this request |
| `verdict` | The normalized verdict, when Google returned one |
| `error` | Why the decode failed (`DECODE_FAILED`) |
| `clientFailure` | What the client reported instead of a token (`TOKEN_MISSING`) |

The findings about the verdict itself:

| Finding | Meaning |
| --- | --- |
| `APP_NOT_RECOGNIZED` | `appRecognitionVerdict` is not `PLAY_RECOGNIZED`: a modified or re-signed build, a version Play does not know, or not evaluated |
| `DEVICE_INTEGRITY_NOT_MET` | The device has none of `acceptedDeviceLabels` (default `MEETS_DEVICE_INTEGRITY`): rooted, emulated, or not evaluated |
| `APP_NOT_LICENSED` | `appLicensingVerdict` is not `LICENSED`: installed from a file, or not evaluated |

And the findings with no verdict at all: `TOKEN_MISSING` (the client sent no
Play token), `DECODE_FAILED` (Google returned none: an invalid token, a quota
or permission problem, an outage), `MALFORMED_VERDICT`.

**The log hook.** `onVerification` receives one event per verification:
package, action, outcome, findings, mode, the three verdicts, device labels,
version code, token age, and error or client-failure codes. It carries no
token, no request hash, no certificate digest, and no player identity: a
client names its own failure code, so the event keeps it only when it is one
the plugin reports (`playIntegrityClientFailureCodes`). Log it,
or count it in Analytics Engine, and watch the share of each finding per app
version before deciding anything. A throwing hook never changes the answer,
and one that takes longer than `timeoutMs` is not waited for; hand slow work
to `ctx.waitUntil`.

**Opting in.** Enforcement is `blockOn`, finding by finding:

```ts
import { playIntegrityRequestBindingFindings } from '@mpgd/game-services/play-integrity';

createPlayIntegrityVerifier({
  packageName,
  client,
  // Refuse a token that is not this request's; still only observe the rest.
  blockOn: playIntegrityRequestBindingFindings,
});
```

A sensible order:

1. `playIntegrityRequestBindingFindings` (hash, package, timestamp, staleness,
   replay, malformed verdict). These refuse a copied or reused token and never
   a player whose device simply produced none.
2. `APP_NOT_RECOGNIZED`, once the logs show legitimate builds always pass,
   including internal test tracks.
3. `DEVICE_INTEGRITY_NOT_MET` and `APP_NOT_LICENSED`, only for actions where a
   false refusal is acceptable, and with a way back for the player.

Think twice before blocking on `TOKEN_MISSING` or `DECODE_FAILED`: that
refuses every player during a Google outage, once the quota is used up, on an
older build without the plugin, and on every non-Android target that shares the
handler. Prefer a softer response for those (a lower limit, a later review).

When a request is refused, say so plainly in the game and let the player retry
or reach support. Google's guide asks that enforcement be proportionate and
that a failing device gets a path to recover.

## Reading the verdict

`verification.verdict` (`PlayIntegrityVerdict`) is the decoded payload,
normalized. Google marks few fields as always present and adds new ones over
time, so a missing field is left out, a missing verdict reads `UNKNOWN`, and a
missing label list reads empty.

| Section | Fields |
| --- | --- |
| `requestDetails` | `requestPackageName`, `requestHash`, `timestampMillis` (and `nonce` for a classic request, which the kit never makes) |
| `appIntegrity` | `appRecognitionVerdict` (`PLAY_RECOGNIZED`, `UNRECOGNIZED_VERSION`, `UNEVALUATED`, `UNKNOWN`), `packageName`, `certificateSha256Digest`, `versionCode` |
| `deviceIntegrity` | `deviceRecognitionVerdict` (labels such as `MEETS_DEVICE_INTEGRITY`, `MEETS_BASIC_INTEGRITY`, `MEETS_STRONG_INTEGRITY`, `MEETS_VIRTUAL_INTEGRITY`), and, when opted in, `recentDeviceActivityLevel` and `sdkVersion` |
| `accountDetails` | `appLicensingVerdict` (`LICENSED`, `UNLICENSED`, `UNEVALUATED`, `UNKNOWN`) |
| `environmentDetails` | When opted in: `playProtectVerdict`, `appsDetected` |
| `testing` | `true` for a test response configured in Play Console |

Compare `certificateSha256Digest` with the app's Play signing certificate if
the game wants a second check on top of `PLAY_RECOGNIZED`.

## Errors

### On the device

`requestToken` reports a failure as `reason` plus the plugin's `code`:

| `reason` | Codes | What to do |
| --- | --- | --- |
| `transient` | `PLAY_INTEGRITY_NETWORK_ERROR`, `…_TOO_MANY_REQUESTS`, `…_GOOGLE_SERVER_UNAVAILABLE`, `…_CLIENT_TRANSIENT_ERROR`, `…_INTERNAL_ERROR`, `…_TOKEN_PROVIDER_INVALID`, `…_TIMEOUT`, `…_INTERRUPTED`, `…_NOT_PREPARED` | Try again later, with a growing delay and a small limit |
| `unavailable` | `…_API_NOT_AVAILABLE`, `…_PLAY_STORE_NOT_FOUND`, `…_PLAY_SERVICES_NOT_FOUND`, `…_PLAY_STORE_VERSION_OUTDATED`, `…_PLAY_SERVICES_VERSION_OUTDATED`, `…_APP_NOT_INSTALLED`, `…_APP_UID_MISMATCH`, `…_CANNOT_BIND_TO_SERVICE`, `…_CLOUD_PROJECT_NUMBER_IS_INVALID`, `…_UNAVAILABLE`, `…_UNKNOWN_ERROR`, or no code at all | Nothing the game can retry; send the result as it is |
| `invalid-request` | `…_INVALID_ARGUMENT`, `…_REQUEST_HASH_TOO_LONG` | A bug in the caller: the request hash is not a digest |
| `unsupported` | none | No integrity service here |

The plugin prepares a new token provider once when Play reports the current
one expired, and bounds every call to 60 seconds. It does not retry beyond
that; the game decides whether a retry is worth the wait.
On `PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER_IS_INVALID`, check that the number is
the linked project's.

### On the server

`verification.error.code`, with `DECODE_FAILED`:

| Code | Meaning |
| --- | --- |
| `PLAY_INTEGRITY_API_INVALID_TOKEN` | Google could not decode the token (HTTP 400): malformed, for another app, or for another Cloud project |
| `PLAY_INTEGRITY_API_UNAUTHORIZED` | Google refused the access token (HTTP 401); the cached token is dropped |
| `PLAY_INTEGRITY_API_FORBIDDEN` | The service account may not decode for this app (HTTP 403) |
| `PLAY_INTEGRITY_API_NOT_FOUND` | Google does not know the package (HTTP 404) |
| `PLAY_INTEGRITY_API_QUOTA_EXCEEDED` | The decode quota is used up or calls are throttled (HTTP 429 or `RESOURCE_EXHAUSTED`); `retryAfterSeconds` when Google sent one |
| `PLAY_INTEGRITY_API_UNAVAILABLE` | No answer, a timeout (10 s by default, `timeoutMs`), or HTTP 5xx |
| `PLAY_INTEGRITY_API_MALFORMED_RESPONSE` | An answer that is not a decoded payload |
| `PLAY_INTEGRITY_API_ACCESS_TOKEN_UNAVAILABLE` | No access token: a bad key, or Google's token endpoint failed |
| `PLAY_INTEGRITY_API_ABORTED` | The caller's signal ended the call |

No error message, event, or log line of the kit carries the integrity token,
the access token, the service-account key, or Google's response body.

### Quotas

- **Device side.** Google's quota table counts Standard API token
  *preparations* (and classic requests, which the kit never makes); it does not
  name the on-demand request to a prepared provider. Play also limits each app
  instance to five preparations a minute. The gateway therefore prepares only
  when the game calls `prepare` or `requestToken`, never at launch by itself,
  and keeps the provider for the life of the app process, preparing a new one
  only when Play reports it expired. Call `prepare` when a protected action is
  near, not on every start, if daily active installs approach the quota.
- **Server side.** Each `verify` with a token is one decode. Verify the
  actions that matter rather than every request.

When the quota runs out the device reports `PLAY_INTEGRITY_TOO_MANY_REQUESTS`
and the server `PLAY_INTEGRITY_API_QUOTA_EXCEEDED`. Observe-only keeps serving
players; an enforcing game that blocks on `TOKEN_MISSING` or `DECODE_FAILED`
would refuse them all.

## Testing

### In the kit and in a game's unit tests

- The provider takes a fake plugin, so a game test can drive every state:
  `createCapacitorPlatformGateway({ …, integrity: { cloudProjectNumber, plugin: fake, isPluginAvailable: () => true } })`.
- The verifier takes any `PlayIntegrityClient`, so a Worker test returns a
  sample payload from `decodeIntegrityToken` and asserts on the findings.
  `packages/game-services/src/play-integrity.test.ts` has payloads for a
  genuine install, an unrecognized app, a device without integrity, an
  unlicensed account, a hash mismatch, a stale token, an API error, and a
  used-up quota.
- `readPlayIntegrityVerdict(payload)` normalizes a payload without any network.
- The purchase path runs on a fake provider and transport:
  `purchase-integrity.test.ts` covers the header, the binding, the timeout, and
  the resend, and `play-integrity-purchase.test.ts` the server side.

### On a device

The positive control, the install that should pass, is:

1. the app created in Play Console and linked to the Cloud project;
2. a build installed **from Play** (an internal testing track is enough) on a
   device with the Play Store, signed in with a tester account;
3. the project number in the gateway and the service-account secret on the
   server.

Google's verdict reference also describes answers for other installs
(`UNLICENSED` for an app the user sideloaded, `UNRECOGNIZED_VERSION` for a
certificate or package Play does not know), so a build installed another way
gets a verdict too, and is usually flagged. It is not required to be: a copy
of a build Play knows, on an account that is entitled to the app and a device
that passes, leaves nothing to flag.

Then check, in the server's log events:

- a Play-installed build on a certified phone: `outcome: passed`;
- a build installed from a file (`adb install`) for an account that never got
  the app from Play: `APP_NOT_LICENSED`, and `APP_NOT_RECOGNIZED` as well when
  it is signed with another key than Play's. The licensing verdict is about
  the account's entitlement: Google notes that on some older devices an
  account keeps it after uninstalling the app, so use an account without one
  for this check;
- an emulator, or a rooted device: `DEVICE_INTEGRITY_NOT_MET` (Play sends no
  device label), or a `TOKEN_MISSING` with a `PLAY_INTEGRITY_*` client code
  where there is no Play Store;
- airplane mode: `TOKEN_MISSING` with `PLAY_INTEGRITY_NETWORK_ERROR`;
- the same request sent twice: the second is refused by the nonce, or flagged
  `TOKEN_REPLAYED` with a replay store.

Play Console can also return a **test response** the developer configures in
the Play Integrity API settings, which exercises the flagged paths without a
rooted device. Google's API marks such a payload with
`testingDetails.isTestingResponse`; the kit reads it as `testing: true` in the
verdict and the event, so a dashboard can leave it out.

The kit has not run this device check: its CI has no Play-distributed build or
linked Cloud project. `mpgd` does not verify it for a game either.

## Privacy and data safety

- **What Play collects.** A token request sends Google the request hash, the
  app's package name, version, and signing certificate, a device attestation,
  and the Play licence status of the signed-in account. Google documents this
  for the Data safety form; the app's developer is responsible for declaring
  it. The [store privacy disclosures](STORE_PRIVACY_DISCLOSURES.md) list the
  row.
- **What the kit stores.** Nothing. The plugin keeps the token provider in
  memory, the server decodes and forgets, and the log event has no identity.
  A replay store, when the game adds one, holds token digests for a few
  minutes.
- **What the game must not do.** Google's terms forbid using the API to
  fingerprint or track individual users or devices. Do not store a verdict
  against a player to build a device profile; act on it for the request at
  hand and keep aggregate counts.
- **The request hash** is visible to Play and Google. It must be a digest of a
  nonce or of the request, never an e-mail address, a name, or another
  identifier in the clear.
- **Children and regions.** The API has no consent switch of its own. A game
  directed at children, or one that asks for consent before optional
  processing, treats it as a security measure and documents it in its privacy
  policy.

## API reference

`@mpgd/platform/integrity`:

- `PlatformIntegrityProvider`: `getStatus()`, `prepare()`,
  `requestToken(requestHash)`.
- `PlatformIntegrityStatus`, `PlatformIntegrityTokenResult`
  (`PlatformIntegrityToken` or `PlatformIntegrityFailure`).
- `createPlatformIntegrityRequestHash(parts)`,
  `isPlatformIntegrityRequestHash(value)`,
  `readPlatformIntegrityTokenResult(value)`,
  `createUnsupportedPlatformIntegrityProvider()`.

`@mpgd/adapter-capacitor` (also `@mpgd/adapter-capacitor/integrity`):

- `createCapacitorPlatformGateway({ …, integrity?: CapacitorIntegrityOptions | false })`.
- `CapacitorIntegrityOptions`: `cloudProjectNumber`, and for tests `plugin`,
  `isPluginAvailable`, `provider`.
- `createCapacitorIntegrityProvider({ target, options })`,
  `readCloudProjectNumber(value)`.

`@mpgd/game-services/play-integrity`:

- `createPlayIntegrityAccessTokenSource({ serviceAccount, … })`,
  `playIntegrityScope`.
- `createPlayIntegrityClient({ getAccessToken, invalidateAccessToken?, fetch? })`
  with `decodeIntegrityToken({ packageName, integrityToken, signal })`;
  `PlayIntegrityApiError`.
- `readPlayIntegrityVerdict(payload)`, `PlayIntegrityVerdict`.
- `createPlayIntegrityVerifier({ packageName, client, blockOn?,
  acceptedDeviceLabels?, maxTokenAgeMs?, clockToleranceMs?, timeoutMs?,
  replayStore?, onVerification?, now?, subtle? })` with
  `verify({ result, requestHash, action?, signal? })`.
- `PlayIntegrityVerification`, `PlayIntegrityVerificationEvent`,
  `PlayIntegrityFinding`, `playIntegrityFindings`,
  `playIntegrityRequestBindingFindings`, `PlayIntegrityReplayStore`,
  `createMemoryPlayIntegrityReplayStore()`.
- `observePurchaseIntegrity(verifier, { playerId, request, header, action?,
  requestHashParts? })`.
- `createPlayIntegrityVerifierSource({ expectedProjectId, packageName, fetch?,
  maxKeyLength?, …verifier options })` with `get(serviceAccountJson)`;
  `defaultPlayIntegrityServiceAccountMaxLength`. It keeps one verifier for the
  last secret it saw, so use one source per secret (for example per
  environment); alternating secrets rebuild the verifier and its access-token
  cache on every call.

`@mpgd/game-services/purchase-integrity` (client and server; also from
`@mpgd/game-services`):

- `purchaseIntegrityHeader`, `purchaseIntegrityHeaderMaxLength`,
  `defaultPurchaseIntegrityAction`, `defaultPurchaseIntegrityWaitMs`.
- `PurchaseIntegrityRequestHashParts`,
  `defaultPurchaseIntegrityRequestHashParts`,
  `createPurchaseIntegrityRequestHash(request, { action?, requestHashParts? })`.
- `encodePurchaseIntegrityHeader(result)`, `readPurchaseIntegrityHeader(value)`.
- `withCommerceStoreIntegrity(capabilities, store, { provider, mode })`.
- `PurchaseIntegrityClientOptions`: `createGameServicesHttpBackendApi`'s
  `integrity` option, `{ provider, waitMs?, action?, requestHashParts? }`.

`@mpgd/platform/commerce`: `CommerceServiceIntegrityCapability`, the optional
`integrity` of a `CommerceServiceStoreCapabilities` row.

`@mpgd/capacitor-play-integrity` (the shell plugin; a game does not import it):
`CapacitorPlayIntegrity.prepare({ cloudProjectNumber, refresh? })`,
`CapacitorPlayIntegrity.requestToken({ requestHash, cloudProjectNumber? })`,
`playIntegrityErrorCodes`, `readPlayIntegrityError(error)`. See its
[README](https://github.com/imjlk/mpgd-kit/blob/main/native-plugins/capacitor-play-integrity/README.md).

## Later

The port is not tied to Play. `provider` names the service that issued a
token, so another one (App Attest on iOS, for instance) can sit behind the same
`gateway.integrity` calls with its own server verifier. None exists yet.

The reference Worker (`apps/game-services-worker`) does not read the purchase
header yet. Wiring it means allowing the header in its CORS, observing after a
granted purchase with a key from a secret, and only then publishing the
capability. `createGameServicesRuntime` and the oRPC transport do not pass an
`integrity` option yet either; until they do, the client side needs a backend
built with `createGameServicesHttpBackendApi`.
