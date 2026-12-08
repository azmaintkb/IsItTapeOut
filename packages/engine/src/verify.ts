import { detectLookalike } from './lookalike.js';
import { normalize, parseDomainValue } from './normalize.js';
import { parseTapeAddress } from './tape.js';
import type {
  NormalizedInput,
  ReasonSignal,
  RegistryBundle,
  RegistryEntry,
  VerifyResult,
  Verdict,
} from './types.js';

interface Match {
  entry: RegistryEntry;
  via: 'exact' | 'subdomain';
  rank: number;
}

function emptyResult(
  normalized: NormalizedInput,
  signals: ReasonSignal[],
  reasons: string[],
): VerifyResult {
  return {
    verdict: 'unrelated',
    lookalike: false,
    matchedEntry: null,
    resembledEntry: null,
    reasons,
    signals,
    sources: [],
    normalized,
  };
}

function verdictFor(category: RegistryEntry['category']): Verdict {
  if (category === 'scam') return 'scam';
  if (category === 'official') return 'official';
  return 'community';
}

function matchDomain(host: string, path: string, entry: RegistryEntry): Match | null {
  if (entry.type !== 'domain') return null;
  const parsed = parseDomainValue(entry.value);
  if (!parsed) return null;
  const hostMatches = host === parsed.host || host.endsWith(`.${parsed.host}`);
  if (!hostMatches) return null;
  if (parsed.pathPrefix && path !== parsed.pathPrefix && !path.startsWith(`${parsed.pathPrefix}/`)) {
    return null;
  }
  return {
    entry,
    via: host === parsed.host ? 'exact' : 'subdomain',
    rank: parsed.host.length * 1000 + (parsed.pathPrefix?.length ?? 0),
  };
}

function findMatch(normalized: NormalizedInput, entries: RegistryEntry[]): Match | null {
  let best: Match | null = null;
  const consider = (match: Match | null) => {
    if (!match) return;
    if (!best || match.rank > best.rank) best = match;
  };

  if (normalized.kind === 'domain') {
    for (const entry of entries) consider(matchDomain(normalized.host, normalized.path, entry));
    return best;
  }

  if (normalized.kind === 'x_handle') {
    const handle = normalized.handle.toLowerCase();
    for (const entry of entries) {
      if (entry.type === 'x_handle' && entry.value.toLowerCase() === handle) {
        consider({ entry, via: 'exact', rank: entry.value.length });
      }
    }
    return best;
  }

  if (normalized.kind === 'contract') {
    for (const entry of entries) {
      if (entry.type === 'contract' && entry.value.toLowerCase() === normalized.address) {
        consider({ entry, via: 'exact', rank: entry.value.length });
      }
    }
    return best;
  }

  if (normalized.kind === 'tape') {
    for (const entry of entries) {
      if (entry.type !== 'tape') continue;
      const key = parseTapeAddress(entry.value)?.key ?? entry.value;
      if (key === normalized.key) consider({ entry, via: 'exact', rank: key.length });
    }
  }
  return best;
}

function reasonFor(signal: ReasonSignal, normalized: NormalizedInput, entry: RegistryEntry | null): string {
  const target = normalized.display;
  const name = entry ? `${entry.name} (${entry.value})` : 'an official entry';
  switch (signal) {
    case 'exact_match':
      return `Exact registry match for ${target}.`;
    case 'subdomain_match':
      return `${target} is on a registered domain (${entry?.value ?? ''}).`;
    case 'unverified':
      return 'This registry row is marked unverified.';
    case 'not_in_registry':
      return 'Not in the TapeOut registry.';
    case 'unparseable':
      return 'No domain, X handle, tape address, or contract was found in the input.';
    case 'confusable':
      return `Lookalike of ${name}: confusable character or digit swap.`;
    case 'punycode':
      return `Lookalike of ${name}: punycode/IDN hostname.`;
    case 'embedded_domain':
      return `Lookalike of ${name}: official name is embedded in a different domain.`;
    case 'tld_swap':
      return `Lookalike of ${name}: same name on a different top-level domain.`;
    case 'transposition':
      return `Lookalike of ${name}: adjacent characters are swapped.`;
    case 'edit_distance':
      return `Lookalike of ${name}: one-character typo of the brand name.`;
    case 'affix':
      return `Lookalike of ${name}: official name plus extra words.`;
    case 'handle_confusable':
      return `Lookalike of @${entry?.value ?? ''}: confusable characters.`;
    case 'handle_suffix':
      return `Lookalike of @${entry?.value ?? ''}: extra characters added to the official handle.`;
    case 'handle_edit':
      return `Lookalike of @${entry?.value ?? ''}: one-character typo.`;
    case 'userinfo_decoy':
      return `Lookalike of ${name}: the URL puts an official name in the username and uses a different host.`;
    default:
      return signal;
  }
}

export function verify(input: string, registry: RegistryBundle): VerifyResult {
  const normalized = normalize(input);
  if (normalized.kind === 'unknown') {
    return emptyResult(normalized, ['unparseable'], [reasonFor('unparseable', normalized, null)]);
  }

  const match = findMatch(normalized, registry.entries);
  if (match) {
    const signals: ReasonSignal[] = [match.via === 'exact' ? 'exact_match' : 'subdomain_match'];
    if (!match.entry.verified) signals.push('unverified');
    return {
      verdict: verdictFor(match.entry.category),
      lookalike: false,
      matchedEntry: match.entry,
      resembledEntry: null,
      reasons: signals.map((signal) => reasonFor(signal, normalized, match.entry)),
      signals,
      sources: [match.entry.source_url],
      normalized,
    };
  }

  if (normalized.kind === 'contract') {
    const hex = normalized.address.slice(2);
    for (const entry of registry.entries) {
      if (entry.type !== 'contract' || entry.category !== 'official') continue;
      const other = entry.value.toLowerCase().replace(/^0x/, '');
      if (other.length !== 40 || other === hex) continue;
      if (hex.slice(0, 6) === other.slice(0, 6) && hex.slice(-4) === other.slice(-4)) {
        return {
          verdict: 'unrelated',
          lookalike: true,
          matchedEntry: null,
          resembledEntry: entry,
          reasons: [`Lookalike of ${entry.name}: same first 6 and last 4 hex digits, different middle.`],
          signals: ['confusable'],
          sources: [entry.source_url],
          normalized,
        };
      }
    }
  }

  if (normalized.kind === 'domain' || normalized.kind === 'x_handle') {
    const look = detectLookalike(normalized, registry.entries);
    if (look) {
      const signal = look.signal;
      return {
        verdict: 'unrelated',
        lookalike: true,
        matchedEntry: null,
        resembledEntry: look.entry,
        reasons: [reasonFor(signal, normalized, look.entry)],
        signals: [signal],
        sources: [look.entry.source_url],
        normalized,
      };
    }
  }

  return emptyResult(normalized, ['not_in_registry'], [reasonFor('not_in_registry', normalized, null)]);
}

export function isAlerting(result: VerifyResult): boolean {
  return result.verdict === 'scam' || (result.verdict === 'unrelated' && result.lookalike) || result.tapeIndex?.verdict === 'risk';
}
