import type { Channel, Lang, RegistryEntry, VerifyResult } from './types.js';

export const X_LIMIT = 280;

export function detectLang(text: string): Lang {
  return /[\u3400-\u9fff]/.test(text) ? 'zh' : 'en';
}

export function resolveLang(preference: Lang | null | undefined, text: string): Lang {
  return preference ?? detectLang(text);
}

export function limitForX(text: string): string {
  return limitWeighted(text, X_LIMIT);
}

/** X counts CJK and emoji as two characters. */
export function xWeight(text: string): number {
  let total = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    const wide = cp > 0x2e7f || /\p{Extended_Pictographic}/u.test(ch);
    total += wide ? 2 : 1;
  }
  return total;
}

export function limitWeighted(text: string, limit = X_LIMIT): string {
  let out = '';
  let used = 0;
  for (const ch of text) {
    const weight = xWeight(ch);
    if (used + weight > limit) return used + 1 > limit ? out : `${out}…`;
    out += ch;
    used += weight;
  }
  return out;
}

export function defangHosts(text: string): string {
  return text
    .split('\n')
    .map((line) => (/^(Source:|来源：)/.test(line) ? line : line.replace(/([A-Za-z0-9-])\.([A-Za-z0-9-])/g, '$1[.]')))
    .join('\n');
}

