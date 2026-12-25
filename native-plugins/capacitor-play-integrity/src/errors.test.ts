import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  isPlayIntegrityCloudProjectNumber,
  isPlayIntegrityRequestHash,
  playIntegrityErrorCodes,
  playIntegrityRequestHashMaxBytes,
  playIntegrityRetryableErrorCodes,
  readPlayIntegrityError,
} from './errors.js';

const policySource = readFileSync(
  fileURLToPath(
    new URL(
      '../android/src/main/java/dev/mpgd/capacitor/playintegrity/PlayIntegrityPolicy.java',
      import.meta.url,
    ),
  ),
  'utf8',
);

/** Every `PLAY_INTEGRITY_*` failure the native policy builds, with its retry answer. */
function nativeFailures(): ReadonlyMap<string, boolean> {
  const constants = new Map(
    Array.from(
      policySource.matchAll(/static final String (\w+) = "(PLAY_INTEGRITY_\w+)";/gu),
      (match) => [match[1] ?? '', match[2] ?? ''] as const,
    ),
  );
  const failures = new Map<string, boolean>();
  for (const match of policySource.matchAll(
    /new Failure\(\s*(?:"(PLAY_INTEGRITY_\w+)"|(\w+)),[\s\S]*?,\s*(true|false)\)/gu,
  )) {
    const code = match[1] ?? constants.get(match[2] ?? '');
    expect(code, `Failure constant ${match[2] ?? ''}`).toBeDefined();
    failures.set(code ?? '', match[3] === 'true');
  }
  return failures;
}

describe('play integrity error codes', () => {
  it('names every code the native policy rejects with, and nothing else', () => {
    expect([...nativeFailures().keys()].sort()).toEqual([...playIntegrityErrorCodes].sort());
    expect(new Set(playIntegrityErrorCodes).size).toBe(playIntegrityErrorCodes.length);
  });

  it('is the list the server keeps for its log events', () => {
    const serverSource = readFileSync(
      fileURLToPath(
        new URL('../../../packages/game-services/src/play-integrity.ts', import.meta.url),
      ),
      'utf8',
    );
    const list = /export const playIntegrityClientFailureCodes[^=]*= Object\.freeze\(\[([\s\S]*?)\]\);/u
      .exec(serverSource)?.[1] ?? '';
    const serverCodes = Array.from(list.matchAll(/'(PLAY_INTEGRITY_\w+)'/gu), (match) => match[1] ?? '');
    expect(serverCodes).toEqual([...playIntegrityErrorCodes]);
  });

  it('agrees with the native policy on what is worth retrying', () => {
    const retryable = [...nativeFailures()].filter(([, retry]) => retry).map(([code]) => code);
    expect(retryable.sort()).toEqual([...playIntegrityRetryableErrorCodes].sort());
  });

  it('shares the request hash bound with the native policy', () => {
    expect(policySource).toContain(
      `static final int REQUEST_HASH_MAX_BYTES = ${playIntegrityRequestHashMaxBytes};`,
    );
  });

  it('reads a plugin rejection', () => {
    expect(readPlayIntegrityError({ code: 'PLAY_INTEGRITY_NETWORK_ERROR', data: { retryable: true } }))
      .toEqual({ code: 'PLAY_INTEGRITY_NETWORK_ERROR', retryable: true });
    expect(readPlayIntegrityError(Object.assign(new Error('x'), { code: 'PLAY_INTEGRITY_PLAY_STORE_NOT_FOUND' })))
      .toEqual({ code: 'PLAY_INTEGRITY_PLAY_STORE_NOT_FOUND', retryable: false });
  });

  it('reads a missing native implementation as unavailable', () => {
    for (const code of ['UNIMPLEMENTED', 'UNAVAILABLE']) {
      expect(readPlayIntegrityError({ code }))
        .toEqual({ code: 'PLAY_INTEGRITY_UNAVAILABLE', retryable: false });
    }
  });

  it('reads anything else as unknown and never throws', () => {
    const throwing = Object.defineProperty({}, 'code', {
      get() {
        throw new Error('getter');
      },
    });
    for (
      const value of
      [undefined, null, 'PLAY_INTEGRITY_TIMEOUT', 7, {}, { code: 7 }, { code: 'OTHER' }, throwing]
    ) {
      expect(readPlayIntegrityError(value))
        .toEqual({ code: 'PLAY_INTEGRITY_UNKNOWN_ERROR', retryable: false });
    }
  });
});

describe('play integrity inputs', () => {
  it('takes a cloud project number as decimal digits within a signed 64-bit integer', () => {
    for (const value of ['1', '123456789012', '9223372036854775807']) {
      expect(isPlayIntegrityCloudProjectNumber(value)).toBe(true);
    }
    for (const value of [
      '', '0', '0123', '-1', '1.5', '1e5', ' 12', 'my-project', '9223372036854775808',
      '12345678901234567890', 123456789012, undefined, null,
    ]) {
      expect(isPlayIntegrityCloudProjectNumber(value)).toBe(false);
    }
  });

  it('bounds the request hash in bytes', () => {
    expect(isPlayIntegrityRequestHash('a')).toBe(true);
    expect(isPlayIntegrityRequestHash('x'.repeat(500))).toBe(true);
    expect(isPlayIntegrityRequestHash('x'.repeat(501))).toBe(false);
    expect(isPlayIntegrityRequestHash('é'.repeat(250))).toBe(true);
    expect(isPlayIntegrityRequestHash('é'.repeat(251))).toBe(false);
    for (const value of ['', undefined, null, 7, {}]) {
      expect(isPlayIntegrityRequestHash(value)).toBe(false);
    }
  });
});
