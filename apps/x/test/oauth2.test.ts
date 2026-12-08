import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { TOKEN_REFRESH_USD } from '../src/cost.js';
import { oauth2FilePath, selectXAuth } from '../src/oauth2.js';
import { createXClient, credentialsFromEnv, hasXCredentials } from '../src/xclient.js';

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  dirs.length = 0;
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'tapeverify-oauth2-'));
  dirs.push(dir);
  return dir;
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function header(init: RequestInit | undefined, name: string): string {
  return new Headers(init?.headers).get(name) ?? '';
}

const oauth1Env = {
  X_API_KEY: 'key',
  X_API_SECRET: 'secret',
  X_ACCESS_TOKEN: 'user',
  X_ACCESS_SECRET: 'user-secret',
};

describe('X auth selection', () => {
  it('prefers OAuth 2.0 user tokens and keeps OAuth 1.0a as the fallback', () => {
    expect(selectXAuth(oauth1Env)).toBe('oauth1');
    expect(hasXCredentials(oauth1Env)).toBe(true);
    expect(selectXAuth({ ...oauth1Env, X_OAUTH2_REFRESH_TOKEN: 'refresh' })).toBe('oauth2');
    expect(selectXAuth({ X_OAUTH2_ACCESS_TOKEN: 'access' })).toBe('oauth2');
    expect(selectXAuth({ X_BEARER_TOKEN: 'app-only' })).toBe('none');
    expect(hasXCredentials({ X_BEARER_TOKEN: 'app-only' })).toBe(false);
    expect(hasXCredentials({})).toBe(false);
  });

  it('does not charge the spend cap for a token refresh', () => {
    expect(TOKEN_REFRESH_USD).toBe(0);
  });
});

