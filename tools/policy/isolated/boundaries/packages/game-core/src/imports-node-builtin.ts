// @ts-expect-error A pure package has no Node types; lint still sees the import.
import { readFileSync } from 'node:fs';

export const read = readFileSync;
