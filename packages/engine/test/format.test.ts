import { describe, expect, it } from 'vitest';
import { formatVerdict, X_LIMIT } from '../src/format.js';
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
    expect(post).not.toMatch(/https?:\/\//);
    expect(post).toContain('Source:');
    expect(post).toContain('tapeout . net');
    const linked = formatVerdict(look, { lang: 'en', channel: 'x', includeLinks: true });
    expect(linked).toContain('https://');

    const official = formatVerdict(verify('tapeout.net', fixture), { lang: 'zh', channel: 'telegram' });
    expect(official).toContain('官方');
  });
});
