import { registry, tapeIndexSeed } from '@tapeverify/registry';
import { describe, expect, it } from 'vitest';
import { skeletonHandle } from '../src/confusables.js';
import { extractCandidates } from '../src/extract.js';
import { formatVerdict, formatVerdicts, xWeight } from '../src/format.js';
import { attachTapeIndex, type TapeIndexSite } from '../src/tapeindex.js';
import { verify } from '../src/verify.js';
import { fixture } from './fixture.js';

describe('audit regressions', () => {
  it('cuts a host at the first character outside the hostname charset', () => {
    expect(verify('https://tapeout.net是官方吗', fixture).verdict).toBe('official');
    expect(verify('https://tapeout.net是官方吗', fixture).lookalike).toBe(false);
    const glued = extractCandidates('请问tapeout.net是官方的吗 （tapeout.net） tape0ut.net，对吗 链接：tape0ut.net tapeout.net🚀');
    expect(glued).toContain('tapeout.net');
    expect(glued).toContain('tape0ut.net');
    expect(glued.indexOf('tapeout.net')).toBeLessThan(glued.indexOf('tape0ut.net'));
  });

  it('keeps multi-item order and caps a long reply', () => {
    const found = extractCandidates('https://b.example https://a.example tape0ut.net');
    expect(found).toEqual(['https://b.example', 'https://a.example', 'tape0ut.net']);
    const many = Array.from({ length: 60 }, (_, i) => verify(`https://example${i}.com`, fixture));
    const text = formatVerdicts(many, { lang: 'en', channel: 'telegram' });
    expect(text.length).toBeLessThanOrEqual(4000);
    expect(text).toContain('+50 more');
    expect(text).toContain('example0[.]com');
    expect(text).not.toContain('example10');
  });

  it('flags folded affixes, a brand plus a TLD word, a missing letter, and a foreign label', () => {
    for (const host of ['tapeout-login.com', 'tapeoutairdrop.com', 'tapeout-official.net', 'claim-tapeout.com', 'tapeout-verify.com']) {
      expect(verify(`https://${host}`, fixture).lookalike, host).toBe(true);
    }
    for (const host of ['tapeout-net.com', 'tapeoutnet.com', 'tapeout-net.io', 'tapeout-link.com', 'tapeoutlink.com', 'tapekit-org.com']) {
      expect(verify(`https://${host}`, fixture).lookalike, host).toBe(true);
    }
    expect(verify('https://tapout.net', fixture).resembledEntry?.value).toBe('tapeout.net');
    expect(verify('https://tpeout.net', fixture).lookalike).toBe(true);
    expect(verify('https://takeout.com', fixture).lookalike).toBe(false);
    expect(verify('https://tapeout.evil.com', fixture).lookalike).toBe(true);
    expect(verify('https://app.tapeout.evil.xyz/connect', fixture).signals).toContain('embedded_domain');
    expect(verify('https://tapeout.net:pw@evil.com', fixture).signals).toContain('userinfo_decoy');
  });

  it('flags official-handle edits, swaps, and affixes, including a missing letter', () => {
    expect(verify('@tapoutworld', registry).lookalike).toBe(true);
    expect(verify('@tapoutworld', registry).resembledEntry?.value).toBe('TapeOutWorld');
    for (const handle of ['@TapeOutWorld_Official', '@TapeOutOfficial', '@TapeOutSupport', '@RealTapeOutWorld', '@TapeOutAirdrop', '@TapeOutWrold']) {
      expect(verify(handle, registry).lookalike, handle).toBe(true);
      expect(verify(handle, registry).resembledEntry?.value).toBe('TapeOutWorld');
    }
    for (const handle of ['@Blonsk', '@Blonsrk', '@lonskr', '@Blonskar', '@Blonskr_Official', '@RealBlonskr', '@Blonskr_Support']) {
      expect(verify(handle, registry).lookalike, handle).toBe(true);
      expect(verify(handle, registry).resembledEntry?.value).toBe('Blonskr');
    }
    expect(verify('@Blonskr', registry).lookalike).toBe(false);
    expect(verify('@yeerya1', registry).lookalike).toBe(false);
  });

  it('folds leet, diacritics, and rn into the comparison skeleton', () => {
    for (const host of ['tap3out.net', 'tápeout.net', 'tapéout.net', 'ṭapeout.net']) {
      expect(verify(`https://${host}`, fixture).lookalike, host).toBe(true);
    }
    expect(verify('@CryptoJirniX', registry).lookalike).toBe(true);
    expect(verify('@CryptoJirniX', registry).resembledEntry?.value).toBe('CryptoJimiX');
    const handles = registry.entries.filter((entry) => entry.type === 'x_handle');
    const bySkeleton = new Map<string, string>();
    for (const entry of handles) {
      const skeleton = skeletonHandle(entry.value);
      const prior = bySkeleton.get(skeleton);
      expect(prior, `${entry.value} collides with ${prior}`).toBeUndefined();
      bySkeleton.set(skeleton, entry.value);
    }
  });

  it('does not treat a bare decimal as a tape address and skips a filename', () => {
    expect(extractCandidates('I bought 1.5 BNB today and it costs 3.14 USD')).toEqual([]);
    expect(extractCandidates('see README.md and 0X5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a')).toEqual([
      '0X5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a',
    ]);
    expect(verify('0X5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a', fixture).verdict).toBe('official');
    expect(verify('TapeOutWorld', fixture).verdict).toBe('unrelated');
    const named = extractCandidates('is TapeOutWorld official', { knownHandles: ['TapeOutWorld'] });
    expect(named).toEqual(['@TapeOutWorld']);
  });

  it('flags a contract that copies the first 6 and last 4 hex digits', () => {
    const poison = verify('0x5ce033000000000000000000000000000000695a', fixture);
    expect(poison.lookalike).toBe(true);
    expect(poison.resembledEntry?.value.toLowerCase()).toBe('0x5ce033b2bfca3af30b3e8c8457deaf776a8b695a');
    expect(verify('0x5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a', fixture).lookalike).toBe(false);
  });

  it('ignores scriptable schemes, strips invisible characters, and reads full-width hosts', () => {
    for (const input of [
      'data:text/html,<a href=https://tapeout.net>',
      'javascript:https://tapeout.net',
      'vbscript:https://tapeout.net',
      'file:///tmp/tapeout.net',
    ]) {
      expect(verify(input, registry).signals, input).toContain('unparseable');
      expect(extractCandidates(input), input).toEqual([]);
    }
    expect(verify('ta\u200bpeout.net', registry).verdict).toBe('official');
    expect(verify('ta\u200cpeout.net', registry).verdict).toBe('official');
    expect(verify('ta\u200dpeout.net', registry).verdict).toBe('official');
    expect(verify('ta\ufeffpeout.net', registry).verdict).toBe('official');
    expect(verify('ta\u00adpeout.net', registry).verdict).toBe('official');
    const wide = extractCandidates('请问ｔａｐｅｏｕｔ.ｎｅｔ');
    expect(wide).toEqual(['tapeout.net']);
    expect(verify(wide[0] ?? '', registry).verdict).toBe('official');
    expect(verify('ｔａｐｅｏｕｔ.ｎｅｔ', registry).verdict).toBe('official');
  });

  it('names tapeout.net rather than tapeout.link for an affix lookalike', () => {
    const login = verify('https://tapeout-login.com', registry);
    expect(login.lookalike).toBe(true);
    expect(login.resembledEntry?.value).toBe('tapeout.net');
  });

  it('keeps a handle that follows the bot mention', () => {
    const opts = { excludeHandles: ['TapeVerify'], stripLeadingMentions: true };
    expect(extractCandidates('@TapeVerify @TapeOutWorld', opts)).toEqual(['@TapeOutWorld']);
    expect(extractCandidates('@TapeVerify @TapeOutWorId', opts)).toEqual(['@TapeOutWorId']);
    expect(extractCandidates('@alice @TapeVerify @TapeOutWorId', opts)).toEqual(['@TapeOutWorId']);
    expect(extractCandidates('@alice @TapeVerify is this legit? tape0ut.net', opts)).toEqual(['tape0ut.net']);
  });

  it('leaves third-party curator notes off official replies and defangs the untrusted host', () => {
    const sites = tapeIndexSeed.records as TapeIndexSite[];
    const official = formatVerdict(attachTapeIndex(verify('https://tapeout.link', registry), sites), {
      lang: 'en',
      channel: 'telegram',
    });
    expect(official).toContain('OFFICIAL');
    expect(official).not.toContain('navigation hub');
    expect(official).not.toContain('TapeIndex');
    const look = formatVerdict(verify('https://tape0ut.net', fixture), { lang: 'en', channel: 'telegram' });
    expect(look).toContain('tape0ut[.]net');
    expect(look).toContain('tapeout.net');
  });

  it('counts CJK as two characters toward the X limit and does not post a live @', () => {
    const wide = formatVerdicts(
      Array.from({ length: 8 }, () => verify('https://tape0ut.net', fixture)),
      { lang: 'zh', channel: 'x' },
    );
    expect(xWeight(wide)).toBeLessThanOrEqual(280);
    const handle = formatVerdict(verify('@tapoutworld', registry), { lang: 'en', channel: 'x' });
    expect(handle).not.toContain('@');
    expect(handle).toContain('＠');
  });
});
