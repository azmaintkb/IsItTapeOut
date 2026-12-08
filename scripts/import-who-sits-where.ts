import { readFileSync } from 'node:fs';
import type { RegistryEntry } from '../packages/engine/src/types.ts';
import { loadRegistryFromDisk } from '../registry/src/load.ts';

export const SEATING_PAGE = 'https://towfikul.github.io/who-sits-where/';
export const FOUNDATION_POST = 'https://x.com/BruceBlue/status/2116111341144682620';

export type SeatRole = 'founder' | 'foundation' | 'affiliate-1' | 'affiliate-2' | 'affiliate-1-2';

export interface Seat {
  handle: string;
  category: 'official' | 'community';
  role: SeatRole;
  group?: string;
  batches: number[];
  unresolved: boolean;
  watch: boolean;
  badgedWithoutBatch: boolean;
}

function grab(html: string, pattern: RegExp): string {
  const match = html.match(pattern);
  if (!match?.[1]) throw new Error(`who-sits-where page has no ${pattern}`);
  return match[1];
}

function pairs(block: string): Array<[string, string]> {
  return [...block.matchAll(/\["([^"]+)","([^"]+)"\]/g)].map((match) => [match[1] ?? '', match[2] ?? '']);
}

export function parseWhoSitsWhere(html: string): Seat[] {
  const groups = pairs(grab(html, /const G=\[([\s\S]*?)\]\.map/));
  const watch = new Set(grab(html, /const WATCH="([^"]+)"/).split(/\s+/).filter(Boolean));
  const batchBlock = grab(html, /const B=\[([\s\S]*?)\]\.map/);
  const batches = [...batchBlock.matchAll(/\["Batch (\d+)","[^"]+","([^"]+)"\]/g)].map((match) => ({
    n: Number(match[1]),
    handles: (match[2] ?? '').split(/\s+/).filter(Boolean),
  }));
  const gone = new Set([...grab(html, /GONE=new Set\(\[([^\]]*)\]\)/).matchAll(/"([^"]+)"/g)].map((match) => match[1] ?? ''));
  const founder = grab(html, /get\("([^"]+)"\)\.builder=true/);
  const badged = new Set(grab(html, /const FB=new Set\("([^"]+)"/).split(/\s+/).filter(Boolean));

  const foundation = new Map<string, string>();
  for (const [group, list] of groups) {
    for (const handle of list.split(/\s+/).filter(Boolean)) {
      if (watch.has(handle)) continue;
      foundation.set(handle, group);
    }
  }
  const batchOf = new Map<string, number[]>();
  for (const batch of batches) {
    for (const handle of batch.handles) {
      const list = batchOf.get(handle) ?? [];
      if (!list.includes(batch.n)) list.push(batch.n);
      batchOf.set(handle, list);
    }
  }

  const seats: Seat[] = [
    {
      handle: founder,
      category: 'official',
      role: 'founder',
      batches: [],
      unresolved: gone.has(founder),
      watch: false,
      badgedWithoutBatch: badged.has(founder),
    },
  ];

  for (const [handle, group] of foundation) {
    seats.push({
      handle,
      category: 'community',
      role: 'foundation',
      group,
      batches: batchOf.get(handle) ?? [],
      unresolved: gone.has(handle),
      watch: false,
      badgedWithoutBatch: badged.has(handle) && !(batchOf.get(handle)?.length),
    });
  }
  for (const [handle, nums] of batchOf) {
    if (foundation.has(handle) || handle.toLowerCase() === founder.toLowerCase()) continue;
    const role: SeatRole = nums.length > 1 ? 'affiliate-1-2' : nums[0] === 2 ? 'affiliate-2' : 'affiliate-1';
    seats.push({
      handle,
      category: 'community',
      role,
      batches: nums,
      unresolved: gone.has(handle),
      watch: watch.has(handle),
      badgedWithoutBatch: false,
    });
  }
  return seats;
}

function seatId(handle: string): string {
  const slug = handle.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `seat-${slug || 'handle'}`;
}

function notesFor(seat: Seat): string {
  const bits: string[] = [];
  if (seat.role === 'founder') bits.push('Founder of the TapeOut protocol. Holds no Foundation seat.');
  if (seat.role === 'foundation') {
    bits.push(`Community Foundation member${seat.group ? `, ${seat.group}` : ''}. Does not control the protocol.`);
    bits.push(`Onboarding ${FOUNDATION_POST}.`);
  }
  if (seat.role.startsWith('affiliate')) {
    const label = seat.batches.length > 1 ? `batches ${seat.batches.join(' and ')}` : `batch ${seat.batches[0] ?? ''}`.trim();
    bits.push(`Affiliate builder (${label}).`);
  } else if (seat.batches.length > 0) {
    bits.push(`Also named in affiliate batch ${seat.batches.join(' and ')}.`);
  }
  if (seat.badgedWithoutBatch) bits.push('Carries the live affiliate badge without being named in a published batch.');
  if (seat.watch) bits.push('Under observation for a Foundation seat, not a member.');
  if (seat.unresolved) bits.push('The seating chart says this handle no longer resolves.');
  return bits.join(' ');
}

export function renderSeatingProposal(seats: Seat[], current: RegistryEntry[]): string {
  const lines = [
    '# Proposed handles from https://towfikul.github.io/who-sits-where/',
    '# Founder is official. Foundation members and affiliate builders are community.',
    '# Under-observation candidates who are not in a published batch are omitted.',
    '# This command does not write YAML.',
    '',
  ];
  const have = new Set(current.filter((entry) => entry.type === 'x_handle').map((entry) => entry.value.toLowerCase()));
  const blocks: Record<'official' | 'community', string[]> = { official: [], community: [] };
  for (const seat of seats) {
    if (have.has(seat.handle.toLowerCase())) {
      lines.push(`= keep ${seat.handle}`);
      continue;
    }
    lines.push(`+ ${seat.category} @${seat.handle} ${seat.role}${seat.unresolved ? ' (unresolved)' : ''}`);
    blocks[seat.category].push(
      [
        `- id: ${seatId(seat.handle)}`,
        '  type: x_handle',
        `  value: ${JSON.stringify(seat.handle)}`,
        `  name: ${JSON.stringify(seat.handle)}`,
        `  category: ${seat.category}`,
        `  role: ${seat.role}`,
        `  source_url: ${JSON.stringify(SEATING_PAGE)}`,
        `  added: ${JSON.stringify(new Date().toISOString().slice(0, 10))}`,
        `  verified: ${seat.unresolved ? 'false' : 'true'}`,
        `  notes: ${JSON.stringify(notesFor(seat))}`,
      ].join('\n'),
    );
  }
  if (blocks.official.length) {
    lines.push('', '# --- paste into registry/official.yaml after review ---', ...blocks.official);
  }
  if (blocks.community.length) {
    lines.push('', '# --- paste into registry/community.yaml after review ---', ...blocks.community);
  }
  return `${lines.join('\n')}\n`;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const htmlFlag = args.indexOf('--html');
  let html: string;
  if (htmlFlag >= 0) {
    const file = args[htmlFlag + 1];
    if (!file) throw new Error('--html needs a file path');
    html = readFileSync(file, 'utf8');
  } else {
    const response = await fetch(SEATING_PAGE, { headers: { 'user-agent': 'TapeVerify/0.1 (seating importer)', accept: 'text/html' } });
    if (!response.ok) {
      console.error(`Fetch failed: HTTP ${response.status}. Save the page and re-run with --html file.html`);
      process.exit(2);
    }
    html = await response.text();
  }
  const registryDir = new URL('../registry/', import.meta.url);
  const current = loadRegistryFromDisk(registryDir.pathname).entries;
  process.stdout.write(renderSeatingProposal(parseWhoSitsWhere(html), current));
}

if ((process.argv[1] ?? '').includes('import-who-sits-where.ts')) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
