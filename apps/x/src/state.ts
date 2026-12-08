import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { emptyXState, type XState } from './types.js';

export function loadXState(file: string): XState {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<XState>;
    return {
      sinceId: parsed.sinceId,
      repliedIds: Array.isArray(parsed.repliedIds) ? parsed.repliedIds.filter((id) => typeof id === 'string') : [],
      spendDate: typeof parsed.spendDate === 'string' ? parsed.spendDate : undefined,
      spentUsd: typeof parsed.spentUsd === 'number' ? parsed.spentUsd : 0,
      authorCounts:
        parsed.authorCounts && typeof parsed.authorCounts === 'object'
          ? Object.fromEntries(
              Object.entries(parsed.authorCounts).filter((entry): entry is [string, number] => typeof entry[1] === 'number'),
            )
          : {},
      answeredTargets: Array.isArray(parsed.answeredTargets)
        ? parsed.answeredTargets.filter(
            (row): row is { key: string; at: number } =>
              !!row && typeof row.key === 'string' && typeof row.at === 'number' && Number.isFinite(row.at),
          )
        : [],
    };
  } catch {
    return emptyXState();
  }
}

export function saveXState(file: string, state: XState): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const body: XState = {
    repliedIds: state.repliedIds.slice(-2000),
    spentUsd: state.spentUsd ?? 0,
  };
  if (state.sinceId) body.sinceId = state.sinceId;
  if (state.spendDate) body.spendDate = state.spendDate;
  if (state.authorCounts && Object.keys(state.authorCounts).length > 0) body.authorCounts = state.authorCounts;
  if (state.answeredTargets && state.answeredTargets.length > 0) body.answeredTargets = state.answeredTargets;
  writeFileSync(file, `${JSON.stringify(body, null, 2)}\n`);
}
