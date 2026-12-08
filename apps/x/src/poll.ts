import {
  attachTapeIndex,
  breakLinkText,
  detectLang,
  extractCandidates,
  formatVerdicts,
  identityKey,
  verify,
  type RegistryBundle,
  type TapeIndexSite,
} from '@tapeverify/engine';
import { DEFAULT_DAILY_CAP_USD, readCostUsd, replyCostUsd, rollSpend, isSummoned } from './cost.js';
import { RateLimitError } from './errors.js';
import { loadMuteList } from './mute.js';
import type { Mention, XClient, XState } from './types.js';

export interface PollOptions {
  client: XClient;
  state: XState;
  registry: RegistryBundle;
  tapeIndex?: TapeIndexSite[];
  botUserId: string;
  botUsername?: string;
  dryRun: boolean;
  /** When false (the default), replies cite sources in plain text and must not contain a URL. */
  includeLinks?: boolean;
  /** Stop posting once today's estimated spend reaches this many US dollars. */
  dailySpendCapUsd?: number;
  /** Skip only when the author is younger than this AND has fewer followers. Default 7. */
  minAccountAgeDays?: number;
  /** Default 1, so an account with zero followers is empty. */
  minFollowers?: number;
  /** Usernames that bypass the new/empty check. Default lloyd_survives. */
  allowUsernames?: string[];
  /** Extra muted usernames or numeric ids from the environment. */
  mutedUsernames?: string[];
  /** DATA_DIR/x-muted.txt. Re-read at most every 60 seconds. */
  muteFile?: string;
  log?: (line: string) => void;
  persist?: (state: XState) => void;
  now?: () => Date;
}

export interface PollSummary {
  replied: number;
  skipped: number;
  paused: boolean;
  spentUsd: number;
}

function idLess(a: string, b: string): boolean {
  try {
    return BigInt(a) < BigInt(b);
  } catch {
    return a < b;
  }
}

const AUTHOR_REPLY_CAP = 5;
const TARGET_MEMORY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_MIN_ACCOUNT_AGE_DAYS = 7;
const DEFAULT_MIN_FOLLOWERS = 1;
const DEFAULT_ALLOW = ['lloyd_survives'];

function pruneTargets(state: XState, now: Date): void {
  const cutoff = now.getTime() - TARGET_MEMORY_MS;
  state.answeredTargets = (state.answeredTargets ?? []).filter((row) => row.at >= cutoff);
}

function candidateSet(candidates: string[]): string {
  return [...new Set(candidates.map((item) => identityKey(item)))].sort().join(',');
}

function targetOf(mention: Mention, ownCandidates: string[], candidates: string[]): { key: string; label: string } {
  if (ownCandidates.length === 0 && mention.referencedPostId) {
    return { key: `post:${mention.referencedPostId}`, label: mention.referencedPostId };
  }
  const set = candidateSet(candidates);
  const conversation = mention.conversationId || mention.id;
  return { key: `conv:${conversation}:${set}`, label: `${conversation} ${set}` };
}

function usernameOf(mention: Mention): string {
  return mention.authorUsername?.replace(/^@/, '').trim().toLowerCase() ?? '';
}

function isAllowlisted(mention: Mention, allow: Set<string>): boolean {
  const name = usernameOf(mention);
  return Boolean(name && allow.has(name));
}

function isNewAndEmpty(mention: Mention, now: Date, minDays: number, minFollowers: number): boolean {
  if (!mention.authorCreatedAt || mention.authorFollowers == null) return false;
  const created = Date.parse(mention.authorCreatedAt);
  if (!Number.isFinite(created)) return false;
  const young = now.getTime() - created < minDays * 24 * 60 * 60 * 1000;
  return young && mention.authorFollowers < minFollowers;
}

function remember(state: XState, id: string, replied: boolean): void {
  if (replied && !state.repliedIds.includes(id)) state.repliedIds.push(id);
  if (state.repliedIds.length > 2000) state.repliedIds.splice(0, state.repliedIds.length - 2000);
  state.sinceId = id;
}

