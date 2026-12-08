export function levenshtein(a: string, b: string): number {
  const s = [...a];
  const t = [...b];
  if (s.length === 0) return t.length;
  if (t.length === 0) return s.length;
  let prev = Array.from({ length: t.length + 1 }, (_, j) => j);
  for (let i = 1; i <= s.length; i++) {
    const cur = [i];
    for (let j = 1; j <= t.length; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      cur[j] = Math.min((cur[j - 1] ?? 0) + 1, (prev[j] ?? 0) + 1, (prev[j - 1] ?? 0) + cost);
    }
    prev = cur;
  }
  return prev[t.length] ?? 0;
}

export function isAdjacentTransposition(a: string, b: string): boolean {
  if (a.length !== b.length || a === b) return false;
  const left = [...a];
  const right = [...b];
  const diffs: number[] = [];
  for (let i = 0; i < left.length; i++) {
    if (left[i] !== right[i]) diffs.push(i);
  }
  if (diffs.length !== 2) return false;
  const i = diffs[0] ?? 0;
  const j = diffs[1] ?? 0;
  if (j !== i + 1) return false;
  return left[i] === right[j] && left[j] === right[i];
}
