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

const ANONYMOUS_ADMIN_ID = 1_087_968_824;
const CHAT_LIMIT = 15;

interface MessageEntity {
  type: string;
  offset?: number;
  length?: number;
  url?: string;
}

interface IncomingMessage {
  text?: string;
  caption?: string;
  entities?: MessageEntity[];
  caption_entities?: MessageEntity[];
  reply_to_message?: IncomingMessage;
  message_id?: number;
  sender_chat?: { id: number };
}

function messageText(ctx: Context): string {
  return visibleText(payloadMessage(ctx));
}

function langFor(store: Store, chatId: number, text: string): Lang {
  return resolveLang(store.getLang(chatId), text);
}

function logLine(line: string): void {
  // Never log message contents or the bot token; only metadata about updates and API calls.
  console.log(`${new Date().toISOString()} ${line}`);
}

function payloadMessage(ctx: Context): IncomingMessage | null {
  const update = ctx.update as {
    message?: IncomingMessage;
    edited_message?: IncomingMessage;
    business_message?: IncomingMessage;
    guest_message?: IncomingMessage;
  };
  return update.message ?? update.edited_message ?? update.business_message ?? update.guest_message ?? null;
}

function entityUrls(message: IncomingMessage | null | undefined): string[] {
  if (!message) return [];
  const entities = [...(message.entities ?? []), ...(message.caption_entities ?? [])];
  return entities.flatMap((entity) => (entity.type === 'text_link' && entity.url ? [entity.url] : []));
}

function visibleText(message: IncomingMessage | null | undefined): string {
  if (!message) return '';
  return [message.text ?? '', message.caption ?? '', ...entityUrls(message)].filter(Boolean).join('\n');
}

function commandText(message: IncomingMessage | null | undefined): string {
  return (message?.text ?? message?.caption ?? '').trim();
}

