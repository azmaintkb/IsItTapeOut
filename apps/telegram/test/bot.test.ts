import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { formatHelp } from '@tapeverify/engine';
import { registry } from '@tapeverify/registry';
import { createBot, fileStore, memoryStore, parseBotMention, parseCommand } from '@tapeverify/telegram';
import type { Update } from 'grammy/types';
import { afterEach, describe, expect, it } from 'vitest';

function update(text: string, chat: { id: number; type: 'private' | 'supergroup' }, id: number): Update {
  const command = text.startsWith('/') ? (text.split(/\s/)[0] ?? text) : '';
  const message = {
    message_id: id,
    date: 1_700_000_000,
    chat:
      chat.type === 'private'
        ? { id: chat.id, type: 'private' as const, first_name: 'Ada' }
        : { id: chat.id, type: 'supergroup' as const, title: 'Tape' },
    from: { id: 42, is_bot: false, first_name: 'Ada' },
    text,
    ...(command ? { entities: [{ type: 'bot_command' as const, offset: 0, length: command.length }] } : {}),
  };
  return { update_id: id, message };
}

async function harness(admin = true) {
  const store = memoryStore();
  const sent: string[] = [];
  const bot = createBot('123:dry-run', {
    registry,
    store,
    isAdmin: async () => admin,
  });
  bot.botInfo = {
    id: 100,
    is_bot: true,
    first_name: 'TapeVerify',
    username: 'tapeverifybot',
    can_join_groups: true,
    can_read_all_group_messages: true,
    supports_inline_queries: false,
  };
  bot.api.config.use(async (_prev, method, payload) => {
    const body = payload as { text?: string };
    if (method === 'sendMessage' && typeof body.text === 'string') sent.push(body.text);
    if (method === 'getMe') {
      return {
        ok: true as const,
        result: { id: 100, is_bot: true as const, first_name: 'TapeVerify', username: 'tapeverifybot' },
      };
    }
    return {
      ok: true as const,
      result: {
        message_id: sent.length + 1,
        date: 1,
        chat: { id: 1, type: 'private' as const, first_name: 'Ada' },
        text: body.text ?? '',
      },
    };
  });
  return {
    store,
    sent,
    async send(text: string, chat: { id: number; type: 'private' | 'supergroup' } = { id: 7, type: 'private' }) {
      sent.length = 0;
      await bot.handleUpdate(update(text, chat, sent.length + 1));
      return sent.slice();
    },
  };
}

describe('telegram bot', () => {
  it('answers verify, check, official, help, and lang without a network token', async () => {
    const bot = await harness();
    const official = await bot.send('/verify https://tapeout.net');
    expect(official[0]).toContain('OFFICIAL');
    expect(official[0]).toContain('https://x.com/TapeOutWorld/status/2120202576293425288');

    const check = await bot.send('/check @TapeOutWorld');
    expect(check[0]).toContain('OFFICIAL');

    const list = await bot.send('/official');
    expect(list[0]).toContain('tapeout.net');
    expect(list[0]).toContain('@TapeOutWorld');

    const help = await bot.send('/help');
    expect(help[0]).toContain('/autocheck');

    await bot.send('/lang zh');
    const zh = await bot.send('/verify https://tape0ut.net');
    expect(zh[0]).toContain('仿冒');
  });

  it('auto-check replies only for lookalikes and known scams, and only admins toggle it', async () => {
    const group = { id: -100, type: 'supergroup' as const };
    const quiet = await harness(false);
    expect(await quiet.send('look at https://tape0ut.net', group)).toEqual([]);
    const denied = await quiet.send('/autocheck on', group);
    expect(denied[0]).toContain('admins');

    const bot = await harness(true);
    expect(await bot.send('/autocheck on', group)).toEqual([
      'Auto-check is on. The bot replies only to lookalikes and known scams.',
    ]);
    const hit = await bot.send('is https://tape0ut.net ok?', group);
    expect(hit[0]).toContain('Auto-check');
    expect(hit[0]).toContain('LOOKALIKE');

    expect(await bot.send('https://tapeout.net is fine', group)).toEqual([]);
    expect(await bot.send('see https://example.com', group)).toEqual([]);
    const privateReply = await bot.send('/autocheck on', { id: 1, type: 'private' });
    expect(privateReply[0]).toContain('groups');
  });
});

