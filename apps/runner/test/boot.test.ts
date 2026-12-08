import { describe, expect, it } from 'vitest';
import { boot, selectServices } from '../src/main.ts';

describe('Telegram-only startup', () => {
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
