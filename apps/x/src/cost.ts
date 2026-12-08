import type { XState } from './types.js';

/** Pay-per-use prices checked against docs.x.com in December 2026. */
export const MENTION_READ_USD = 0.001;
/** Standard user-read rate. Author objects from expansions=author_id are billed at this rate, not the owned-read rate. */
export const USER_READ_USD = 0.01;
export const REPLY_USD = 0.01;
export const URL_REPLY_USD = 0.2;
/** POST /2/oauth2/token is not an X usage charge. The mention and reply caps are unchanged. */
export const TOKEN_REFRESH_USD = 0;
export const DEFAULT_DAILY_CAP_USD = 1;
export const DEFAULT_POLL_INTERVAL_MS = 120_000;

export function utcDay(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function rollSpend(state: XState, now = new Date()): void {
  const day = utcDay(now);
  if (state.spendDate !== day) {
    state.spendDate = day;
    state.spentUsd = 0;
    state.authorCounts = {};
  }
  if (!state.authorCounts) state.authorCounts = {};
  if (state.spentUsd == null || Number.isNaN(state.spentUsd)) state.spentUsd = 0;
}

export function readCostUsd(posts: number, authors: number): number {
  return posts * MENTION_READ_USD + authors * USER_READ_USD;
}

export function replyCostUsd(text: string): number {
  return textHasUrl(text) ? URL_REPLY_USD : REPLY_USD;
}

export function textHasUrl(text: string): boolean {
  return /https?:\/\//i.test(text) || /\bwww\./i.test(text) || /[a-z0-9-]\.[a-z0-9-]/i.test(text);
}

export function isSummoned(text: string, botUsername: string | undefined): boolean {
  const name = botUsername?.replace(/^@/, '').trim();
  if (!name) return false;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\w])@${escaped}\\b`, 'i').test(text);
}