function isAnonymousAdmin(ctx: Context): boolean {
  if (ctx.from?.id === ANONYMOUS_ADMIN_ID) return true;
  const message = payloadMessage(ctx);
  return Boolean(message?.sender_chat && ctx.chat && message.sender_chat.id === ctx.chat.id);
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

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Detect a mention of this bot in a group message: a Telegram `mention` entity for
 * @BotUsername, or the literal "@BotUsername" text (case-insensitive, whole username only,
 * so @BotUsername2 or an email like a@botusername.x do not count).
 * Returns null when the bot is not mentioned; otherwise the message text with every mention
 * of the bot removed (for captions, caption text and caption entities).
 */
export function parseBotMention(
  message: IncomingMessage | null | undefined,
  botUsername: string | undefined,
): { rest: string } | null {
  if (!message || !botUsername) return null;
  const useText = message.text != null;
  const text = (useText ? message.text : message.caption) ?? '';
  if (!text) return null;
  const entities = (useText ? message.entities : message.caption_entities) ?? [];
  const username = botUsername.replace(/^@/, '').toLowerCase();
  const spans: Array<[number, number]> = [];

  for (const entity of entities) {
    if (entity.type !== 'mention' || entity.offset == null || entity.length == null) continue;
    const slice = text.slice(entity.offset, entity.offset + entity.length);
    if (slice.toLowerCase() === `@${username}`) spans.push([entity.offset, entity.offset + entity.length]);
  }

  const literal = new RegExp(`(^|[^A-Za-z0-9_@])@${escapeRegExp(username)}(?![A-Za-z0-9_])`, 'gi');
  for (const match of text.matchAll(literal)) {
    const start = (match.index ?? 0) + (match[1] ?? '').length;
    spans.push([start, start + username.length + 1]);
  }

  if (spans.length === 0) return null;
  spans.sort((a, b) => a[0] - b[0]);
  let rest = '';
  let cursor = 0;
  for (const [start, end] of spans) {
    if (start < cursor) continue; // overlapping duplicate of the same mention
    rest += `${text.slice(cursor, start)} `;
    cursor = end;
  }
  rest += text.slice(cursor);
  return { rest: rest.replace(/\s+/g, ' ').trim() };
}

function isGroupChat(chatType: string | undefined): boolean {
  return chatType === 'group' || chatType === 'supergroup';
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
    const message = payloadMessage(ctx);
    const parsed = message ? parseCommand(commandText(message), ctx.me.username) : null;
    const chatType = ctx.chat?.type ?? '-';
    const mention = !parsed && isGroupChat(ctx.chat?.type) ? parseBotMention(message, ctx.me.username) : null;
    const commandLabel = parsed ? '/' + parsed.command : mention ? '/mention' : '-';
    const hasArg = parsed ? parsed.arg.length > 0 : mention ? mention.rest.length > 0 : false;
    logLine(
      `telegram update ${ctx.update.update_id}: kind=${kinds.join(',') || '-'} chat=${chatType}` +
        ` command=${commandLabel} has_arg=${hasArg}`,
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
  async function respond(ctx: Context, text: string, replyToOffending = false): Promise<void> {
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
    const messageId = payloadMessage(ctx)?.message_id;
    await ctx.reply(text, {
      link_preview_options: { is_disabled: true },
      ...(replyToOffending && messageId ? { reply_parameters: { message_id: messageId } } : {}),
    });
  }

  const sites = deps.tapeIndex ?? [];
  const knownHandles = deps.registry.entries.filter((entry) => entry.type === 'x_handle').map((entry) => entry.value);
  const recent = new Map<number, number[]>();

  function overLimit(chatId: number): boolean {
    const now = Date.now();
    const hits = (recent.get(chatId) ?? []).filter((at) => now - at < 60_000);
    if (hits.length >= CHAT_LIMIT) {
      recent.set(chatId, hits);
      return true;
    }
    hits.push(now);
    recent.set(chatId, hits);
    return false;
  }

  async function handleVerify(ctx: Context, arg: string): Promise<void> {
    const chatId = ctx.chat?.id ?? 0;
    const lang = langFor(deps.store, chatId, messageText(ctx));
    const quoted = visibleText(payloadMessage(ctx)?.reply_to_message);
    const source = arg || quoted;
    if (!source) {
      await respond(ctx, formatNoTarget(lang));
      return;
    }
    const candidates = extractCandidates(source, { knownHandles });
    if (candidates.length === 0) {
      await respond(ctx, formatNoTarget(lang));
      return;
    }
    const results = candidates.map((input) => attachTapeIndex(verify(input, deps.registry), sites));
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
    const chat = ctx.chat;
    const chatId = chat?.id ?? 0;
    const arg = rawArg.trim().toLowerCase();
    const lang = langFor(deps.store, chatId, messageText(ctx));
    if ((arg === 'zh' || arg === 'en') && chat && chat.type !== 'private') {
      const from = ctx.from;
      const allowed = Boolean(from) && (isAnonymousAdmin(ctx) || (await isAdmin(chat.id, from!.id, chat.type)));
      if (!allowed) {
        await respond(ctx, lang === 'zh' ? '只有群管理员可以设置群语言。' : 'Only group admins can set the group language.');
        return;
      }
    }
    if (arg === 'zh' || arg === 'en') {
      deps.store.setLang(chatId, arg);
      await respond(ctx, arg === 'zh' ? '语言已设为简体中文。' : 'Language set to English.');
      return;
    }
    const current = deps.store.getLang(chatId);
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
    const allowed = isAnonymousAdmin(ctx) || (await isAdmin(chat.id, from.id, chat.type));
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
  bot.on(
    ['message:text', 'message:caption', 'edited_message:text', 'edited_message:caption', 'business_message:text', 'guest_message:text'],
    async (ctx) => {
    const chat = ctx.chat;
    if (chat && overLimit(chat.id)) return;
    if (ctx.from?.is_bot && ctx.from.id !== ANONYMOUS_ADMIN_ID) return;
    const text = messageText(ctx);
    const parsed = parseCommand(commandText(payloadMessage(ctx)), ctx.me.username);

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

    // Group/supergroup messages that tag this bot are treated like "/check <rest>".
    // This includes replies to the bot's own messages that tag it. A bare tag gets the help text.
    if (isGroupChat(chat.type)) {
      const mention = parseBotMention(payloadMessage(ctx), ctx.me.username);
      if (mention) {
        if (mention.rest) {
          await handleVerify(ctx, mention.rest);
        } else {
          await handleHelp(ctx);
        }
        return;
      }
    }

    if (chat.type === 'private') {
      const candidates = extractCandidates(text, { knownHandles });
      const lang = langFor(deps.store, chat.id, text);
      if (candidates.length === 0) {
        await respond(
          ctx,
          lang === 'zh' ? '把链接、@账号、tape:// 地址或合约发过来即可。也可以用 /verify。' : 'Send a link, @handle, tape:// address, or contract. /verify works too.',
        );
        return;
      }
      const results = candidates.map((item) => attachTapeIndex(verify(item, deps.registry), sites));
      await respond(ctx, formatVerdicts(results, { lang, channel: 'telegram' }));
      return;
    }

    if (!deps.store.getAuto(chat.id)) return;
    const candidates = extractCandidates(text, { knownHandles });
    if (candidates.length === 0) return;
    const alerting = candidates.map((item) => attachTapeIndex(verify(item, deps.registry), sites)).filter(isAlerting);
    if (alerting.length === 0) return;
    const lang = langFor(deps.store, chat.id, text);
    const header = lang === 'zh' ? '自动检查' : 'Auto-check';
    await respond(ctx, `${header}\n${formatVerdicts(alerting, { lang, channel: 'telegram' })}`, true);
  },
  );

  bot.catch((error) => {
    const inner = error.error;
    const message = inner instanceof Error ? `${inner.name}: ${inner.message}` : String(inner);
    const kinds = Object.keys(error.ctx.update).filter((key) => key !== 'update_id');
    console.error(`${new Date().toISOString()} telegram error on update ${error.ctx.update.update_id} (${kinds.join(',')}): ${message}`);
  });

  return bot;
}
