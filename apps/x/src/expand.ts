export interface TweetUrl {
  url?: string;
  expanded_url?: string;
}

export function expandTweetText(text: string, urls: TweetUrl[] | undefined): string {
  let out = text;
  for (const item of urls ?? []) {
    if (item.url && item.expanded_url) out = out.split(item.url).join(item.expanded_url);
  }
  return out;
}
