import { readFileSync } from 'node:fs';
import path from 'node:path';
import { domainToUnicode } from 'node:url';
import { parse } from 'yaml';
import { parseTapeAddress } from '@tapeverify/engine';
import { fileSchema, type RawEntry } from './schema.js';
import type { Category, RegistryBundle, RegistryEntry } from './types.js';

const FILES: Array<{ file: string; category: Category }> = [
  { file: 'official.yaml', category: 'official' },
  { file: 'community.yaml', category: 'community' },
  { file: 'known-scams.yaml', category: 'scam' },
];

export class RegistryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RegistryError';
  }
}

function normalizeValue(entry: RawEntry): string {
  if (entry.type === 'x_handle') {
    const handle = entry.value.trim().replace(/^@/, '');
    if (!/^[A-Za-z0-9_]{1,15}$/.test(handle)) {
      throw new RegistryError(`${entry.id}: X handle must be 1-15 letters, numbers, or underscores, without @`);
    }
    return handle;
  }
  if (entry.type === 'contract') {
    if (!/^0x[a-fA-F0-9]{40}$/.test(entry.value.trim())) {
      throw new RegistryError(`${entry.id}: contract must be 0x plus 40 hex characters`);
    }
    return entry.value.trim();
  }
  if (entry.type === 'tape') {
    const tape = parseTapeAddress(entry.value);
    if (!tape) throw new RegistryError(`${entry.id}: tape value must look like tape://282.732.tape`);
    return tape.key;
  }
  const trimmed = entry.value.trim();
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw new RegistryError(`${entry.id}: domain value is not a host or https URL`);
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new RegistryError(`${entry.id}: domain value cannot include userinfo, query, or hash`);
  }
  const host = domainToUnicode(url.hostname).replace(/\.$/, '').toLowerCase();
  const labels = host.split('.');
  if (labels[0] === 'www' && labels.length > 2) {
    throw new RegistryError(`${entry.id}: store the domain without a leading www`);
  }
  if (!host.includes('.')) throw new RegistryError(`${entry.id}: domain must contain a dot`);
  let pathname = url.pathname.toLowerCase();
  if (pathname.length > 1 && pathname.endsWith('/')) pathname = pathname.slice(0, -1);
  if (pathname && pathname !== '/') return `${host}${pathname}`;
  return host;
}

function toEntry(raw: RawEntry, file: string, expected: Category): RegistryEntry {
  if (raw.category !== expected) {
    throw new RegistryError(`${file}: ${raw.id}: category must be ${expected}`);
  }
  const entry: RegistryEntry = {
    id: raw.id,
    type: raw.type,
    value: normalizeValue(raw),
    name: raw.name.trim(),
    category: raw.category,
    source_url: raw.source_url,
    added: raw.added,
    verified: raw.verified ?? true,
  };
  if (raw.notes) entry.notes = raw.notes.trim();
  if (raw.role) entry.role = raw.role;
  return entry;
}

export function loadRegistryFromDisk(dir: string): RegistryBundle {
  const entries: RegistryEntry[] = [];
  const seenIds = new Set<string>();
  const seenValues = new Set<string>();

  for (const spec of FILES) {
    const full = path.join(dir, spec.file);
    let doc: unknown;
    try {
      doc = parse(readFileSync(full, 'utf8'));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new RegistryError(`${spec.file}: ${message}`);
    }
    const parsed = fileSchema.safeParse(doc);
    if (!parsed.success) {
      throw new RegistryError(`${spec.file}:\n${parsed.error.toString()}`);
    }
    for (const raw of parsed.data.entries) {
      const entry = toEntry(raw, spec.file, spec.category);
      if (seenIds.has(entry.id)) throw new RegistryError(`duplicate id ${entry.id}`);
      const valueKey = `${entry.type}:${entry.value.toLowerCase()}`;
      if (seenValues.has(valueKey)) throw new RegistryError(`duplicate ${entry.type} value ${entry.value}`);
      seenIds.add(entry.id);
      seenValues.add(valueKey);
      entries.push(entry);
    }
  }

  entries.sort((a, b) => a.id.localeCompare(b.id));
  return { version: 1, entries };
}