/** Break hostname dots so X does not turn the reply into a $0.20 link post. */
export function breakLinkText(text: string): string {
  const stripped = text.replace(/https?:\/\//gi, '').replace(/\bwww\./gi, '');
  return stripped.replace(/([a-z0-9-])\.([a-z0-9-])/gi, '$1 . $2');
}

export function textHasLink(text: string): boolean {
  return /https?:\/\//i.test(text) || /\bwww\./i.test(text) || /[a-z0-9-]\.[a-z0-9-]/i.test(text);
}

function targetOf(result: VerifyResult): string {
  const n = result.normalized;
  if (n.kind === 'domain' && n.hadPunycode) return `${n.display} (punycode ${n.asciiHost})`;
  return n.display;
}

function method(result: VerifyResult, lang: Lang): string {
  const signal = result.signals.find((item) => item !== 'unverified' && item !== 'exact_match');
  const zh: Record<string, string> = {
    confusable: '形近字或数字替换',
    punycode: 'punycode 国际化域名',
    embedded_domain: '官方域名被嵌在别的域名里',
    tld_swap: '名字相同，顶级域名不同',
    transposition: '相邻字符对调',
    edit_distance: '品牌名差一个字符',
    affix: '官方名字后面加了词',
    handle_confusable: '形近字符',
    handle_suffix: '官方账号后面多了字符',
    handle_edit: '账号差一个字符',
    userinfo_decoy: '链接把官方名字放在 @ 前面，真正的主机是另一个',
    subdomain_match: '官方域名的子域名',
  };
  const en: Record<string, string> = {
    confusable: 'confusable character or digit swap',
    punycode: 'punycode/IDN',
    embedded_domain: 'official name embedded in another domain',
    tld_swap: 'same name, different top-level domain',
    transposition: 'adjacent characters swapped',
    edit_distance: 'one-character typo',
    affix: 'official name plus extra words',
    handle_confusable: 'confusable characters',
    handle_suffix: 'extra characters on the official handle',
    handle_edit: 'one-character typo',
    userinfo_decoy: 'official name hidden before the @',
    subdomain_match: 'subdomain of a registered domain',
  };
  const table = lang === 'zh' ? zh : en;
  return (signal && table[signal]) || (lang === 'zh' ? '与官方条目相似' : 'resembles an official entry');
}

function builderClause(role: string | undefined, lang: Lang): string | null {
  if (role === 'founder') return lang === 'zh' ? 'TapeOut 创始人' : 'TapeOut founder';
  if (role === 'foundation') return lang === 'zh' ? '社区基金会' : 'Community Foundation';
  if (role === 'affiliate-1') return lang === 'zh' ? '附属，第 1 批' : 'Affiliate, batch 1';
  if (role === 'affiliate-2') return lang === 'zh' ? '附属，第 2 批' : 'Affiliate, batch 2';
  if (role === 'affiliate-1-2') return lang === 'zh' ? '附属，第 1 与第 2 批' : 'Affiliate, batches 1 and 2';
  return null;
}

function resembled(result: VerifyResult): string {
  const entry = result.resembledEntry;
  if (!entry) return '';
  return entry.type === 'x_handle' ? `@${entry.value}` : entry.value;
}

function unverified(result: VerifyResult): boolean {
  return result.signals.includes('unverified') || result.matchedEntry?.verified === false;
}

function tapeIndexLine(result: VerifyResult, lang: Lang, short = false): string | null {
  const note = result.tapeIndex;
  if (!note) return null;
  const en = { verified: 'Verified', warning: 'Warning', risk: 'High risk' } as const;
  const zh = { verified: '已核验', warning: '警告', risk: '高风险' } as const;
  if (lang === 'zh') {
    const head = `TapeIndex 策展人说：${zh[note.verdict]}。`;
    return short ? head : `${head}${note.note} 证据：${note.evidenceUrl}`;
  }
  const head = `TapeIndex curators say: ${en[note.verdict]}.`;
  return short ? head : `${head} ${note.note} Evidence: ${note.evidenceUrl}`;
}

function sourceLine(result: VerifyResult, lang: Lang): string | null {
  const source = result.sources[0];
  if (!source) return null;
  return lang === 'zh' ? `来源：${source}` : `Source: ${source}`;
}

function shownTarget(result: VerifyResult, channel: Channel): string {
  const target = targetOf(result);
  if (channel !== 'telegram') return target;
  if (result.verdict === 'official' || result.verdict === 'community') return target;
  return target.replace(/\./g, '[.]');
}

function formatTelegram(result: VerifyResult, lang: Lang): string {
  const target = shownTarget(result, 'telegram');
  const entry = result.matchedEntry;
  const lines: string[] = [];
  const caveat = unverified(result);

  const built = builderClause(entry?.role, lang);
  if (result.verdict === 'official') {
    lines.push(caveat ? (lang === 'zh' ? '✅ 官方（名单未复核）' : '✅ OFFICIAL (unverified listing)') : lang === 'zh' ? '✅ 官方' : '✅ OFFICIAL');
    lines.push(entry ? `${target} — ${entry.name}` : target);
    if (entry?.role === 'founder') {
      lines.push(lang === 'zh' ? `${target} 是 TapeOut 创始人。` : `${target} is the TapeOut founder.`);
    } else {
      lines.push(
        lang === 'zh'
          ? caveat
            ? '名单里标成 TapeOut 团队的条目，但这条还没复核。使用前请打开来源自己确认。'
            : '这是 TapeOut 团队运营的。'
          : caveat
            ? 'Listed as run by the TapeOut team, but this row is not verified. Confirm the source before you trust it.'
            : 'Run by the TapeOut team.',
      );
    }
  } else if (result.verdict === 'community') {
    lines.push(caveat ? (lang === 'zh' ? '👥 社区项目（名单未复核）' : '👥 COMMUNITY (unverified listing)') : lang === 'zh' ? '👥 社区项目' : '👥 COMMUNITY');
    lines.push(entry ? `${target} — ${entry.name}` : target);
    if (built && entry?.role !== 'founder') {
      lines.push(
        lang === 'zh'
          ? `${target} 是已知的 TapeOut 建设者（${built}）。不是 TapeOut 团队。`
          : `${target} is a known TapeOut builder (${built}). Not the TapeOut team.`,
      );
    } else {
      lines.push(
        lang === 'zh'
          ? caveat
            ? '记成社区项目，但这条还没复核。不是 TapeOut 团队运营的。'
            : '已知的社区项目，不是 TapeOut 团队运营的。'
          : caveat
            ? 'Listed as a community project, but this row is not verified. Not run by the TapeOut team.'
            : 'Known community project. Not run by the TapeOut team.',
      );
    }
  } else if (result.verdict === 'scam') {
    lines.push(lang === 'zh' ? '🚨 已知诈骗' : '🚨 KNOWN SCAM');
    lines.push(entry ? `${target} — ${entry.name}` : target);
    lines.push(
      lang === 'zh'
        ? '这条在诈骗名单里。不要连接钱包，不要签名。'
        : 'This is on the known-scam list. Do not connect a wallet or sign anything.',
    );
  } else if (result.lookalike) {
    const like = resembled(result);
    lines.push(lang === 'zh' ? '⚠️ 仿冒警告' : '⚠️ LOOKALIKE');
    lines.push(
      lang === 'zh'
        ? `${target} 与 TapeOut 无关。`
        : `${target} is not an official TapeOut site or account.`,
    );
    lines.push(
      lang === 'zh'
        ? `它在模仿 ${like}（${method(result, lang)}）。`
        : `It imitates ${like} (${method(result, lang)}).`,
    );
    lines.push(
      lang === 'zh' ? '不要连接钱包，不要签名。' : 'Do not connect a wallet or sign a transaction.',
    );
    if (like) {
      lines.push(lang === 'zh' ? `最接近的官方条目：${like}` : `Closest official entry: ${like}`);
    }
  } else if (result.signals.includes('unparseable')) {
    lines.push(lang === 'zh' ? '无法识别' : 'UNRECOGNIZED');
    lines.push(
      lang === 'zh'
        ? '没有找到网站、X 账号或合约地址。'
        : 'No website, X account, or contract address was found.',
    );
  } else {
    lines.push(lang === 'zh' ? '➖ 未收录' : '➖ UNRELATED');
    lines.push(
      lang === 'zh'
        ? `${target} 不在 TapeOut 名单里。`
        : `${target} is not in the TapeOut registry.`,
    );
    lines.push(
      lang === 'zh'
        ? '这只说明名单没有这条记录，不能单独当成诈骗结论。'
        : 'That only means there is no listing. It is not, by itself, a scam verdict.',
    );
  }

  const curator = result.verdict === 'official' ? null : tapeIndexLine(result, lang);
  if (curator) lines.push(curator);
  const source = sourceLine(result, lang);
  if (source) lines.push(source);
  return lines.join('\n');
}

function xFull(result: VerifyResult, lang: Lang): string {
  const target = targetOf(result);
  const like = resembled(result);
  const built = builderClause(result.matchedEntry?.role, lang);
  const flag = unverified(result);
  if (result.verdict === 'official') {
    if (result.matchedEntry?.role === 'founder') {
      return lang === 'zh' ? `✅ ${target} 是 TapeOut 创始人。` : `✅ ${target} is the TapeOut founder.`;
    }
    return lang === 'zh'
      ? `✅ ${target} 是官方${flag ? '（未复核）' : ''}。`
      : `✅ ${target} is OFFICIAL${flag ? ' (unverified)' : ''}.`;
  }
  if (result.verdict === 'community') {
    if (built) {
      return lang === 'zh'
        ? `👥 ${target} 是已知建设者（${built}）。不是 TapeOut 团队。`
        : `👥 ${target} is a known TapeOut builder (${built}). Not the TapeOut team.`;
    }
    return lang === 'zh'
      ? `👥 ${target} 是社区项目，不是 TapeOut 团队。`
      : `👥 ${target} is a community project, not the TapeOut team.`;
  }
  if (result.verdict === 'scam') {
    return lang === 'zh' ? `🚨 ${target} 是已知诈骗。不要连接钱包。` : `🚨 ${target} is a KNOWN SCAM. Don't connect a wallet.`;
  }
  if (result.lookalike) {
    return lang === 'zh'
      ? `⚠️ ${target} 是仿冒 ${like}，不是官方。不要连接钱包。`
      : `⚠️ ${target} is a LOOKALIKE of ${like}, not official. Don't connect a wallet.`;
  }
  if (result.signals.includes('unparseable')) {
    return lang === 'zh' ? '没有找到要核对的网站或 @账号。' : 'No URL or @handle found to check.';
  }
  return lang === 'zh' ? `➖ ${target} 未收录。` : `➖ ${target} is not in the TapeOut registry.`;
}

function xCompact(result: VerifyResult, lang: Lang): string {
  const target = targetOf(result);
  const like = resembled(result);
  if (result.verdict === 'official') return lang === 'zh' ? `✅ ${target} 官方` : `✅ ${target} official`;
  if (result.verdict === 'community') return lang === 'zh' ? `👥 ${target} 社区` : `👥 ${target} community`;
  if (result.verdict === 'scam') return lang === 'zh' ? `🚨 ${target} 诈骗` : `🚨 ${target} scam`;
  if (result.lookalike) return lang === 'zh' ? `⚠️ ${target} 仿冒 ${like}` : `⚠️ ${target} LOOKALIKE, imitates ${like}`;
  if (result.signals.includes('unparseable')) return lang === 'zh' ? '无法识别' : 'Unrecognized';
  return lang === 'zh' ? `➖ ${target} 未收录` : `➖ ${target} unrelated`;
}

function finishXText(text: string, includeLinks: boolean): string {
  const safe = text.replace(/@/g, '＠');
  return includeLinks ? safe : breakLinkText(safe);
}

function xPiece(result: VerifyResult, lang: Lang, includeLinks: boolean, compact: boolean): string {
  const body = compact ? xCompact(result, lang) : xFull(result, lang);
  const source = !compact && includeLinks ? result.sources[0] : '';
  return finishXText(source ? `${body} ${source}` : body, includeLinks);
}

function severityRank(result: VerifyResult): number {
  if (result.verdict === 'scam' || result.lookalike) return 0;
  if (result.verdict === 'unrelated') return 1;
  if (result.verdict === 'community') return 2;
  return 3;
}

function fitsWeight(text: string, limit = X_LIMIT): boolean {
  return xWeight(text) <= limit;
}

function trimToWords(text: string, limit = X_LIMIT): string {
  if (fitsWeight(text, limit)) return text;
  let out = '';
  for (const word of text.split(' ')) {
    const next = out ? `${out} ${word}` : word;
    if (!fitsWeight(next, limit)) break;
    out = next;
  }
  if (out) return out;
  let cut = '';
  for (const ch of text) {
    if (!fitsWeight(cut + ch, limit)) break;
    cut += ch;
  }
  return cut;
}

function packX(results: VerifyResult[], lang: Lang, includeLinks: boolean): string {
  const ordered = results
    .map((result, index) => ({ result, index }))
    .sort((a, b) => severityRank(a.result) - severityRank(b.result) || a.index - b.index)
    .map((item) => item.result);
  const full = ordered.map((result) => xPiece(result, lang, includeLinks, false));
  const compact = ordered.map((result) => xPiece(result, lang, includeLinks, true));
  const chosen: string[] = [];
  const join = (items: string[], extra: number) => {
    const suffix = extra > 0 ? ` +${extra} more` : '';
    return `${items.join(' | ')}${suffix}`;
  };
  for (let i = 0; i < full.length; i++) {
    const extraAfter = full.length - (i + 1);
    const fullText = join([...chosen, full[i] ?? ''], extraAfter);
    if (fitsWeight(fullText)) {
      chosen.push(full[i] ?? '');
      continue;
    }
    const compactText = join([...chosen, compact[i] ?? ''], extraAfter);
    if (fitsWeight(compactText)) {
      chosen.push(compact[i] ?? '');
      continue;
    }
    const dropped = full.length - i;
    const stopped = join(chosen, dropped);
    if (chosen.length > 0 && fitsWeight(stopped)) return stopped;
    return trimToWords(compact[i] || full[i] || '');
  }
  return join(chosen, 0);
}

function formatX(result: VerifyResult, lang: Lang, includeLinks: boolean): string {
  return xPiece(result, lang, includeLinks, false);
}

export function formatVerdict(result: VerifyResult, opts: { lang: Lang; channel: Channel; includeLinks?: boolean }): string {
  return opts.channel === 'x' ? formatX(result, opts.lang, opts.includeLinks === true) : formatTelegram(result, opts.lang);
}

export function formatVerdicts(
  results: VerifyResult[],
  opts: { lang: Lang; channel: Channel; includeLinks?: boolean },
): string {
  if (results.length === 0) {
    return opts.lang === 'zh'
      ? '没有找到要核对的网站或 @账号。'
      : 'No URL or @handle found to check.';
  }
  if (opts.channel === 'x') return packX(results, opts.lang, opts.includeLinks === true);
  const shown = results.slice(0, 10);
  const rendered = shown.map((result) => formatVerdict(result, opts));
  const more =
    results.length > shown.length
      ? opts.lang === 'zh'
        ? `\n另有 ${results.length - shown.length} 项未展开。`
        : `\n+${results.length - shown.length} more`
      : '';
  if (shown.length === 1 && !more) {
    return rendered[0] ?? '';
  }
  const header = opts.lang === 'zh' ? `共检查 ${results.length} 项` : `Checked ${results.length} items`;
  const body = `${header}\n\n${rendered.join('\n\n')}${more}`;
  return body.length > 4000 ? `${body.slice(0, 3990)}…` : body;
}

export function formatHelp(lang: Lang): string {
  if (lang === 'zh') {
    return [
      'TapeVerify 用来核对网站、X 账号、tape:// 地址或合约是不是 TapeOut 的。',
      '/verify <链接或@账号>  也可以用 /check',
      '/official  查看官方入口',
      '/lang zh|en  切换语言',
      '/autocheck on|off  群管理员：只在仿冒或已知诈骗时自动回复',
      '判定：官方 / 社区项目 / 未收录。仿冒会在未收录上额外警告。',
      '每条名单记录都会附上来源链接。',
      '群里自动检查需要在 BotFather 把 Privacy mode 关掉，否则机器人看不到普通消息。',
    ].join('\n');
  }
  return [
    'TapeVerify checks whether a website, X account, tape:// address, or contract belongs to TapeOut.',
    '/verify <url or @handle>  (alias /check)',
    '/official  list official entries',
    '/lang zh|en  set the reply language',
    '/autocheck on|off  group admins: reply only to lookalikes and known scams',
    'Verdicts: official, community, or unrelated. Lookalike is an extra warning on unrelated.',
    'Every listing includes its source link.',
    'Auto-check in groups needs BotFather privacy mode turned off, or the bot cannot see ordinary messages.',
  ].join('\n');
}

export function formatOfficialList(entries: RegistryEntry[], lang: Lang): string {
  const official = entries.filter((entry) => entry.category === 'official');
  const sections: Array<{ title: string; type: RegistryEntry['type'] }> =
    lang === 'zh'
      ? [
          { title: '域名', type: 'domain' },
          { title: 'X 账号', type: 'x_handle' },
          { title: '合约', type: 'contract' },
        ]
      : [
          { title: 'Domains', type: 'domain' },
          { title: 'X accounts', type: 'x_handle' },
          { title: 'Contracts', type: 'contract' },
        ];
  const lines: string[] = [lang === 'zh' ? 'TapeOut 官方条目' : 'Official TapeOut entries', ''];
  for (const section of sections) {
    const rows = official.filter((entry) => entry.type === section.type);
    if (rows.length === 0) continue;
    lines.push(section.title);
    for (const entry of rows) {
      const value = entry.type === 'x_handle' ? `@${entry.value}` : entry.value;
      const flag = entry.verified ? '' : lang === 'zh' ? '（未复核）' : ' (unverified)';
      lines.push(`• ${value} — ${entry.name}${flag}`);
      lines.push(`  ${entry.source_url}`);
    }
    lines.push('');
  }
  lines.push(
    lang === 'zh'
      ? '子域名算在对应的官方域名下面。社区项目不在这张表里。'
      : 'Subdomains count as the official domain they sit on. Community projects are not in this list.',
  );
  const text = lines.join('\n').trim();
  return text.length > 3900 ? `${text.slice(0, 3900)}…` : text;
}

export function formatNoTarget(lang: Lang): string {
  return lang === 'zh'
    ? '用法：/verify <链接或@账号>'
    : 'Usage: /verify <url or @handle>';
}