describe('file store', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
    dirs.length = 0;
  });

  it('persists language and auto-check', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'tapeverify-tg-'));
    dirs.push(dir);
    const store = fileStore(dir);
    store.setLang(5, 'zh');
    store.setAuto(5, true);
    const again = fileStore(dir);
    expect(again.getLang(5)).toBe('zh');
    expect(again.getAuto(5)).toBe(true);
    expect(again.getAuto(6)).toBe(false);
  });
});

type Kind = 'message' | 'business_message' | 'guest_message';

function kindUpdate(kind: Kind, text: string, id: number, withEntities: boolean): Update {
  const command = text.trim().startsWith('/') ? (text.trim().split(/\s/)[0] ?? text) : '';
  const message: Record<string, unknown> = {
    message_id: id,
    date: 1_700_000_000,
    chat: { id: 7, type: 'private' as const, first_name: 'Ada' },
    from: { id: 42, is_bot: false, first_name: 'Ada' },
    text,
  };
  if (withEntities && command) {
    message.entities = [{ type: 'bot_command' as const, offset: text.indexOf('/'), length: command.length }];
  }
  if (kind === 'guest_message') message.guest_query_id = `gq-${id}`;
  if (kind === 'business_message') message.business_connection_id = 'bc-1';
  return { update_id: id, [kind]: message } as unknown as Update;
}

describe('telegram commands without relying on bot_command entities', () => {
  async function rawHarness() {
    const sent: Array<{ method: string; text: string }> = [];
    const bot = createBot('123:dry-run', { registry, store: memoryStore() });
    bot.botInfo = {
      id: 100,
      is_bot: true,
      first_name: 'TapeVerify',
      username: 'tapeverifybot',
      can_join_groups: true,
      can_read_all_group_messages: true,
      supports_inline_queries: false,
    };
    bot.api.config.use(async (_prev, method, payload) => {
      const body = payload as { text?: string; result?: { input_message_content?: { message_text?: string } } };
      if (method === 'sendMessage') sent.push({ method, text: body.text ?? '' });
      if (method === 'answerGuestQuery') {
        sent.push({ method, text: body.result?.input_message_content?.message_text ?? '' });
      }
      return {
        ok: true as const,
        result: { message_id: 1, date: 1, chat: { id: 7, type: 'private' as const, first_name: 'Ada' }, text: '' },
      };
    });
    return { sent, bot };
  }

  it('answers /start and bare /verify even when no bot_command entity is present', async () => {
    const { sent, bot } = await rawHarness();
    await bot.handleUpdate(kindUpdate('message', '/start', 1, false));
    expect(sent[0]?.method).toBe('sendMessage');
    expect(sent[0]?.text).toContain('/verify');
    sent.length = 0;
    await bot.handleUpdate(kindUpdate('message', '/verify', 2, false));
    expect(sent).toEqual([{ method: 'sendMessage', text: 'Usage: /verify <url or @handle>' }]);
  });

  it('answers guest-mode updates through answerGuestQuery', async () => {
    const { sent, bot } = await rawHarness();
    await bot.handleUpdate(kindUpdate('guest_message', '/start', 3, true));
    expect(sent[0]?.method).toBe('answerGuestQuery');
    expect(sent[0]?.text).toContain('/verify');
  });

  it('checks a plain link sent in a private chat', async () => {
    const { sent, bot } = await rawHarness();
    await bot.handleUpdate(kindUpdate('message', 'https://tape0ut.net', 4, false));
    expect(sent[0]?.text).toContain('LOOKALIKE');
  });

  it('parses commands and ignores commands addressed to another bot', () => {
    expect(parseCommand('/start', 'tapeverifybot')).toEqual({ command: 'start', arg: '' });
    expect(parseCommand('/verify@TapeVerifyBot tapeout.net', 'tapeverifybot')).toEqual({
      command: 'verify',
      arg: 'tapeout.net',
    });
    expect(parseCommand('/verify@otherbot tapeout.net', 'tapeverifybot')).toBeNull();
    expect(parseCommand('hello', 'tapeverifybot')).toBeNull();
  });

  it('reads a masked link, answers a bare DM, and stays quiet in a group', async () => {
    const { sent, bot } = await rawHarness();
    const masked = kindUpdate('message', 'Claim reward', 10, false) as unknown as {
      message: { entities?: unknown[] };
    };
    masked.message.entities = [{ type: 'text_link', offset: 0, length: 12, url: 'https://tape0ut.net' }];
    await bot.handleUpdate(masked as unknown as Update);
    expect(sent[0]?.text).toContain('LOOKALIKE');
    sent.length = 0;
    await bot.handleUpdate(kindUpdate('message', 'hello', 11, false));
    expect(sent[0]?.text).toContain('/verify');
    expect(sent[0]?.text).not.toContain('UNRELATED');
    sent.length = 0;
    await bot.handleUpdate(kindUpdate('message', 'I bought 1.5 BNB today', 12, false));
    expect(sent[0]?.text).not.toContain('UNRELATED');
    expect(sent[0]?.text).not.toContain('1.5');
    expect(sent[0]?.text).toContain('/verify');
  });

  it('keeps /verify order, disables previews, and checks the message being replied to', async () => {
    const payloads: Array<Record<string, unknown>> = [];
    const bot = createBot('123:dry-run', { registry, store: memoryStore() });
    bot.botInfo = {
      id: 100,
      is_bot: true,
      first_name: 'TapeVerify',
      username: 'tapeverifybot',
      can_join_groups: true,
      can_read_all_group_messages: true,
      supports_inline_queries: false,
    };
    bot.api.config.use(async (_prev, method, payload) => {
      if (method === 'sendMessage') payloads.push(payload as Record<string, unknown>);
      return {
        ok: true as const,
        result: { message_id: 1, date: 1, chat: { id: 7, type: 'private' as const, first_name: 'Ada' }, text: '' },
      };
    });
    await bot.handleUpdate(kindUpdate('message', '/verify tape0ut.net tapeout.net', 20, true));
    const body = String(payloads[0]?.text ?? '');
    expect(body.indexOf('LOOKALIKE')).toBeLessThan(body.indexOf('OFFICIAL'));
    expect(payloads[0]?.link_preview_options).toEqual({ is_disabled: true });
    payloads.length = 0;
    const reply = kindUpdate('message', '/verify', 21, true) as unknown as { message: Record<string, unknown> };
    reply.message.reply_to_message = {
      message_id: 3,
      date: 1,
      chat: { id: 7, type: 'private', first_name: 'Ada' },
      text: 'https://tape0ut.net',
    };
    await bot.handleUpdate(reply as unknown as Update);
    expect(String(payloads[0]?.text ?? '')).toContain('LOOKALIKE');
  });
});

