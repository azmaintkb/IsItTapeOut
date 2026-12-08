import { foldConfusable, skeletonHandle, stripSeparators } from './confusables.js';
import { isAdjacentTransposition, levenshtein } from './edit.js';
import { parseDomainValue, type ParsedDomain } from './normalize.js';
import type { NormalizedDomain, NormalizedHandle, ReasonSignal, RegistryEntry } from './types.js';

const AFFIXES = [
  'login',
  'airdrop',
  'claim',
  'support',
  'wallet',
  'official',
  'giveaway',
  'bonus',
  'verify',
  'secure',
  'app',
  'help',
  'service',
  'bem',
  'token',
  'protocol',
  'dao',
  'finance',
  'my',
  'real',
];

const SIGNAL_SCORE: Record<ReasonSignal, number> = {
  userinfo_decoy: 100,
  embedded_domain: 90,
  punycode: 85,
  confusable: 80,
  handle_confusable: 80,
  tld_swap: 70,
  transposition: 65,
  handle_suffix: 60,
  edit_distance: 50,
  handle_edit: 50,
  affix: 40,
  exact_match: 0,
  subdomain_match: 0,
  unverified: 0,
  not_in_registry: 0,
  unparseable: 0,
};

export interface LookalikeHit {
  entry: RegistryEntry;
  signal: ReasonSignal;
  score: number;
}

interface OfficialDomain {
  entry: RegistryEntry;
  parsed: ParsedDomain;
}

/**
 * "tape-out" and "tape_out" are the ordinary chip-design term, not the brand.
 * The unhyphenated name tapeout is still checked as a typosquat.
 */
export function isGenericTapeOutLabel(sld: string | null | undefined): boolean {
  if (!sld) return false;
  return /^tape[-_\s]out$/i.test(sld);
}

function compactFold(value: string): string {
  return foldConfusable(value).replace(/[-_\s]/g, '');
}

function labelIndex(haystack: string[], needle: string[]): number {
  if (needle.length === 0 || haystack.length < needle.length) return -1;
  outer: for (let i = 0; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

function isLabelSuffix(haystack: string[], needle: string[]): boolean {
  return labelIndex(haystack, needle) === haystack.length - needle.length;
}

function pushHit(hits: LookalikeHit[], entry: RegistryEntry, signal: ReasonSignal): void {
  hits.push({ entry, signal, score: SIGNAL_SCORE[signal] });
}

function hasAffix(input: string, official: string): boolean {
  if (!input || !official || input === official) return false;
  return AFFIXES.some((affix) => {
    const folded = compactFold(affix);
    return input === official + folded || input === folded + official;
  });
}

/** One inserted or deleted character. Same-length substitutions (takeout/tapeout) are not included. */
function isMissingLetter(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) !== 1) return false;
  const [shorter, longer] = a.length < b.length ? [a, b] : [b, a];
  if (shorter.length < 6) return false;
  let i = 0;
  let skipped = false;
  for (let j = 0; j < longer.length && i < shorter.length; j++) {
    if (shorter[i] === longer[j]) i += 1;
    else if (!skipped) skipped = true;
    else return false;
  }
  return i === shorter.length;
}

function officialDomains(entries: RegistryEntry[]): OfficialDomain[] {
  const out: OfficialDomain[] = [];
  for (const entry of entries) {
    if (entry.category !== 'official' || entry.type !== 'domain') continue;
    const parsed = parseDomainValue(entry.value);
    if (parsed) out.push({ entry, parsed });
  }
  return out;
}

