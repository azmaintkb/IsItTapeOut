import { registry, tapeIndexSeed } from '@tapeverify/registry';
import { describe, expect, it } from 'vitest';
import { X_LIMIT, type TapeIndexSite } from '@tapeverify/engine';
import { evaluateSamples, renderReport } from '../src/samples.js';

describe('sample verdicts', () => {
  it('matches the expected verdict for every demo input and fits on X', () => {
    const sites = tapeIndexSeed.records as TapeIndexSite[];
    const rows = evaluateSamples(registry, sites);
    expect(rows.length).toBeGreaterThanOrEqual(10);
    for (const row of rows) {
      expect(row.result.verdict, row.sample.input).toBe(row.sample.verdict);
      expect(row.result.lookalike, row.sample.input).toBe(row.sample.lookalike);
      expect([...row.x].length, row.sample.input).toBeLessThanOrEqual(X_LIMIT);
      if (row.result.sources[0]) expect(row.telegram).toContain(row.result.sources[0]);
    }
    const zh = rows.find((row) => row.sample.lang === 'zh');
    expect(zh?.telegram).toContain('仿冒');
    const report = renderReport(registry, sites);
    const gateway = rows.find((row) => row.sample.input.includes('1-2-382'));
    expect(gateway?.result.verdict).toBe('unrelated');
    expect(gateway?.telegram).toContain('TapeIndex curators say:');
    expect(gateway?.telegram).not.toContain('OFFICIAL');
    expect(report).toContain('TapeVerify sample verdicts');
    expect(report).toContain('tape0ut.net');
    expect(report).toContain('wikipedia.org');
  });
});