describe('telegram audit gaps', () => {
  it('ignores a group hello, a bot command, and a non-admin language change', async () => {
    const store = memoryStore();
    const sent: string[] = [];
    const bot = createBot('123:dry-run', { registry, store, isAdmin: async () => false });
    bot.botInfo = {
      id: 100,
      is_bot: true,
      first_name: 'TapeVerify',
      username: 'tapeverifybot',
      can_join_groups: true,
      can_read_all_group_messages: true,
      supports_inline_queries: false,
    };
    bot.api.config.use(async (_prev, method, payload) => {
      const body = payload as { text?: string; reply_parameters?: { message_id: number } };
      if (method === 'sendMessage' && body.text) sent.push(body.text);
      return { ok: true as const, result: { message_id: 1, date: 1, chat: { id: 1, type: 'private' as const, first_name: 'Ada' }, text: '' } };
    });
    const group = {
      update_id: 1,
      message: {
        message_id: 1,
        date: 1,
        chat: { id: -100, type: 'supergroup' as const, title: 'Tape' },
        from: { id: 42, is_bot: false, first_name: 'Ada' },
        text: 'hello',
      },
    };
    await bot.handleUpdate(group);
    expect(sent).toEqual([]);
    await bot.handleUpdate({
      update_id: 2,
      message: {
        message_id: 2,
        date: 1,
        chat: { id: -100, type: 'supergroup', title: 'Tape' },
        from: { id: 99, is_bot: true, first_name: 'Other' },
        text: '/verify https://tape0ut.net',
        entities: [{ type: 'bot_command', offset: 0, length: 7 }],
      },
    });
    expect(sent).toEqual([]);
    await bot.handleUpdate({
      update_id: 3,
      message: {
        message_id: 3,
        date: 1,
        chat: { id: -100, type: 'supergroup', title: 'Tape' },
        from: { id: 42, is_bot: false, first_name: 'Ada' },
        text: '/lang zh',
        entities: [{ type: 'bot_command', offset: 0, length: 5 }],
      },
    });
    expect(sent[0]).toContain('Only group admins');
  });

  it('checks an edited caption and replies to the offending group message', async () => {
    const store = memoryStore();
    store.setAuto(-100, true);
    const payloads: Array<Record<string, unknown>> = [];
    const bot = createBot('123:dry-run', { registry, store, isAdmin: async () => true });
    bot.botInfo = {
      id: 100,
      is_bot: true,
      first_name: 'TapeVerify',
      username: 'tapeverifybot',
      can_join_groups: true,
      can_read_all_group_messages: true,
      supports_inline_queries: false,
    };
    bot.api.config.use(async (_prev, method, payload) => {
      if (method === 'sendMessage') payloads.push(payload as Record<string, unknown>);
      return { ok: true as const, result: { message_id: 9, date: 1, chat: { id: -100, type: 'supergroup' as const, title: 'Tape' }, text: '' } };
    });
    await bot.handleUpdate({
      update_id: 4,
      edited_message: {
        message_id: 8,
        date: 1,
        edit_date: 2,
        chat: { id: -100, type: 'supergroup', title: 'Tape' },
        from: { id: 42, is_bot: false, first_name: 'Ada' },
        caption: 'https://tape0ut.net',
        photo: [],
      },
    } as unknown as Update);
    expect(String(payloads[0]?.text ?? '')).toContain('LOOKALIKE');
    expect(payloads[0]?.reply_parameters).toEqual({ message_id: 8 });
  });

  it('lets an anonymous admin toggle auto-check and drops the 16th reply in a minute', async () => {
    const store = memoryStore();
    const sent: string[] = [];
    const bot = createBot('123:dry-run', { registry, store, isAdmin: async () => false });
    bot.botInfo = {
      id: 100,
      is_bot: true,
      first_name: 'TapeVerify',
      username: 'tapeverifybot',
      can_join_groups: true,
      can_read_all_group_messages: true,
      supports_inline_queries: false,
    };
    bot.api.config.use(async (_prev, method, payload) => {
      const body = payload as { text?: string };
      if (method === 'sendMessage' && body.text) sent.push(body.text);
      return { ok: true as const, result: { message_id: sent.length, date: 1, chat: { id: 1, type: 'private' as const, first_name: 'Ada' }, text: '' } };
    });
    await bot.handleUpdate({
      update_id: 1,
      message: {
        message_id: 1,
        date: 1,
        chat: { id: -100, type: 'supergroup', title: 'Tape' },
        from: { id: 1_087_968_824, is_bot: true, first_name: 'Group', username: 'GroupAnonymousBot' },
        sender_chat: { id: -100, type: 'supergroup', title: 'Tape' },
        text: '/autocheck on',
        entities: [{ type: 'bot_command', offset: 0, length: 10 }],
      },
    } as unknown as Update);
    expect(sent[0]).toContain('Auto-check is on');
    sent.length = 0;
    for (let i = 0; i < 16; i++) {
      await bot.handleUpdate(kindUpdate('message', 'hello', 100 + i, false));
    }
    expect(sent).toHaveLength(15);
  });
});

