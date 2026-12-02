import { utf8 } from './utf8.ts';

/**
 * A small URL reader that behaves like Dart's `Uri.parse` for the parts the SDK needs. The
 * WHATWG `URL` is not used: Hermes ships an incomplete one, and it hides whether a port was
 * written. Anything that is not an absolute `scheme://host…` URL is `null`.
 */

export type ParsedUrl = {
  scheme: string;
  /** Lowercase, without the brackets of an IPv6 literal. */
  host: string;
  /** `null` when absent or when it is the default of the scheme. */
  port: number | null;
  /** Percent-normalized, dot segments removed. Empty when the URL has none. */
  path: string;
  /** Raw query without the `?`, or `null` when the URL has no `?`. */
  query: string | null;
};

const DEFAULT_PORTS: Record<string, number> = { http: 80, https: 443 };
const ABSOLUTE = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/([^/?#]*)([^?#]*)(?:\?([^#]*))?(?:#.*)?$/s;
const PCHAR = /[A-Za-z0-9\-._~!$&'()*+,;=:@/]/;

/** Percent-encodes what a path or query may not hold and upper-cases existing escapes. */
function normalizeEscapes(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i++) {
    const char = value.charAt(i);
    if (char === '%' && /^%[0-9A-Fa-f]{2}/.test(value.slice(i, i + 3))) {
      out += value.slice(i, i + 3).toUpperCase();
      i += 2;
    } else if (PCHAR.test(char) || char === '?' || char === '%') {
      out += char === '%' ? '%25' : char;
    } else {
      const point = value.codePointAt(i) ?? 0;
      const text = String.fromCodePoint(point);
      if (point > 0xffff) i++;
      out += [...utf8(text)]
        .map((b) => `%${b.toString(16).toUpperCase().padStart(2, '0')}`)
        .join('');
    }
  }
  return out;
}

function removeDotSegments(path: string): string {
  if (!path.includes('.')) return path;
  const out: string[] = [];
  const parts = path.split('/');
  parts.forEach((part, index) => {
    const last = index === parts.length - 1;
    if (part === '..') {
      if (out.length > 1) out.pop();
      if (last) out.push('');
    } else if (part === '.') {
      if (last) out.push('');
    } else {
      out.push(part);
    }
  });
  return out.join('/');
}

export function parseUrl(text: string): ParsedUrl | null {
  const match = ABSOLUTE.exec(text.trim());
  if (!match) return null;
  const [, scheme = '', authority = '', rawPath = '', rawQuery] = match;
  const at = authority.lastIndexOf('@');
  const hostPort = at < 0 ? authority : authority.slice(at + 1);
  const hostMatch = /^(\[[^\]]*\]|[^:]*)(?::(\d*))?$/.exec(hostPort);
  if (!hostMatch) return null;
  const rawHost = hostMatch[1] ?? '';
  const host = (rawHost.startsWith('[') ? rawHost.slice(1, -1) : rawHost).toLowerCase();
  if (host === '') return null;
  const portText = hostMatch[2];
  const written = portText ? Number(portText) : null;
  if (written !== null && written > 65535) return null;
  const lowerScheme = scheme.toLowerCase();
  const port = written === DEFAULT_PORTS[lowerScheme] ? null : written;
  const path = removeDotSegments(normalizeEscapes(rawPath));
  return {
    scheme: lowerScheme,
    host,
    port,
    path,
    query: rawQuery === undefined ? null : normalizeEscapes(rawQuery),
  };
}

/** `scheme://host[:port]` as Dart prints it, IPv6 hosts back in brackets. */
export const originOf = (url: ParsedUrl): string =>
  `${url.scheme}://${url.host.includes(':') ? `[${url.host}]` : url.host}${
    url.port === null ? '' : `:${url.port}`
  }`;
