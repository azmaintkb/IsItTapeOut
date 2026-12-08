import raw from './generated/registry.json' with { type: 'json' };
import tapeIndexRaw from './tapeindex-seed.json' with { type: 'json' };
import type { RegistryBundle } from './types.js';

export type { Category, EntryType, RegistryBundle, RegistryEntry } from './types.js';
export { RegistryError, loadRegistryFromDisk } from './load.js';
export { sha256, signBytes, verifyBytes } from './sign.js';

export const registry = raw as RegistryBundle;
export default registry;

export const tapeIndexSeed = tapeIndexRaw;
