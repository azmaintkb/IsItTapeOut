import { parse } from 'tldts';
import { identityKey } from './normalize.js';

const URL_RE = /https?:\/\/[A-Za-z0-9._~:/?#\[\]@!$&'()*+,;=%-]*/gi;
const TAPE_RE = /tape:\/\/[A-Za-z0-9._~:/?#\[\]@!$&'()*+,;=%-]*/gi;
const HASH_RE = /#\d+@\d+\b/g;
const HANDLE_RE = /(^|[^\w@])@([A-Za-z0-9_]{1,30})(?![\w.])/g;
const CONTRACT_RE = /\b0[xX][a-fA-F0-9]{40}\b/g;
const GLUE = /[\u3400-\u9fff\u3000-\u303f\uff00-\uffef\p{Extended_Pictographic}]+/u;
const FILENAME = /^(readme|license|changelog|package|tsconfig|dockerfile|makefile)\.[a-z0-9]{1,5}$/i;

export interface ExtractOptions {
  excludeHandles?: string[];
  /** Bare words that exactly match these handles are checked, without requiring "@". */
  knownHandles?: string[];
  /** Drop the leading @mention block (X reply prefixes). */
  stripLeadingMentions?: boolean;
}

function cleanToken(token: string): string {
  return token.replace(/^[<('"<【（]+/, '').replace(/[>),.;!?】）]+$/g, '');
}

export function extractCandidates(text: string, opts?: ExtractOptions): string[] {
  const source = opts?.stripLeadingMentions ? text.replace(/^(?:\s*@[A-Za-z0-9_]{1,30}\b)+/, '').trim() : text;
  const excluded = new Set((opts?.excludeHandles ?? []).map((handle) => handle.replace(/^@/, '').toLowerCase()));
  const known = new Set((opts?.knownHandles ?? []).map((handle) => handle.replace(/^@/, '').toLowerCase()));
  const found: Array<{ index: number; value: string }> = [];
  const seen = new Set<string>();

  const add = (value: string, index: number) => {
    const trimmed = cleanToken(value.trim());
    if (!trimmed) return;
    const key = identityKey(trimmed);
    if (key.startsWith('handle:')) {
      const handle = key.slice('handle:'.length);
      if (excluded.has(handle)) return;
    }
    if (key.startsWith('unknown:')) return;
    if (seen.has(key)) return;
    seen.add(key);
    found.push({ index, value: trimmed });
  };

  const take = (re: RegExp, map: (match: RegExpMatchArray) => string | undefined) => {
    for (const match of source.matchAll(re)) {
      const value = map(match);
      if (value) add(value, match.index ?? 0);
    }
  };

  take(URL_RE, (match) => match[0]);
  take(TAPE_RE, (match) => match[0]);
  take(HASH_RE, (match) => match[0]);
  take(CONTRACT_RE, (match) => match[0]);
  take(HANDLE_RE, (match) => (match[2] ? `@${match[2]}` : undefined));

  let masked = source;
  for (const hit of [...found].sort((a, b) => b.index - a.index)) {
    masked = `${masked.slice(0, hit.index)}${' '.repeat(hit.value.length)}${masked.slice(hit.index + hit.value.length)}`;
  }

  const tokenRe = /[^\s<>"']+/g;
  for (const match of masked.matchAll(tokenRe)) {
    const pieces = match[0].split(GLUE).flatMap((piece) => piece.split(/[（）【】，。！？、：；]/));
    let cursor = match.index ?? 0;
    for (const piece of pieces) {
      const cleaned = cleanToken(piece);
      cursor += piece.length;
      if (!cleaned || cleaned.includes('://') || cleaned.startsWith('@')) continue;
      if (FILENAME.test(cleaned)) continue;
      if (known.has(cleaned.toLowerCase())) {
        add(`@${cleaned}`, match.index ?? 0);
        continue;
      }
      if (/^\d+\.\d+$/.test(cleaned)) continue;
      const host = (cleaned.includes('@') ? (cleaned.split('@').pop() ?? cleaned) : cleaned).replace(/\.$/, '').toLowerCase();
      if (!host.includes('.') || host.startsWith('.') || host.endsWith('.')) continue;
      if (/\.tape$/i.test(host)) {
        add(host, match.index ?? 0);
        continue;
      }
      const parsed = parse(host);
      if (!parsed.hostname || parsed.hostname !== host) continue;
      if (!parsed.isIcann && !parsed.isPrivate) continue;
      add(host, match.index ?? cursor);
    }
  }

  found.sort((a, b) => a.index - b.index || a.value.localeCompare(b.value));
  return found.map((hit) => hit.value);
}
