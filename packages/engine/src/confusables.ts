const ZERO_WIDTH = /[\u200B-\u200D\uFEFF\u2060]/g;

/**
 * Characters that are routinely swapped into lookalike hostnames and handles.
 * Latin i and l collapse together so TapeOutWorId matches TapeOutWorld.
 * Applied only while comparing candidates to registry entries, never for display.
 */
const CONFUSABLE: Record<string, string> = {
  '0': 'o',
  '1': 'l',
  '3': 'e',
  '4': 'a',
  '|': 'l',
  '!': 'l',
  i: 'l',
  '\u0131': 'l',
  '\u0430': 'a',
  '\u03b1': 'a',
  '\u0435': 'e',
  '\u043e': 'o',
  '\u03bf': 'o',
  '\u0440': 'p',
  '\u03c1': 'p',
  '\u0441': 'c',
  '\u0443': 'y',
  '\u0445': 'x',
  '\u0456': 'l',
  '\u0455': 's',
  '\u04bb': 'h',
  '\u0501': 'd',
  '\u043a': 'k',
  '\u0442': 't',
  '\u03c4': 't',
  '\u043c': 'm',
  '\u0432': 'b',
  '\u043d': 'h',
  '\u0458': 'j',
  '\u0261': 'g',
};

export function foldConfusable(input: string): string {
  const stripped = input.normalize('NFKD').replace(/\p{M}/gu, '');
  const folded = stripped.normalize('NFKC').toLowerCase().replace(ZERO_WIDTH, '');
  let out = '';
  for (const ch of folded) out += CONFUSABLE[ch] ?? ch;
  return out.replace(/rn/g, 'm').replace(/vv/g, 'w').replace(/cl/g, 'd');
}

export function skeletonHandle(handle: string): string {
  return foldConfusable(handle).replace(/[_.-]/g, '');
}

export function stripSeparators(handle: string): string {
  return handle.normalize('NFKC').toLowerCase().replace(ZERO_WIDTH, '').replace(/[_.-]/g, '');
}
