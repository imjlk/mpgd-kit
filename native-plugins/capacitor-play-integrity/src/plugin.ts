import { Capacitor, registerPlugin } from '@capacitor/core';

import type { CapacitorPlayIntegrityPlugin } from './definitions.js';

/** The name the native plugin registers with Capacitor. */
export const capacitorPlayIntegrityPluginName = 'CapacitorPlayIntegrity';

export const CapacitorPlayIntegrity =
  registerPlugin<CapacitorPlayIntegrityPlugin>(capacitorPlayIntegrityPluginName);

/**
 * Whether the shell has the native plugin. False on iOS and on the web, where
 * there is no implementation, and in an Android shell built without it.
 */
export function isCapacitorPlayIntegrityAvailable(): boolean {
  return Capacitor.isPluginAvailable(capacitorPlayIntegrityPluginName);
}
