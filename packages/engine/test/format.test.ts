import { describe, expect, it } from 'vitest';
import { formatVerdict, formatVerdicts, xWeight, X_LIMIT } from '../src/format.js';
import { verify } from '../src/verify.js';
import { fixture } from './fixture.js';

describe('formatVerdict', () => {
  it('uses the same facts in English and Chinese and stays within a post', () => {
    const look = verify('https://tape0ut.net', fixture);
    const en = formatVerdict(look, { lang: 'en', channel: 'telegram' });
    const zh = formatVerdict(look, { lang: 'zh', channel: 'telegram' });
    const post = formatVerdict(look, { lang: 'en', channel: 'x' });
    expect(en).toContain('LOOKALIKE');
    expect(en).toContain('tapeout.net');
    expect(en).toContain(look.sources[0] ?? '');
    expect(zh).toContain('仿冒');
    expect(zh).toContain('来源');
    expect([...post].length).toBeLessThanOrEqual(X_LIMIT);
    expect(xWeight(post)).toBeLessThanOrEqual(X_LIMIT);
    expect(post).not.toMatch(/https?:\/\//);
    expect(post).not.toContain('Source:');
    expect(post).toContain('LOOKALIKE');
    expect(post).toContain('tapeout . net');
    const linked = formatVerdict(look, { lang: 'en', channel: 'x', includeLinks: true });
    expect(linked).toContain('https://');

    const official = formatVerdict(verify('tapeout.net', fixture), { lang: 'zh', channel: 'telegram' });
    expect(official).toContain('官方');
    expect(official).toContain('来源');
  });

  it('orders X items by severity and drops extras on a word boundary', () => {
    const look = verify('https://tape0ut.net', fixture);
    const official = verify('https://tapeout.net', fixture);
    const ordered = formatVerdicts([official, look], { lang: 'en', channel: 'x' });
    expect(ordered.indexOf('LOOKALIKE')).toBeLessThan(ordered.indexOf('OFFICIAL'));
    expect(xWeight(ordered)).toBeLessThanOrEqual(X_LIMIT);
    const many = formatVerdicts(
      Array.from({ length: 12 }, () => look),
      { lang: 'en', channel: 'x' },
    );
    expect(xWeight(many)).toBeLessThanOrEqual(X_LIMIT);
    expect(many).toMatch(/ \+\d+ more$/);
    expect(many).not.toMatch(/wallet\.$/);
  });
});
