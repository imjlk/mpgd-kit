import type { CapacitorPlayIntegrityPlugin as PublishedPlayIntegrityPlugin } from '@mpgd/capacitor-play-integrity';
import { describe, expect, it, vi } from 'vitest';

import { createCapacitorPlatformGateway, type NativeBridge } from './index.js';
import {
  capacitorIntegrityProvider,
  capacitorPlayIntegrityPluginName,
  createCapacitorIntegrityProvider,
  readCloudProjectNumber,
  type CapacitorPlayIntegrityPlugin,
} from './integrity.js';

// The plugin's own declarations must satisfy the calls the provider makes.
const pluginShape: (plugin: PublishedPlayIntegrityPlugin) => CapacitorPlayIntegrityPlugin = (
  plugin,
) => plugin;
void pluginShape;

const requestHash = 'n4bQgYhMfWWaL-qgxVrQFaO_TxsrC4Is0V1sFbDwCgg';
const cloudProjectNumber = '123456789012';

function createPlugin(overrides: Partial<CapacitorPlayIntegrityPlugin> = {}) {
  const plugin = {
    prepare: vi.fn<CapacitorPlayIntegrityPlugin['prepare']>(async () => {}),
    requestToken: vi.fn<CapacitorPlayIntegrityPlugin['requestToken']>(async () => ({
      token: 'encrypted-token',
    })),
  };
  return Object.assign(plugin, overrides) as typeof plugin;
}

function rejection(code: string, retryable: boolean): Error {
  return Object.assign(new Error(code), { code, data: { retryable } });
}

function createProvider(input: {
  readonly plugin?: ReturnType<typeof createPlugin>;
  readonly cloudProjectNumber?: string | number;
} = {}) {
  const plugin = input.plugin ?? createPlugin();
  const provider = createCapacitorIntegrityProvider({
    target: 'android',
    options: {
      isPluginAvailable: (name) => name === capacitorPlayIntegrityPluginName,
      plugin,
      cloudProjectNumber: input.cloudProjectNumber ?? cloudProjectNumber,
    },
  });
  return { provider, plugin };
}

describe('readCloudProjectNumber', () => {
  it('takes decimal digits as text or as a safe integer', () => {
    expect(readCloudProjectNumber('123456789012')).toBe('123456789012');
    expect(readCloudProjectNumber(123456789012)).toBe('123456789012');
    expect(readCloudProjectNumber('9223372036854775807')).toBe('9223372036854775807');
  });

  it('refuses anything else', () => {
    for (const value of [
      undefined, null, '', '0', '0123', '-5', '1.5', '1e5', ' 12', 'my-project', 0, -5, 1.5,
      Number.NaN, Number.MAX_SAFE_INTEGER + 2, '9223372036854775808', '12345678901234567890', {}, [],
    ]) {
      expect(readCloudProjectNumber(value)).toBeUndefined();
    }
  });
});

