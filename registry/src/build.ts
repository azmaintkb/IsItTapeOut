import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRegistryFromDisk } from './load.js';

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bundle = loadRegistryFromDisk(dir);
const outDir = path.join(dir, 'src/generated');
const outFile = path.join(outDir, 'registry.json');
mkdirSync(outDir, { recursive: true });
writeFileSync(outFile, `${JSON.stringify(bundle, null, 2)}\n`);
console.log(`wrote ${bundle.entries.length} entries to ${path.relative(dir, outFile)}`);