function domainHits(input: NormalizedDomain, domains: OfficialDomain[]): LookalikeHit[] {
  if (isGenericTapeOutLabel(input.sld)) return [];
  const hits: LookalikeHit[] = [];
  const foldedLabels = input.labels.map((label) => foldConfusable(label));

  if (input.userinfo) {
    const parts = decode(input.userinfo)
      .toLowerCase()
      .split(/[:@]/)
      .filter(Boolean);
    for (const bait of parts) {
      for (const off of domains) {
        const host = off.parsed.host;
        if (bait === host || bait.endsWith(`.${host}`) || bait.startsWith(`${host}.`)) {
          pushHit(hits, off.entry, 'userinfo_decoy');
        }
      }
    }
  }

  for (const off of domains) {
    const exactAt = labelIndex(input.labels, off.parsed.labels);
    if (exactAt >= 0 && !isLabelSuffix(input.labels, off.parsed.labels)) {
      pushHit(hits, off.entry, 'embedded_domain');
    } else {
      const foldedOfficial = off.parsed.labels.map((label) => foldConfusable(label));
      const foldedAt = labelIndex(foldedLabels, foldedOfficial);
      if (
        foldedAt >= 0 &&
        !isLabelSuffix(foldedLabels, foldedOfficial) &&
        foldedLabels.join('.') !== input.labels.join('.')
      ) {
        pushHit(hits, off.entry, input.hadPunycode ? 'punycode' : 'confusable');
      }
    }

    const left = input.hostWithoutSuffix;
    const right = off.parsed.hostWithoutSuffix;
    if (left && right) {
      const foldLeft = foldConfusable(left);
      const foldRight = foldConfusable(right);
      if (foldLeft === foldRight && left !== right) {
        pushHit(hits, off.entry, input.hadPunycode ? 'punycode' : 'confusable');
      } else if (foldLeft === foldRight && input.registrable !== off.parsed.registrable) {
        pushHit(hits, off.entry, 'tld_swap');
      } else if (isAdjacentTransposition(foldLeft, foldRight)) {
        pushHit(hits, off.entry, 'transposition');
      }
    }

    if (off.parsed.isApex && !off.parsed.pathPrefix && input.sld && off.parsed.sld) {
      const a = compactFold(input.sld);
      const b = compactFold(off.parsed.sld);
      const hostPlain = compactFold(off.parsed.host);
      if (a === b && input.sld.toLowerCase() === off.parsed.sld.toLowerCase() && input.registrable !== off.parsed.registrable) {
        pushHit(hits, off.entry, 'tld_swap');
      }
      if (isMissingLetter(a, b)) pushHit(hits, off.entry, 'edit_distance');
      if (hasAffix(a, b)) pushHit(hits, off.entry, 'affix');
      if (
        b.length >= 6 &&
        a !== b &&
        (a.includes(b) || (hostPlain.length >= 6 && a.includes(hostPlain)))
      ) {
        pushHit(hits, off.entry, 'affix');
      }
    }

    if (off.parsed.sld && input.registrable !== off.parsed.registrable) {
      const brand = compactFold(off.parsed.sld);
      if (brand.length >= 6) {
        for (const label of input.labels) {
          if (input.sld && label.toLowerCase() === input.sld.toLowerCase()) continue;
          const folded = compactFold(label);
          if (folded === brand || (folded.includes(brand) && folded.length > brand.length)) {
            pushHit(hits, off.entry, 'embedded_domain');
            break;
          }
        }
      }
    }
  }

  return hits;
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function handleHits(input: NormalizedHandle, entries: RegistryEntry[]): LookalikeHit[] {
  const hits: LookalikeHit[] = [];
  const rawLower = input.handle.toLowerCase();
  const stripped = stripSeparators(input.handle);
  const skeleton = skeletonHandle(input.handle);

  for (const entry of entries) {
    if (entry.type !== 'x_handle') continue;
    if (entry.category !== 'official' && entry.category !== 'community') continue;
    const listedLower = entry.value.toLowerCase();
    if (rawLower === listedLower) continue;
    const listedStripped = stripSeparators(entry.value);
    const listedSkeleton = skeletonHandle(entry.value);
    const strict = entry.category !== 'official';

    if (stripped === listedStripped && stripped.length > 0) {
      pushHit(hits, entry, 'handle_suffix');
      continue;
    }
    if (skeleton === listedSkeleton && skeleton.length > 0) {
      pushHit(hits, entry, 'handle_confusable');
      continue;
    }
    // Community handles only take homoglyphs and separator tricks. A one-character
    // edit or a short suffix would flag real builders whose names already sit close together.
    if (strict) continue;
    if (listedSkeleton.length >= 5 && levenshtein(skeleton, listedSkeleton) === 1) {
      pushHit(hits, entry, 'handle_edit');
      continue;
    }
    if (listedSkeleton.length >= 5 && isAdjacentTransposition(skeleton, listedSkeleton)) {
      pushHit(hits, entry, 'transposition');
      continue;
    }
    if (officialHandleAffix(skeleton, listedSkeleton)) pushHit(hits, entry, 'affix');
  }
  return hits;
}

function officialHandleAffix(skeleton: string, listed: string): boolean {
  for (const affix of AFFIXES) {
    const folded = compactFold(affix);
    if (!folded) continue;
    if (skeleton === listed + folded || skeleton === folded + listed) return true;
    if (listed.startsWith('tapeout') && (skeleton === `tapeout${folded}` || skeleton === `${folded}tapeout`)) return true;
  }
  return false;
}

function fullDomain(value: string): { host: string; tld: string | null } {
  const parsed = parseDomainValue(value);
  return {
    host: (parsed?.registrable ?? parsed?.host ?? value).toLowerCase(),
    tld: parsed?.publicSuffix ?? null,
  };
}

/** Prefer the same TLD, then the smaller edit distance on the full domain (name plus TLD). */
function compareDomainHits(input: NormalizedDomain, a: LookalikeHit, b: LookalikeHit): number {
  const left = (input.registrable ?? input.host).toLowerCase();
  const inputBrand = compactFold(input.sld ?? '');
  const rank = (hit: LookalikeHit) => {
    const domain = fullDomain(hit.entry.value);
    const parsed = parseDomainValue(hit.entry.value);
    const officialBrand = compactFold(parsed?.sld ?? '');
    const brandLen = officialBrand.length >= 4 && inputBrand.includes(officialBrand) ? officialBrand.length : 0;
    const sameTld = Boolean(input.publicSuffix && domain.tld && input.publicSuffix === domain.tld);
    // Affix leftovers such as "-login.com" sit closer to ".link" than to ".net".
    // Compare the matched brand plus the input's real TLD instead, which is the same
    // same-TLD-then-distance order used for a plain typosquat.
    const compared = brandLen > 0 && input.publicSuffix ? `${(parsed?.sld ?? officialBrand).toLowerCase()}.${input.publicSuffix}` : left;
    return { sameTld, brandLen, distance: levenshtein(compared, domain.host) };
  };
  const ar = rank(a);
  const br = rank(b);
  if (ar.sameTld !== br.sameTld) return ar.sameTld ? -1 : 1;
  if (ar.brandLen !== br.brandLen) return br.brandLen - ar.brandLen;
  if (ar.distance !== br.distance) return ar.distance - br.distance;
  if (b.score !== a.score) return b.score - a.score;
  return a.entry.id.localeCompare(b.entry.id);
}

export function detectLookalike(
  input: NormalizedDomain | NormalizedHandle,
  entries: RegistryEntry[],
): LookalikeHit | null {
  const hits = input.kind === 'domain' ? domainHits(input, officialDomains(entries)) : handleHits(input, entries);
  if (hits.length === 0) return null;
  if (input.kind === 'domain') {
    hits.sort((a, b) => compareDomainHits(input, a, b));
  } else {
    hits.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.entry.id.localeCompare(b.entry.id);
    });
  }
  return hits[0] ?? null;
}