describe('createCapacitorIntegrityProvider', () => {
  it('is unsupported on iOS, where there is no implementation', async () => {
    const plugin = createPlugin();
    const provider = createCapacitorIntegrityProvider({
      target: 'ios',
      options: { isPluginAvailable: () => true, plugin, cloudProjectNumber },
    });
    await expect(provider.getStatus()).resolves.toEqual({ provider: 'none', state: 'unsupported' });
    await expect(provider.prepare()).resolves.toBe(false);
    await expect(provider.requestToken(requestHash))
      .resolves.toEqual({ ok: false, provider: 'none', reason: 'unsupported' });
    expect(plugin.prepare).not.toHaveBeenCalled();
    expect(plugin.requestToken).not.toHaveBeenCalled();
  });

  it('is unsupported in an Android shell without the plugin', async () => {
    const plugin = createPlugin();
    for (const isPluginAvailable of [
      () => false,
      () => {
        throw new Error('no runtime');
      },
    ]) {
      const provider = createCapacitorIntegrityProvider({
        target: 'android',
        options: { isPluginAvailable, plugin, cloudProjectNumber },
      });
      await expect(provider.getStatus()).resolves.toEqual({ provider: 'none', state: 'unsupported' });
      await expect(provider.requestToken(requestHash))
        .resolves.toEqual({ ok: false, provider: 'none', reason: 'unsupported' });
    }
    expect(plugin.prepare).not.toHaveBeenCalled();
  });

  it('is not configured without a cloud project number and asks Play for nothing', async () => {
    for (const number of [undefined, '', 'my-project', 0]) {
      const plugin = createPlugin();
      const provider = createCapacitorIntegrityProvider({
        target: 'android',
        options: {
          isPluginAvailable: () => true,
          plugin,
          ...(number === undefined ? {} : { cloudProjectNumber: number }),
        },
      });
      await expect(provider.getStatus())
        .resolves.toEqual({ provider: capacitorIntegrityProvider, state: 'not-configured' });
      await expect(provider.prepare()).resolves.toBe(false);
      await expect(provider.requestToken(requestHash))
        .resolves.toEqual({ ok: false, provider: capacitorIntegrityProvider, reason: 'unsupported' });
      expect(plugin.prepare).not.toHaveBeenCalled();
      expect(plugin.requestToken).not.toHaveBeenCalled();
    }
  });

  it('asks Play for nothing until the game does', async () => {
    const { provider, plugin } = createProvider();
    await expect(provider.getStatus())
      .resolves.toEqual({ provider: capacitorIntegrityProvider, state: 'available' });
    expect(plugin.prepare).not.toHaveBeenCalled();
  });

  it('warms up once for token requests, and asks the plugin on each warm-up', async () => {
    const { provider, plugin } = createProvider({ cloudProjectNumber: 123456789012 });
    await expect(provider.prepare()).resolves.toBe(true);
    await expect(provider.requestToken(requestHash))
      .resolves.toEqual({ ok: true, provider: capacitorIntegrityProvider, token: 'encrypted-token' });
    await expect(provider.requestToken(requestHash))
      .resolves.toEqual({ ok: true, provider: capacitorIntegrityProvider, token: 'encrypted-token' });
    expect(plugin.prepare).toHaveBeenCalledTimes(1);
    // The plugin answers a repeated warm-up at once while its provider is ready.
    await expect(provider.prepare()).resolves.toBe(true);
    expect(plugin.prepare).toHaveBeenCalledTimes(2);
    expect(plugin.prepare).toHaveBeenCalledWith({ cloudProjectNumber: '123456789012' });
    expect(plugin.requestToken).toHaveBeenCalledTimes(2);
    expect(plugin.requestToken).toHaveBeenCalledWith({ requestHash, cloudProjectNumber });
  });

  it('names its project on every token request, so a shared plugin cannot answer for another one', async () => {
    // Two providers over one plugin, as two gateways in one WebView would be.
    const plugin = createPlugin();
    const first = createProvider({ plugin, cloudProjectNumber: '111' }).provider;
    const second = createProvider({ plugin, cloudProjectNumber: '222' }).provider;
    await expect(first.prepare()).resolves.toBe(true);
    await expect(second.prepare()).resolves.toBe(true);
    // The first provider was warmed up before the second took the plugin over.
    await expect(first.requestToken(requestHash)).resolves.toMatchObject({ ok: true });
    await expect(second.requestToken(requestHash)).resolves.toMatchObject({ ok: true });
    expect(plugin.requestToken.mock.calls).toEqual([
      [{ requestHash, cloudProjectNumber: '111' }],
      [{ requestHash, cloudProjectNumber: '222' }],
    ]);
    expect(plugin.prepare).toHaveBeenCalledTimes(2);
  });

  it('does not report ready from an earlier warm-up once the plugin cannot prepare', async () => {
    const plugin = createPlugin({
      prepare: vi.fn<CapacitorPlayIntegrityPlugin['prepare']>()
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(rejection('PLAY_INTEGRITY_NETWORK_ERROR', true))
        .mockResolvedValue(undefined),
    });
    const { provider } = createProvider({ plugin });
    await expect(provider.prepare()).resolves.toBe(true);
    // The native provider expired and could not be replaced: the plugin says so.
    await expect(provider.prepare()).resolves.toBe(false);
    // The next request gives the project number again and is served.
    await expect(provider.requestToken(requestHash)).resolves.toMatchObject({ ok: true });
    expect(plugin.prepare).toHaveBeenCalledTimes(3);
  });

  it('prepares on demand, and concurrent callers share one preparation', async () => {
    let release: () => void = () => {};
    const plugin = createPlugin({
      prepare: vi.fn<CapacitorPlayIntegrityPlugin['prepare']>(() => new Promise<void>((resolve) => {
        release = resolve;
      })),
    });
    const { provider } = createProvider({ plugin });
    const first = provider.requestToken(requestHash);
    const second = provider.requestToken(requestHash);
    const warmUp = provider.prepare();
    release();
    await expect(first).resolves.toMatchObject({ ok: true });
    await expect(second).resolves.toMatchObject({ ok: true });
    await expect(warmUp).resolves.toBe(true);
    expect(plugin.prepare).toHaveBeenCalledTimes(1);
  });

  it('refuses a request hash that is not a digest before asking Play', async () => {
    const { provider, plugin } = createProvider();
    for (
      const hash of
      ['', 'short', 'player@example.com-000000', '{"score":1200,"player":1}', 'a'.repeat(129)]
    ) {
      await expect(provider.requestToken(hash))
        .resolves.toEqual({ ok: false, provider: capacitorIntegrityProvider, reason: 'invalid-request' });
    }
    await expect(provider.requestToken(undefined as unknown as string))
      .resolves.toEqual({ ok: false, provider: capacitorIntegrityProvider, reason: 'invalid-request' });
    expect(plugin.prepare).not.toHaveBeenCalled();
    expect(plugin.requestToken).not.toHaveBeenCalled();
  });

  it('turns a failed preparation into an answer and tries again next time', async () => {
    const plugin = createPlugin();
    plugin.prepare
      .mockRejectedValueOnce(rejection('PLAY_INTEGRITY_NETWORK_ERROR', true))
      .mockRejectedValueOnce(rejection('PLAY_INTEGRITY_PLAY_STORE_NOT_FOUND', false));
    const { provider } = createProvider({ plugin });
    await expect(provider.prepare()).resolves.toBe(false);
    await expect(provider.requestToken(requestHash)).resolves.toEqual({
      ok: false,
      provider: capacitorIntegrityProvider,
      reason: 'unavailable',
      code: 'PLAY_INTEGRITY_PLAY_STORE_NOT_FOUND',
    });
    expect(plugin.requestToken).not.toHaveBeenCalled();
    await expect(provider.requestToken(requestHash)).resolves.toMatchObject({ ok: true });
    expect(plugin.prepare).toHaveBeenCalledTimes(3);
  });

  it('does not keep the failure of a plugin that throws before it returns a promise', async () => {
    const plugin = createPlugin();
    plugin.prepare.mockImplementationOnce(() => {
      throw new Error('the native method is missing');
    });
    const { provider } = createProvider({ plugin });
    await expect(provider.prepare()).resolves.toBe(false);
    await expect(provider.requestToken(requestHash)).resolves.toMatchObject({ ok: true });
    expect(plugin.prepare).toHaveBeenCalledTimes(2);
  });

  it('maps a rejected token request by the plugin code and its retry answer', async () => {
    const cases: readonly (readonly [Error | unknown, object])[] = [
      [rejection('PLAY_INTEGRITY_NETWORK_ERROR', true), { reason: 'transient', code: 'PLAY_INTEGRITY_NETWORK_ERROR' }],
      [rejection('PLAY_INTEGRITY_TOO_MANY_REQUESTS', true), { reason: 'transient', code: 'PLAY_INTEGRITY_TOO_MANY_REQUESTS' }],
      [rejection('PLAY_INTEGRITY_TIMEOUT', true), { reason: 'transient', code: 'PLAY_INTEGRITY_TIMEOUT' }],
      [
        rejection('PLAY_INTEGRITY_PLAY_STORE_VERSION_OUTDATED', false),
        { reason: 'unavailable', code: 'PLAY_INTEGRITY_PLAY_STORE_VERSION_OUTDATED' },
      ],
      [
        rejection('PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER_IS_INVALID', false),
        { reason: 'unavailable', code: 'PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER_IS_INVALID' },
      ],
      [
        rejection('PLAY_INTEGRITY_REQUEST_HASH_TOO_LONG', false),
        { reason: 'invalid-request', code: 'PLAY_INTEGRITY_REQUEST_HASH_TOO_LONG' },
      ],
      [
        rejection('PLAY_INTEGRITY_INVALID_ARGUMENT', false),
        { reason: 'invalid-request', code: 'PLAY_INTEGRITY_INVALID_ARGUMENT' },
      ],
      // A code that is not the plugin's is not passed on, and its retry flag is not trusted.
      [rejection('UNIMPLEMENTED', true), { reason: 'unavailable' }],
      [Object.assign(new Error('x'), { code: 'PLAY_INTEGRITY_NETWORK_ERROR' }), {
        reason: 'unavailable',
        code: 'PLAY_INTEGRITY_NETWORK_ERROR',
      }],
      [new Error('bridge failure'), { reason: 'unavailable' }],
      ['text', { reason: 'unavailable' }],
      [undefined, { reason: 'unavailable' }],
    ];
    for (const [error, expected] of cases) {
      const plugin = createPlugin();
      plugin.requestToken.mockRejectedValueOnce(error);
      const { provider } = createProvider({ plugin });
      await expect(provider.requestToken(requestHash))
        .resolves.toEqual({ ok: false, provider: capacitorIntegrityProvider, ...expected });
    }
  });

  it('gives the project number again after the native side lost it', async () => {
    const plugin = createPlugin();
    plugin.requestToken.mockRejectedValueOnce(rejection('PLAY_INTEGRITY_NOT_PREPARED', false));
    const { provider } = createProvider({ plugin });
    await expect(provider.requestToken(requestHash)).resolves.toEqual({
      ok: false,
      provider: capacitorIntegrityProvider,
      reason: 'transient',
      code: 'PLAY_INTEGRITY_NOT_PREPARED',
    });
    await expect(provider.requestToken(requestHash)).resolves.toMatchObject({ ok: true });
    expect(plugin.prepare).toHaveBeenCalledTimes(2);
  });

  it('answers unavailable when the native side returns no usable token', async () => {
    // A token the server's reader would discard is not handed out as a success.
    for (
      const answer of
      [{}, { token: '' }, { token: 7 }, { token: ' ' }, { token: 'a b' }, { token: 'token\n' }, undefined, null]
    ) {
      const plugin = createPlugin();
      plugin.requestToken.mockResolvedValueOnce(answer as unknown as { token: string });
      const { provider } = createProvider({ plugin });
      await expect(provider.requestToken(requestHash))
        .resolves.toEqual({ ok: false, provider: capacitorIntegrityProvider, reason: 'unavailable' });
    }
  });

  it('never throws on a rejection with a throwing getter', async () => {
    const plugin = createPlugin();
    plugin.requestToken.mockRejectedValueOnce(Object.defineProperty({}, 'code', {
      get() {
        throw new Error('getter');
      },
    }));
    const { provider } = createProvider({ plugin });
    await expect(provider.requestToken(requestHash))
      .resolves.toEqual({ ok: false, provider: capacitorIntegrityProvider, reason: 'unavailable' });
  });

  it('uses a provider the game supplies instead', async () => {
    const supplied = {
      getStatus: async () => ({ provider: 'game-own', state: 'available' as const }),
      prepare: async () => true,
      requestToken: async () => ({ ok: true as const, provider: 'game-own', token: 't' }),
    };
    expect(createCapacitorIntegrityProvider({ target: 'ios', options: { provider: supplied } })).toBe(supplied);
  });
});

