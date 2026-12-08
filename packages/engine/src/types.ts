export type Verdict = 'official' | 'community' | 'unrelated' | 'scam';

export type EntryType = 'domain' | 'x_handle' | 'contract' | 'tape';

export type Category = 'official' | 'community' | 'scam';

export interface RegistryEntry {
  id: string;
  type: EntryType;
  value: string;
  name: string;
  category: Category;
  source_url: string;
  added: string;
  notes?: string;
  verified: boolean;
  /** founder, foundation, affiliate-1, affiliate-2, or affiliate-1-2. */
  role?: string;
}

export interface RegistryBundle {
  version: 1;
  entries: RegistryEntry[];
}

export type ReasonSignal =
  | 'exact_match'
  | 'subdomain_match'
  | 'unverified'
  | 'not_in_registry'
  | 'unparseable'
  | 'confusable'
  | 'punycode'
  | 'embedded_domain'
  | 'tld_swap'
  | 'transposition'
  | 'edit_distance'
  | 'affix'
  | 'handle_confusable'
  | 'handle_suffix'
  | 'handle_edit'
  | 'userinfo_decoy';

export interface NormalizedDomain {
  kind: 'domain';
  raw: string;
  display: string;
  host: string;
  originalHost: string;
  asciiHost: string;
  registrable: string | null;
  sld: string | null;
  hostWithoutSuffix: string | null;
  publicSuffix: string | null;
  labels: string[];
  path: string;
  hadPunycode: boolean;
  userinfo: string;
}

export interface NormalizedHandle {
  kind: 'x_handle';
  raw: string;
  display: string;
  handle: string;
}

export interface NormalizedContract {
  kind: 'contract';
  raw: string;
  display: string;
  address: string;
}

export interface NormalizedTape {
  kind: 'tape';
  raw: string;
  display: string;
  key: string;
  parts: string[];
  path: string;
}

export interface NormalizedUnknown {
  kind: 'unknown';
  raw: string;
  display: string;
}

export type NormalizedInput =
  | NormalizedDomain
  | NormalizedHandle
  | NormalizedContract
  | NormalizedTape
  | NormalizedUnknown;

export interface TapeIndexNote {
  title: string;
  verdict: 'verified' | 'warning' | 'risk';
  note: string;
  evidenceUrl: string;
}

export interface VerifyResult {
  verdict: Verdict;
  lookalike: boolean;
  matchedEntry: RegistryEntry | null;
  resembledEntry: RegistryEntry | null;
  reasons: string[];
  signals: ReasonSignal[];
  sources: string[];
  normalized: NormalizedInput;
  tapeIndex?: TapeIndexNote | null;
}

export type Lang = 'en' | 'zh';

export type Channel = 'telegram' | 'x';
