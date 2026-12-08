import { domainToASCII, domainToUnicode } from 'node:url';
import { parse } from 'tldts';
import { parseTapeAddress, tapeFromTapekitHost } from './tape.js';
import type { NormalizedInput } from './types.js';

const X_HOSTS = new Set(['x.com', 'twitter.com', 'mobile.x.com', 'mobile.twitter.com']);

const RESERVED_X = new Set([
  'home',
  'explore',
  'search',
  'settings',
  'i',
  'intent',
  'share',
  'messages',
  'notifications',
  'compose',
  'tos',
  'privacy',
  'login',
  'signup',
  'hashtag',
  'oauth',
  'account',
  'jobs',
]);

export interface ParsedDomain {
  host: string;
  pathPrefix?: string;
  registrable: string | null;
  sld: string | null;
  hostWithoutSuffix: string | null;
  publicSuffix: string | null;
  labels: string[];
  isApex: boolean;
}

export function stripWww(host: string): string {
  const labels = host.split('.');
  if (labels[0] === 'www' && labels.length > 2) return labels.slice(1).join('.');
  return host;
}

export function unicodeHostname(hostname: string): string {
  const decoded = domainToUnicode(hostname).replace(/\.$/, '').toLowerCase();
  return decoded;
}

function suffixParts(host: string): {
  registrable: string | null;
  sld: string | null;
  hostWithoutSuffix: string | null;
  publicSuffix: string | null;
} {
  const parsed = parse(host);
  const registrable = parsed.domain ?? null;
  const sld = parsed.domainWithoutSuffix ?? null;
  const publicSuffix = parsed.publicSuffix ?? null;
  let hostWithoutSuffix: string | null = sld;
  if (publicSuffix && host.endsWith(`.${publicSuffix}`)) {
    hostWithoutSuffix = host.slice(0, host.length - publicSuffix.length - 1);
  } else if (publicSuffix && host === publicSuffix) {
    hostWithoutSuffix = null;
  }
  return { registrable, sld, hostWithoutSuffix, publicSuffix };
}

export function parseDomainValue(value: string): ParsedDomain | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
  if (!/^https?:\/\//i.test(withScheme)) return null;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  if (!url.hostname || !url.hostname.includes('.')) return null;
  const host = stripWww(unicodeHostname(url.hostname));
  let path = url.pathname.toLowerCase();
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
  const parts = suffixParts(host);
  const parsed: ParsedDomain = {
    host,
    ...parts,
    labels: host.split('.'),
    isApex: parts.registrable !== null && host === parts.registrable,
  };
  if (path && path !== '/') parsed.pathPrefix = path;
  return parsed;
}

function unknown(raw: string): NormalizedInput {
  return { kind: 'unknown', raw, display: raw };
}

const HOST_RE = /[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,62}[\p{L}\p{N}])?(?:\.[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,62}[\p{L}\p{N}])?)+/u;

function clipTarget(raw: string): string {
  const trimmed = raw.trim();
  const url = trimmed.match(/https?:\/\/[A-Za-z0-9._~:/?#\[\]@!$&'()*+,;=%-]*/i)?.[0];
  if (url?.includes('.')) return url;
  if (/[^\x00-\x7f]/.test(trimmed) || url) {
    const host = trimmed.match(HOST_RE)?.[0];
    if (host) return host;
  }
  return trimmed;
}

function toUrl(raw: string): URL | null {
  const cut = clipTarget(raw);
  const trimmed = cut.replace(/^[<('"]+/, '').replace(/[>),.;!?]+$/, '');
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
  if (!/^https?:\/\//i.test(withScheme)) return null;
  try {
    const url = new URL(withScheme);
    if (!url.hostname || !url.hostname.includes('.')) return null;
    return url;
  } catch {
    return null;
  }
}

function xHandleFromUrl(url: URL): string | null {
  const host = stripWww(unicodeHostname(url.hostname));
  if (!X_HOSTS.has(host)) return null;
  const segment = url.pathname.split('/').filter(Boolean)[0];
  if (!segment) return null;
  const handle = segment.startsWith('@') ? segment.slice(1) : segment;
  if (!/^[A-Za-z0-9_]{1,15}$/.test(handle)) return null;
  if (RESERVED_X.has(handle.toLowerCase())) return null;
  return handle;
}

const INVISIBLE = /[\u200B-\u200D\uFEFF\u2060\u00AD]/g;

export function normalize(input: string): NormalizedInput {
  const original = input.trim();
  const raw = original.replace(INVISIBLE, '');
  if (!raw) return unknown(original);
  if (/^(?:data|javascript|vbscript|file):/i.test(raw)) return unknown(original);

  if (/^0x[a-fA-F0-9]{40}$/i.test(raw)) {
    const address = raw.toLowerCase();
    return { kind: 'contract', raw, display: address, address };
  }

  const at = raw.match(/^@([A-Za-z0-9_]{1,30})$/);
  if (at?.[1]) {
    return { kind: 'x_handle', raw, display: `@${at[1]}`, handle: at[1] };
  }

  if (/^(?:web\+)?tape:\/\//i.test(raw) || /^#\d+@\d+$/.test(raw) || /^\d+\.\d+/.test(raw)) {
    const tape = parseTapeAddress(raw);
    if (tape) {
      return { kind: 'tape', raw, display: tape.display, key: tape.key, parts: tape.parts, path: tape.path };
    }
  }

  const url = toUrl(raw);
  if (!url) return unknown(raw);

  const handle = xHandleFromUrl(url);
  if (handle) {
    return { kind: 'x_handle', raw, display: `@${handle}`, handle };
  }

  const originalHost = unicodeHostname(url.hostname);
  const gateway = tapeFromTapekitHost(originalHost, url.pathname);
  if (gateway) {
    return { kind: 'tape', raw, display: gateway.display, key: gateway.key, parts: gateway.parts, path: gateway.path };
  }

  const host = stripWww(originalHost);
  const asciiHost = domainToASCII(originalHost).toLowerCase();
  const hadPunycode = asciiHost.split('.').some((label) => label.startsWith('xn--'));
  let path = url.pathname || '/';
  try {
    path = decodeURIComponent(path);
  } catch {
    path = url.pathname || '/';
  }
  path = path.toLowerCase();
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
  if (path === '') path = '/';
  const parts = suffixParts(host);
  const userinfo = [url.username, url.password].filter(Boolean).join(':');
  const display = path === '/' ? originalHost : `${originalHost}${path}`;
  return {
    kind: 'domain',
    raw,
    display,
    host,
    originalHost,
    asciiHost,
    ...parts,
    labels: host.split('.'),
    path,
    hadPunycode,
    userinfo,
  };
}

export function identityKey(input: string): string {
  const normalized = normalize(input);
  switch (normalized.kind) {
    case 'domain':
      return `domain:${normalized.host}${normalized.path}`;
    case 'x_handle':
      return `handle:${normalized.handle.toLowerCase()}`;
    case 'contract':
      return `contract:${normalized.address}`;
    case 'tape':
      return `tape:${normalized.key}`;
    default:
      return `unknown:${normalized.raw.toLowerCase()}`;
  }
}
