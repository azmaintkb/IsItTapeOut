import { describe, expect, it } from 'vitest';
import { boot, selectServices } from '../src/main.ts';

const xEnv = { X_OAUTH2_REFRESH_TOKEN: 'refresh', X_CLIENT_ID: 'client', TELEGRAM_BOT_TOKEN: '123:abc' };

describe('Telegram-only startup', () => {
  it('treats an OAuth 2.0 refresh token as X credentials without starting X during dry-run', () => {
    const live = selectServices({ X_OAUTH2_REFRESH_TOKEN: 'refresh', X_CLIENT_ID: 'client' });
    expect(live.x).toBe(true);
    expect(live.dryRun).toBe(false);
    const dry = selectServices({ DRY_RUN: '1', X_OAUTH2_REFRESH_TOKEN: 'refresh' });
    expect(dry.dryRun).toBe(true);
    expect(dry.x).toBe(false);
  });

  it('selects live Telegram and leaves X off when only the token is set', () => {
    const mode = selectServices({ TELEGRAM_BOT_TOKEN: '123:abc' });
    expect(mode.dryRun).toBe(false);
    expect(mode.telegram).toBe(true);
    expect(mode.x).toBe(false);
  });

  it('starts Telegram polling and does not touch X or the dry-run prompt', async () => {
    let telegram = 0;
    let x = 0;
    let repl = 0;
    const logs: string[] = [];
    const pending = boot({
      env: { TELEGRAM_BOT_TOKEN: '123:abc' },
      startTelegram: () => {
        telegram += 1;
        return new Promise(() => undefined);
      },
      startX: () => {
        x += 1;
        return Promise.resolve();
      },
      repl: async () => {
        repl += 1;
      },
      log: (line) => logs.push(line),
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(telegram).toBe(1);
    expect(x).toBe(0);
    expect(repl).toBe(0);
    expect(logs).toContain('Telegram long polling started');
    expect(logs.some((line) => line.startsWith('X disabled'))).toBe(true);
    await Promise.race([pending, Promise.resolve()]);
  });
});

describe('X_DRY_RUN', () => {
  it('defaults to dry-run, and explicit 1 stays dry, without stopping Telegram', async () => {
    for (const env of [xEnv, { ...xEnv, X_DRY_RUN: '1' }, { ...xEnv, X_DRY_RUN: 'true' }]) {
      const mode = selectServices(env);
      expect(mode.dryRun).toBe(false);
      expect(mode.telegram).toBe(true);
      expect(mode.x).toBe(true);
      expect(mode.xDryRun).toBe(true);
    }
    const logs: string[] = [];
    const pending = boot({
      env: xEnv,
      startTelegram: () => new Promise(() => undefined),
      startX: () => new Promise(() => undefined),
      repl: async () => undefined,
      log: (line) => logs.push(line),
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(logs).toContain('Telegram long polling started');
    expect(logs).toContain('X mode: dry-run');
    await Promise.race([pending, Promise.resolve()]);
  });

  it('posts live only when X_DRY_RUN is 0 or false, and global DRY_RUN still skips both', () => {
    for (const value of ['0', 'false']) {
      const mode = selectServices({ ...xEnv, X_DRY_RUN: value });
      expect(mode.xDryRun).toBe(false);
      expect(mode.telegram).toBe(true);
      expect(mode.x).toBe(true);
      expect(mode.dryRun).toBe(false);
    }
    const global = selectServices({ ...xEnv, DRY_RUN: '1', X_DRY_RUN: '0' });
    expect(global.dryRun).toBe(true);
    expect(global.telegram).toBe(false);
    expect(global.x).toBe(false);
  });

  it('logs X mode live when X_DRY_RUN=0', async () => {
    const logs: string[] = [];
    const pending = boot({
      env: { ...xEnv, X_DRY_RUN: '0' },
      startTelegram: () => new Promise(() => undefined),
      startX: () => new Promise(() => undefined),
      repl: async () => undefined,
      log: (line) => logs.push(line),
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(logs).toContain('Telegram long polling started');
    expect(logs).toContain('X mode: live');
    await Promise.race([pending, Promise.resolve()]);
  });
});
