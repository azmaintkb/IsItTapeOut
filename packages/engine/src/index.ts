export type {
  Category,
  Channel,
  EntryType,
  Lang,
  NormalizedInput,
  ReasonSignal,
  RegistryBundle,
  RegistryEntry,
  TapeIndexNote,
  Verdict,
  VerifyResult,
} from './types.js';
export { extractCandidates } from './extract.js';
export { breakLinkText, defangHosts, detectLang, formatHelp, formatNoTarget, formatOfficialList, formatVerdict, formatVerdicts, limitForX, limitWeighted, resolveLang, textHasLink, xWeight, X_LIMIT } from './format.js';
export { identityKey, normalize, parseDomainValue } from './normalize.js';
export { parseTapeAddress } from './tape.js';
export { attachTapeIndex, matchTapeIndex, readTapeIndexSnapshot, type TapeIndexSite, type TapeIndexVerdict } from './tapeindex.js';
export { isAlerting, verify } from './verify.js';
