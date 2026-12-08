import { readFileSync } from 'node:fs';

const CACHE_MS = 60_000;

export interface MuteList {
  names: Set<string>;
  ids: Set<string>;
}

interface Cache {
  file: string;
  readAt: number;
  names: Set<string>;
  ids: Set<string>;
}

let cache: Cache | null = null;

export function resetMuteCache(): void {
  cache = null;
}

function addToken(token: string, names: Set<string>, ids: Set<string>): void {
  const cleaned = token.replace(/^@/, '').trim();
  if (!cleaned) return;
  if (/^\d+$/.test(cleaned)) ids.add(cleaned);
  else names.add(cleaned.toLowerCase());
}

export function parseMuteText(text: string): MuteList {
  const names = new Set<string>();
  const ids = new Set<string>();
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const token = trimmed.split(/\s+/)[0] ?? '';
    addToken(token, names, ids);
  }
  return { names, ids };
}

export function parseNameList(value: string | undefined): string[] {
  if (!value?.trim()) return [];
  return value
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
}

function readFileList(file: string): MuteList {
  try {
    return parseMuteText(readFileSync(file, 'utf8'));
  } catch {
    return { names: new Set(), ids: new Set() };
  }
}

/** Env names plus DATA_DIR/x-muted.txt. The file is read at most once a minute. */
export function loadMuteList(file: string | undefined, envNames: string[], now = Date.now()): MuteList {
  const names = new Set<string>();
  const ids = new Set<string>();
  for (const token of envNames) addToken(token, names, ids);
  if (!file) return { names, ids };
  const fresh = cache && cache.file === file && now - cache.readAt < CACHE_MS;
  const fromFile = fresh ? { names: cache!.names, ids: cache!.ids } : readFileList(file);
  if (!fresh) cache = { file, readAt: now, names: fromFile.names, ids: fromFile.ids };
  for (const name of fromFile.names) names.add(name);
  for (const id of fromFile.ids) ids.add(id);
  return { names, ids };
}
