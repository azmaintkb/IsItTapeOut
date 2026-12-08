import { xWeight } from '@tapeverify/engine';
import { registry } from '@tapeverify/registry';
import { expandTweetText } from '@tapeverify/x';
import { describe, expect, it } from 'vitest';
import { RateLimitError } from '../src/errors.js';
import { pollOnce } from '../src/poll.js';
import { emptyXState, type Mention, type XClient } from '../src/types.js';

function client(mentions: Mention[], reply: (id: string, text: string) => Promise<void> | void): XClient & { replies: string[] } {
  const replies: string[] = [];
  return {
    replies,
    async listMentions() {
      return mentions;
    },
    async reply(id, text) {
      replies.push(`${id}:${text}`);
      await reply(id, text);
    },
  };
}

describe('expandTweetText', () => {
  it('replaces t.co links with the expanded url', () => {
    expect(expandTweetText('see https://t.co/abc', [{ url: 'https://t.co/abc', expanded_url: 'https://tape0ut.net' }])).toBe(
      'see https://tape0ut.net',
    );
  });
});

describe('pollOnce', () => {
  const mention: Mention = {
    id: '200',
    authorId: '7',
    text: '@TapeVerify is this one safe?',
    referencedText: 'https://tape0ut.net',
  };

  it('dry-run logs a verdict from the parent post and does not post', async () => {
    const logs: string[] = [];
    const api = client([mention], () => {
      throw new Error('should not post');
    });
    const state = emptyXState();
    const first = await pollOnce({
      client: api,
      state,
      registry,
      botUserId: '1',
      botUsername: 'TapeVerify',
      dryRun: true,
      log: (line) => logs.push(line),
    });
    expect(first.replied).toBe(1);
    expect(api.replies).toEqual([]);
    expect(logs[0]).toContain('LOOKALIKE');
    expect(logs[0]).toContain('tape0ut . net');
    expect(logs[0]).not.toMatch(/https?:\/\//);
    expect(logs[0]).not.toContain('Source:');
    const posted = logs[0]?.replace(/^dry-run reply to \d+: /, '') ?? '';
    expect([...posted].length).toBeLessThanOrEqual(280);
    expect(state.sinceId).toBe('200');

    const second = await pollOnce({
      client: api,
      state,
      registry,
      botUserId: '1',
      botUsername: 'TapeVerify',
      dryRun: true,
      log: (line) => logs.push(line),
    });
    expect(second.replied).toBe(0);
    expect(logs).toHaveLength(1);
  });

  it('charges mention reads in dry-run and logs the reply instead of posting', async () => {
    const api = client([mention], () => {
      throw new Error('should not post');
    });
    const state = emptyXState();
    const logs: string[] = [];
    const result = await pollOnce({
      client: api,
      state,
      registry,
      botUserId: '1',
      botUsername: 'TapeVerify',
      dryRun: true,
      log: (line) => logs.push(line),
    });
    expect(result.replied).toBe(1);
    expect(api.replies).toEqual([]);
    expect(logs[0]).toMatch(/^dry-run reply to 200:/);
    expect(state.spentUsd).toBeCloseTo(0.001, 5);
    expect(state.sinceId).toBe('200');
  });

  it('posts one reply under the limit when not in dry-run', async () => {
    const api = client([mention], () => undefined);
    api.listMentions = async () => [
      {
        id: '300',
        authorId: '7',
        text: expandTweetText('@TapeVerify https://t.co/abc', [{ url: 'https://t.co/abc', expanded_url: 'https://tapeout.net' }]),
      },
    ];
    const state = emptyXState();
    await pollOnce({
      client: api,
      state,
      registry,
      botUserId: '1',
      botUsername: 'TapeVerify',
      dryRun: false,
    });
    expect(api.replies).toHaveLength(1);
    const text = api.replies[0]?.split(':').slice(1).join(':') ?? '';
    expect(text).toContain('OFFICIAL');
    expect(text).not.toMatch(/https?:\/\//);
    expect(text).not.toMatch(/[a-z0-9-]\.[a-z]{2,}/i);
    expect(text).not.toContain('Source:');
    expect([...text].length).toBeLessThanOrEqual(280);
  });

  it('includes a real URL only when links are opted in', async () => {
    const api = client(
      [{ id: '310', authorId: '7', text: '@TapeVerify https://tapeout.net' }],
      () => undefined,
    );
    const state = emptyXState();
    await pollOnce({
      client: api,
      state,
      registry,
      botUserId: '1',
      botUsername: 'TapeVerify',
      dryRun: false,
      includeLinks: true,
    });
    expect(api.replies[0]).toMatch(/https:\/\/x\.com\/TapeOutWorld/);
    expect(state.spentUsd).toBeCloseTo(0.201, 5);
  });

  it('does not reply to a post that did not @mention the bot', async () => {
    const api = client([{ id: '320', authorId: '7', text: 'https://tape0ut.net', referencedText: '@TapeVerify' }], () => {
      throw new Error('should not post');
    });
    const state = emptyXState();
    const result = await pollOnce({
      client: api,
      state,
      registry,
      botUserId: '1',
      botUsername: 'TapeVerify',
      dryRun: false,
    });
    expect(result.replied).toBe(0);
    expect(api.replies).toEqual([]);
    expect(state.sinceId).toBe('320');
  });

  it('stops posting once the daily cap is reached and does not read again', async () => {
    const calls: number[] = [];
    const api = client([{ id: '330', authorId: '7', text: '@TapeVerify https://tapeout.net' }], () => undefined);
    api.listMentions = async () => {
      calls.push(1);
      return [{ id: '330', authorId: '7', text: '@TapeVerify https://tapeout.net' }];
    };
    const state = emptyXState();
    const first = await pollOnce({
      client: api,
      state,
      registry,
      botUserId: '1',
      botUsername: 'TapeVerify',
      dryRun: false,
      dailySpendCapUsd: 0.001,
    });
    expect(first.replied).toBe(0);
    expect(first.paused).toBe(true);
    expect(api.replies).toEqual([]);
    expect(state.sinceId).toBeUndefined();
    const second = await pollOnce({
      client: api,
      state,
      registry,
      botUserId: '1',
      botUsername: 'TapeVerify',
      dryRun: false,
      dailySpendCapUsd: 0.001,
    });
    expect(second.paused).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it('stops on a rate limit without advancing past the failed post', async () => {
    const api = client([{ id: '400', authorId: '7', text: '@TapeVerify https://tapeout.net' }], () => {
      throw new RateLimitError(Date.now() + 10_000);
    });
    const state = emptyXState();
    await expect(
      pollOnce({
        client: api,
        state,
        registry,
        botUserId: '1',
        botUsername: 'TapeVerify',
        dryRun: false,
      }),
    ).rejects.toBeInstanceOf(RateLimitError);
    expect(state.sinceId).toBeUndefined();
    expect(state.repliedIds).toEqual([]);
  });

  it('ignores its own posts', async () => {
    const api = client([{ id: '500', authorId: '1', text: 'https://tape0ut.net' }], () => undefined);
    const state = emptyXState();
    const result = await pollOnce({
      client: api,
      state,
      registry,
      botUserId: '1',
      dryRun: false,
    });
    expect(result.replied).toBe(0);
    expect(api.replies).toEqual([]);
    expect(state.sinceId).toBe('500');
  });

  it('ignores a leading mention, skips a thanks with nothing to check, and caps one author', async () => {
    const api = client(
      [{ id: '610', authorId: '7', text: '@alice @TapeVerify is this legit? tape0ut.net' }],
      () => undefined,
    );
    const state = emptyXState();
    await pollOnce({ client: api, state, registry, botUserId: '1', botUsername: 'TapeVerify', dryRun: false });
    expect(api.replies[0]).toContain('LOOKALIKE');
    expect(api.replies[0]).not.toContain('alice');

    const thanks = client([{ id: '611', authorId: '7', text: '@TapeVerify thanks' }], () => {
      throw new Error('should not post');
    });
    const thanksState = emptyXState();
    const skipped = await pollOnce({
      client: thanks,
      state: thanksState,
      registry,
      botUserId: '1',
      botUsername: 'TapeVerify',
      dryRun: false,
    });
    expect(skipped.replied).toBe(0);
    expect(thanks.replies).toEqual([]);
    expect(thanksState.sinceId).toBe('611');

    const flood = client(
      Array.from({ length: 6 }, (_, index) => ({
        id: String(700 + index),
        authorId: '9',
        text: '@TapeVerify https://tapeout.net',
      })),
      () => undefined,
    );
    const floodState = emptyXState();
    await pollOnce({ client: flood, state: floodState, registry, botUserId: '1', botUsername: 'TapeVerify', dryRun: false });
    expect(flood.replies).toHaveLength(5);
    expect(floodState.sinceId).toBe('705');
  });

  it('checks a handle that follows the bot mention and does not name a reply-prefix user', async () => {
    const cases = [
      { text: '@TapeVerify @TapeOutWorld', expect: 'OFFICIAL' },
      { text: '@TapeVerify @TapeOutWorId', expect: 'LOOKALIKE' },
      { text: '@alice @TapeVerify @TapeOutWorId', expect: 'LOOKALIKE' },
    ];
    for (const [index, item] of cases.entries()) {
      const api = client([{ id: String(800 + index), authorId: '7', text: item.text }], () => undefined);
      const state = emptyXState();
      const result = await pollOnce({
        client: api,
        state,
        registry,
        botUserId: '1',
        botUsername: 'TapeVerify',
        dryRun: false,
      });
      expect(result.replied, item.text).toBe(1);
      expect(api.replies[0], item.text).toContain(item.expect);
      expect(api.replies[0], item.text).not.toContain('alice');
    }
  });

  it('does not advance past a mention paused for the daily cap', async () => {
    const mentions = [1, 2, 3, 4].map((id) => ({
      id: String(id),
      authorId: '7',
      text: '@TapeVerify https://tapeout.net',
    }));
    const seen: string[] = [];
    const api = client([], () => undefined);
    api.listMentions = async (sinceId?: string) => {
      seen.push(sinceId ?? '');
      return mentions.filter((mention) => !sinceId || BigInt(mention.id) > BigInt(sinceId));
    };
    const state = emptyXState();
    const day = new Date('2026-12-08T00:00:00.000Z');
    const first = await pollOnce({
      client: api,
      state,
      registry,
      botUserId: '1',
      botUsername: 'TapeVerify',
      dryRun: false,
      dailySpendCapUsd: 0.02,
      now: () => day,
    });
    expect(first.replied).toBe(1);
    expect(first.paused).toBe(true);
    expect(state.sinceId).toBe('1');
    const next = new Date('2026-12-09T00:00:00.000Z');
    const second = await pollOnce({
      client: api,
      state,
      registry,
      botUserId: '1',
      botUsername: 'TapeVerify',
      dryRun: false,
      dailySpendCapUsd: 0.02,
      now: () => next,
    });
    expect(second.replied).toBe(1);
    expect(api.replies.map((reply) => reply.split(':')[0])).toEqual(['1', '2']);
    expect(state.sinceId).toBe('2');
    expect(seen).toEqual(['', '1']);
  });

  it('skips a repeated target without another reply, then answers again after 24h', async () => {
    let clock = new Date('2026-12-08T00:00:00.000Z');
    const batches: Mention[][] = [
      [{ id: '1', authorId: '7', text: '@TapeVerify is this legit?', referencedText: 'https://tapeout.net', referencedPostId: '555' }],
      [{ id: '2', authorId: '8', text: '@TapeVerify ?', referencedText: 'https://tapeout.net', referencedPostId: '555' }],
      [{ id: '3', authorId: '8', text: '@TapeVerify again', referencedText: 'https://tapeout.net', referencedPostId: '555' }],
    ];
    const api = client([], () => undefined);
    let call = 0;
    api.listMentions = async () => batches[call++] ?? [];
    const logs: string[] = [];
    const state = emptyXState();
    await pollOnce({
      client: api,
      state,
      registry,
      botUserId: '1',
      botUsername: 'TapeVerify',
      dryRun: true,
      now: () => clock,
      log: (line) => logs.push(line),
    });
    await pollOnce({
      client: api,
      state,
      registry,
      botUserId: '1',
      botUsername: 'TapeVerify',
      dryRun: true,
      now: () => clock,
      log: (line) => logs.push(line),
    });
    expect(logs.some((line) => line.startsWith('dry-run reply to 1:'))).toBe(true);
    expect(logs).toContain('skip 2: already answered 555');
    expect(api.replies).toEqual([]);
    expect(state.spentUsd).toBeCloseTo(0.002, 5);
    clock = new Date(clock.getTime() + 25 * 60 * 60 * 1000);
    await pollOnce({
      client: api,
      state,
      registry,
      botUserId: '1',
      botUsername: 'TapeVerify',
      dryRun: true,
      now: () => clock,
      log: (line) => logs.push(line),
    });
    expect(logs.some((line) => line.startsWith('dry-run reply to 3:'))).toBe(true);
  });

  it('skips the same conversation and candidate set within 24h', async () => {
    const mentions: Mention[] = [
      { id: '10', authorId: '7', conversationId: '1000', text: '@TapeVerify tapeout.io' },
      { id: '11', authorId: '8', conversationId: '1000', text: '@TapeVerify tapeout.io' },
    ];
    const api = client(mentions, () => undefined);
    const logs: string[] = [];
    const state = emptyXState();
    await pollOnce({
      client: api,
      state,
      registry,
      botUserId: '1',
      botUsername: 'TapeVerify',
      dryRun: true,
      log: (line) => logs.push(line),
    });
    expect(logs.filter((line) => line.startsWith('dry-run reply'))).toHaveLength(1);
    expect(logs.some((line) => line.startsWith('skip 11: already answered 1000 '))).toBe(true);
    expect(api.replies).toEqual([]);
  });

  it('skips only accounts that are both new and empty, and lets the allowlist through', async () => {
    const now = new Date('2026-12-08T00:00:00.000Z');
    const young = '2026-12-07T00:00:00.000Z';
    const old = '2026-01-01T00:00:00.000Z';
    const mentions: Mention[] = [
      { id: '21', authorId: 'a', authorUsername: 'newbie', authorCreatedAt: young, authorFollowers: 0, authorExpanded: true, text: '@TapeVerify tapeout.net' },
      { id: '22', authorId: 'b', authorUsername: 'hasfans', authorCreatedAt: young, authorFollowers: 3, authorExpanded: true, text: '@TapeVerify tapeout.net' },
      { id: '23', authorId: 'c', authorUsername: 'oldempty', authorCreatedAt: old, authorFollowers: 0, authorExpanded: true, text: '@TapeVerify tapeout.net' },
      { id: '24', authorId: 'd', authorUsername: 'Lloyd_Survives', authorCreatedAt: young, authorFollowers: 0, authorExpanded: true, text: '@TapeVerify tapeout.net' },
    ];
    const api = client(mentions, () => undefined);
    const logs: string[] = [];
    const state = emptyXState();
    await pollOnce({
      client: api,
      state,
      registry,
      botUserId: '1',
      botUsername: 'TapeVerify',
      dryRun: true,
      now: () => now,
      log: (line) => logs.push(line),
    });
    expect(logs).toContain('skip 21: new/empty account');
    expect(logs.filter((line) => line.startsWith('dry-run reply')).map((line) => line.slice('dry-run reply to '.length, line.indexOf(':')))).toEqual(['22', '23', '24']);
    expect(api.replies).toEqual([]);
    expect(state.spentUsd).toBeCloseTo(0.004 + 0.04, 5);
  });

  it('skips muted usernames and ids without posting', async () => {
    const mentions: Mention[] = [
      { id: '31', authorId: '9', authorUsername: 'Spammer', text: '@TapeVerify tapeout.net' },
      { id: '32', authorId: '4242', text: '@TapeVerify tapeout.net' },
    ];
    const api = client(mentions, () => {
      throw new Error('should not post');
    });
    const logs: string[] = [];
    const state = emptyXState();
    await pollOnce({
      client: api,
      state,
      registry,
      botUserId: '1',
      botUsername: 'TapeVerify',
      dryRun: false,
      mutedUsernames: ['spammer', '4242'],
      log: (line) => logs.push(line),
    });
    expect(logs).toEqual(['skip 31: muted', 'skip 32: muted']);
    expect(api.replies).toEqual([]);
    expect(state.spentUsd).toBeCloseTo(0.002, 5);
    expect(state.authorCounts?.['9'] ?? 0).toBe(0);
  });

  it('checks only tapeout.io when that is the summon, not the parent handles', async () => {
    const logs: string[] = [];
    const api = client(
      [
        {
          id: '910',
          authorId: '7',
          text: '@IsItTapeOut tapeout.io',
          referencedText: 'shipped with @TapeOutWorld and @Blonskr',
        },
      ],
      () => {
        throw new Error('should not post');
      },
    );
    const state = emptyXState();
    await pollOnce({
      client: api,
      state,
      registry,
      botUserId: '1',
      botUsername: 'IsItTapeOut',
      dryRun: true,
      log: (line) => logs.push(line),
    });
    const line = logs[0] ?? '';
    expect(line).toContain('tapeout . io');
    expect(line).toContain('LOOKALIKE');
    expect(line).toContain('tapeout . net');
    expect(line).not.toContain('TapeOutWorld');
    expect(line).not.toContain('Blonskr');
    expect(line).not.toContain('Source:');
    expect(line).not.toMatch(/TapeO$/);
    const reply = line.replace(/^dry-run reply to \d+: /, '').replace(/ \(est \$[0-9.]+\)$/, '');
    expect(xWeight(reply)).toBeLessThanOrEqual(280);
    expect(reply.endsWith('wallet.')).toBe(true);
  });
});
