// @ts-expect-error The pure package does not declare Phaser; lint still sees the import.
import Phaser from 'phaser';

export const engine: unknown = Phaser;
