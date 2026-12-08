import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { registry } from '@tapeverify/registry';
import { createBot, fileStore, memoryStore } from '@tapeverify/telegram';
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
