import path from 'node:path';
import { ApiResponseError, TwitterApi, type TweetV2, type TweetV2PaginableTimelineParams } from 'twitter-api-v2';
import { expandTweetText } from './expand.js';
import { RateLimitError } from './errors.js';
import {
  createOAuth2Session,
  oauth2FilePath,
  selectXAuth,
  X_API_ORIGIN,
  type OAuth2Config,
  type OAuth2Options,
  type OAuth2Session,
} from './oauth2.js';
import type { Mention, XClient } from './types.js';

export interface XCredentials {
  mode: 'oauth2' | 'oauth1';
  apiKey: string;
  apiSecret: string;
  accessToken: string;
  accessSecret: string;
  bearerToken?: string;
  botUserId?: string;
  botUsername?: string;
  clientId?: string;
  clientSecret?: string;
  oauth2AccessToken?: string;
  oauth2RefreshToken?: string;
  dataDir: string;
}

export interface XClientOptions extends OAuth2Options {
  /** Skip POST /2/tweets. Token refresh still runs. */
  dryRun?: boolean;
}

export function hasXCredentials(env: NodeJS.ProcessEnv): boolean {
  return selectXAuth(env) !== 'none';
}

export function usesOAuth2(env: NodeJS.ProcessEnv): boolean {
  return selectXAuth(env) === 'oauth2';
}

export function credentialsFromEnv(env: NodeJS.ProcessEnv, dataDir = env.DATA_DIR?.trim() || './data'): XCredentials {
  const mode = selectXAuth(env) === 'oauth1' ? 'oauth1' : 'oauth2';
  const creds: XCredentials = {
    mode: selectXAuth(env) === 'none' ? 'oauth1' : mode,
    apiKey: env.X_API_KEY ?? '',
    apiSecret: env.X_API_SECRET ?? '',
    accessToken: env.X_ACCESS_TOKEN ?? '',
    accessSecret: env.X_ACCESS_SECRET ?? '',
    dataDir: path.resolve(dataDir),
  };
  if (env.X_BEARER_TOKEN?.trim()) creds.bearerToken = env.X_BEARER_TOKEN.trim();
  if (env.X_BOT_USER_ID?.trim()) creds.botUserId = env.X_BOT_USER_ID.trim();
  if (env.X_BOT_USERNAME?.trim()) creds.botUsername = env.X_BOT_USERNAME.trim().replace(/^@/, '');
  if (env.X_CLIENT_ID?.trim()) creds.clientId = env.X_CLIENT_ID.trim();
  if (env.X_CLIENT_SECRET?.trim()) creds.clientSecret = env.X_CLIENT_SECRET.trim();
  if (env.X_OAUTH2_ACCESS_TOKEN?.trim()) creds.oauth2AccessToken = env.X_OAUTH2_ACCESS_TOKEN.trim();
  if (env.X_OAUTH2_REFRESH_TOKEN?.trim()) creds.oauth2RefreshToken = env.X_OAUTH2_REFRESH_TOKEN.trim();
  return creds;
}

function oauth2Config(creds: XCredentials): OAuth2Config {
  return {
    clientId: creds.clientId ?? '',
    clientSecret: creds.clientSecret,
    accessToken: creds.oauth2AccessToken ?? '',
    refreshToken: creds.oauth2RefreshToken ?? '',
    file: oauth2FilePath(creds.dataDir),
  };
}

/** Refresh the stored user token when it is due. Does not read mentions or post. */
export async function ensureOAuth2Fresh(creds: XCredentials, opts?: OAuth2Options): Promise<void> {
  if (creds.mode !== 'oauth2') return;
  await createOAuth2Session(oauth2Config(creds), opts).ensureFresh();
}

function raise(error: unknown): never {
  if (error instanceof ApiResponseError && (error.code === 429 || error.rateLimitError)) {
    const reset = error.rateLimit?.reset;
    throw new RateLimitError(reset ? reset * 1000 : Date.now() + 60_000);
  }
  throw error;
}

interface ApiTweet {
  id: string;
  text?: string;
  author_id?: string;
  conversation_id?: string;
  entities?: TweetV2['entities'];
  referenced_tweets?: Array<{ type: string; id: string }>;
}

interface ApiUser {
  id: string;
  username?: string;
  created_at?: string;
  public_metrics?: { followers_count?: number };
}

function parentRef(tweet: ApiTweet): { type: string; id: string } | undefined {
  return (
    tweet.referenced_tweets?.find((item) => item.type === 'replied_to') ??
    tweet.referenced_tweets?.find((item) => item.type === 'quoted')
  );
}

function toMention(tweet: ApiTweet, tweets: Map<string, ApiTweet>, users: Map<string, ApiUser>): Mention {
  const ref = parentRef(tweet);
  const parent = ref ? tweets.get(ref.id) : undefined;
  const user = tweet.author_id ? users.get(tweet.author_id) : undefined;
  const mention: Mention = {
    id: tweet.id,
    authorId: tweet.author_id ?? '',
    text: expandTweetText(tweet.text ?? '', tweet.entities?.urls),
  };
  if (tweet.conversation_id) mention.conversationId = tweet.conversation_id;
  if (ref) mention.referencedPostId = ref.id;
  if (parent?.text) mention.referencedText = expandTweetText(parent.text, parent.entities?.urls);
  if (user) {
    mention.authorExpanded = true;
    if (user.username) mention.authorUsername = user.username;
    if (user.created_at) mention.authorCreatedAt = user.created_at;
    if (typeof user.public_metrics?.followers_count === 'number') mention.authorFollowers = user.public_metrics.followers_count;
  }
  return mention;
}

