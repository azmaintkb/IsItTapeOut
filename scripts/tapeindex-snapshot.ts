import { readFileSync } from 'node:fs';
import { readTapeIndexSnapshot } from '../packages/engine/src/tapeindex.ts';

const file = process.argv[2];
if (!file || file === '--help') {
  console.log('Read a TapeIndex export without changing the registry.');
  console.log('Usage: pnpm tapeindex:snapshot -- snapshot.json');
  console.log('The live site stores curator signatures in the browser. There is no public snapshot URL.');
  console.log('Replies use registry/src/tapeindex-seed.json, the published seed, until you export one.');
  process.exit(file ? 0 : 1);
}

const parsed = JSON.parse(readFileSync(file, 'utf8')) as unknown;
const result = readTapeIndexSnapshot(parsed);
console.log(result.ok ? result.reason : `Not loaded: ${result.reason}`);
console.log('This does not write the registry and cannot mark anything official.');
process.exit(result.ok ? 0 : 2);
