import { describe, expect, it } from 'vitest';
import { attachTapeIndex, readTapeIndexSnapshot, type TapeIndexSite } from '../src/tapeindex.js';
import { formatVerdict } from '../src/format.js';
import { verify } from '../src/verify.js';
import { fixture } from './fixture.js';

const sites: TapeIndexSite[] = [
  {
    id: 'pool',
    title: 'TapePool',
    address: 'https://1-2-382.tapekit.org/',
    verdict: 'verified',
    note: 'Listed in the TapeIndex seed.',
    evidenceUrl: 'https://github.com/mdmosfikur6630-spec/tapeindex/blob/main/packages/engine/src/seed.js',
  },
  {
    id: 'foundry',
    title: 'TapeFoundry',
    address: 'https://tapefoundry.xyz/',
    verdict: 'risk',
    note: 'Site went offline.',
    evidenceUrl: 'https://github.com/mdmosfikur6630-spec/tapeindex/blob/main/packages/engine/src/seed.js',
  },
];

describe('tape addresses and TapeIndex', () => {
  it('does not treat a numeric TapeKit host as the official gateway', () => {
    const gateway = verify('https://1-2-382.tapekit.org/', fixture);
    expect(gateway.normalized.kind).toBe('tape');
    expect(gateway.verdict).toBe('unrelated');
    expect(verify('https://tapekit.org', fixture).verdict).toBe('official');
    expect(verify('tape://282.732.tape', fixture).verdict).toBe('unrelated');
    expect(verify('#4246@0', fixture).normalized.kind).toBe('tape');
  });

  it('never lets a TapeIndex verified note become official', () => {
    const result = attachTapeIndex(verify('https://1-2-382.tapekit.org/', fixture), sites);
    expect(result.verdict).toBe('unrelated');
    expect(result.tapeIndex?.verdict).toBe('verified');
    const text = formatVerdict(result, { lang: 'en', channel: 'telegram' });
    expect(text).toContain('TapeIndex curators say: Verified.');
    expect(text).toContain(result.tapeIndex?.evidenceUrl ?? '');
    expect(text).not.toContain('OFFICIAL');

    const risk = attachTapeIndex(verify('https://tapefoundry.xyz', fixture), sites);
    expect(risk.verdict).toBe('unrelated');
    expect(risk.tapeIndex?.verdict).toBe('risk');
    expect(formatVerdict(risk, { lang: 'zh', channel: 'telegram' })).toContain('高风险');
  });

  it('rejects a snapshot that is not a real export', () => {
    const missing = readTapeIndexSnapshot({ format: 'tapedb-snapshot/v1', ops: [{ byte: 1 }] });
    expect(missing.ok).toBe(false);
    expect(missing.reason).toContain('browser');
    const wrapped = readTapeIndexSnapshot({ records: sites });
    expect(wrapped.ok).toBe(true);
    expect(wrapped.sites).toHaveLength(2);
  });
});