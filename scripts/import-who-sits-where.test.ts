import { describe, expect, it } from 'vitest';
import { FOUNDATION_POST, parseWhoSitsWhere, renderSeatingProposal, SEATING_PAGE } from './import-who-sits-where.ts';

const html = `
const G=[
["Governance Council","BruceBlue martin23_sen"],
["Development","boostbob"]
].map(([t,h])=>[t,h.split(" ")]);
const WATCH="taiyang555 HanLiDV decentstreet".split(" ");
const B=[
["Batch 1","14 Oct 2026","BruceBlue taiyang555 boostbob otherone"],
["Batch 2","30 Oct 2026","secondname BruceBlue"]
].map(([t,d,h])=>[t,d,h.split(" ")]);
const GONE=new Set(["boostbob"]);
const FB=new Set("yeerya Blonskr".split(" "));
get("Blonskr").builder=true;
`;

describe('who-sits-where importer', () => {
  it('keeps the founder official, seats community, and drops observation-only names', () => {
    const seats = parseWhoSitsWhere(html);
    const byHandle = new Map(seats.map((seat) => [seat.handle, seat]));
    expect(byHandle.get('Blonskr')).toMatchObject({ category: 'official', role: 'founder' });
    expect(byHandle.get('BruceBlue')).toMatchObject({ category: 'community', role: 'foundation', batches: [1, 2] });
    expect(byHandle.get('martin23_sen')?.role).toBe('foundation');
    expect(byHandle.get('boostbob')).toMatchObject({ role: 'foundation', unresolved: true });
    expect(byHandle.get('taiyang555')).toMatchObject({ role: 'affiliate-1', watch: true });
    expect(byHandle.get('secondname')?.role).toBe('affiliate-2');
    expect(byHandle.has('decentstreet')).toBe(false);
    expect(byHandle.has('HanLiDV')).toBe(false);

    const proposal = renderSeatingProposal(seats, []);
    expect(proposal).toContain('does not write YAML');
    expect(proposal).toContain(SEATING_PAGE);
    expect(proposal).toContain(FOUNDATION_POST);
    expect(proposal).toContain('role: founder');
    expect(proposal).toContain('role: affiliate-1');
    expect(proposal).not.toContain('decentstreet');
  });
});