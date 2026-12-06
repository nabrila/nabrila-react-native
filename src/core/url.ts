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
const isPcharOrQ = (c: number): boolean =>
  (c >= 0x41 && c <= 0x5a) || // A-Z
  (c >= 0x61 && c <= 0x7a) || // a-z
  (c >= 0x30 && c <= 0x39) || // 0-9
  c === 0x2d || // -
  c === 0x2e || // .
  c === 0x5f || // _
  c === 0x7e || // ~
  c === 0x21 || // !
  c === 0x24 || // $
  c === 0x26 || // &
  c === 0x27 || // '
  c === 0x28 || // (
  c === 0x29 || // )
  c === 0x2a || // *
  c === 0x2b || // +
  c === 0x2c || // ,
  c === 0x3b || // ;
  c === 0x3d || // =
  c === 0x3a || // :
  c === 0x40 || // @
  c === 0x2f || // /
  c === 0x3f; // ?

const isHex = (c: number): boolean =>
  (c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);

/** Percent-encodes what a path or query may not hold and upper-cases existing escapes. */
function normalizeEscapes(value: string): string {
  const n = value.length;
  let out = '';
  let cleanStart = 0;
  for (let i = 0; i < n; i++) {
    const code = value.charCodeAt(i);
    if (code === 0x25 /* % */) {
      if (i + 2 < n && isHex(value.charCodeAt(i + 1)) && isHex(value.charCodeAt(i + 2))) {
        const c1 = value.charCodeAt(i + 1);
        const c2 = value.charCodeAt(i + 2);
        if ((c1 >= 0x61 && c1 <= 0x66) || (c2 >= 0x61 && c2 <= 0x66)) {
          out += value.slice(cleanStart, i) + value.slice(i, i + 3).toUpperCase();
          cleanStart = i + 3;
        }
        i += 2;
      } else {
        out += value.slice(cleanStart, i) + '%25';
        cleanStart = i + 1;
      }
    } else if (!isPcharOrQ(code)) {
      const point = value.codePointAt(i) ?? 0;
      const text = String.fromCodePoint(point);
      const step = point > 0xffff ? 2 : 1;
      let encoded = '';
      for (const b of utf8(text)) {
        encoded += `%${b.toString(16).toUpperCase().padStart(2, '0')}`;
      }
      out += value.slice(cleanStart, i) + encoded;
      if (step === 2) i++;
      cleanStart = i + 1;
    }
  }
  if (cleanStart === 0) return value;
  return out + value.slice(cleanStart);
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
