import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadRegistryFromDisk, RegistryError } from '../src/load.js';
import { signBytes, verifyBytes } from '../src/sign.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function writePack(dir: string, community: string): void {
  writeFileSync(
    path.join(dir, 'official.yaml'),
    `entries:
  - id: tapeout-net
    type: domain
    value: tapeout.net
    name: TapeOut
    category: official
    source_url: https://x.com/TapeOutWorld/status/1
    added: "2026-12-08"
    verified: true
`,
  );
  writeFileSync(path.join(dir, 'community.yaml'), community);
  writeFileSync(path.join(dir, 'known-scams.yaml'), 'entries: []\n');
}

describe('registry load', () => {
  it('loads the repo yaml', () => {
    const bundle = loadRegistryFromDisk(root);
    expect(bundle.version).toBe(1);
    expect(bundle.entries.map((entry) => entry.id)).toContain('tapeout-net');
    expect(bundle.entries.find((entry) => entry.id === 'bem-bsc')?.verified).toBe(false);
    expect(bundle.entries.find((entry) => entry.id === 'tapeout-cf')?.category).toBe('community');
    expect(bundle.entries.some((entry) => entry.category === 'scam')).toBe(false);
    const official = bundle.entries.filter((entry) => entry.category === 'official');
    expect(official).toHaveLength(5);
    for (const entry of official) {
      const host = new URL(entry.source_url).hostname.replace(/^www\./, '').toLowerCase();
      expect(host, entry.id).not.toBe('tapeout.link');
    }
    expect(official.filter((entry) => entry.type === 'domain').map((entry) => entry.value).sort()).toEqual([
      'tapecode.ai',
      'tapeout.net',
    ]);
  });

  it('rejects a category that does not match the file', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'tapeverify-'));
    writePack(
      dir,
      `entries:
  - id: bad
    type: domain
    value: example.com
    name: Example
    category: official
    source_url: https://example.com
    added: "2026-12-08"
`,
    );
    expect(() => loadRegistryFromDisk(dir)).toThrow(RegistryError);
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('registry signing', () => {
  it('round-trips an Ed25519 signature', () => {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const pem = String(privateKey.export({ type: 'pkcs8', format: 'pem' }));
    const pub = String(publicKey.export({ type: 'spki', format: 'pem' }));
    const bytes = Buffer.from('{"version":1,"entries":[]}');
    const signature = signBytes(pem, bytes);
    expect(verifyBytes(pub, bytes, signature)).toBe(true);
    expect(verifyBytes(pub, Buffer.from('tampered'), signature)).toBe(false);
  });
});
