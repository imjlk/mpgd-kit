import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createAppleSignedTransactionVerifier } from './app-store-server.js';
import { AppStoreDependencyUnavailableError } from './app-store-verifier.js';

// Real online certificate checks through Apple's library (no mocks but the
// network). A throwaway test CA signed this chain, one sandbox transaction and
// the status responses once; its private keys were discarded. The chain is
// valid for 20 years, and each response from 2026-12-25T00:00:00Z to 12:00:00Z.

const inTheWindow = '2026-12-25T06:00:00.000Z';
const responses = new Map<string, string>();

function verify(signedTransaction = signedPurchase) {
  return createAppleSignedTransactionVerifier({
    rootCertificates: [Uint8Array.from(Buffer.from(trustedRoot, 'base64'))],
    environment: 'Sandbox',
    bundleId: 'dev.mpgd.vectors',
  }).verifyAndDecode({
    signedTransaction,
    environment: 'Sandbox',
    bundleId: 'dev.mpgd.vectors',
    signal: new AbortController().signal,
  });
}

function withClaim(name: string, value: unknown): string {
  const [header = '', body = '', signature = ''] = signedPurchase.split('.');
  const claims = JSON.parse(Buffer.from(body, 'base64url').toString()) as Record<string, unknown>;
  const changed = Buffer.from(JSON.stringify({ ...claims, [name]: value })).toString('base64url');
  return `${header}.${changed}.${signature}`;
}