describe('group messages that tag the bot', () => {
  type ChatKind = 'group' | 'supergroup';

  function groupUpdate(
    text: string,
    id: number,
    opts: {
      chatType?: ChatKind;
      mentionEntity?: boolean;
      replyToBot?: boolean;
      fromBot?: boolean;
      caption?: boolean;
    } = {},
  ): Update {
    const entities: Array<Record<string, unknown>> = [];
    if (opts.mentionEntity) {
      const re = /@[A-Za-z0-9_]+/g;
      for (const m of text.matchAll(re)) entities.push({ type: 'mention', offset: m.index, length: m[0].length });
    }
    const message: Record<string, unknown> = {
      message_id: id,
      date: 1_700_000_000,
      chat: { id: -100, type: opts.chatType ?? 'supergroup', title: 'Tape' },
      from: opts.fromBot
        ? { id: 99, is_bot: true, first_name: 'OtherBot' }
        : { id: 42, is_bot: false, first_name: 'Ada' },
    };
    if (opts.caption) {
      message.caption = text;
      message.photo = [];
      if (entities.length) message.caption_entities = entities;
    } else {
      message.text = text;
      if (entities.length) message.entities = entities;
    }
    if (opts.replyToBot) {
      message.reply_to_message = {
        message_id: id - 1,
        date: 1,
        chat: { id: -100, type: opts.chatType ?? 'supergroup', title: 'Tape' },
        from: { id: 100, is_bot: true, first_name: 'TapeVerify', username: 'tapeverifybot' },
        text: 'earlier bot reply',
      };
    }
    return { update_id: id, message } as unknown as Update;
  }

  async function groupHarness() {
    const sent: string[] = [];
    const bot = createBot('123:dry-run', { registry, store: memoryStore() });
    bot.botInfo = {
      id: 100,
      is_bot: true,
      first_name: 'TapeVerify',
      username: 'tapeverifybot',
      can_join_groups: true,
      can_read_all_group_messages: true,
      supports_inline_queries: false,
    };
    bot.api.config.use(async (_prev, method, payload) => {
      const body = payload as { text?: string };
      if (method === 'sendMessage') sent.push(body.text ?? '');
      return {
        ok: true as const,
        result: { message_id: 1, date: 1, chat: { id: -100, type: 'supergroup' as const, title: 'Tape' }, text: '' },
      };
    });
    return { sent, bot };
  }

  it('checks the target when a supergroup message tags the bot with a URL', async () => {
    const { sent, bot } = await groupHarness();
    await bot.handleUpdate(groupUpdate('@TapeVerifyBot https://tapeout.net', 1, { mentionEntity: true }));
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('OFFICIAL');
    expect(sent[0]).not.toContain('@tapeverifybot');

    sent.length = 0;
    // literal text, no entity, different case, lookalike
    await bot.handleUpdate(groupUpdate('hey @tapeverifybot is https://tape0ut.net ok?', 2));
    expect(sent[0]).toContain('LOOKALIKE');

    sent.length = 0;
    // unrelated sites still get a verdict
    await bot.handleUpdate(groupUpdate('@tapeverifybot https://www.tapeout.io/', 3, { mentionEntity: true }));
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatch(/UNRELATED|LOOKALIKE/);

    sent.length = 0;
    // basic "group" chat type and caption
    await bot.handleUpdate(groupUpdate('@tapeverifybot https://tapeout.net', 4, { chatType: 'group', caption: true }));
    expect(sent[0]).toContain('OFFICIAL');
  });

  it('does not treat a mention of another bot as a check', async () => {
    const { sent, bot } = await groupHarness();
    await bot.handleUpdate(groupUpdate('@otherbot https://tape0ut.net', 5, { mentionEntity: true }));
    expect(sent).toEqual([]);
    await bot.handleUpdate(groupUpdate('@tapeverifybot2 https://tape0ut.net', 6, { mentionEntity: true }));
    expect(sent).toEqual([]);
    await bot.handleUpdate(groupUpdate('@otherbot', 7, { mentionEntity: true }));
    expect(sent).toEqual([]);
    // bot senders are still ignored
    await bot.handleUpdate(groupUpdate('@tapeverifybot https://tape0ut.net', 8, { fromBot: true }));
    expect(sent).toEqual([]);
  });

  it('replies with the help text to a bare tag, including a reply to the bot', async () => {
    const { sent, bot } = await groupHarness();
    await bot.handleUpdate(groupUpdate('@TapeVerifyBot', 9, { mentionEntity: true }));
    expect(sent).toEqual([formatHelp('en')]);
    sent.length = 0;
    await bot.handleUpdate(groupUpdate('@tapeverifybot', 10, { replyToBot: true }));
    expect(sent).toEqual([formatHelp('en')]);
    sent.length = 0;
    await bot.handleUpdate(groupUpdate('@tapeverifybot https://tape0ut.net', 11, { replyToBot: true }));
    expect(sent[0]).toContain('LOOKALIKE');
  });

  it('logs mentions as command=/mention without message text', async () => {
    const { bot } = await groupHarness();
    const lines: string[] = [];
    const original = console.log;
    console.log = (line?: unknown) => {
      lines.push(String(line));
    };
    try {
      await bot.handleUpdate(groupUpdate('@tapeverifybot https://secret-example.test', 12, { mentionEntity: true }));
    } finally {
      console.log = original;
    }
    const update = lines.find((line) => line.includes('telegram update 12:'));
    expect(update).toContain('command=/mention');
    expect(update).toContain('has_arg=true');
    expect(lines.join('\n')).not.toContain('secret-example');
  });

  it('parses bot mentions and strips only the bot', () => {
    expect(parseBotMention({ text: '@TapeVerifyBot https://tapeout.net' }, 'tapeverifybot')).toEqual({
      rest: 'https://tapeout.net',
    });
    expect(parseBotMention({ text: 'is @TapeOutWorld legit? @tapeverifybot' }, 'tapeverifybot')).toEqual({
      rest: 'is @TapeOutWorld legit?',
    });
    expect(parseBotMention({ text: '@tapeverifybot' }, 'TapeVerifyBot')).toEqual({ rest: '' });
    expect(parseBotMention({ text: 'mail me at x@tapeverifybot.com' }, 'tapeverifybot')).toBeNull();
    expect(parseBotMention({ text: '@otherbot hi' }, 'tapeverifybot')).toBeNull();
    expect(parseBotMention({ text: 'hello' }, 'tapeverifybot')).toBeNull();
  });
});
