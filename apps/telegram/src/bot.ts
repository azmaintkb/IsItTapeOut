import type { Lang, RegistryBundle, TapeIndexSite } from '@tapeverify/engine';
import {
  attachTapeIndex,
  extractCandidates,
  formatHelp,
  formatNoTarget,
  formatOfficialList,
  formatVerdicts,
  isAlerting,
  resolveLang,
  verify,
} from '@tapeverify/engine';
import { Bot, type Context } from 'grammy';
import type { Store } from './store.js';

export interface TelegramDeps {
  registry: RegistryBundle;
  store: Store;
  tapeIndex?: TapeIndexSite[];
  isAdmin?: (chatId: number, userId: number, chatType: string) => Promise<boolean>;
}

function messageText(ctx: Context): string {
  return ctx.message?.text ?? '';
}

function langFor(store: Store, chatId: number, text: string): Lang {
  return resolveLang(store.getLang(chatId), text);
}

export function createBot(token: string, deps: TelegramDeps): Bot {
  const bot = new Bot(token);
  const isAdmin =
    deps.isAdmin ??
    (async (chatId: number, userId: number, chatType: string) => {
      if (chatType === 'private') return false;
      try {
        const member = await bot.api.getChatMember(chatId, userId);
        return member.status === 'administrator' || member.status === 'creator';
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`getChatMember failed: ${message}`);
        return false;
      }
    });

  bot.command(['verify', 'check'], async (ctx) => {
    const chatId = ctx.chat?.id;
    if (chatId === undefined) return;
    const text = messageText(ctx);
    const lang = langFor(deps.store, chatId, text);
    const arg = String(ctx.match ?? '').trim();
    if (!arg) {
      await ctx.reply(formatNoTarget(lang));
      return;
    }
    const candidates = extractCandidates(arg);
    const inputs = candidates.length > 0 ? candidates : [arg];
    const sites = deps.tapeIndex ?? [];
    const results = inputs.map((input) => attachTapeIndex(verify(input, deps.registry), sites));
    await ctx.reply(formatVerdicts(results, { lang, channel: 'telegram' }));
  });

  bot.command('official', async (ctx) => {
    const chatId = ctx.chat?.id ?? 0;
    await ctx.reply(formatOfficialList(deps.registry.entries, langFor(deps.store, chatId, messageText(ctx))));
  });

  bot.command(['help', 'start'], async (ctx) => {
    const chatId = ctx.chat?.id ?? 0;
    await ctx.reply(formatHelp(langFor(deps.store, chatId, messageText(ctx))));
  });

  bot.command('lang', async (ctx) => {
    const chatId = ctx.chat?.id;
    if (chatId === undefined) return;
    const arg = String(ctx.match ?? '').trim().toLowerCase();
    if (arg === 'zh' || arg === 'en') {
      deps.store.setLang(chatId, arg);
      await ctx.reply(arg === 'zh' ? '语言已设为简体中文。' : 'Language set to English.');
      return;
    }
    const current = deps.store.getLang(chatId);
    const lang = langFor(deps.store, chatId, messageText(ctx));
    if (lang === 'zh') {
      await ctx.reply(
        current
          ? `当前语言：${current}。使用 /lang zh 或 /lang en。`
          : '还没固定语言，会按消息自动判断。使用 /lang zh 或 /lang en。',
      );
      return;
    }
    await ctx.reply(
      current
        ? `Current language: ${current}. Use /lang zh or /lang en.`
        : 'No language pinned. Messages are detected automatically. Use /lang zh or /lang en.',
    );
  });

  bot.command('autocheck', async (ctx) => {
    const chat = ctx.chat;
    const from = ctx.from;
    if (!chat || !from) return;
    const lang = langFor(deps.store, chat.id, messageText(ctx));
    if (chat.type === 'private') {
      await ctx.reply(lang === 'zh' ? '自动检查只在群里可用。' : 'Auto-check only runs in groups.');
      return;
    }
    const arg = String(ctx.match ?? '').trim().toLowerCase();
    if (arg !== 'on' && arg !== 'off') {
      const state = deps.store.getAuto(chat.id);
      await ctx.reply(
        lang === 'zh'
          ? `自动检查当前是${state ? '开' : '关'}。用法：/autocheck on 或 /autocheck off`
          : `Auto-check is ${state ? 'on' : 'off'}. Usage: /autocheck on or /autocheck off`,
      );
      return;
    }
    const allowed = await isAdmin(chat.id, from.id, chat.type);
    if (!allowed) {
      await ctx.reply(lang === 'zh' ? '只有群管理员可以开关自动检查。' : 'Only group admins can change auto-check.');
      return;
    }
    deps.store.setAuto(chat.id, arg === 'on');
    await ctx.reply(
      arg === 'on'
        ? lang === 'zh'
          ? '自动检查已打开。只会回复仿冒和已知诈骗。'
          : 'Auto-check is on. The bot replies only to lookalikes and known scams.'
        : lang === 'zh'
          ? '自动检查已关闭。'
          : 'Auto-check is off.',
    );
  });

  bot.on('message:text', async (ctx) => {
    const chat = ctx.chat;
    const text = ctx.message.text;
    if (!chat || chat.type === 'private') return;
    if (text.startsWith('/')) return;
    if (ctx.from?.is_bot) return;
    if (!deps.store.getAuto(chat.id)) return;
    const candidates = extractCandidates(text);
    if (candidates.length === 0) return;
    const sites = deps.tapeIndex ?? [];
    const alerting = candidates.map((item) => attachTapeIndex(verify(item, deps.registry), sites)).filter(isAlerting);
    if (alerting.length === 0) return;
    const lang = langFor(deps.store, chat.id, text);
    const header = lang === 'zh' ? '自动检查' : 'Auto-check';
    await ctx.reply(`${header}\n${formatVerdicts(alerting, { lang, channel: 'telegram' })}`);
  });

  bot.catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`telegram error: ${message}`);
  });

  return bot;
}
