export interface Mention {
  id: string;
  authorId: string;
  text: string;
  referencedText?: string;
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
}

export function emptyXState(): XState {
  return { repliedIds: [] };
}
