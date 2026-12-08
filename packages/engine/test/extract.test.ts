import { describe, expect, it } from 'vitest';
import { extractCandidates } from '../src/extract.js';

describe('extractCandidates', () => {
  it('pulls urls, handles, contracts, and bare domains once', () => {
    const found = extractCandidates(
      'see https://tapeout.net/docs and tape0ut.net plus @TapeOutWorld and 0x5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a. mail me at ada@tapeout.net',
    );
    expect(found).toContain('https://tapeout.net/docs');
    expect(found).toContain('tape0ut.net');
    expect(found).toContain('@TapeOutWorld');
    expect(found.some((item) => item.toLowerCase().startsWith('0x5ce033'))).toBe(true);
    expect(found.filter((item) => item.toLowerCase().includes('tapeoutworld')).length).toBe(1);
  });

  it('skips the bot handle and does not treat an email as a handle', () => {
    const found = extractCandidates('hey @TapeVerifyBot see ada@tapeout.net', {
      excludeHandles: ['TapeVerifyBot'],
    });
    expect(found.join(' ')).not.toContain('TapeVerifyBot');
    expect(found).toEqual(['tapeout.net']);
  });
});
