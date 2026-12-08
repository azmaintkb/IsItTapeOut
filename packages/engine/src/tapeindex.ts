import { identityKey, normalize } from './normalize.js';
import type { NormalizedInput, TapeIndexNote, VerifyResult } from './types.js';

export type TapeIndexVerdict = 'verified' | 'warning' | 'risk';

export interface TapeIndexSite {
  id: string;
  title: string;
  address: string;
  verdict: TapeIndexVerdict;
  note: string;
  evidenceUrl: string;
}

const VERDICTS = new Set<TapeIndexVerdict>(['verified', 'warning', 'risk']);

function asVerdict(value: unknown): TapeIndexVerdict | null {
  return typeof value === 'string' && VERDICTS.has(value as TapeIndexVerdict) ? (value as TapeIndexVerdict) : null;
}

function keysFor(address: string): string[] {
  if (normalize(address).kind === 'unknown') return [];
  return [identityKey(address)];
}

export function matchTapeIndex(input: string | NormalizedInput, sites: TapeIndexSite[]): TapeIndexNote | null {
  const normalized = typeof input === 'string' ? normalize(input) : input;
  if (normalized.kind === 'unknown') return null;
  const wanted = new Set<string>();
  if (normalized.kind === 'domain') wanted.add(`domain:${normalized.host}${normalized.path}`);
  if (normalized.kind === 'x_handle') wanted.add(`handle:${normalized.handle.toLowerCase()}`);
  if (normalized.kind === 'contract') wanted.add(`contract:${normalized.address}`);
  if (normalized.kind === 'tape') {
    wanted.add(`tape:${normalized.key}`);
    if (normalized.path) wanted.add(`tape:${normalized.parts.join('.')}`);
  }

  let best: { site: TapeIndexSite; rank: number } | null = null;
  for (const site of sites) {
    const verdict = asVerdict(site.verdict);
    if (!verdict || !site.address || !site.evidenceUrl) continue;
    for (const key of keysFor(site.address)) {
      if (!wanted.has(key)) continue;
      const rank = key.length;
      if (!best || rank > best.rank) best = { site, rank };
    }
  }
  if (!best) return null;
  return {
    title: best.site.title,
    verdict: best.site.verdict,
    note: best.site.note,
    evidenceUrl: best.site.evidenceUrl,
  };
}

export function attachTapeIndex(result: VerifyResult, sites: TapeIndexSite[]): VerifyResult {
  const tapeIndex = matchTapeIndex(result.normalized, sites);
  if (!tapeIndex) return result;
  return { ...result, tapeIndex };
}

export interface SnapshotRead {
  ok: boolean;
  reason: string;
  sites: TapeIndexSite[];
}

function siteFromRecord(value: unknown, evidenceUrl: string): TapeIndexSite | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  const address = typeof row.address === 'string' ? row.address : '';
  const verdict = asVerdict(row.verdict) ?? asVerdict(row.initialVerdict);
  const note = typeof row.note === 'string' ? row.note : typeof row.initialNote === 'string' ? row.initialNote : '';
  const title = typeof row.title === 'string' ? row.title : typeof row.name === 'string' ? row.name : address;
  const id = typeof row.id === 'string' ? row.id : title;
  const evidence = typeof row.evidenceUrl === 'string' ? row.evidenceUrl : evidenceUrl;
  if (!address || !verdict || !evidence) return null;
  return { id, title, address, verdict, note, evidenceUrl: evidence };
}

function walk(value: unknown, out: TapeIndexSite[], evidenceUrl: string, depth: number): void {
  if (depth > 6 || value == null) return;
  if (Array.isArray(value)) {
    for (const item of value) walk(item, out, evidenceUrl, depth + 1);
    return;
  }
  const site = siteFromRecord(value, evidenceUrl);
  if (site) out.push(site);
  if (typeof value === 'object') {
    for (const child of Object.values(value as Record<string, unknown>)) {
      if (child && typeof child === 'object') walk(child, out, evidenceUrl, depth + 1);
    }
  }
}

export function readTapeIndexSnapshot(value: unknown, evidenceUrl = 'https://mdmosfikur6630-spec.github.io/tapeindex/'): SnapshotRead {
  if (!value || typeof value !== 'object') {
    return {
      ok: false,
      reason: 'TapeIndex data was empty. The live site keeps attestations in the browser; save an export and pass that file.',
      sites: [],
    };
  }
  const body = value as Record<string, unknown>;
  const format = typeof body.format === 'string' ? body.format : typeof body.kind === 'string' ? body.kind : '';
  const direct = Array.isArray(body.records) ? body.records : Array.isArray(body.sites) ? body.sites : null;
  if (direct) {
    const sites = direct.map((row) => siteFromRecord(row, evidenceUrl)).filter((row): row is TapeIndexSite => row !== null);
    if (sites.length > 0) return { ok: true, reason: `Read ${sites.length} TapeIndex records.`, sites };
  }
  if (format.startsWith('tapedb-snapshot')) {
    const sites: TapeIndexSite[] = [];
    walk(body, sites, evidenceUrl, 0);
    if (sites.length > 0) return { ok: true, reason: `Read ${sites.length} records from a TapeDB snapshot.`, sites };
    return {
      ok: false,
      reason: 'This looks like a tapedb-snapshot export, but no site address plus curator verdict was found. The TapeIndex page exports that file from the browser; there is no public snapshot URL.',
      sites: [],
    };
  }
  return {
    ok: false,
    reason: 'Unrecognized TapeIndex snapshot. Expected { records: [...] } or a tapedb-snapshot/v1 export. Live curator signatures are not published as a static file.',
    sites: [],
  };
}
