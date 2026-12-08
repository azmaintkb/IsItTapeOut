import { readFileSync } from 'node:fs';
import { parseTapeAddress } from '../packages/engine/src/tape.ts';
import type { EntryType, RegistryEntry } from '../packages/engine/src/types.ts';
import { loadRegistryFromDisk } from '../registry/src/load.ts';

const SOURCE = 'https://tapeout.link/';

export interface DirectoryHit {
  category: 'official' | 'community';
  section: string;
  type: EntryType;
  value: string;
  name: string;
}

function decode(text: string): string {
  return text
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function categoryForHeading(heading: string): 'official' | 'community' | null {
  // tapeout.link is a community directory. Its "Official" heading is not a TapeOutWorld source.
  if (/官方入口/i.test(heading) || /\bofficial\b/i.test(heading)) return 'community';
  if (
    /链上数据|on-chain data|第三方交易所|third-party|电路挖矿|circuit mining|链上应用|on-chain apps|交流社区|\bcommunity\b|链上通讯|on-chain comms|电路链游|circuit games|链上智能|on-chain intelligence|\bdeweb\b/i.test(
      heading,
    )
  ) {
    return 'community';
  }
  return null;
}

function cleanName(value: string, fallback: string): string {
  const name = value
    .replace(/\b(official|hot|new)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return (name || fallback).slice(0, 80);
}

function fromHref(href: string, label: string, category: DirectoryHit['category'], section: string): DirectoryHit | null {
  const trimmed = href.trim();
  if (!trimmed || trimmed.startsWith('#') || /^javascript:/i.test(trimmed)) return null;
  const tape = parseTapeAddress(trimmed);
  if (tape) {
    return { category, section, type: 'tape', value: tape.key, name: cleanName(label, tape.display) };
  }
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  const host = url.hostname.replace(/^www\./, '').toLowerCase();
  if (host === 'x.com' || host === 'twitter.com') {
    const handle = url.pathname.split('/').filter(Boolean)[0]?.replace(/^@/, '');
    if (!handle || !/^[A-Za-z0-9_]{1,15}$/.test(handle)) return null;
    if (['home', 'search', 'intent', 'share', 'i'].includes(handle.toLowerCase())) return null;
    return { category, section, type: 'x_handle', value: handle, name: cleanName(label, `@${handle}`) };
  }
  let path = url.pathname.toLowerCase();
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
  const value = path && path !== '/' ? `${host}${path}` : host;
  return { category, section, type: 'domain', value, name: cleanName(label, host) };
}

export function parseTapeoutLinkHtml(html: string): DirectoryHit[] {
  const cleaned = html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '');
  const chunks = cleaned.split(/<h[1-3][^>]*>/i).slice(1);
  const hits: DirectoryHit[] = [];
  const seen = new Set<string>();
  const add = (hit: DirectoryHit | null) => {
    if (!hit) return;
    const key = `${hit.type}:${hit.value.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    hits.push(hit);
  };

  for (const chunk of chunks) {
    const end = chunk.search(/<\/h[1-3]>/i);
    if (end < 0) continue;
    const heading = decode(chunk.slice(0, end));
    const category = categoryForHeading(heading);
    if (!category) continue;
    const body = chunk.slice(end);
    for (const match of body.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
      add(fromHref(match[1] ?? '', decode(match[2] ?? ''), category, heading));
    }
    for (const match of body.matchAll(/tape:\/\/[^\s<>"']+/gi)) {
      add(fromHref(match[0], match[0], category, heading));
    }
  }
  return hits;
}

function yamlQuote(value: string): string {
  return JSON.stringify(value);
}

function block(hit: DirectoryHit, id: string): string {
  return [
    `- id: ${id}`,
    `  type: ${hit.type}`,
    `  value: ${yamlQuote(hit.value)}`,
    `  name: ${yamlQuote(hit.name)}`,
    `  category: ${hit.category}`,
    `  source_url: ${yamlQuote(SOURCE)}`,
    `  added: ${yamlQuote(new Date().toISOString().slice(0, 10))}`,
    '  verified: false',
    `  notes: ${yamlQuote(`Proposed from the tapeout.link section "${hit.section}". Review before adding.`)}`,
  ].join('\n');
}

function slug(hit: DirectoryHit): string {
  const base = hit.value
    .toLowerCase()
    .replace(/^@/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
  return base || 'entry';
}

export function renderProposal(hits: DirectoryHit[], current: RegistryEntry[]): string {
  const lines = [
    '# Proposed registry changes from https://tapeout.link/',
    '# Nothing here is official. tapeout.link is a community directory, including its Official section.',
    '# Official status needs a TapeOutWorld or TapeOut team source. This command does not write YAML.',
    '',
  ];
  const byKey = new Map(current.map((entry) => [`${entry.type}:${entry.value.toLowerCase()}`, entry]));
  const additions = new Map<'official' | 'community', string[]>();
  additions.set('official', []);
  additions.set('community', []);

  for (const hit of hits) {
    const existing = byKey.get(`${hit.type}:${hit.value.toLowerCase()}`);
    if (!existing) {
      additions.get(hit.category)?.push(block(hit, slug(hit)));
      lines.push(`+ add ${hit.category} ${hit.type} ${hit.value} (${hit.name})`);
      continue;
    }
    if (existing.category === hit.category) {
      lines.push(`= keep ${existing.category} ${existing.type} ${existing.value}`);
      continue;
    }
    lines.push(
      `! review ${existing.type} ${existing.value}: registry says ${existing.category}, tapeout.link section "${hit.section}" would say ${hit.category}. Left unchanged.`,
    );
  }

  for (const category of ['official', 'community'] as const) {
    const blocks = additions.get(category) ?? [];
    if (blocks.length === 0) continue;
    lines.push('', `# --- paste into registry/${category === 'official' ? 'official' : 'community'}.yaml after review ---`, ...blocks);
  }
  if (hits.length === 0) {
    lines.push('No directory sections were found. Save the page in a browser and re-run with --html file.html.');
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
    const response = await fetch(SOURCE, { headers: { 'user-agent': 'TapeVerify/0.1 (registry importer)', accept: 'text/html' } });
    if (!response.ok) {
      console.error(`Fetch failed: HTTP ${response.status}.`);
      console.error('tapeout.link is often behind Cloudflare from a server. Save the page and re-run:');
      console.error('  pnpm import:tapeout-link -- --html page.html');
      process.exit(2);
    }
    html = await response.text();
  }
  const registryDir = new URL('../registry/', import.meta.url);
  const current = loadRegistryFromDisk(registryDir.pathname).entries;
  process.stdout.write(renderProposal(parseTapeoutLinkHtml(html), current));
}

const invoked = process.argv[1]?.includes('import-tapeout-link');
if (invoked) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
