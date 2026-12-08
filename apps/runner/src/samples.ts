import { domainToASCII } from 'node:url';
import {
  attachTapeIndex,
  formatVerdict,
  verify,
  type Lang,
  type RegistryBundle,
  type TapeIndexSite,
  type Verdict,
  type VerifyResult,
} from '@tapeverify/engine';

export interface Sample {
  input: string;
  lang: Lang;
  note: string;
  verdict: Verdict;
  lookalike: boolean;
}

const punyHost = domainToASCII('tape\u043eut.net');

export const samples: Sample[] = [
  {
    input: 'https://tapeout.net',
    lang: 'en',
    note: 'Official site',
    verdict: 'official',
    lookalike: false,
  },
  {
    input: 'https://docs.tapeout.net/guide',
    lang: 'en',
    note: 'Subdomain of an official domain',
    verdict: 'official',
    lookalike: false,
  },
  {
    input: '@TapeOutWorld',
    lang: 'en',
    note: 'Official X account',
    verdict: 'official',
    lookalike: false,
  },
  {
    input: 'https://tapeout.work',
    lang: 'en',
    note: 'Community dashboard',
    verdict: 'community',
    lookalike: false,
  },
  {
    input: 'https://usezhen.xyz',
    lang: 'en',
    note: 'Zhen copy checker',
    verdict: 'community',
    lookalike: false,
  },
  {
    input: 'https://app.tapepool.io',
    lang: 'en',
    note: 'TapePool dApp, community, not the core team',
    verdict: 'community',
    lookalike: false,
  },
  {
    input: '@TapeOutCF',
    lang: 'en',
    note: 'Community foundation, not the core team',
    verdict: 'community',
    lookalike: false,
  },
  {
    input: '0x5ce033B2bFCa3Af30b3e8C8457DeaF776A8b695a',
    lang: 'en',
    note: 'BEM contract, listed official but unverified',
    verdict: 'official',
    lookalike: false,
  },
  {
    input: 'https://example.com',
    lang: 'en',
    note: 'Unrelated site',
    verdict: 'unrelated',
    lookalike: false,
  },
  {
    input: 'https://tape0ut.net',
    lang: 'en',
    note: 'Digit typosquat of tapeout.net',
    verdict: 'unrelated',
    lookalike: true,
  },
  {
    input: '@TapeOutWorId',
    lang: 'en',
    note: 'Handle lookalike, I instead of l',
    verdict: 'unrelated',
    lookalike: true,
  },
  {
    input: '@TapeOutWorld_',
    lang: 'en',
    note: 'Official handle plus a trailing underscore',
    verdict: 'unrelated',
    lookalike: true,
  },
  {
    input: `https://${punyHost}`,
    lang: 'en',
    note: 'Punycode/IDN homoglyph of tapeout.net',
    verdict: 'unrelated',
    lookalike: true,
  },
  {
    input: 'https://tapeout.net.evil.com/claim',
    lang: 'en',
    note: 'Official domain embedded in another registrable domain',
    verdict: 'unrelated',
    lookalike: true,
  },
  {
    input: 'https://en.wikipedia.org/wiki/Tape-out',
    lang: 'en',
    note: 'Chip-design article. The words tape out are not a brand hit',
    verdict: 'unrelated',
    lookalike: false,
  },
  {
    input: 'https://tape-out.com',
    lang: 'en',
    note: 'Hyphenated chip-design term, not a typosquat',
    verdict: 'unrelated',
    lookalike: false,
  },
  {
    input: 'https://takeout.com',
    lang: 'en',
    note: 'Ordinary word one edit from tapeout, not flagged',
    verdict: 'unrelated',
    lookalike: false,
  },
  {
    input: 'https://dune.com/ekonomeest/tapeout-mining-intelligence',
    lang: 'en',
    note: 'One community Dune dashboard',
    verdict: 'community',
    lookalike: false,
  },
  {
    input: 'https://dune.com',
    lang: 'en',
    note: 'Shared host. Only the listed path is community',
    verdict: 'unrelated',
    lookalike: false,
  },
  {
    input: 'tape://1.888.tape',
    lang: 'en',
    note: 'DeWeb address listed on tapeout.link',
    verdict: 'community',
    lookalike: false,
  },
  {
    input: 'https://1-2-382.tapekit.org/',
    lang: 'en',
    note: 'Numeric TapeKit gateway. Not the tapekit.org community row, even if TapeIndex has a note',
    verdict: 'unrelated',
    lookalike: false,
  },
  {
    input: 'tape://282.732.tape',
    lang: 'en',
    note: 'DeWeb container that is not a registry row',
    verdict: 'unrelated',
    lookalike: false,
  },
  {
    input: 'https://tape0ut.net',
    lang: 'zh',
    note: 'Same typosquat, simplified Chinese reply',
    verdict: 'unrelated',
    lookalike: true,
  },
];

export interface SampleReport {
  sample: Sample;
  result: VerifyResult;
  telegram: string;
  x: string;
}

export function evaluateSamples(registry: RegistryBundle, tapeIndex: TapeIndexSite[] = []): SampleReport[] {
  return samples.map((sample) => {
    const result = attachTapeIndex(verify(sample.input, registry), tapeIndex);
    return {
      sample,
      result,
      telegram: formatVerdict(result, { lang: sample.lang, channel: 'telegram' }),
      x: formatVerdict(result, { lang: sample.lang, channel: 'x' }),
    };
  });
}

export function renderReport(registry: RegistryBundle, tapeIndex: TapeIndexSite[] = []): string {
  const blocks = evaluateSamples(registry, tapeIndex).map((row, index) => {
    const source = row.result.sources[0] ?? '(none)';
    return [
      `[${index + 1}] ${row.sample.note}`,
      `input: ${row.sample.input}`,
      `verdict: ${row.result.verdict}  lookalike: ${row.result.lookalike ? 'yes' : 'no'}  signals: ${row.result.signals.join(', ')}`,
      `source: ${source}`,
      '',
      'Telegram:',
      row.telegram,
      '',
      `X (${[...row.x].length} chars):`,
      row.x,
    ].join('\n');
  });
  return ['TapeVerify sample verdicts', '', ...blocks].join('\n\n');
}
