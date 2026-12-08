import { describe, expect, it } from 'vitest';
import type { RegistryEntry } from '../packages/engine/src/types.ts';
import { parseTapeoutLinkHtml, renderProposal } from './import-tapeout-link.ts';

const html = `
<h2>官方入口 Official</h2>
<p><a href="https://tapeout.net/">TapeOut OFFICIAL</a></p>
<p><a href="https://x.com/Blonskr">Blonskr</a></p>
<p><a href="https://tapehub.ai/">TapeHub.ai HOT</a></p>
<h2>链上数据 On-chain Data</h2>
<p><a href="https://tapeout.work/">tapeout.work</a></p>
<h2>DeWeb</h2>
<p><a href="tape://1.888.tape">TAPQQ</a> tape://282.732.tape/tapeid</p>
`;

const current: RegistryEntry[] = [
  {
    id: 'tapeout-net',
    type: 'domain',
    value: 'tapeout.net',
    name: 'TapeOut',
    category: 'official',
    source_url: 'https://x.com/TapeOutWorld/status/2120202576293425288',
    added: '2026-12-08',
    verified: true,
  },
  {
    id: 'tapehub',
    type: 'domain',
    value: 'tapehub.ai',
    name: 'TapeHub',
    category: 'community',
    source_url: 'https://tapeout.link/',
    added: '2026-12-08',
    verified: false,
  },
];

describe('tapeout.link importer', () => {
  it('proposes official only from the Official section and does not rewrite conflicts', () => {
    const hits = parseTapeoutLinkHtml(html);
    expect(hits.find((hit) => hit.value === 'tapeout.net')?.category).toBe('official');
    expect(hits.find((hit) => hit.value === 'Blonskr')?.type).toBe('x_handle');
    expect(hits.find((hit) => hit.value === 'tapeout.work')?.category).toBe('community');
    expect(hits.find((hit) => hit.value === '1.888')?.type).toBe('tape');
    expect(hits.find((hit) => hit.value === '282.732/tapeid')?.category).toBe('community');

    const proposal = renderProposal(hits, current);
    expect(proposal).toContain('does not write YAML');
    expect(proposal).toContain('= keep official domain tapeout.net');
    expect(proposal).toContain('! review domain tapehub.ai');
    const officialPaste = proposal.split('# --- paste into registry/official.yaml')[1] ?? '';
    const officialOnly = officialPaste.split('# --- paste into registry/community.yaml')[0] ?? '';
    expect(officialOnly).not.toContain('tapehub.ai');
    expect(officialOnly).toContain('Blonskr');
    expect(proposal).toContain('value: "1.888"');
  });
});
