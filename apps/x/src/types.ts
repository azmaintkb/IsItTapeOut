export interface Mention {
  id: string;
  authorId: string;
  authorUsername?: string;
  /** ISO time from the author user object. Present only when that object was returned. */
  authorCreatedAt?: string;
  authorFollowers?: number;
  /** True when includes.users contained this author, so the read is billable. */
  authorExpanded?: boolean;
  text: string;
  referencedText?: string;
  /** Reply parent or quoted post. Set when the summon falls back to that post. */
  referencedPostId?: string;
  conversationId?: string;
}

export interface XClient {
  listMentions(sinceId?: string): Promise<Mention[]>;
  reply(tweetId: string, text: string): Promise<void>;
}

export interface XState {
  sinceId?: string;
  repliedIds: string[];
  /** UTC day YYYY-MM-DD the spend figure belongs to. */
  spendDate?: string;
  spentUsd?: number;
  /** Replies already sent today, keyed by author id. Reset with the daily spend. */
  authorCounts?: Record<string, number>;
  /** Targets answered in the last 24 hours. */
  answeredTargets?: Array<{ key: string; at: number }>;
}

export function emptyXState(): XState {
  return { repliedIds: [] };
}
