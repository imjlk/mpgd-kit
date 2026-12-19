import { describe, expect, it } from 'vitest';

import type { CapacitorPlayIntegrityPlugin } from './definitions.js';
import {
  CapacitorPlayIntegrity,
  capacitorPlayIntegrityPluginName,
  isCapacitorPlayIntegrityAvailable,
} from './plugin.js';
import { readPlayIntegrityError } from './errors.js';

describe('CapacitorPlayIntegrity', () => {
  it('registers under the name the native plugin declares', () => {
    expect(capacitorPlayIntegrityPluginName).toBe('CapacitorPlayIntegrity');
    const plugin: CapacitorPlayIntegrityPlugin = CapacitorPlayIntegrity;
    expect(typeof plugin.prepare).toBe('function');
  });

  it('reports unavailable where there is no native implementation', async () => {
    // Vitest runs as Capacitor's web platform, which has no implementation,
    // exactly as iOS has none.
    expect(isCapacitorPlayIntegrityAvailable()).toBe(false);
    await expect(CapacitorPlayIntegrity.prepare({ cloudProjectNumber: '123456789012' }))
      .rejects.toSatisfy((error: unknown) =>
        readPlayIntegrityError(error).code === 'PLAY_INTEGRITY_UNAVAILABLE');
    await expect(CapacitorPlayIntegrity.requestToken({ requestHash: 'abc' }))
      .rejects.toSatisfy((error: unknown) =>
        readPlayIntegrityError(error).code === 'PLAY_INTEGRITY_UNAVAILABLE');
  });
});