async function fetchMentionsOAuth1(api: TwitterApi, userId: string, sinceId?: string): Promise<Mention[]> {
  const params: TweetV2PaginableTimelineParams = {
    max_results: 10,
    'tweet.fields': ['author_id', 'conversation_id', 'entities', 'referenced_tweets'],
    'user.fields': ['created_at', 'public_metrics'],
    expansions: ['referenced_tweets.id', 'author_id'],
  };
  if (sinceId) params.since_id = sinceId;
  const page = await api.v2.userMentionTimeline(userId, params);
  const tweets = new Map((page.includes?.tweets ?? []).map((tweet) => [tweet.id, tweet]));
  const users = new Map((page.includes?.users ?? []).map((user) => [user.id, user]));
  return (page.tweets ?? []).map((tweet) => toMention(tweet, tweets, users));
}

async function createOAuth2Client(
  creds: XCredentials,
  opts?: XClientOptions,
): Promise<{ client: XClient; botUserId: string; username?: string }> {
  const session: OAuth2Session = createOAuth2Session(oauth2Config(creds), opts);
  const dryRun = opts?.dryRun === true;

  async function readJson<T>(url: string): Promise<T> {
    const response = await session.requestOk(url);
    return (await response.json()) as T;
  }

  let botUserId = creds.botUserId;
  let username = creds.botUsername;
  if (!botUserId || !username) {
    const me = await readJson<{ data?: { id?: string; username?: string } }>(`${X_API_ORIGIN}/2/users/me?user.fields=username`);
    botUserId = botUserId || me.data?.id;
    username = username || me.data?.username;
  }
  if (!botUserId) throw new Error('GET /2/users/me returned no user id. Set X_BOT_USER_ID or check the OAuth 2.0 token.');

  const client: XClient = {
    async listMentions(sinceId?: string) {
      const url = new URL(`${X_API_ORIGIN}/2/users/${botUserId}/mentions`);
      url.searchParams.set('max_results', '10');
      url.searchParams.set('tweet.fields', 'author_id,conversation_id,entities,referenced_tweets');
      url.searchParams.set('user.fields', 'created_at,public_metrics');
      url.searchParams.set('expansions', 'referenced_tweets.id,author_id');
      if (sinceId) url.searchParams.set('since_id', sinceId);
      const page = await readJson<{ data?: ApiTweet[]; includes?: { tweets?: ApiTweet[]; users?: ApiUser[] } }>(url.toString());
      const tweets = new Map((page.includes?.tweets ?? []).map((tweet) => [tweet.id, tweet]));
      const users = new Map((page.includes?.users ?? []).map((user) => [user.id, user]));
      const mentions = (page.data ?? []).map((tweet) => toMention(tweet, tweets, users));
      for (const mention of mentions) {
        if (mention.referencedText) continue;
        const source = page.data?.find((tweet) => tweet.id === mention.id);
        const parentId = source ? parentRef(source)?.id : undefined;
        if (!parentId) continue;
        const lookup = await session.request(
          `${X_API_ORIGIN}/2/tweets/${parentId}?tweet.fields=author_id,entities`,
        );
        if (!lookup.ok) continue;
        const body = (await lookup.json()) as { data?: ApiTweet };
        if (body.data?.text) mention.referencedText = expandTweetText(body.data.text, body.data.entities?.urls);
      }
      return mentions;
    },
    async reply(tweetId: string, text: string) {
      await session.ensureFresh();
      if (dryRun) return;
      await session.requestOk(`${X_API_ORIGIN}/2/tweets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, reply: { in_reply_to_tweet_id: tweetId } }),
      });
    },
  };

  return username ? { client, botUserId, username } : { client, botUserId };
}

async function createOAuth1Client(
  creds: XCredentials,
  opts?: XClientOptions,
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
  const username = creds.botUsername || me.data.username;

  const client: XClient = {
    async listMentions(sinceId?: string) {
      try {
        return await fetchMentionsOAuth1(reader, botUserId, sinceId);
      } catch (error) {
        if (reader !== user && error instanceof ApiResponseError && (error.code === 401 || error.code === 403)) {
          try {
            return await fetchMentionsOAuth1(user, botUserId, sinceId);
          } catch (fallback) {
            raise(fallback);
          }
        }
        raise(error);
      }
    },
    async reply(tweetId: string, text: string) {
      if (opts?.dryRun) return;
      try {
        await user.v2.reply(text, tweetId);
      } catch (error) {
        raise(error);
      }
    },
  };

  return username ? { client, botUserId, username } : { client, botUserId };
}

export async function createXClient(
  creds: XCredentials,
  opts?: XClientOptions,
): Promise<{ client: XClient; botUserId: string; username?: string }> {
  if (creds.mode === 'oauth2') return createOAuth2Client(creds, opts);
  return createOAuth1Client(creds, opts);
}