describe('Apple online certificate status', () => {
  beforeEach(() => {
    responses.set('http://ocsp.invalid/leaf', leafGood);
    responses.set('http://ocsp.invalid/intermediate', intermediateGood);
    vi.useFakeTimers({ now: Date.parse(inTheWindow), toFake: ['Date'] });
    vi.stubGlobal('fetch', async (url: string) => {
      const body = responses.get(url);
      return body === undefined
        ? new Response(null, { status: 503 })
        : new Response(Buffer.from(body, 'base64'));
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('verifies a purchase whose certificates Apple reports as good', async () => {
    expect(await verify()).toMatchObject({
      status: 'verified',
      payload: { transactionId: '2000000900000002', productId: 'coins_100' },
    });
  });

  // Each of these says nothing about the purchase. Rejecting it would close a
  // paid purchase for good, so it stays pending and is verified again later.
  it.each([
    ['has expired', '2026-12-25T18:00:00.000Z', leafGood],
    ['is dated ahead of a slow server clock', '2026-12-24T23:50:00.000Z', leafGood],
    ['says "try later"', inTheWindow, Buffer.from('30030a0103', 'hex').toString('base64')],
    ['cannot be read', inTheWindow, Buffer.from('<html></html>').toString('base64')],
    ['reports a revoked certificate', inTheWindow, leafRevoked],
    ['does not arrive', inTheWindow, undefined],
  ])('keeps the purchase pending when the status response %s', async (_case, now, response) => {
    vi.setSystemTime(Date.parse(now));
    if (response === undefined) {
      responses.delete('http://ocsp.invalid/leaf');
    } else {
      responses.set('http://ocsp.invalid/leaf', response);
    }
    await expect(verify()).rejects.toBeInstanceOf(AppStoreDependencyUnavailableError);
  });

  it.each([
    ['good', inTheWindow],
    ['expired', '2026-12-25T18:00:00.000Z'],
  ])('rejects a changed purchase with a status response that is %s', async (_case, now) => {
    vi.setSystemTime(Date.parse(now));
    expect(await verify(withClaim('productId', 'coins_9999'))).toEqual({
      status: 'rejected',
      reason: 'APP_STORE_SIGNATURE_INVALID',
    });
    expect(await verify(withClaim('signedDate', 'now'))).toEqual({
      status: 'rejected',
      reason: 'APP_STORE_SIGNATURE_INVALID',
    });
  });
});

const trustedRoot =
  'MIIBxDCCAWqgAwIBAgIBZTAKBggqhkjOPQQDAjA3MRkwFwYDVQQDDBBNUEdEIFZlY3RvciBSb290MRowGAYDVQQKDBFN'
  + 'UEdEIHRlc3QgdmVjdG9yczAiGA8yMDI2MTAwMTAwMDAwMFoYDzIwNDYxMDAxMDAwMDAwWjA3MRkwFwYDVQQDDBBNUEdE'
  + 'IFZlY3RvciBSb290MRowGAYDVQQKDBFNUEdEIHRlc3QgdmVjdG9yczBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IABPl3'
  + 'ctzGcgAhCXJhhnQ8eLDqOg2sX0WuqGDwgz5I4UXeVdDc7h+GdUFKihF7sFRaPfC7y8dy//kgRhZsllbKVvCjYzBhMA8G'
  + 'A1UdEwEB/wQFMAMBAf8wDgYDVR0PAQH/BAQDAgGGMB0GA1UdDgQWBBTZEhE4VieOYiOk3ufu3a23pH/JSTAfBgNVHSME'
  + 'GDAWgBTZEhE4VieOYiOk3ufu3a23pH/JSTAKBggqhkjOPQQDAgNIADBFAiAINr7r+MvduzNh/sry/KJOyzncTX9b2axP'
  + 'M6TURqMEDQIhAM6u/La8mLQgBMwmpTRBzGkFjwUaJn0z3COiZoIaLgrT';
const signedPurchase =
  'eyJhbGciOiJFUzI1NiIsIng1YyI6WyJNSUlDRnpDQ0FieWdBd0lCQWdJQlp6QUtCZ2dxaGtqT1BRUURBakEvTVNFd0h3'
  + 'WURWUVFEREJoTlVFZEVJRlpsWTNSdmNpQkpiblJsY20xbFpHbGhkR1V4R2pBWUJnTlZCQW9NRVUxUVIwUWdkR1Z6ZENC'
  + 'MlpXTjBiM0p6TUNJWUR6SXdNall4TURBeE1EQXdNREF3V2hnUE1qQTBOakV3TURFd01EQXdNREJhTURveEhEQWFCZ05W'
  + 'QkFNTUUwMVFSMFFnVm1WamRHOXlJRk5wWjI1cGJtY3hHakFZQmdOVkJBb01FVTFRUjBRZ2RHVnpkQ0IyWldOMGIzSnpN'
  + 'Rmt3RXdZSEtvWkl6ajBDQVFZSUtvWkl6ajBEQVFjRFFnQUVnczJkMkQ1OHB6QitQQXlibzc3TlV0bGN3QzFYazFNZEJD'
  + 'ZjMvb2ZSbHprSHhUNUhDeGFLcHNVOWFRaFFleEtCa2libGNYSk9QZGxNM1E0TUI2TjVuNk9CcVRDQnBqQU1CZ05WSFJN'
  + 'QkFmOEVBakFBTUE0R0ExVWREd0VCL3dRRUF3SUhnREFkQmdOVkhRNEVGZ1FVWXdSanh2eUV0N0YxMzd2bVpjRWhrOWx5'
  + 'SEp3d0h3WURWUjBqQkJnd0ZvQVVpbGRQT09EVnVjSlNVWmdwL0dJdnIzVmtmNTR3TkFZSUt3WUJCUVVIQVFFRUtEQW1N'
  + 'Q1FHQ0NzR0FRVUZCekFCaGhob2RIUndPaTh2YjJOemNDNXBiblpoYkdsa0wyeGxZV1l3RUFZS0tvWklodmRqWkFZTEFR'
  + 'UUNCUUF3Q2dZSUtvWkl6ajBFQXdJRFNRQXdSZ0loQUtxZjVqM1RFVUhPWlJCcktqT0d0cUhnN2FXdmFkTlprK0pqTXdP'
  + 'Y2JHV3FBaUVBMC9KUW16V0daQ2xBb214eHlYZGRmVVArK3JuUzdtZzZkZ25tV05QWFFNUT0iLCJNSUlDSFRDQ0FjU2dB'
  + 'd0lCQWdJQlpqQUtCZ2dxaGtqT1BRUURBakEzTVJrd0Z3WURWUVFEREJCTlVFZEVJRlpsWTNSdmNpQlNiMjkwTVJvd0dB'
  + 'WURWUVFLREJGTlVFZEVJSFJsYzNRZ2RtVmpkRzl5Y3pBaUdBOHlNREkyTVRBd01UQXdNREF3TUZvWUR6SXdORFl4TURB'
  + 'eE1EQXdNREF3V2pBL01TRXdId1lEVlFRRERCaE5VRWRFSUZabFkzUnZjaUJKYm5SbGNtMWxaR2xoZEdVeEdqQVlCZ05W'
  + 'QkFvTUVVMVFSMFFnZEdWemRDQjJaV04wYjNKek1Ga3dFd1lIS29aSXpqMENBUVlJS29aSXpqMERBUWNEUWdBRXZuVGVa'
  + 'R1RzaVFtVitUUmFsc3hvOGk0Z0FEVTN2bEFXNGozUWJmT0c5Q0FXTENnSk5JWFplVllGckRMQ2gwMVlMa29GTmhmckJU'
  + 'RHR3TFhzK3pVWFVxT0J0RENCc1RBUEJnTlZIUk1CQWY4RUJUQURBUUgvTUE0R0ExVWREd0VCL3dRRUF3SUJoakFkQmdO'
  + 'VkhRNEVGZ1FVaWxkUE9PRFZ1Y0pTVVpncC9HSXZyM1ZrZjU0d0h3WURWUjBqQkJnd0ZvQVUyUklST0ZZbmptSWpwTjdu'
  + 'N3QydHQ2Ui95VWt3UEFZSUt3WUJCUVVIQVFFRU1EQXVNQ3dHQ0NzR0FRVUZCekFCaGlCb2RIUndPaTh2YjJOemNDNXBi'
  + 'blpoYkdsa0wybHVkR1Z5YldWa2FXRjBaVEFRQmdvcWhraUc5Mk5rQmdJQkJBSUZBREFLQmdncWhrak9QUVFEQWdOSEFE'
  + 'QkVBaUJCWTd4ekxPUUVMWHVGVFpzMlFJTThTU29kZTFtQ2Z1aTV3bVBFMjJ3NzVRSWdLdXptTExTVy9xZkZLVmRYZzRz'
  + 'QzRRZ1ZGSVA2THB5V2tnRmlzRVA3aVhVPSIsIk1JSUJ4RENDQVdxZ0F3SUJBZ0lCWlRBS0JnZ3Foa2pPUFFRREFqQTNN'
  + 'Umt3RndZRFZRUUREQkJOVUVkRUlGWmxZM1J2Y2lCU2IyOTBNUm93R0FZRFZRUUtEQkZOVUVkRUlIUmxjM1FnZG1WamRH'
  + 'OXljekFpR0E4eU1ESTJNVEF3TVRBd01EQXdNRm9ZRHpJd05EWXhNREF4TURBd01EQXdXakEzTVJrd0Z3WURWUVFEREJC'
  + 'TlVFZEVJRlpsWTNSdmNpQlNiMjkwTVJvd0dBWURWUVFLREJGTlVFZEVJSFJsYzNRZ2RtVmpkRzl5Y3pCWk1CTUdCeXFH'
  + 'U000OUFnRUdDQ3FHU000OUF3RUhBMElBQlBsM2N0ekdjZ0FoQ1hKaGhuUThlTERxT2cyc1gwV3VxR0R3Z3o1STRVWGVW'
  + 'ZERjN2grR2RVRktpaEY3c0ZSYVBmQzd5OGR5Ly9rZ1JoWnNsbGJLVnZDall6QmhNQThHQTFVZEV3RUIvd1FGTUFNQkFm'
  + 'OHdEZ1lEVlIwUEFRSC9CQVFEQWdHR01CMEdBMVVkRGdRV0JCVFpFaEU0VmllT1lpT2szdWZ1M2EyM3BIL0pTVEFmQmdO'
  + 'VkhTTUVHREFXZ0JUWkVoRTRWaWVPWWlPazN1ZnUzYTIzcEgvSlNUQUtCZ2dxaGtqT1BRUURBZ05JQURCRkFpQUlOcjdy'
  + 'K012ZHV6Tmgvc3J5L0tKT3l6bmNUWDliMmF4UE02VFVScU1FRFFJaEFNNnUvTGE4bUxRZ0JNd21wVFJCekdrRmp3VWFK'
  + 'bjB6M0NPaVpvSWFMZ3JUIl19.eyJ0cmFuc2FjdGlvbklkIjoiMjAwMDAwMDkwMDAwMDAwMiIsIm9yaWdpbmFsVHJhbnN'
  + 'hY3Rpb25JZCI6IjIwMDAwMDA5MDAwMDAwMDIiLCJidW5kbGVJZCI6ImRldi5tcGdkLnZlY3RvcnMiLCJwcm9kdWN0SWQ'
  + 'iOiJjb2luc18xMDAiLCJwdXJjaGFzZURhdGUiOjE3OTgxNTY3OTkwMDAsInNpZ25lZERhdGUiOjE3OTgxNTY4MDAwMDA'
  + 'sImVudmlyb25tZW50IjoiU2FuZGJveCIsInR5cGUiOiJDb25zdW1hYmxlIiwicXVhbnRpdHkiOjEsImluQXBwT3duZXJ'
  + 'zaGlwVHlwZSI6IlBVUkNIQVNFRCJ9.j8IDE4DKObmvcyilEJi5A9s1zjYdNsn6agI9yCBkaErEfEODjs4viHtAL1C9fG'
  + 'UIfaGG0FYiUb2qwhwUD_OKlw';
const leafGood =
  'MIIDGwoBAKCCAxQwggMQBgkrBgEFBQcwAQEEggMBMIIC/TCBrKIWBBTPIHNLAbHRXh/hPHJLw5IUiLG/qRgPMjAyNjEy'
  + 'MjUwMDAwMDBaMIGAMH4wVjANBglghkgBZQMEAgEFAAQgzUD51JzBOXUd/KYilRP11pglO2Y5/VVXDVdSUVF1fPMEIErM'
  + 'K87aaxZtEQZ2Tnka8vnpBq4P1SMZPCpxr1NpFZy1AgFngAAYDzIwMjYxMjI1MDAwMDAwWqARGA8yMDI2MTIyNTEyMDAw'
  + 'MFowCgYIKoZIzj0EAwIDSQAwRgIhAPaIhyHrdainmYs+PuVu3/pSxSJyGSqhoJEBcz8A/z/IAiEA8TYqYWaXa2L+erxQ'
  + 'K9M4ipRkVQjqADtY+rWf9cCMMgegggHzMIIB7zCCAeswggGRoAMCAQICAWgwCgYIKoZIzj0EAwIwPzEhMB8GA1UEAwwY'
  + 'TVBHRCBWZWN0b3IgSW50ZXJtZWRpYXRlMRowGAYDVQQKDBFNUEdEIHRlc3QgdmVjdG9yczAiGA8yMDI2MTAwMTAwMDAw'
  + 'MFoYDzIwNDYxMDAxMDAwMDAwWjBEMSYwJAYDVQQDDB1NUEdEIFZlY3RvciBJbnRlcm1lZGlhdGUgT0NTUDEaMBgGA1UE'
  + 'CgwRTVBHRCB0ZXN0IHZlY3RvcnMwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAARBpyq75zdg7RQZAtekoMyTK5du02H8'
  + 'Gz/kfOsuMiwhUPgup2/DZ1bQauFuXS9etzT08KMDjaQ856Ovz39tFf9fo3UwczAMBgNVHRMBAf8EAjAAMA4GA1UdDwEB'
  + '/wQEAwIHgDAdBgNVHQ4EFgQUzyBzSwGx0V4f4TxyS8OSFIixv6kwHwYDVR0jBBgwFoAUildPOODVucJSUZgp/GIvr3Vk'
  + 'f54wEwYDVR0lBAwwCgYIKwYBBQUHAwkwCgYIKoZIzj0EAwIDSAAwRQIgRROAvzriaevcGl4KFtAyjBtaMbkcWv7zmnBZ'
  + 'dNcCVhgCIQC4egByP8Dxsto8lMkIwhd6lMEJ44IuGCJTdsFYpSWThQ==';
const intermediateGood =
  'MIIDCQoBAKCCAwIwggL+BgkrBgEFBQcwAQEEggLvMIIC6zCBrKIWBBQ76JiF7N5NKTIxKoLvmeaDkcQqKhgPMjAyNjEy'
  + 'MjUwMDAwMDBaMIGAMH4wVjANBglghkgBZQMEAgEFAAQgFsBW8bk82qrhDzsLky/OOrKQbhGspR54MoXwTNzuenIEINd9'
  + '1h5FJMtXiwji5KACJO9QwQ0wH8dQMpdyc01hB3mEAgFmgAAYDzIwMjYxMjI1MDAwMDAwWqARGA8yMDI2MTIyNTEyMDAw'
  + 'MFowCgYIKoZIzj0EAwIDRwAwRAIgLKozgaSBZUcBTPwGmLoeMP/Nprfy5vM+ynmMBZgUHY8CIGQm5Pvm0U88RoKVzul0'
  + 'po75cKCgzSYvTPPFxVgx1sNaoIIB4zCCAd8wggHbMIIBgaADAgECAgFpMAoGCCqGSM49BAMCMDcxGTAXBgNVBAMMEE1Q'
  + 'R0QgVmVjdG9yIFJvb3QxGjAYBgNVBAoMEU1QR0QgdGVzdCB2ZWN0b3JzMCIYDzIwMjYxMDAxMDAwMDAwWhgPMjA0NjEw'
  + 'MDEwMDAwMDBaMDwxHjAcBgNVBAMMFU1QR0QgVmVjdG9yIFJvb3QgT0NTUDEaMBgGA1UECgwRTVBHRCB0ZXN0IHZlY3Rv'
  + 'cnMwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAASsFV3RrDqxgubT4JK40hP32MZsFnqHaEkU7SoYX/v5WQoITy+NnYwc'
  + 'a87PRVOltbU/1JLfxa9JzYJBcsYDEycdo3UwczAMBgNVHRMBAf8EAjAAMA4GA1UdDwEB/wQEAwIHgDAdBgNVHQ4EFgQU'
  + 'O+iYhezeTSkyMSqC75nmg5HEKiowHwYDVR0jBBgwFoAU2RIROFYnjmIjpN7n7t2tt6R/yUkwEwYDVR0lBAwwCgYIKwYB'
  + 'BQUHAwkwCgYIKoZIzj0EAwIDSAAwRQIgX1JcCtwbkYUGs5hwxud96B8+KAtPUMZUP7ofKdBVoRYCIQD6bLrC2C0GFSE8'
  + 'Ly9sjnDh6q8ujfoPtDAj1pQJW7i5Ng==';
const leafRevoked =
  'MIIDLQoBAKCCAyYwggMiBgkrBgEFBQcwAQEEggMTMIIDDzCBvqIWBBTPIHNLAbHRXh/hPHJLw5IUiLG/qRgPMjAyNjEy'
  + 'MjUwMDAwMDBaMIGSMIGPMFYwDQYJYIZIAWUDBAIBBQAEIM1A+dScwTl1HfymIpUT9daYJTtmOf1VVw1XUlFRdXzzBCBK'
  + 'zCvO2msWbREGdk55GvL56QauD9UjGTwqca9TaRWctQIBZ6ERGA8yMDI2MTIyNDAwMDAwMFoYDzIwMjYxMjI1MDAwMDAw'
  + 'WqARGA8yMDI2MTIyNTEyMDAwMFowCgYIKoZIzj0EAwIDSQAwRgIhAPRQGfeoL9ieapPLqm/Duj7kYkxgSZjdpa6iRG07'
  + 'GVqIAiEAmiqNJLjOI7ZTaQ5LIf6ZvOyHBUbqnoI52Dcuvhc17bKgggHzMIIB7zCCAeswggGRoAMCAQICAWgwCgYIKoZI'
  + 'zj0EAwIwPzEhMB8GA1UEAwwYTVBHRCBWZWN0b3IgSW50ZXJtZWRpYXRlMRowGAYDVQQKDBFNUEdEIHRlc3QgdmVjdG9y'
  + 'czAiGA8yMDI2MTAwMTAwMDAwMFoYDzIwNDYxMDAxMDAwMDAwWjBEMSYwJAYDVQQDDB1NUEdEIFZlY3RvciBJbnRlcm1l'
  + 'ZGlhdGUgT0NTUDEaMBgGA1UECgwRTVBHRCB0ZXN0IHZlY3RvcnMwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAARBpyq7'
  + '5zdg7RQZAtekoMyTK5du02H8Gz/kfOsuMiwhUPgup2/DZ1bQauFuXS9etzT08KMDjaQ856Ovz39tFf9fo3UwczAMBgNV'
  + 'HRMBAf8EAjAAMA4GA1UdDwEB/wQEAwIHgDAdBgNVHQ4EFgQUzyBzSwGx0V4f4TxyS8OSFIixv6kwHwYDVR0jBBgwFoAU'
  + 'ildPOODVucJSUZgp/GIvr3Vkf54wEwYDVR0lBAwwCgYIKwYBBQUHAwkwCgYIKoZIzj0EAwIDSAAwRQIgRROAvzriaevc'
  + 'Gl4KFtAyjBtaMbkcWv7zmnBZdNcCVhgCIQC4egByP8Dxsto8lMkIwhd6lMEJ44IuGCJTdsFYpSWThQ==';