describe('OAuth 2.0 user token', () => {
  it('refreshes before expiry and persists the rotated refresh token', async () => {
    const dataDir = tempDir();
    const now = Date.now();
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchImpl: typeof fetch = async (url, init) => {
      calls.push({ url: String(url), init });
      if (String(url).includes('/oauth2/token')) {
        expect(header(init, 'authorization')).toBe('');
        expect(String(init?.body)).toContain('client_id=public-client');
        expect(String(init?.body)).not.toContain('client_secret');
        return json({ token_type: 'bearer', expires_in: 7200, access_token: 'access-2', refresh_token: 'refresh-2' });
      }
      expect(header(init, 'authorization')).toBe('Bearer access-2');
      return json({ data: { id: '42', username: 'TapeVerify' } });
    };
    const creds = credentialsFromEnv(
      {
        X_CLIENT_ID: 'public-client',
        X_OAUTH2_ACCESS_TOKEN: 'access-1',
        X_OAUTH2_REFRESH_TOKEN: 'refresh-1',
        DATA_DIR: dataDir,
      },
      dataDir,
    );
    writeFileSync(
      oauth2FilePath(dataDir),
      JSON.stringify({ accessToken: 'access-1', refreshToken: 'refresh-1', expiresAt: now + 10_000 }),
    );
    const created = await createXClient(creds, { fetch: fetchImpl, now: () => now });
    expect(created.botUserId).toBe('42');
    expect(created.username).toBe('TapeVerify');
    expect(calls.some((call) => call.url.includes('/oauth2/token'))).toBe(true);
    const stored = JSON.parse(readFileSync(oauth2FilePath(dataDir), 'utf8')) as { refreshToken: string; accessToken: string };
    expect(stored.refreshToken).toBe('refresh-2');
    expect(stored.accessToken).toBe('access-2');
    expect(statSync(oauth2FilePath(dataDir)).mode & 0o777).toBe(0o600);

    const later: string[] = [];
    const second = await createXClient(
      credentialsFromEnv(
        {
          X_CLIENT_ID: 'public-client',
          X_OAUTH2_ACCESS_TOKEN: 'stale-from-env',
          X_OAUTH2_REFRESH_TOKEN: 'spent-from-env',
          X_BOT_USER_ID: '42',
          X_BOT_USERNAME: 'TapeVerify',
        },
        dataDir,
      ),
      {
        fetch: async (url, init) => {
          later.push(header(init, 'authorization'));
          if (String(url).includes('/oauth2/token')) return json({ error: 'should not refresh' }, 500);
          return json({ data: [] });
        },
        now: () => now,
      },
    );
    await second.client.listMentions();
    expect(later).toEqual(['Bearer access-2']);
  });

  it('refreshes once on a 401 and retries with the rotated token', async () => {
    const dataDir = tempDir();
    const now = Date.now();
    writeFileSync(
      oauth2FilePath(dataDir),
      JSON.stringify({ accessToken: 'old-access', refreshToken: 'old-refresh', expiresAt: now + 3_600_000 }),
    );
    chmodSync(oauth2FilePath(dataDir), 0o600);
    let mentions = 0;
    let refreshes = 0;
    const fetchImpl: typeof fetch = async (url, init) => {
      if (String(url).includes('/oauth2/token')) {
        refreshes += 1;
        expect(header(init, 'authorization')).toBe(`Basic ${Buffer.from('confidential:secret').toString('base64')}`);
        expect(String(init?.body)).not.toContain('client_id=');
        expect(String(init?.body)).toContain('refresh_token=old-refresh');
        return json({ token_type: 'bearer', expires_in: 7200, access_token: 'new-access', refresh_token: 'new-refresh' });
      }
      mentions += 1;
      if (mentions === 1) {
        expect(header(init, 'authorization')).toBe('Bearer old-access');
        return json({ title: 'Unauthorized' }, 401);
      }
      expect(header(init, 'authorization')).toBe('Bearer new-access');
      return json({ data: [{ id: '9', text: '@TapeVerify hi', author_id: '7' }] });
    };
    const creds = credentialsFromEnv(
      {
        X_CLIENT_ID: 'confidential',
        X_CLIENT_SECRET: 'secret',
        X_OAUTH2_ACCESS_TOKEN: 'env-access',
        X_OAUTH2_REFRESH_TOKEN: 'env-refresh',
        X_BOT_USER_ID: '42',
        X_BOT_USERNAME: 'TapeVerify',
        X_BEARER_TOKEN: 'app-only-not-used',
      },
      dataDir,
    );
    const { client } = await createXClient(creds, { fetch: fetchImpl, now: () => now });
    const found = await client.listMentions();
    expect(found.map((mention) => mention.id)).toEqual(['9']);
    expect(refreshes).toBe(1);
    expect(mentions).toBe(2);
    const stored = JSON.parse(readFileSync(oauth2FilePath(dataDir), 'utf8')) as { refreshToken: string };
    expect(stored.refreshToken).toBe('new-refresh');
    expect(readFileSync(oauth2FilePath(dataDir), 'utf8')).not.toContain('secret');
  });

  it('uses an access token with unknown expiry and does not spend the refresh token', async () => {
    const dataDir = tempDir();
    let tokenCalls = 0;
    const fetchImpl: typeof fetch = async (url, init) => {
      if (String(url).includes('/oauth2/token')) {
        tokenCalls += 1;
        return json({ error: 'invalid_grant' }, 401);
      }
      expect(header(init, 'authorization')).toBe('Bearer keep-me');
      return json({ data: { id: '42', username: 'TapeVerify' } });
    };
    const created = await createXClient(
      credentialsFromEnv(
        { X_CLIENT_ID: 'public', X_OAUTH2_ACCESS_TOKEN: 'keep-me', X_OAUTH2_REFRESH_TOKEN: 'do-not-burn' },
        dataDir,
      ),
      { fetch: fetchImpl },
    );
    expect(created.botUserId).toBe('42');
    expect(tokenCalls).toBe(0);
  });

  it('refreshes after a 401 and reports the token error without the secret', async () => {
    const dataDir = tempDir();
    let me = 0;
    let tokenCalls = 0;
    const fetchImpl: typeof fetch = async (url, init) => {
      if (String(url).includes('/oauth2/token')) {
        tokenCalls += 1;
        return json({ error: 'invalid_grant', error_description: 'refresh token do-not-burn is dead' }, 401);
      }
      me += 1;
      expect(header(init, 'authorization')).toBe('Bearer keep-me');
      return json({ title: 'Unauthorized' }, 401);
    };
    let caught: unknown;
    try {
      await createXClient(
        credentialsFromEnv(
          { X_CLIENT_ID: 'public', X_OAUTH2_ACCESS_TOKEN: 'keep-me', X_OAUTH2_REFRESH_TOKEN: 'do-not-burn' },
          dataDir,
        ),
        { fetch: fetchImpl },
      );
    } catch (error) {
      caught = error;
    }
    expect(me).toBe(1);
    expect(tokenCalls).toBe(1);
    const message = caught instanceof Error ? caught.message : '';
    expect(message).toContain('invalid_grant');
    expect(message).toContain('is dead');
    expect(message).not.toContain('do-not-burn');
    expect(message).not.toContain('keep-me');
  });

  it('dedupes concurrent refreshes and still skips posting in dry-run', async () => {
    const dataDir = tempDir();
    const now = Date.now();
    writeFileSync(
      oauth2FilePath(dataDir),
      JSON.stringify({ accessToken: 'old', refreshToken: 'rotate-me', expiresAt: now - 1_000 }),
    );
    let tokenCalls = 0;
    let posts = 0;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fetchImpl: typeof fetch = async (url) => {
      if (String(url).includes('/oauth2/token')) {
        tokenCalls += 1;
        await gate;
        return json({ token_type: 'bearer', expires_in: 7200, access_token: 'fresh', refresh_token: 'rotated' });
      }
      if (String(url).includes('/2/tweets')) {
        posts += 1;
        return json({ data: { id: '1' } });
      }
      return json({ data: [] });
    };
    const creds = credentialsFromEnv(
      { X_CLIENT_ID: 'public', X_OAUTH2_REFRESH_TOKEN: 'env', X_BOT_USER_ID: '42', X_BOT_USERNAME: 'TapeVerify' },
      dataDir,
    );
    const { client } = await createXClient(creds, { fetch: fetchImpl, now: () => now, dryRun: true });
    const pending = Promise.all([client.listMentions(), client.listMentions(), client.reply('99', 'hello')]);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(tokenCalls).toBe(1);
    release();
    await pending;
    expect(tokenCalls).toBe(1);
    expect(posts).toBe(0);
    expect(JSON.parse(readFileSync(oauth2FilePath(dataDir), 'utf8')).refreshToken).toBe('rotated');
  });
});
