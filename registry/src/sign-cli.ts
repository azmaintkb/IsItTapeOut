import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256, signBytes } from './sign.js';

function readKey(): string | null {
  if (process.env.REGISTRY_SIGNING_KEY?.trim()) return process.env.REGISTRY_SIGNING_KEY;
  const file = process.env.REGISTRY_SIGNING_KEY_FILE;
  if (!file) return null;
  return readFileSync(file, 'utf8');
}

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bundlePath = path.join(dir, 'src/generated/registry.json');
const sigPath = path.join(dir, 'src/generated/registry.json.sig');
const pem = readKey();

if (!pem) {
  console.log('No REGISTRY_SIGNING_KEY or REGISTRY_SIGNING_KEY_FILE set. Bundle left unsigned.');
  console.log('See registry/SIGNING.md');
  process.exit(0);
}

const bytes = readFileSync(bundlePath);
const signature = signBytes(pem, bytes);
writeFileSync(sigPath, `${signature.toString('base64')}\n`);
console.log(`signed ${path.relative(dir, bundlePath)}`);
console.log(`sha256 ${sha256(bytes)}`);
console.log(`wrote ${path.relative(dir, sigPath)}`);
