import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { RateLimitError } from './errors.js';

export const OAUTH2_TOKEN_URL = 'https://api.x.com/2/oauth2/token';
export const X_API_ORIGIN = 'https://api.x.com';
/** Refresh a little early so a request does not race the two-hour expiry. */
export const OAUTH2_REFRESH_SKEW_MS = 60_000;

export type XAuthMode = 'oauth2' | 'oauth1' | 'none';

export interface OAuth2Store {
  accessToken: string;
  refreshToken: string;
  /** Unix epoch milliseconds. 0 means the access token age is unknown. */
  expiresAt: number;
}

export interface OAuth2Config {
  clientId: string;
  clientSecret?: string;
  accessToken: string;
  refreshToken: string;
  expiresAt?: number;
  file: string;
}

export interface OAuth2Options {
  fetch?: typeof fetch;
  now?: () => number;
}

export function selectXAuth(env: NodeJS.ProcessEnv): XAuthMode {
  if (env.X_OAUTH2_REFRESH_TOKEN?.trim() || env.X_OAUTH2_ACCESS_TOKEN?.trim()) return 'oauth2';
  if (env.X_API_KEY?.trim() && env.X_API_SECRET?.trim() && env.X_ACCESS_TOKEN?.trim() && env.X_ACCESS_SECRET?.trim()) {
    return 'oauth1';
  }
  return 'none';
}

export function oauth2FilePath(dataDir: string): string {
  return path.join(dataDir, 'x-oauth2.json');
}

export function readOAuth2Store(file: string): OAuth2Store | null {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<OAuth2Store>;
    const accessToken = typeof parsed.accessToken === 'string' ? parsed.accessToken : '';
    const refreshToken = typeof parsed.refreshToken === 'string' ? parsed.refreshToken : '';
    const expiresAt = typeof parsed.expiresAt === 'number' && Number.isFinite(parsed.expiresAt) ? parsed.expiresAt : 0;
    if (!accessToken && !refreshToken) return null;
    return { accessToken, refreshToken, expiresAt };
  } catch {
    return null;
  }
}

/** Write the rotated tokens without leaving a world-readable file. Prefer this over env on the next start. */
export function writeOAuth2Store(file: string, store: OAuth2Store): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  const body = `${JSON.stringify(store)}\n`;
  writeFileSync(tmp, body, { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, file);
  chmodSync(file, 0o600);
}

function resolveInitialStore(config: OAuth2Config): OAuth2Store {
  const saved = readOAuth2Store(config.file);
  if (saved) return saved;
  return {
    accessToken: config.accessToken,
    refreshToken: config.refreshToken,
    expiresAt: config.expiresAt ?? 0,
  };
}

export class OAuth2RefreshError extends Error {
  readonly code: string;

  constructor(status: number, code: string, description: string) {
    const detail = [code, description].filter(Boolean).join(': ');
    super(detail ? `X OAuth2 token refresh failed (HTTP ${status}): ${detail}` : `X OAuth2 token refresh failed (HTTP ${status})`);
    this.name = 'OAuth2RefreshError';
    this.code = code;
  }
}

export function refreshNeedsReauth(error: unknown): boolean {
  return error instanceof OAuth2RefreshError && (error.code === 'invalid_client' || error.code === 'invalid_grant');
}

function redact(text: string, secrets: string[]): string {
  let out = text;
  for (const secret of secrets) {
    if (secret.length >= 4) out = out.split(secret).join('[redacted]');
  }
  return out.slice(0, 300);
}

async function refreshError(response: Response, secrets: string[]): Promise<OAuth2RefreshError> {
  let code = '';
  let description = '';
  try {
    const body = (await response.json()) as { error?: unknown; error_description?: unknown };
    if (typeof body.error === 'string') code = body.error;
    if (typeof body.error_description === 'string') description = body.error_description;
  } catch {
    // A non-JSON body has no error fields to surface.
  }
  return new OAuth2RefreshError(response.status, redact(code, secrets), redact(description, secrets));
}

