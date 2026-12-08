import { parse } from 'tldts';
import { identityKey } from './normalize.js';
import { parseTapeAddress } from './tape.js';

const URL_RE = /https?:\/\/[^\s<>"']+/gi;
const TAPE_RE = /\btape:\/\/[^\s<>"']+/gi;
const HASH_RE = /(^|\s)(#\d+@\d+)\b/g;
const HANDLE_RE = /(^|[^\w@])@([A-Za-z0-9_]{1,15})(?![\w.])/g;
const CONTRACT_RE = /\b0x[a-fA-F0-9]{40}\b/g;

function cleanToken(token: string): string {
  return token.replace(/^[<('"]+/, '').replace(/[>),.;!?]+$/g, '');
}

export function extractCandidates(text: string, opts?: { excludeHandles?: string[] }): string[] {
  const excluded = new Set((opts?.excludeHandles ?? []).map((h) => h.replace(/^@/, '').toLowerCase()));
  const found: string[] = [];
  const seen = new Set<string>();

  const add = (value: string) => {
    const trimmed = value.trim();
    if (!trimmed) return;
    const key = identityKey(trimmed);
    if (key.startsWith('handle:')) {
      const handle = key.slice('handle:'.length);
      if (excluded.has(handle)) return;
    }
    if (seen.has(key)) return;
    seen.add(key);
    found.push(trimmed);
  };

  const urls = text.match(URL_RE) ?? [];
  let masked = text;
  for (const url of urls) {
    const cleaned = cleanToken(url);
    add(cleaned);
    masked = masked.split(url).join(' ');
  }

  for (const match of text.matchAll(TAPE_RE)) {
    if (match[0]) add(cleanToken(match[0]));
  }
  for (const match of text.matchAll(HASH_RE)) {
    if (match[2]) add(match[2]);
  }
  for (const match of text.matchAll(CONTRACT_RE)) {
    if (match[0]) add(match[0]);
  }

  for (const match of text.matchAll(HANDLE_RE)) {
    const handle = match[2];
    if (handle) add(`@${handle}`);
  }

  const tokens = masked.match(/[^\s<>"']+/g) ?? [];
  for (const token of tokens) {
    const cleaned = cleanToken(token);
    if (!cleaned || cleaned.includes('://') || cleaned.startsWith('@')) continue;
    const host = (cleaned.includes('@') ? (cleaned.split('@').pop() ?? cleaned) : cleaned).replace(/\.$/, '').toLowerCase();
    if (!host.includes('.')) continue;
    if (parseTapeAddress(host)) {
      add(host);
      continue;
    }
    const parsed = parse(host);
    if (!parsed.hostname || parsed.hostname !== host) continue;
    if (!parsed.isIcann && !parsed.isPrivate) continue;
    add(host);
  }

  return found;
}
