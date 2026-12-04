// @ts-expect-error A scene's package does not declare the SDK; lint still sees the import.
import { Capacitor } from '@capacitor/core';

export const sdk: unknown = Capacitor;