export class OAuth2Session {
  private accessToken: string;
  private refreshToken: string;
  private expiresAt: number;
  private inflight: Promise<void> | null = null;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  constructor(
    private readonly config: OAuth2Config,
    opts?: OAuth2Options,
  ) {
    const initial = resolveInitialStore(config);
    this.accessToken = initial.accessToken;
    this.refreshToken = initial.refreshToken;
    this.expiresAt = initial.expiresAt;
    this.fetchImpl = opts?.fetch ?? fetch;
    this.now = opts?.now ?? Date.now;
  }

  needsRefresh(): boolean {
    if (!this.refreshToken) return false;
    if (!this.accessToken) return true;
    // Unknown expiry: send the access token we already have. Refresh only after a 401.
    if (!this.expiresAt) return false;
    return this.expiresAt <= this.now() + OAUTH2_REFRESH_SKEW_MS;
  }

  async ensureFresh(): Promise<void> {
    if (!this.needsRefresh()) return;
    await this.forceRefresh();
  }

  /** One refresh at a time. Later callers share the in-flight promise so the refresh token rotates once. */
  async forceRefresh(): Promise<void> {
    if (this.inflight) return this.inflight;
    this.inflight = this.pull().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  async request(url: string, init: RequestInit = {}, retry = true): Promise<Response> {
    await this.ensureFresh();
    const headers = new Headers(init.headers);
    if (this.accessToken) headers.set('Authorization', `Bearer ${this.accessToken}`);
    const response = await this.fetchImpl(url, { ...init, headers });
    if (response.status === 401 && retry && this.refreshToken) {
      await this.forceRefresh();
      return this.request(url, init, false);
    }
    if (response.status === 429) {
      const reset = Number(response.headers.get('x-rate-limit-reset'));
      throw new RateLimitError(Number.isFinite(reset) && reset > 0 ? reset * 1000 : this.now() + 60_000);
    }
    return response;
  }

  async requestOk(url: string, init?: RequestInit): Promise<Response> {
    const response = await this.request(url, init);
    if (!response.ok) throw new Error(`X API request failed (HTTP ${response.status})`);
    return response;
  }

  private async pull(): Promise<void> {
    if (!this.refreshToken) throw new Error('X_OAUTH2_REFRESH_TOKEN is required to refresh an OAuth 2.0 user token');
    if (!this.config.clientId) throw new Error('X_CLIENT_ID is required to refresh an OAuth 2.0 user token');
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: this.refreshToken,
    });
    const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded' };
    if (this.config.clientSecret) {
      headers.Authorization = `Basic ${Buffer.from(`${this.config.clientId}:${this.config.clientSecret}`).toString('base64')}`;
    } else {
      body.set('client_id', this.config.clientId);
    }
    const response = await this.fetchImpl(OAUTH2_TOKEN_URL, { method: 'POST', headers, body: body.toString() });
    if (response.status === 429) {
      const reset = Number(response.headers.get('x-rate-limit-reset'));
      throw new RateLimitError(Number.isFinite(reset) && reset > 0 ? reset * 1000 : this.now() + 60_000);
    }
    if (!response.ok) {
      throw await refreshError(response, [this.accessToken, this.refreshToken, this.config.clientSecret ?? '']);
    }
    const parsed = (await response.json()) as { access_token?: unknown; refresh_token?: unknown; expires_in?: unknown };
    if (typeof parsed.access_token !== 'string' || !parsed.access_token) {
      throw new Error('X OAuth2 token refresh returned no access token');
    }
    const expiresIn = typeof parsed.expires_in === 'number' && parsed.expires_in > 0 ? parsed.expires_in : 7200;
    this.accessToken = parsed.access_token;
    if (typeof parsed.refresh_token === 'string' && parsed.refresh_token) this.refreshToken = parsed.refresh_token;
    this.expiresAt = this.now() + expiresIn * 1000;
    writeOAuth2Store(this.config.file, {
      accessToken: this.accessToken,
      refreshToken: this.refreshToken,
      expiresAt: this.expiresAt,
    });
  }
}

export function createOAuth2Session(config: OAuth2Config, opts?: OAuth2Options): OAuth2Session {
  return new OAuth2Session(config, opts);
}
