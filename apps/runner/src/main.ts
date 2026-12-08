import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import {
  attachTapeIndex,
  formatHelp,
  formatOfficialList,
  formatVerdicts,
  resolveLang,
  verify,
  type Lang,
  type TapeIndexSite,
} from '@tapeverify/engine';
import { registry, tapeIndexSeed, verifyBytes } from '@tapeverify/registry';
import { createBot, fileStore } from '@tapeverify/telegram';
import { createXClient, credentialsFromEnv, DEFAULT_DAILY_CAP_USD, DEFAULT_POLL_INTERVAL_MS, emptyXState, ensureOAuth2Fresh, hasXCredentials, loadXState, parseNameList, pollOnce, RateLimitError, refreshNeedsReauth, saveXState, usesOAuth2 } from '@tapeverify/x';
import dotenv from 'dotenv';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
dotenv.config({ path: path.join(root, '.env') });

const dataDir = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(root, 'data');
const tapeIndex = tapeIndexSeed.records as TapeIndexSite[];

/** Dry unless the operator explicitly opts in with 0 or false. A plain restart cannot post. */
export function isXDryRun(env: NodeJS.ProcessEnv): boolean {
  const raw = env.X_DRY_RUN?.trim().toLowerCase();
  return raw !== '0' && raw !== 'false';
}

export function selectServices(env: NodeJS.ProcessEnv): { dryRun: boolean; telegram: boolean; x: boolean; xDryRun: boolean } {
  const dryRun = env.DRY_RUN === '1';
  return {
    dryRun,
    telegram: Boolean(env.TELEGRAM_BOT_TOKEN?.trim()) && !dryRun,
    x: hasXCredentials(env) && !dryRun,
    xDryRun: isXDryRun(env),
  };
}

export async function boot(opts: {
  env: NodeJS.ProcessEnv;
  startTelegram: () => Promise<void>;
  startX: () => Promise<void>;
  repl: () => Promise<void>;
  log?: (line: string) => void;
}): Promise<void> {
  const log = opts.log ?? ((line: string) => console.log(line));
  const mode = selectServices(opts.env);
  const tasks: Array<Promise<unknown>> = [];
  if (mode.telegram) {
    log('Telegram long polling started');
    tasks.push(opts.startTelegram());
  } else if (mode.dryRun && opts.env.TELEGRAM_BOT_TOKEN?.trim()) {
    log('Telegram skipped because DRY_RUN=1');
  } else {
    log('Telegram skipped: TELEGRAM_BOT_TOKEN is empty');
  }
  if (mode.x) {
    log(mode.xDryRun ? 'X mode: dry-run' : 'X mode: live');
    tasks.push(
      opts.startX().catch((error: unknown) => {
        log(`X stopped: ${errorText(error)}`);
      }),
    );
  } else if (mode.dryRun && hasXCredentials(opts.env)) {
    log('X skipped because DRY_RUN=1');
  } else {
    log('X disabled: no X credentials (Telegram-only is fine)');
  }
  if (tasks.length === 0) {
    await opts.repl();
    return;
  }
  await Promise.all(tasks);
}

const X_BACKOFF_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000];

export function xBackoffMs(failure: number): number {
  const index = Math.min(Math.max(0, failure), X_BACKOFF_MS.length - 1);
  return X_BACKOFF_MS[index] ?? 60 * 60_000;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : 'unknown error';
}