describe('adapter-capacitor gateway integrity', () => {
  const bridge: NativeBridge = {
    request: async (request) => ({ id: request.id, ok: true, data: {} }),
  };

  it('exposes the Play Integrity provider configured through the gateway', async () => {
    const plugin = createPlugin();
    const gateway = createCapacitorPlatformGateway({
      target: 'android',
      appVersion: '1.0.0',
      buildId: 'test',
      bridge,
      crashReporting: false,
      analytics: false,
      integrity: { isPluginAvailable: () => true, plugin, cloudProjectNumber },
    });
    await expect(gateway.integrity?.getStatus())
      .resolves.toEqual({ provider: capacitorIntegrityProvider, state: 'available' });
    await expect(gateway.integrity?.requestToken(requestHash))
      .resolves.toEqual({ ok: true, provider: capacitorIntegrityProvider, token: 'encrypted-token' });
  });

  it('exposes an unsupported provider by default, in a shell without the plugin', async () => {
    const gateway = createCapacitorPlatformGateway({
      target: 'android',
      appVersion: '1.0.0',
      buildId: 'test',
      bridge,
      crashReporting: false,
      analytics: false,
    });
    await expect(gateway.integrity?.getStatus()).resolves.toEqual({ provider: 'none', state: 'unsupported' });
    await expect(gateway.integrity?.requestToken(requestHash))
      .resolves.toEqual({ ok: false, provider: 'none', reason: 'unsupported' });
  });

  it('leaves integrity out when the game turns it off', () => {
    const gateway = createCapacitorPlatformGateway({
      target: 'android',
      appVersion: '1.0.0',
      buildId: 'test',
      bridge,
      crashReporting: false,
      analytics: false,
      integrity: false,
    });
    expect('integrity' in gateway).toBe(false);
  });
});