export async function pollOnce(opts: PollOptions): Promise<PollSummary> {
  const log = opts.log ?? (() => undefined);
  const now = opts.now ?? (() => new Date());
  const cap = opts.dailySpendCapUsd ?? DEFAULT_DAILY_CAP_USD;
  const includeLinks = opts.includeLinks === true;
  rollSpend(opts.state, now());
  const spent = () => opts.state.spentUsd ?? 0;
  if (spent() >= cap) {
    log(`X daily cap reached ($${spent().toFixed(3)} of $${cap.toFixed(2)}). Not reading or posting until the next UTC day.`);
    return { replied: 0, skipped: 0, paused: true, spentUsd: spent() };
  }

  const mentions = await opts.client.listMentions(opts.state.sinceId);
  if (mentions.length > 0) {
    const authors = new Set(mentions.filter((mention) => mention.authorExpanded && mention.authorId).map((mention) => mention.authorId));
    opts.state.spentUsd = spent() + readCostUsd(mentions.length, authors.size);
    opts.persist?.(opts.state);
  }
  pruneTargets(opts.state, now());
  const allow = new Set((opts.allowUsernames ?? DEFAULT_ALLOW).map((name) => name.replace(/^@/, '').trim().toLowerCase()).filter(Boolean));
  const minAge = opts.minAccountAgeDays ?? DEFAULT_MIN_ACCOUNT_AGE_DAYS;
  const minFollowers = opts.minFollowers ?? DEFAULT_MIN_FOLLOWERS;
  const muted = loadMuteList(opts.muteFile, opts.mutedUsernames ?? [], now().getTime());
  const sorted = [...mentions].sort((a, b) => (idLess(a.id, b.id) ? -1 : idLess(b.id, a.id) ? 1 : 0));
  let replied = 0;
  let skipped = 0;
  let paused = false;

  const finish = (mention: Mention, didReply: boolean) => {
    remember(opts.state, mention.id, didReply);
    opts.persist?.(opts.state);
    if (didReply) replied += 1;
    else skipped += 1;
  };

  for (const mention of sorted) {
    if (opts.state.sinceId && !idLess(opts.state.sinceId, mention.id)) {
      skipped += 1;
      continue;
    }
    if (mention.authorId === opts.botUserId || opts.state.repliedIds.includes(mention.id)) {
      finish(mention, false);
      continue;
    }
    if (!isSummoned(mention.text, opts.botUsername)) {
      log(`skip ${mention.id}: the author did not @mention the bot`);
      finish(mention, false);
      continue;
    }

    const knownHandles = opts.registry.entries.filter((entry) => entry.type === 'x_handle').map((entry) => entry.value);
    const extractOpts = {
      excludeHandles: opts.botUsername ? [opts.botUsername] : [],
      knownHandles,
    };
    const fromMention = extractCandidates(mention.text, { ...extractOpts, stripLeadingMentions: true });
    const candidates =
      fromMention.length > 0
        ? fromMention
        : extractCandidates(mention.referencedText ?? '', extractOpts);
    const lang = detectLang(fromMention.length > 0 ? mention.text : `${mention.text}\n${mention.referencedText ?? ''}`);
    if (candidates.length === 0) {
      log(`skip ${mention.id}: no url or handle`);
      finish(mention, false);
      continue;
    }
    const authorName = usernameOf(mention);
    if ((mention.authorId && muted.ids.has(mention.authorId)) || (authorName && muted.names.has(authorName))) {
      log(`skip ${mention.id}: muted`);
      finish(mention, false);
      continue;
    }
    if (!isAllowlisted(mention, allow) && isNewAndEmpty(mention, now(), minAge, minFollowers)) {
      log(`skip ${mention.id}: new/empty account`);
      finish(mention, false);
      continue;
    }
    const target = targetOf(mention, fromMention, candidates);
    if ((opts.state.answeredTargets ?? []).some((row) => row.key === target.key)) {
      log(`skip ${mention.id}: already answered ${target.label}`);
      finish(mention, false);
      continue;
    }
    const sentByAuthor = opts.state.authorCounts?.[mention.authorId] ?? 0;
    if (sentByAuthor >= AUTHOR_REPLY_CAP) {
      log(`skip ${mention.id}: author ${mention.authorId} already has ${sentByAuthor} replies today`);
      finish(mention, false);
      continue;
    }
    const results = candidates.map((input) => attachTapeIndex(verify(input, opts.registry), opts.tapeIndex ?? []));
    let reply = formatVerdicts(results, { lang, channel: 'x', includeLinks });
    if (!includeLinks) reply = breakLinkText(reply);
    const cost = replyCostUsd(reply);

    if (!opts.dryRun && spent() + cost > cap) {
      log(`X daily cap reached ($${spent().toFixed(3)} of $${cap.toFixed(2)}). Not posting to ${mention.id}.`);
      paused = true;
      break;
    }
    try {
      if (opts.dryRun) {
        log(`dry-run reply to ${mention.id}: ${reply.replaceAll('\n', ' | ')} (est $${cost.toFixed(3)})`);
      } else {
        await opts.client.reply(mention.id, reply);
        opts.state.spentUsd = spent() + cost;
        opts.persist?.(opts.state);
        log(`replied to ${mention.id} (est $${cost.toFixed(3)}, day $${spent().toFixed(3)})`);
      }
      if (!opts.state.authorCounts) opts.state.authorCounts = {};
      opts.state.authorCounts[mention.authorId] = sentByAuthor + 1;
      if (!opts.state.answeredTargets) opts.state.answeredTargets = [];
      opts.state.answeredTargets.push({ key: target.key, at: now().getTime() });
      finish(mention, true);
    } catch (error) {
      if (error instanceof RateLimitError) throw error;
      const message = error instanceof Error ? error.message : String(error);
      log(`skip ${mention.id}: ${message}`);
      finish(mention, false);
    }
  }

  return { replied, skipped, paused, spentUsd: spent() };
}
