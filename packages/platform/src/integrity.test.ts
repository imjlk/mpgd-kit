import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  createPlatformIntegrityRequestHash,
  createUnsupportedPlatformIntegrityProvider,
  isPlatformIntegrityRequestHash,
  platformIntegrityFailureReasons,
  platformIntegrityTokenMaxLength,
  readPlatformIntegrityTokenResult,
} from './integrity.js';

describe('platform integrity request hash', () => {
  it('hashes length-prefixed parts with SHA-256 as unpadded base64url', async () => {
    const expected = createHash('sha256').update('12:claim-reward5:nonce').digest('base64url');
    expect(await createPlatformIntegrityRequestHash(['claim-reward', 'nonce'])).toBe(expected);
    expect(expected).toHaveLength(43);
    expect(isPlatformIntegrityRequestHash(expected)).toBe(true);
  });

  it('counts UTF-8 bytes, not characters, in the length prefix', async () => {
    const expected = createHash('sha256').update('3:né1:a').digest('base64url');
    expect(await createPlatformIntegrityRequestHash(['né', 'a'])).toBe(expected);
  });

  it('keeps lists with the same concatenation apart', async () => {
    const hashes = await Promise.all([
      createPlatformIntegrityRequestHash(['ab', 'c']),
      createPlatformIntegrityRequestHash(['a', 'bc']),
      createPlatformIntegrityRequestHash(['abc']),
      createPlatformIntegrityRequestHash(['abc', '']),
      createPlatformIntegrityRequestHash(['2:ab', 'c']),
    ]);
    expect(new Set(hashes).size).toBe(hashes.length);
  });

  it('rejects an empty list or a part that is not a string', async () => {
    await expect(createPlatformIntegrityRequestHash([])).rejects.toThrow(TypeError);
    await expect(createPlatformIntegrityRequestHash(['a', 7 as unknown as string])).rejects.toThrow(TypeError);
    await expect(createPlatformIntegrityRequestHash('abc' as unknown as string[])).rejects.toThrow(TypeError);
  });

  it('accepts digests and refuses plain data', () => {
    for (const value of [
      'a'.repeat(16),
      createHash('sha256').update('x').digest('hex'),
      createHash('sha256').update('x').digest('base64'),
      createHash('sha256').update('x').digest('base64url'),
      createHash('sha512').update('x').digest('hex'),
    ]) {
      expect(isPlatformIntegrityRequestHash(value)).toBe(true);
    }
    for (const value of [
      '',
      'a'.repeat(15),
      'a'.repeat(129),
      'player@example.com-000000',
      '{"score":1200,"player":"p1"}',
      'score 1200 player one',
      'a'.repeat(16) + '\n',
      7,
      undefined,
      null,
      ['a'.repeat(16)],
    ]) {
      expect(isPlatformIntegrityRequestHash(value)).toBe(false);
    }
  });
});

describe('unsupported platform integrity provider', () => {
  it('answers unsupported and never a token', async () => {
    const provider = createUnsupportedPlatformIntegrityProvider();
    expect(await provider.getStatus()).toEqual({ provider: 'none', state: 'unsupported' });
    expect(await provider.prepare()).toBe(false);
    expect(await provider.requestToken('a'.repeat(43)))
      .toEqual({ ok: false, provider: 'none', reason: 'unsupported' });
  });
});

describe('readPlatformIntegrityTokenResult', () => {
  it('reads a token', () => {
    const result = readPlatformIntegrityTokenResult({
      ok: true,
      provider: 'play-integrity',
      token: 'eyJhbGciOiJBMjU2S1ciLCJlbmMiOiJBMjU2R0NNIn0.abc-_DEF.123',
      extra: 'dropped',
    });
    expect(result).toEqual({
      ok: true,
      provider: 'play-integrity',
      token: 'eyJhbGciOiJBMjU2S1ciLCJlbmMiOiJBMjU2R0NNIn0.abc-_DEF.123',
    });
    expect(Object.isFrozen(result)).toBe(true);
  });

  it('reads a failure, keeping only a well-formed code', () => {
    expect(readPlatformIntegrityTokenResult({
      ok: false,
      provider: 'play-integrity',
      reason: 'transient',
      code: 'PLAY_INTEGRITY_NETWORK_ERROR',
    })).toEqual({
      ok: false,
      provider: 'play-integrity',
      reason: 'transient',
      code: 'PLAY_INTEGRITY_NETWORK_ERROR',
    });
    expect(readPlatformIntegrityTokenResult({
      ok: false,
      provider: 'none',
      reason: 'unsupported',
      code: 'not a code',
    })).toEqual({ ok: false, provider: 'none', reason: 'unsupported' });
    for (const reason of platformIntegrityFailureReasons) {
      expect(readPlatformIntegrityTokenResult({ ok: false, provider: 'none', reason })?.ok).toBe(false);
    }
  });

  it('refuses anything else', () => {
    const throwing = Object.defineProperty({}, 'ok', {
      enumerable: true,
      get() {
        throw new Error('getter');
      },
    });
    for (const value of [
      undefined,
      null,
      'token',
      [],
      new (class Result {
        ok = true;
        provider = 'play-integrity';
        token = 'abc';
      })(),
      { ok: true, provider: 'play-integrity' },
      { ok: true, provider: 'play-integrity', token: '' },
      { ok: true, provider: 'play-integrity', token: 'has space' },
      { ok: true, provider: 'play-integrity', token: 'a'.repeat(platformIntegrityTokenMaxLength + 1) },
      { ok: true, provider: 'none', token: 'abc' },
      { ok: true, provider: 'Play Integrity', token: 'abc' },
      { ok: 'true', provider: 'play-integrity', token: 'abc' },
      { ok: false, provider: 'play-integrity' },
      { ok: false, provider: 'play-integrity', reason: 'blocked' },
      { ok: false, reason: 'transient' },
      throwing,
    ]) {
      expect(readPlatformIntegrityTokenResult(value)).toBeUndefined();
    }
    expect(readPlatformIntegrityTokenResult({
      ok: true,
      provider: 'play-integrity',
      token: 'a'.repeat(platformIntegrityTokenMaxLength),
    })?.ok).toBe(true);
  });
});
