import { domainToASCII } from 'node:url';
import { describe, expect, it } from 'vitest';
import { formatVerdict } from '../src/format.js';
import { verify } from '../src/verify.js';
import { fixture } from './fixture.js';

describe('verify', () => {
  it('marks an official domain and its subdomain', () => {
    const exact = verify('https://tapeout.net/pod', fixture);
    expect(exact.verdict).toBe('official');
    expect(exact.lookalike).toBe(false);
    expect(exact.matchedEntry?.id).toBe('tapeout-net');
    expect(exact.sources).toEqual([fixture.entries[0]?.source_url]);

    const sub = verify('https://docs.tapeout.net', fixture);
    expect(sub.verdict).toBe('official');
    expect(sub.signals).toContain('subdomain_match');

    const www = verify('WWW.TapeOut.NET', fixture);
    expect(www.verdict).toBe('official');
  });

  it('marks an official X account case-insensitively, including profile links', () => {
    expect(verify('@TapeOutWorld', fixture).verdict).toBe('official');
    expect(verify('https://x.com/TapeOutWorld/status/1', fixture).verdict).toBe('official');
    expect(verify('https://twitter.com/tapeoutworld', fixture).matchedEntry?.value).toBe('TapeOutWorld');
  });

  it('marks a community project instead of calling a same-name TLD a lookalike', () => {
    const result = verify('https://tapeout.work/api', fixture);
    expect(result.verdict).toBe('community');
    expect(result.lookalike).toBe(false);
    expect(result.sources[0]).toContain('tapeout.link');
  });

  it('marks an unknown site unrelated', () => {
    const result = verify('https://example.com/tape-out', fixture);
    expect(result.verdict).toBe('unrelated');
    expect(result.lookalike).toBe(false);
    expect(result.signals).toEqual(['not_in_registry']);
    expect(result.sources).toEqual([]);
  });

  it('flags a digit typosquat domain as a lookalike', () => {
    const result = verify('https://tape0ut.net', fixture);
    expect(result.verdict).toBe('unrelated');
    expect(result.lookalike).toBe(true);
    expect(result.signals).toContain('confusable');
    expect(result.resembledEntry?.value).toBe('tapeout.net');
    expect(result.sources[0]).toContain('x.com/TapeOutWorld');
  });

  it('names tapeout.net rather than tapeout.link for tape0ut.net', () => {
    const both: typeof fixture = {
      ...fixture,
      entries: [
        ...fixture.entries,
        {
          id: 'tapeout-link',
          type: 'domain',
          value: 'tapeout.link',
          name: 'TapeOut Registry',
          category: 'official',
          source_url: 'https://x.com/TapeOutWorld/status/2120202576293425288',
          added: '2026-12-08',
          verified: true,
        },
      ],
    };
    const typo = verify('https://tape0ut.net', both);
    expect(typo.lookalike).toBe(true);
    expect(typo.resembledEntry?.value).toBe('tapeout.net');

    const otherTld = verify('https://tapeout.co', both);
    expect(otherTld.lookalike).toBe(true);
    expect(otherTld.resembledEntry?.value).toBe('tapeout.net');
  });

  it('lookalike-protects the founder without flagging a one-character community neighbor', () => {
    const seated: typeof fixture = {
      ...fixture,
      entries: [
        ...fixture.entries,
        {
          id: 'seat-blonskr',
          type: 'x_handle',
          value: 'Blonskr',
          name: 'Blonskr',
          category: 'official',
          role: 'founder',
          source_url: 'https://towfikul.github.io/who-sits-where/',
          added: '2026-12-08',
          verified: true,
        },
        {
          id: 'seat-yeerya',
          type: 'x_handle',
          value: 'yeerya',
          name: 'yeerya',
          category: 'community',
          role: 'foundation',
          source_url: 'https://towfikul.github.io/who-sits-where/',
          added: '2026-12-08',
          verified: true,
        },
        {
          id: 'seat-kabuild2025',
          type: 'x_handle',
          value: 'kabuild2025',
          name: 'kabuild2025',
          category: 'community',
          role: 'affiliate-1',
          source_url: 'https://towfikul.github.io/who-sits-where/',
          added: '2026-12-08',
          verified: true,
        },
        {
          id: 'seat-kabuild131419',
          type: 'x_handle',
          value: 'kabuild131419',
          name: 'kabuild131419',
          category: 'community',
          role: 'affiliate-2',
          source_url: 'https://towfikul.github.io/who-sits-where/',
          added: '2026-12-08',
          verified: true,
        },
      ],
    };
    const founder = verify('@Blonskr', seated);
    expect(founder.verdict).toBe('official');
    expect(founder.lookalike).toBe(false);
    const spoof = verify('@BIonskr', seated);
    expect(spoof.verdict).toBe('unrelated');
    expect(spoof.lookalike).toBe(true);
    expect(spoof.resembledEntry?.value).toBe('Blonskr');
    expect(verify('@yeerya', seated).lookalike).toBe(false);
    expect(verify('@yeerya1', seated).lookalike).toBe(false);
    expect(verify('@kabuild2025', seated).verdict).toBe('community');
    expect(verify('@kabuild2026', seated).lookalike).toBe(false);
    const text = formatVerdict(verify('@kabuild2025', seated), { lang: 'en', channel: 'x' });
    expect(text).toContain('known TapeOut builder (Affiliate, batch 1)');
    expect(text).toContain('Not the TapeOut team');
  });

  it('flags lookalike handles', () => {
    const letter = verify('@TapeOutWorId', fixture);
    expect(letter.verdict).toBe('unrelated');
    expect(letter.lookalike).toBe(true);
    expect(letter.signals).toContain('handle_confusable');

    const suffix = verify('@TapeOutWorld_', fixture);
    expect(suffix.lookalike).toBe(true);
    expect(suffix.signals).toContain('handle_suffix');
    expect(suffix.resembledEntry?.value).toBe('TapeOutWorld');
  });

  it('flags a punycode homoglyph', () => {
    const ascii = domainToASCII('tape\u043eut.net');
    expect(ascii.startsWith('xn--')).toBe(true);
    const result = verify(`https://${ascii}`, fixture);
    expect(result.verdict).toBe('unrelated');
    expect(result.lookalike).toBe(true);
    expect(result.signals).toContain('punycode');
    expect(result.normalized.kind).toBe('domain');
    if (result.normalized.kind === 'domain') expect(result.normalized.hadPunycode).toBe(true);
  });

  it('flags an official domain embedded under another registrable domain', () => {
    const result = verify('https://tapeout.net.evil.com/airdrop', fixture);
    expect(result.verdict).toBe('unrelated');
    expect(result.lookalike).toBe(true);
    expect(result.signals).toContain('embedded_domain');
  });

  it('does not flag the generic chip-design term tape out', () => {
    const hyphen = verify('https://tape-out.com', fixture);
    expect(hyphen.verdict).toBe('unrelated');
    expect(hyphen.lookalike).toBe(false);

    const wiki = verify('https://en.wikipedia.org/wiki/Tape-out', fixture);
    expect(wiki.lookalike).toBe(false);
    expect(wiki.verdict).toBe('unrelated');

    const sentence = verify('What is a tape out in ASIC design?', fixture);
    expect(sentence.lookalike).toBe(false);
    expect(sentence.signals).toContain('unparseable');

    const takeout = verify('https://takeout.com', fixture);
    expect(takeout.lookalike).toBe(false);

    const tapout = verify('https://tapout.net', fixture);
    expect(tapout.lookalike).toBe(true);
    expect(tapout.resembledEntry?.value).toBe('tapeout.net');
  });

  it('flags a same-name TLD swap and a one-character transposition', () => {
    const swap = verify('https://tapeout.com', fixture);
    expect(swap.lookalike).toBe(true);
    expect(swap.signals).toContain('tld_swap');

    const swapped = verify('https://tapeotu.net', fixture);
    expect(swapped.lookalike).toBe(true);
    expect(swapped.signals).toContain('transposition');
  });

  it('flags a username decoy and a path-scoped community URL', () => {
    const decoy = verify('https://tapeout.net@evil.com', fixture);
    expect(decoy.lookalike).toBe(true);
    expect(decoy.signals).toContain('userinfo_decoy');
    expect(decoy.normalized.kind).toBe('domain');
    if (decoy.normalized.kind === 'domain') expect(decoy.normalized.host).toBe('evil.com');

    const dune = verify('https://dune.com/ekonomeest/tapeout-mining-intelligence', fixture);
    expect(dune.verdict).toBe('community');
    expect(verify('https://dune.com/queries', fixture).verdict).toBe('unrelated');
  });

  it('returns known scams and unverified contracts', () => {
    const scam = verify('https://evil-scam.example', fixture);
    expect(scam.verdict).toBe('scam');
    expect(scam.lookalike).toBe(false);

    const bem = verify('0x5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a', fixture);
    expect(bem.verdict).toBe('official');
    expect(bem.signals).toContain('unverified');
  });
});
