export interface TapeAddress {
  parts: string[];
  path: string;
  key: string;
  display: string;
}

const TAPEKIT_HOST = /^(\d+(?:-\d+){1,2})\.tapekit\.org$/i;

function cleanPath(path: string): string {
  let value = path.trim().toLowerCase();
  if (!value || value === '/') return '';
  try {
    value = decodeURIComponent(value);
  } catch {
    // Keep the raw path when it is not valid percent-encoding.
  }
  return value.replace(/^\/+/, '').replace(/\/+$/, '').replace(/[?#].*$/, '');
}

function finish(parts: string[], path: string): TapeAddress | null {
  if (parts.length < 2 || parts.length > 3 || parts.some((part) => !/^\d+$/.test(part))) return null;
  const key = path ? `${parts.join('.')}/${path}` : parts.join('.');
  const head = parts.length === 2 ? `${parts[0]}.${parts[1]}.tape` : parts.join('.');
  const display = path ? `tape://${head}/${path}` : `tape://${head}`;
  return { parts, path, key, display };
}

export function parseTapeAddress(input: string): TapeAddress | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const hash = trimmed.match(/^#(\d+)@(\d+)$/);
  if (hash?.[1] && hash[2]) return finish([hash[1], hash[2]], '');

  let body = trimmed;
  if (/^web\+tape:\/\//i.test(body)) body = body.replace(/^web\+tape:\/\//i, 'tape://');
  if (/^tape:\/\//i.test(body)) {
    const rest = body.replace(/^tape:\/\//i, '');
    const slash = rest.indexOf('/');
    const host = (slash === -1 ? rest : rest.slice(0, slash)).replace(/\.tape$/i, '');
    const path = slash === -1 ? '' : cleanPath(rest.slice(slash));
    return finish(host.split('.'), path);
  }

  const bare = trimmed.match(/^(\d+(?:\.\d+){1,2})(?:\.tape)?(\/[^?#\s]*)?$/i);
  if (bare?.[1]) return finish(bare[1].split('.'), cleanPath(bare[2] ?? ''));
  return null;
}

export function tapeFromTapekitHost(host: string, pathname: string): TapeAddress | null {
  const match = stripLeadingWww(host).match(TAPEKIT_HOST);
  if (!match?.[1]) return null;
  return finish(match[1].split('-'), cleanPath(pathname));
}

function stripLeadingWww(host: string): string {
  return host.toLowerCase().replace(/^www\./, '');
}
