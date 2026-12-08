import { ApiResponseError, TwitterApi, type TweetV2, type TweetV2PaginableTimelineParams } from 'twitter-api-v2';
import { expandTweetText } from './expand.js';
import { RateLimitError } from './errors.js';
import type { Mention, XClient } from './types.js';

export interface XCredentials {
  apiKey: string;
  apiSecret: string;
  accessToken: string;
  accessSecret: string;
  bearerToken?: string;
  botUserId?: string;
}

export function hasXCredentials(env: NodeJS.ProcessEnv): boolean {
  return Boolean(env.X_API_KEY && env.X_API_SECRET && env.X_ACCESS_TOKEN && env.X_ACCESS_SECRET);
}

export function credentialsFromEnv(env: NodeJS.ProcessEnv): XCredentials {
  const creds: XCredentials = {
    apiKey: env.X_API_KEY ?? '',
    apiSecret: env.X_API_SECRET ?? '',
    accessToken: env.X_ACCESS_TOKEN ?? '',
    accessSecret: env.X_ACCESS_SECRET ?? '',
  };
  if (env.X_BEARER_TOKEN) creds.bearerToken = env.X_BEARER_TOKEN;
  if (env.X_BOT_USER_ID) creds.botUserId = env.X_BOT_USER_ID;
  return creds;
}

function raise(error: unknown): never {
  if (error instanceof ApiResponseError && (error.code === 429 || error.rateLimitError)) {
    const reset = error.rateLimit?.reset;
    throw new RateLimitError(reset ? reset * 1000 : Date.now() + 60_000);
  }
  throw error;
}

function toMention(tweet: TweetV2, included: Map<string, TweetV2>): Mention {
  const ref = tweet.referenced_tweets?.find((item) => item.type === 'replied_to');
  const parent = ref ? included.get(ref.id) : undefined;
  const mention: Mention = {
    id: tweet.id,
    authorId: tweet.author_id ?? '',
    text: expandTweetText(tweet.text ?? '', tweet.entities?.urls),
  };
  if (parent?.text) mention.referencedText = expandTweetText(parent.text, parent.entities?.urls);
  return mention;
}

async function fetchMentions(api: TwitterApi, userId: string, sinceId?: string): Promise<Mention[]> {
  const params: TweetV2PaginableTimelineParams = {
    max_results: 10,
    'tweet.fields': ['author_id', 'entities', 'referenced_tweets'],
    expansions: ['referenced_tweets.id'],
  };
  if (sinceId) params.since_id = sinceId;
  const page = await api.v2.userMentionTimeline(userId, params);
  const included = new Map((page.includes?.tweets ?? []).map((tweet) => [tweet.id, tweet]));
  return (page.tweets ?? []).map((tweet) => toMention(tweet, included));
}

export async function createXClient(
  creds: XCredentials,
): Promise<{ client: XClient; botUserId: string; username?: string }> {
  const user = new TwitterApi({
    appKey: creds.apiKey,
    appSecret: creds.apiSecret,
    accessToken: creds.accessToken,
    accessSecret: creds.accessSecret,
  });
  const reader = creds.bearerToken ? new TwitterApi(creds.bearerToken) : user;
  const me = await user.v2.me();
  const botUserId = creds.botUserId || me.data.id;
  const username = me.data.username;

  const client: XClient = {
    async listMentions(sinceId?: string) {
      try {
        return await fetchMentions(reader, botUserId, sinceId);
      } catch (error) {
        if (reader !== user && error instanceof ApiResponseError && (error.code === 401 || error.code === 403)) {
          try {
            return await fetchMentions(user, botUserId, sinceId);
          } catch (fallback) {
            raise(fallback);
          }
        }
        raise(error);
      }
    },
    async reply(tweetId: string, text: string) {
      try {
        await user.v2.reply(text, tweetId);
      } catch (error) {
        raise(error);
      }
    },
  };

  return username ? { client, botUserId, username } : { client, botUserId };
}
