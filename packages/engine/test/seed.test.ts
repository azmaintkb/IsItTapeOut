import { registry } from '@tapeverify/registry';
import { describe, expect, it } from 'vitest';
import { formatVerdict } from '../src/format.js';
import { verify } from '../src/verify.js';

describe('seed registry', () => {
  it('resolves every seeded row to its own category', () => {
    expect(registry.entries.length).toBeGreaterThan(0);
    for (const entry of registry.entries) {
      const input =
        entry.type === 'x_handle'
          ? `@${entry.value}`
          : entry.type === 'contract'
            ? entry.value
            : entry.type === 'tape'
              ? `tape://${entry.value}`
              : `https://${entry.value}`;
      const result = verify(input, registry);
      const expected = entry.category === 'scam' ? 'scam' : entry.category;
      expect(result.verdict, input).toBe(expected);
      expect(result.lookalike, input).toBe(false);
      expect(result.sources, input).toContain(entry.source_url);
      if (!entry.verified) expect(result.signals, input).toContain('unverified');
    }
  });

  it('keeps community names from being called official or lookalikes', () => {
    expect(verify('https://app.tapepool.io', registry).verdict).toBe('community');
    expect(verify('@TapeOutCF', registry).verdict).toBe('community');
    expect(verify('https://tapeout.foundation', registry).verdict).toBe('community');
    expect(verify('https://tapeout.work', registry).verdict).toBe('community');
    expect(verify('https://dune.com', registry).verdict).toBe('unrelated');
    expect(verify('https://mdmosfikur6630-spec.github.io/other', registry).verdict).toBe('unrelated');
  });

  it('still flags an unlisted tapeout TLD and ignores the chip-design term', () => {
    const swap = verify('https://tapeout.com', registry);
    expect(swap.verdict).toBe('unrelated');
    expect(swap.lookalike).toBe(true);
    expect(verify('https://tape0ut.net', registry).resembledEntry?.value).toBe('tapeout.net');
    const handles = registry.entries.filter((entry) => entry.type === 'x_handle');
    for (const entry of handles) {
      const result = verify(`@${entry.value}`, registry);
      expect(result.lookalike, entry.value).toBe(false);
      expect(result.matchedEntry?.value.toLowerCase(), entry.value).toBe(entry.value.toLowerCase());
    }
    const spoof = verify('@BIonskr', registry);
    expect(spoof.lookalike).toBe(true);
    expect(spoof.resembledEntry?.value).toBe('Blonskr');
    expect(verify('@yeerya1', registry).lookalike).toBe(false);
    expect(formatVerdict(verify('@Blonskr', registry), { lang: 'en', channel: 'x' })).toContain('TapeOut founder');
    expect(formatVerdict(verify('@BruceBlue', registry), { lang: 'en', channel: 'x' })).toContain('Community Foundation');
    expect(verify('https://tape-out.com', registry).lookalike).toBe(false);
    expect(verify('https://en.wikipedia.org/wiki/Tape-out', registry).lookalike).toBe(false);
    expect(verify('https://tapeout.link', registry).verdict).toBe('community');
    expect(verify('https://tapekit.org', registry).verdict).toBe('community');
    expect(verify('https://1-2-382.tapekit.org/', registry).verdict).not.toBe('official');
    expect(verify('tape://1.888.tape', registry).verdict).toBe('community');
    expect(verify('tape://282.732.tape', registry).verdict).toBe('unrelated');
  });
});
