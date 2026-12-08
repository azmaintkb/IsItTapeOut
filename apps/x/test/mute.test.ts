import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadMuteList, resetMuteCache } from '../src/mute.js';

const dirs: string[] = [];

afterEach(() => {
  resetMuteCache();
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  dirs.length = 0;
});

describe('mute file', () => {
  it('keeps a file edit unread until 60 seconds have passed', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'tapeverify-mute-'));
    dirs.push(dir);
    const file = path.join(dir, 'x-muted.txt');
    writeFileSync(file, '# bots\n@SpamOne\n4242\n');
    const now = 1_000_000;
    const first = loadMuteList(file, ['EnvName'], now);
    expect(first.names.has('spamone')).toBe(true);
    expect(first.names.has('envname')).toBe(true);
    expect(first.ids.has('4242')).toBe(true);
    writeFileSync(file, '@SomeoneElse\n');
    const cached = loadMuteList(file, ['EnvName'], now + 30_000);
    expect(cached.names.has('spamone')).toBe(true);
    expect(cached.names.has('someoneelse')).toBe(false);
    const fresh = loadMuteList(file, [], now + 60_000);
    expect(fresh.names.has('spamone')).toBe(false);
    expect(fresh.names.has('someoneelse')).toBe(true);
    expect(fresh.ids.has('4242')).toBe(false);
  });
});