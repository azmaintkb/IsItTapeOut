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
  return incoming(ctx)?.text ?? '';
}

function langFor(store: Store, chatId: number, text: string): Lang {
  return resolveLang(store.getLang(chatId), text);
}

function logLine(line: string): void {
  // Never log message contents or the bot token; only metadata about updates and API calls.
  console.log(`${new Date().toISOString()} ${line}`);
}

/** The incoming message for normal, business, and guest updates (ctx.message is undefined for guest updates). */
function incoming(ctx: Context): { text: string } | null {
  if (ctx.update.message) return { text: ctx.update.message.text ?? '' };
  if (ctx.update.business_message) return { text: ctx.update.business_message.text ?? '' };
  if (ctx.update.guest_message) return { text: ctx.update.guest_message.text ?? '' };
  return null;
}

/**
 * Parse a leading /command from text without relying on Telegram's bot_command entity,
 * which grammY's bot.command() requires. Returns null when the text is not a command,
 * or when it is addressed to a different bot (/cmd@otherbot).
 */
export function parseCommand(text: string, botUsername: string | undefined): { command: string; arg: string } | null {
  const match = /^\/([A-Za-z0-9_]{1,64})(?:@([A-Za-z0-9_]{1,64}))?(?:\s+([\s\S]*))?$/.exec(text.trim());
  if (!match) return null;
  const target = match[2];
  if (target && botUsername && target.toLowerCase() !== botUsername.toLowerCase()) return null;
  return { command: (match[1] ?? '').toLowerCase(), arg: (match[3] ?? '').trim() };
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

  // Per-update logging: update kind, chat type, command name only (no message text).
  bot.use(async (ctx, next) => {
    const kinds = Object.keys(ctx.update).filter((key) => key !== 'update_id');
    const inc = incoming(ctx);
    const parsed = inc ? parseCommand(inc.text, ctx.me.username) : null;
    const chatType = ctx.chat?.type ?? '-';
    logLine(
      `telegram update ${ctx.update.update_id}: kind=${kinds.join(',') || '-'} chat=${chatType}` +
        ` command=${parsed ? '/' + parsed.command : '-'} has_arg=${parsed ? parsed.arg.length > 0 : false}`,
    );
    const started = Date.now();
    await next();
    logLine(`telegram update ${ctx.update.update_id}: handlers finished in ${Date.now() - started}ms`);
  });

  // Log the outcome of every reply-type API call (success or Telegram's error description).
  const replyMethods = new Set(['sendMessage', 'answerGuestQuery']);
  bot.api.config.use(async (prev, method, payload, signal) => {
    if (!replyMethods.has(method)) return prev(method, payload, signal);
    try {
      const res = await prev(method, payload, signal);
      if (res.ok) {
        logLine(`telegram ${method}: ok`);
      } else {
        const failed = res as { error_code?: number; description?: string };
        logLine(`telegram ${method}: FAILED ${failed.error_code ?? ''} ${failed.description ?? ''}`.trim());
      }
      return res;
    } catch (error) {
      logLine(`telegram ${method}: ERROR ${error instanceof Error ? error.message : String(error)}`);
      throw error;
    }
  });

  /** Reply, routing guest-mode updates through answerGuestQuery (sendMessage cannot answer those). */
  async function respond(ctx: Context, text: string): Promise<void> {
    const guestQueryId = ctx.update.guest_message?.guest_query_id;
    if (ctx.update.guest_message && guestQueryId) {
      await ctx.api.answerGuestQuery(guestQueryId, {
        type: 'article',
        id: `tapeverify-${ctx.update.update_id}`,
        title: 'TapeVerify',
        input_message_content: { message_text: text },
      });
      return;
    }
    await ctx.reply(text);
  }

  const sites = deps.tapeIndex ?? [];

  async function handleVerify(ctx: Context, arg: string): Promise<void> {
    const chatId = ctx.chat?.id ?? 0;
    const lang = langFor(deps.store, chatId, messageText(ctx));
    if (!arg) {
      await respond(ctx, formatNoTarget(lang));
      return;
    }
    const candidates = extractCandidates(arg);
    const inputs = candidates.length > 0 ? candidates : [arg];
    const results = inputs.map((input) => attachTapeIndex(verify(input, deps.registry), sites));
    await respond(ctx, formatVerdicts(results, { lang, channel: 'telegram' }));
  }

  async function handleOfficial(ctx: Context): Promise<void> {
    const chatId = ctx.chat?.id ?? 0;
    await respond(ctx, formatOfficialList(deps.registry.entries, langFor(deps.store, chatId, messageText(ctx))));
  }

  async function handleHelp(ctx: Context): Promise<void> {
    const chatId = ctx.chat?.id ?? 0;
    await respond(ctx, formatHelp(langFor(deps.store, chatId, messageText(ctx))));
  }

  async function handleLang(ctx: Context, rawArg: string): Promise<void> {
    const chatId = ctx.chat?.id ?? 0;
    const arg = rawArg.trim().toLowerCase();
    if (arg === 'zh' || arg === 'en') {
      deps.store.setLang(chatId, arg);
      await respond(ctx, arg === 'zh' ? '语言已设为简体中文。' : 'Language set to English.');
      return;
    }
    const current = deps.store.getLang(chatId);
    const lang = langFor(deps.store, chatId, messageText(ctx));
    if (lang === 'zh') {
      await respond(
        ctx,
        current
          ? `当前语言：${current}。使用 /lang zh 或 /lang en。`
          : '还没固定语言，会按消息自动判断。使用 /lang zh 或 /lang en。',
      );
      return;
    }
    await respond(
      ctx,
      current
        ? `Current language: ${current}. Use /lang zh or /lang en.`
        : 'No language pinned. Messages are detected automatically. Use /lang zh or /lang en.',
    );
  }

  async function handleAutocheck(ctx: Context, rawArg: string): Promise<void> {
    const chat = ctx.chat;
    const from = ctx.from;
    if (!chat || !from) return;
    const lang = langFor(deps.store, chat.id, messageText(ctx));
    if (chat.type === 'private') {
      await respond(ctx, lang === 'zh' ? '自动检查只在群里可用。' : 'Auto-check only runs in groups.');
      return;
    }
    const arg = rawArg.trim().toLowerCase();
    if (arg !== 'on' && arg !== 'off') {
      const state = deps.store.getAuto(chat.id);
      await respond(
        ctx,
        lang === 'zh'
          ? `自动检查当前是${state ? '开' : '关'}。用法：/autocheck on 或 /autocheck off`
          : `Auto-check is ${state ? 'on' : 'off'}. Usage: /autocheck on or /autocheck off`,
      );
      return;
    }
    const allowed = await isAdmin(chat.id, from.id, chat.type);
    if (!allowed) {
      await respond(ctx, lang === 'zh' ? '只有群管理员可以开关自动检查。' : 'Only group admins can change auto-check.');
      return;
    }
    deps.store.setAuto(chat.id, arg === 'on');
    await respond(
      ctx,
      arg === 'on'
        ? lang === 'zh'
          ? '自动检查已打开。只会回复仿冒和已知诈骗。'
          : 'Auto-check is on. The bot replies only to lookalikes and known scams.'
        : lang === 'zh'
          ? '自动检查已关闭。'
          : 'Auto-check is off.',
    );
  }

  // One handler for normal, business, and guest text updates. Commands are parsed from the
  // text itself, so they work even when Telegram did not attach a bot_command entity and
  // for guest-mode updates (grammY's bot.command() only looks at ctx.message/channelPost).
  bot.on(['message:text', 'business_message:text', 'guest_message:text'], async (ctx) => {
    const chat = ctx.chat;
    const text = messageText(ctx);
    const parsed = parseCommand(text, ctx.me.username);

    if (parsed) {
      switch (parsed.command) {
        case 'verify':
        case 'check':
          await handleVerify(ctx, parsed.arg);
          return;
        case 'official':
          await handleOfficial(ctx);
          return;
        case 'start':
        case 'help':
          await handleHelp(ctx);
          return;
        case 'lang':
          await handleLang(ctx, parsed.arg);
          return;
        case 'autocheck':
          await handleAutocheck(ctx, parsed.arg);
          return;
        default:
          if (chat?.type === 'private') {
            const lang = langFor(deps.store, chat.id, text);
            await respond(
              ctx,
              lang === 'zh'
                ? '未知命令。发送 /help 查看用法。'
                : 'Unknown command. Send /help to see how to use TapeVerify.',
            );
          }
          return;
      }
    }

    if (!chat) return;
    if (text.trim().startsWith('/')) return; // command addressed to another bot
    if (ctx.from?.is_bot) return;

    if (chat.type === 'private') {
      // Private chat: a plain link / @handle / address is checked directly.
      const candidates = extractCandidates(text);
      if (candidates.length === 0) return;
      const lang = langFor(deps.store, chat.id, text);
      const results = candidates.map((item) => attachTapeIndex(verify(item, deps.registry), sites));
      await respond(ctx, formatVerdicts(results, { lang, channel: 'telegram' }));
      return;
    }

    // Groups: optional auto-check, replies only to lookalikes and known scams.
    if (!deps.store.getAuto(chat.id)) return;
    const candidates = extractCandidates(text);
    if (candidates.length === 0) return;
    const alerting = candidates.map((item) => attachTapeIndex(verify(item, deps.registry), sites)).filter(isAlerting);
    if (alerting.length === 0) return;
    const lang = langFor(deps.store, chat.id, text);
    const header = lang === 'zh' ? '自动检查' : 'Auto-check';
    await respond(ctx, `${header}\n${formatVerdicts(alerting, { lang, channel: 'telegram' })}`);
  });

  bot.catch((error) => {
    const inner = error.error;
    const message = inner instanceof Error ? `${inner.name}: ${inner.message}` : String(inner);
    const kinds = Object.keys(error.ctx.update).filter((key) => key !== 'update_id');
    console.error(`${new Date().toISOString()} telegram error on update ${error.ctx.update.update_id} (${kinds.join(',')}): ${message}`);
  });

  return bot;
}