/** Run X forever. A failure waits 1m, 5m, 15m, then at most 1h. A dead refresh token stops X only. */
export async function superviseX(
  run: (reportHealthy: () => void) => Promise<void>,
  opts: { sleep: (ms: number) => Promise<void>; log: (line: string) => void },
): Promise<void> {
  let failure = 0;
  while (true) {
    try {
      await run(() => {
        failure = 0;
      });
      return;
    } catch (error) {
      const message = errorText(error);
      if (refreshNeedsReauth(error)) {
        opts.log('X disabled: re-auth needed');
        opts.log(message);
        return;
      }
      const wait = xBackoffMs(failure);
      failure += 1;
      opts.log(`X error: ${message}. Retrying in ${Math.round(wait / 1000)}s`);
      await opts.sleep(wait);
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function checkSignature(): void {
  const pubFile = process.env.REGISTRY_PUBLIC_KEY_FILE;
  if (!pubFile) return;
  const bundlePath = path.join(root, 'registry/src/generated/registry.json');
  const sigPath = `${bundlePath}.sig`;
  if (!existsSync(sigPath)) {
    console.error('REGISTRY_PUBLIC_KEY_FILE is set but registry.json.sig is missing.');
    process.exit(1);
  }
  const ok = verifyBytes(
    readFileSync(pubFile, 'utf8'),
    readFileSync(bundlePath),
    Buffer.from(readFileSync(sigPath, 'utf8').trim(), 'base64'),
  );
  if (!ok) {
    console.error('Registry signature check failed.');
    process.exit(1);
  }
  console.log('registry signature ok');
}

async function fixturePoll(): Promise<void> {
  console.log('X dry-run fixture (nothing is posted):');
  const state = emptyXState();
  await pollOnce({
    client: {
      async listMentions() {
        return [
          {
            id: '1',
            authorId: '2',
            text: '@TapeVerify is https://tape0ut.net safe?',
            referencedText: 'see also @TapeOutWorId',
          },
        ];
      },
      async reply() {
        throw new Error('fixture must not post');
      },
    },
    state,
    registry,
    tapeIndex,
    botUserId: '999',
    botUsername: 'TapeVerify',
    dryRun: true,
    log: (line) => console.log(line),
  });
  console.log('');
}

async function repl(): Promise<void> {
  console.log('TapeVerify dry-run. No live Telegram or X connection.');
  console.log('Type a URL, @handle, /official, /help, /lang zh, or /quit.');
  console.log('');
  await fixturePoll();
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: Boolean(process.stdin.isTTY) });
  let lang: Lang | null = null;
  for await (const line of rl) {
    const text = line.trim();
    if (!text) continue;
    if (text === '/quit' || text === '/exit') break;
    const active = resolveLang(lang, text);
    if (text === '/help' || text === '/start') {
      console.log(formatHelp(active));
      continue;
    }
    if (text === '/official') {
      console.log(formatOfficialList(registry.entries, active));
      continue;
    }
    if (text === '/lang' || text.startsWith('/lang ')) {
      const arg = text.slice('/lang'.length).trim().toLowerCase();
      if (arg === 'zh' || arg === 'en') {
        lang = arg;
        console.log(arg === 'zh' ? '语言已设为简体中文。' : 'Language set to English.');
      } else {
        console.log(lang ? `Current language: ${lang}` : 'No language pinned.');
      }
      continue;
    }
    const arg = text.startsWith('/verify ') || text.startsWith('/check ') ? text.replace(/^\/(verify|check)\s+/, '') : text;
    const result = attachTapeIndex(verify(arg, registry), tapeIndex);
    console.log(formatVerdicts([result], { lang: active, channel: 'telegram' }));
    console.log('');
  }
  rl.close();
}

async function runX(): Promise<void> {
  await superviseX((reportHealthy) => runXSession(reportHealthy), {
    sleep,
    log: (line) => console.error(line),
  });
}

async function runXSession(reportHealthy: () => void): Promise<void> {
  const xDryRun = isXDryRun(process.env);
  const creds = credentialsFromEnv(process.env, dataDir);
  const created = await createXClient(creds, { dryRun: xDryRun });
  reportHealthy();
  const stateFile = path.join(dataDir, 'x-state.json');
  const state = loadXState(stateFile);
  const interval = Number(process.env.X_POLL_INTERVAL_MS ?? DEFAULT_POLL_INTERVAL_MS);
  const includeLinks = process.env.X_INCLUDE_LINKS === '1';
  const dailySpendCapUsd = Number(process.env.X_DAILY_SPEND_CAP_USD ?? DEFAULT_DAILY_CAP_USD);
  const minAccountAgeDays = Number(process.env.X_MIN_ACCOUNT_AGE_DAYS ?? 7);
  const minFollowers = Number(process.env.X_MIN_FOLLOWERS ?? 1);
  const username = process.env.X_BOT_USERNAME || created.username;
  const allowUsernames = parseNameList(process.env.X_ALLOW_USERNAMES);
  if (allowUsernames.length === 0) allowUsernames.push('lloyd_survives');
  console.log(
    `X poller started in ${xDryRun ? 'dry-run' : 'live'} mode for user ${created.botUserId}; every ${interval}ms; links ${includeLinks ? 'on ($0.20/post)' : 'off'}; daily cap $${dailySpendCapUsd}`,
  );
  while (true) {
    try {
      const summary = await pollOnce({
        client: created.client,
        state,
        registry,
        tapeIndex,
        botUserId: created.botUserId,
        botUsername: username,
        dryRun: xDryRun,
        includeLinks,
        dailySpendCapUsd: Number.isFinite(dailySpendCapUsd) ? dailySpendCapUsd : DEFAULT_DAILY_CAP_USD,
        minAccountAgeDays: Number.isFinite(minAccountAgeDays) ? minAccountAgeDays : 7,
        minFollowers: Number.isFinite(minFollowers) ? minFollowers : 1,
        allowUsernames,
        mutedUsernames: parseNameList(process.env.X_MUTED_USERNAMES),
        muteFile: path.join(dataDir, 'x-muted.txt'),
        log: (line) => console.log(line),
        persist: (next) => saveXState(stateFile, next),
      });
      reportHealthy();
      if (summary.paused) console.log(`X posting paused; spent $${summary.spentUsd.toFixed(3)} today`);
      else if (summary.replied > 0) console.log(`X poll replied ${summary.replied}, skipped ${summary.skipped}`);
      await sleep(Number.isFinite(interval) && interval >= 15_000 ? interval : DEFAULT_POLL_INTERVAL_MS);
    } catch (error) {
      if (error instanceof RateLimitError) {
        const wait = Math.max(1000, error.resetAt - Date.now());
        console.error(`X rate limit, sleeping ${wait}ms`);
        await sleep(wait);
        continue;
      }
      throw error;
    }
  }
}

async function main(): Promise<void> {
  checkSignature();
  const counts = registry.entries.reduce(
    (acc, entry) => {
      acc[entry.category] += 1;
      return acc;
    },
    { official: 0, community: 0, scam: 0 },
  );
  console.log(
    `TapeVerify registry: ${registry.entries.length} entries (${counts.official} official, ${counts.community} community, ${counts.scam} scam)`,
  );

  const token = process.env.TELEGRAM_BOT_TOKEN?.trim() ?? '';
  if (process.env.DRY_RUN === '1' && usesOAuth2(process.env)) {
    try {
      await ensureOAuth2Fresh(credentialsFromEnv(process.env, dataDir));
      console.log('X OAuth2 token is ready. DRY_RUN does not post.');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'unknown error';
      console.error(`X OAuth2 refresh failed: ${message}`);
    }
  }
  await boot({
    env: process.env,
    startTelegram: async () => {
      const bot = createBot(token, { registry, store: fileStore(dataDir), tapeIndex });
      await bot.start({
        onStart: (info) => console.log(`${new Date().toISOString()} Telegram polling as @${info.username} (id ${info.id})`),
      });
    },
    startX: () => runX(),
    repl,
  });
}

const entry = process.argv[1] ?? '';
if (entry.endsWith(`${path.sep}main.ts`) || entry.endsWith(`${path.sep}main.js`)) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(message);
    process.exit(1);
  });
}
