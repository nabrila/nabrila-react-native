/**
 * What is redacted before anything leaves memory. A port of the Flutter SDK's `redaction.dart`:
 * `test/fixtures/redaction.json` holds the cases both SDKs must answer the same way.
 */

import { clip } from './clip.ts';
import { utf8 } from './utf8.ts';
import { originOf, parseUrl } from './url.ts';

/** Placeholder that replaces anything sensitive. */
export const REDACTED = '[REDACTED]';

const MAX_BODY_PREVIEW = 8000;
const MAX_PARSED_BODY = 200_000;
const MAX_HEADERS = 50;
const MAX_HEADER_VALUE = 1000;
/** How far the comma that ends the header of a `data:` URL is looked for. */
const MAX_DATA_HEADER = 256;
/** How far past what is kept a long text is still read, so a secret at the edge is seen whole. */
const CUT_MARGIN = 4096;
/** A cut body must give this much past the preview before its first characters can be trusted. */
const CUT_SLACK = 1000;
const MAX_CACHED_NAMES = 256;
const MAX_CACHED_NAME_LENGTH = 64;

const SENSITIVE_PARTS_RE =
  /authorization|cookie|token|password|passwd|passcode|secret|api_key|api-key|apikey|private_key|private-key|privatekey|access_key|access-key|accesskey|session|credential|signature|jwt|bearer|csrf|xsrf|x-auth/i;

const isLowerOrDigit = (c: number): boolean => (c >= 0x61 && c <= 0x7a) || (c >= 0x30 && c <= 0x39);
const isUpper = (c: number): boolean => c >= 0x41 && c <= 0x5a;
const isAlnum = (c: number): boolean => isLowerOrDigit(c) || isUpper(c);

const SENSITIVE_WORD = /^(?:otp|cvv|cvc|cpf|dni|curp|pin|ssn|sig)\d*$/i;

/** Query names that carry a credential only in a URL: the OAuth `code` and the `key` of some APIs. */
const SENSITIVE_QUERY_NAMES = new Set(['code', 'key']);

/** Headers whose value is a URL: they are cleaned like one, not dropped. */
const URL_HEADERS = new Set(['location', 'content-location', 'referer']);

/** The same header and key names come back on every call. */
const judged = new Map<string, boolean>();

/** True for names like `Authorization`, `access_token`, `x-api-key`, `JSESSIONID` or `cvv`. */
export function isSensitiveName(name: string): boolean {
  if (name.length > MAX_CACHED_NAME_LENGTH) return judgeName(name);
  let sensitive = judged.get(name);
  if (sensitive === undefined) {
    sensitive = judgeName(name);
    if (judged.size >= MAX_CACHED_NAMES) judged.clear();
    judged.set(name, sensitive);
  }
  return sensitive;
}

function judgeName(name: string): boolean {
  if (SENSITIVE_PARTS_RE.test(name)) return true;
  const n = name.length;
  let i = 0;
  while (i < n) {
    while (i < n && !isAlnum(name.charCodeAt(i))) i++;
    if (i >= n) break;
    const start = i;
    i++;
    while (i < n) {
      const c = name.charCodeAt(i);
      if (!isAlnum(c)) break;
      if (isUpper(c) && isLowerOrDigit(name.charCodeAt(i - 1))) break;
      i++;
    }
    const len = i - start;
    if (len >= 3 && SENSITIVE_WORD.test(name.slice(start, i))) return true;
  }
  return false;
}

const LONG_TOKEN = /^[A-Za-z0-9_-]{24,}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Lookbehind: a match starts only where a run of local-part characters starts. Without it a long
 * run with no `@` was rescanned from every position.
 */
const EMAIL =
  /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;

const EMAIL_TEST =
  /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/;
const AUTH_SCHEME_TEST = /\b(Bearer|Basic)\s+[A-Za-z0-9\-._~+/]{8,}=*/i;

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

const HAS_DIGIT = /[0-9]/;
const HAS_LETTER = /[A-Za-z]/;

function looksLikeSecret(text: string): boolean {
  const token =
    LONG_TOKEN.test(text) && !UUID.test(text) && HAS_DIGIT.test(text) && HAS_LETTER.test(text);
  const jwt = text.startsWith('eyJ') && text.includes('.');
  return (
    token || jwt || EMAIL_TEST.test(text) || AUTH_SCHEME_TEST.test(text) || dataUrlAt(text) >= 0
  );
}

/**
 * A `data:` URL inside a text, written as it is or percent-encoded: its header, and the file in it.
 * Base64 goes on over line breaks (Android wraps it at 76 characters); any other file ends at a space
 * or a quote or, when it is markup nobody encoded, with the line.
 */
const DATA_URL =
  /(data(?::|%3a)[^,:\r\n"'<>]{0,250}?(?:;|%3b) ?base64 ?(?:,|%2c))(?:[\w+/=%\\-]+(?:\s+[\w+/=%\\-]{16,})*|(?:\s+[\w+/=%\\-]{16,})+)|(data(?::|%3a)[a-z][\w.+-]{0,63}(?:\\{0,3}\/|%2f)[\w.+-]{1,127}(?:(?:;|%3b)[^,:\r\n"'<>]{0,200}?)?(?:,|%2c))(?:[^\s"'<]+(?:<[^\r\n]*)?|<[^\r\n]*)/gi;

/** The shortest text with one: `data:a/b,c`. */
const MIN_DATA_URL = 10;

/**
 * Most texts have none: the pattern is only tried on one that may. This runs on every text, so one
 * without `:` (`colon`) or `%` costs a single scan.
 */
const mayHoldDataUrl = (text: string, colon: boolean): boolean =>
  text.length >= MIN_DATA_URL &&
  ((colon && (text.includes('ata:') || text.includes('ATA:'))) ||
    (text.includes('%') && (text.includes('ata%3') || text.includes('ATA%3'))));

const dataUrlAt = (text: string): number =>
  text.length >= MIN_DATA_URL && mayHoldDataUrl(text, text.includes(':'))
    ? text.search(DATA_URL)
    : -1;

/**
 * A path segment that is a credential or a person, not a route: a JWT, a long mixed token (reset
 * links, API keys) or an email. `/users/42/orders` and `/orders/<uuid>` stay as they are.
 */
export function redactSegment(segment: string): string {
  return looksLikeSecret(decode(segment)) ? REDACTED : segment;
}

/** A path with those segments redacted. A `data:` URL in it has slashes of its own, so it ends there. */
export function redactPath(path: string): string {
  const segments = path.split('/').map(redactSegment);
  const at = dataUrlAt(path);
  if (at < 0) return segments.join('/');
  return [...segments.slice(0, path.slice(0, at).split('/').length - 1), REDACTED].join('/');
}

/** `name=value` with the value redacted when the name is sensitive or the value carries PII/credentials. */
function redactPair(pair: string, query: boolean): string {
  const eq = pair.indexOf('=');
  if (eq < 0) return looksLikeSecret(decode(pair.replace(/\+/g, ' '))) ? REDACTED : pair;
  const raw = pair.slice(0, eq);
  const name = decode(raw.replace(/\+/g, ' '));
  const sensitive =
    isSensitiveName(name) || (query && SENSITIVE_QUERY_NAMES.has(name.toLowerCase()));
  if (sensitive) return `${raw}=${REDACTED}`;
  const value = decode(pair.slice(eq + 1).replace(/\+/g, ' '));
  return looksLikeSecret(value) ? `${raw}=${REDACTED}` : pair;
}

const DATA_SCHEME = /^\s*data:/i;
const MEDIA_TYPE = /^[\w.+-]+\/[\w.+-]+(?=;|$)/;

/**
 * A `data:` URL is the file itself (a photo, with where it was taken): only its type is kept.
 * `start` is where what follows `data:` begins.
 */
function sanitizeDataUrl(url: string, start: number): string {
  const head = url.slice(start, start + MAX_DATA_HEADER);
  const comma = head.indexOf(',');
  if (comma < 0) return `data:${REDACTED}`;
  const header = head.slice(0, comma);
  const type = (MEDIA_TYPE.exec(header)?.[0] ?? '').split('/').map(redactSegment).join('/');
  const base64 = /;base64$/i.test(header) ? ';base64' : '';
  return `data:${redactText(type)}${base64},${REDACTED}`;
}

/** Drops user info and fragment, and redacts sensitive query values and credential-like segments. */
export function sanitizeUrl(url: string): string {
  const data = DATA_SCHEME.exec(url);
  if (data) return sanitizeDataUrl(url, data[0].length);
  const parsed = parseUrl(url);
  if (!parsed) return redactText(url);
  const base = `${originOf(parsed)}${redactPath(parsed.path)}`;
  if (parsed.query === null) return base;
  const query = parsed.query
    .split('&')
    .map((pair) => redactPair(pair, true))
    .join('&');
  return `${base}?${query}`;
}

function sanitizeUrlText(value: string): string {
  const trimmed = value.trim();
  if (DATA_SCHEME.test(trimmed) || parseUrl(trimmed)) return sanitizeUrl(trimmed);
  // Protocol-relative redirects (`Location: //user:pass@host/cb?code=...#tok=...`) must parse authority so userinfo is stripped.
  if (trimmed.startsWith('//')) {
    const prefix = 'https:';
    if (parseUrl(`${prefix}${trimmed}`))
      return sanitizeUrl(`${prefix}${trimmed}`).slice(prefix.length);
  }
  // Relative redirects (`Location: /cb?code=...#access_token=...`) carry the same query/path secrets.
  if (trimmed.startsWith('/')) {
    const dummy = 'https://nabrila.invalid';
    if (parseUrl(`${dummy}${trimmed}`))
      return sanitizeUrl(`${dummy}${trimmed}`).slice(dummy.length);
  }
  return redactText(value);
}

function setOwn<T>(target: Record<string, T>, key: string, value: T): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

/** Sensitive headers become `[REDACTED]`; at most 50 are kept, names in lowercase. */
export function sanitizeHeaders(
  headers: Record<string, string | readonly string[]>
): Record<string, string> {
  const out: Record<string, string> = {};
  let count = 0;
  for (const [rawName, rawValue] of Object.entries(headers)) {
    if (count >= MAX_HEADERS) break;
    const name = rawName.toLowerCase();
    const joined = typeof rawValue === 'string' ? rawValue : rawValue.join(', ');
    const value = isSensitiveName(name)
      ? REDACTED
      : URL_HEADERS.has(name)
        ? sanitizeUrlText(joined)
        : redactText(joined);
    if (!Object.hasOwn(out, name)) count++;
    setOwn(out, name, clip(value, MAX_HEADER_VALUE));
  }
  return out;
}

const COOKIE = /cookie/i;
const AUTHORIZATION = /authorization$/i;

const AUTH_SCHEME = /\b(Bearer|Basic)\s+[A-Za-z0-9\-._~+/]{8,}=*/gi;
const AUTH_HINT = /(?:bearer|basic)\s/i;
/**
 * A JWT, or a run that starts like one and has no such end. Every later `eyJ` of that run ends at the
 * same place, so none of them is a JWT either: the run is taken whole and left as it is. With the end
 * required, each `eyJ` was tried again, 273 ms on Hermes for 20,000 characters of `eyJ-eyJ-…`. Only a
 * JWT holds a dot.
 */
const JWT_OR_RUN = /\beyJ[A-Za-z0-9_-]{5,}(?:\.[A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]*)+)?/g;
/** A JWT right after a line break, in JSON read as text: the `n` of the break is stuck to it. */
const ESCAPED_JWT = /(?<=\\[bfnrt])eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]*)+/g;
const redactJwt = (run: string): string => (run.includes('.') ? REDACTED : run);

const isPairWs = (c: number): boolean => c === 0x20 || (c >= 0x09 && c <= 0x0d) || c === 0xa0;

const isNameChar = (c: number): boolean =>
  (c >= 0x41 && c <= 0x5a) ||
  (c >= 0x61 && c <= 0x7a) ||
  (c >= 0x30 && c <= 0x39) ||
  c === 0x5f ||
  c === 0x2e ||
  c === 0x2d;

const isBareStop = (c: number): boolean =>
  isPairWs(c) ||
  c === 0x26 /* & */ ||
  c === 0x2c /* , */ ||
  c === 0x3b /* ; */ ||
  c === 0x7d /* } */ ||
  c === 0x5d; /* ] */

const isSeparator = (c: number): boolean => c === 0x3a /* : */ || c === 0x3d; /* = */
const isQuote = (c: number): boolean => c === 0x22 /* " */ || c === 0x27; /* ' */
const isOpener = (c: number): boolean => c === 0x5b /* [ */ || c === 0x7b; /* { */

/** Characters no JWT, email or credential holds: a text can be cut after one of them. */
const isCutPoint = (c: number): boolean => isBareStop(c) || isQuote(c);

/**
 * How many strings deep the quote at `at` is, in JSON kept as text in other JSON: `"` is 0, `\"` is 1
 * and `\\\"` is 2. An escaped backslash before it does not count.
 */
function depthOf(text: string, at: number, from: number): number {
  let run = 0;
  while (at - run > from && text.charCodeAt(at - run - 1) === 0x5c /* \ */) run++;
  let depth = 0;
  while (run % 2 === 1) {
    depth++;
    run >>= 1;
  }
  return depth;
}

/** Where the value with no quotes that begins at `start` ends. */
function scanBareEnd(text: string, start: number): number {
  let j = start;
  while (j < text.length && !isCutPoint(text.charCodeAt(j))) j++;
  return j;
}

/** Where the quote at `at`, `depth` strings deep, begins: at the backslashes that make it so. */
const openingOf = (at: number, depth: number): number => at - (2 ** depth - 1);

/**
 * Where the string that opens with the quote at `start` ends, after its closing one, or -1. When it was
 * cut, the string around it ends first: then right before that.
 */
function scanQuotedEnd(text: string, start: number, depth: number): number {
  const quote = text.charAt(start);
  for (let j = text.indexOf(quote, start + 1); j >= 0; j = text.indexOf(quote, j + 1)) {
    const at = depthOf(text, j, start + 1);
    if (at === depth) return j + 1;
    if (at < depth) return openingOf(j, at);
  }
  return -1;
}

/**
 * Where the list or object that opens at `start` ends. When it was cut, right before the string around
 * it ends (`depth` strings deep), or the end of the text.
 */
function scanNestedEnd(text: string, start: number, depth: number): number {
  let open = 0;
  for (let j = start; j < text.length; j++) {
    const c = text.charCodeAt(j);
    if (isQuote(c)) {
      const at = depthOf(text, j, start);
      if (at < depth) return openingOf(j, at);
      const end = scanQuotedEnd(text, j, at);
      if (end < 0) return text.length;
      j = end - 1;
    } else if (isOpener(c)) open++;
    else if ((c === 0x5d /* ] */ || c === 0x7d) /* } */ && --open === 0) return j + 1;
  }
  return text.length;
}

/** A part of the text to hide, the quote it opened with, and whether it is the rest of a line. */
type Range = { start: number; end: number; wrap: string; line?: boolean };

/**
 * What else to hide after a value, from `at`: the value of `name`, a sensitive name that was read as a
 * value, and the rest of the line when it is an authorization. With no name, only the line.
 */
type Tail = { at: number; name: string };

/**
 * The sensitive name that ends the value from `start` to `valEnd`, or ''. After `token:` with nothing
 * in it, `password:` of the next line is read as its value: what follows is still a password.
 */
function nameAtEnd(text: string, start: number, valEnd: number): string {
  let end = valEnd;
  if (!isSeparator(text.charCodeAt(end - 1))) {
    let after = valEnd;
    while (isPairWs(text.charCodeAt(after))) after++;
    if (!isSeparator(text.charCodeAt(after))) return '';
  }
  for (; end > start; end--) {
    const c = text.charCodeAt(end - 1);
    if (!isSeparator(c) && !isQuote(c) && c !== 0x5c /* \ */) break;
  }
  let from = end;
  while (from > start && end - from < 64 && isNameChar(text.charCodeAt(from - 1))) from--;
  const name = text.slice(from, end);
  return name.length >= 2 && isSensitiveName(name) ? name : '';
}

/** Where the value of `name` with no quotes that begins at `start` ends. */
function scanPlainEnd(text: string, start: number, name: string): number {
  let end = scanBareEnd(text, start);
  // One cookie after another: `Cookie: theme=dark; sid=abc`.
  while (text.charCodeAt(end) === 0x3b /* ; */ && COOKIE.test(name)) {
    do end++;
    while (isPairWs(text.charCodeAt(end)));
    end = scanBareEnd(text, end);
  }
  return end;
}

/** Where the value of `name` that begins at `start` ends, whatever its shape. */
function scanValueEnd(text: string, start: number, name: string): number {
  if (isOpener(text.charCodeAt(start))) return scanNestedEnd(text, start, 0);
  let open = start;
  while (text[open] === '\\') open++;
  if (!isQuote(text.charCodeAt(open))) return scanPlainEnd(text, start, name);
  const end = scanQuotedEnd(text, open, depthOf(text, open, start));
  return end < 0 ? scanBareEnd(text, open + 1) : end;
}

/**
 * Where the cookies that begin at `start` end, when a value in quotes is one of them: `a="x"; sid=abc`.
 * A quote that opens no value (`"Cookie: a=", "b": 1`) is of the text around them.
 */
function scanCookiesEnd(text: string, start: number): number {
  const n = text.length;
  let end = start;
  for (;;) {
    const from = end;
    end = scanBareEnd(text, end);
    let next = end;
    while (text.charCodeAt(next) === 0x20) next++;
    if (text.charCodeAt(next) === 0x3b /* ; */) end = next;
    const c = text.charCodeAt(end);
    if (c === 0x3b /* ; */) {
      do end++;
      while (isPairWs(text.charCodeAt(end)));
    } else if (isQuote(c)) {
      const depth = depthOf(text, end, start);
      const open = openingOf(end, depth);
      if (open > from && text.charCodeAt(open - 1) !== 0x3d /* = */) return Math.max(from, open);
      const close = scanQuotedEnd(text, end, depth);
      const after = text.charCodeAt(close);
      if (close > end && (close >= n || isCutPoint(after) || after === 0x5c) /* \ */) end = close;
      else if (end + 1 < n && !isCutPoint(text.charCodeAt(end + 1))) end++;
      else return Math.max(from, open);
    } else return end;
  }
}

/** Where a value starts after the line breaks and tabs that JSON read as text writes as `\n`. */
function skipEscapedWs(text: string, start: number): number {
  let at = start;
  for (;;) {
    let next = at;
    while (text.charCodeAt(next) === 0x5c /* \ */) next++;
    if (next > at && /[nrt]/.test(text.charAt(next))) at = next + 1;
    else if (isPairWs(text.charCodeAt(at))) at++;
    else return at;
  }
}

function scanLineEnd(text: string, start: number): number {
  let end = start;
  while (end < text.length && text[end] !== '\r' && text[end] !== '\n') end++;
  return end;
}

/**
 * Adds what the `tails` hide to `ranges`, and the cookies after a value to `more`. One that starts inside
 * another still hides its line.
 */
function addTails(text: string, tails: Tail[], ranges: Range[], more: Range[]): void {
  tails.sort((a, b) => a.at - b.at);
  let hidden = 0;
  let cookies = 0;
  let lineStart = 0;
  let lineEnd = -1;
  for (const { at, name } of tails) {
    let end = at;
    if (name !== '' && at >= hidden) {
      let start = at;
      while (isPairWs(text.charCodeAt(start)) || isSeparator(text.charCodeAt(start))) start++;
      const valEnd = start < text.length ? scanValueEnd(text, start, name) : start;
      if (valEnd > start) {
        ranges.push({ start, end: valEnd, wrap: '' });
        hidden = end = valEnd;
        if (start >= cookies && COOKIE.test(name)) {
          cookies = scanCookiesEnd(text, start);
          if (cookies > valEnd) more.push({ start, end: cookies, wrap: '' });
        }
      }
    }
    if (name !== '' && !AUTHORIZATION.test(name)) continue;
    // Many can share a line: its end is looked for once.
    if (end < lineStart || end > lineEnd) lineEnd = scanLineEnd(text, end);
    lineStart = end;
    if (lineEnd > end) ranges.push({ start: end, end: lineEnd, wrap: '', line: true });
  }
}

const byStart = (a: Range, b: Range): number => a.start - b.start || b.wrap.length - a.wrap.length;

/**
 * Adds the file of each `data:` URL that `ranges` leave without its header: `signature: data:image/png`
 * is a value that ends at the `;`, and what follows no longer looks like a file.
 */
function addFiles(text: string, ranges: readonly Range[], more: Range[]): void {
  let hidden = 0;
  let i = 0;
  for (const match of text.matchAll(DATA_URL)) {
    const start = match.index;
    const header = start + (match[1] ?? match[2] ?? '').length;
    while (i < ranges.length && ranges[i]!.start < header)
      hidden = Math.max(hidden, ranges[i++]!.end);
    if (hidden <= start) continue;
    hidden = Math.max(hidden, scanBareEnd(text, start + match[0].length));
    more.push({ start, end: hidden, wrap: '' });
  }
}

/**
 * `text` without its `ranges`: those that touch are one. A hidden line with a value that ends on a later
 * one goes on to the end of that one. What is hidden in the end goes to `hidden`.
 */
function hideRanges(text: string, ranges: readonly Range[], hidden?: Range[]): string {
  let out = '';
  let from = 0;
  let inLine = false;
  for (const { start, end, wrap, line = false } of ranges) {
    if (start > from) {
      out += text.slice(from, start) + wrap + REDACTED + wrap;
      from = end;
      inLine = line;
      hidden?.push({ start, end, wrap });
    } else {
      inLine ||= line;
      if (end > from) {
        from = inLine ? scanLineEnd(text, end) : end;
        const last = hidden?.at(-1);
        if (last) last.end = from;
      }
    }
  }
  return out + text.slice(from);
}

/**
 * Linear O(N) search for the values in `name=value`, `name: value` and `"name": "value"`, anchored on
 * `:` and `=`. What the value of any other name holds is read too: a URL, or JSON kept as text. With
 * `truncated`, a sensitive value whose closing quote was cut off goes on to the end. What the steps
 * after this one must not know of goes to `more`: see {@link hideSteps}.
 */
function findPairs(text: string, truncated: boolean, files: boolean, more: Range[]): Range[] {
  const ranges: Range[] = [];
  const tails: Tail[] = [];
  const breaks: Tail[] = [];
  const listed = scanPairs(text, truncated, false, ranges, tails, more, breaks);
  // After `authorization: {…}` the scan can go on from the `}` or from the next line, and each finds
  // pairs that the other reads as part of a value. What either one finds is hidden.
  if (listed) scanPairs(text, truncated, true, ranges, tails, more, breaks);
  if (tails.length > 0) {
    addTails(text, tails, ranges, more);
    ranges.sort(byStart);
  }
  if (breaks.length > 0) addTails(text, breaks, more, more);
  if (files && ranges.length > 0) {
    addFiles(text, more.length > 0 ? [...ranges, ...more].sort(byStart) : ranges, more);
  }
  return ranges;
}

/**
 * Finds the values of {@link findPairs}. True when one is the list or object of an
 * authorization; with `byLine`, such a value is its line. What it finds after a value goes to `tails`,
 * the cookies after one in quotes to `more`, and the values after an escaped line break to `breaks`.
 */
function scanPairs(
  text: string,
  truncated: boolean,
  byLine: boolean,
  ranges: Range[],
  tails: Tail[],
  more: Range[],
  breaks: Tail[]
): boolean {
  const n = text.length;
  let cursor = 0;
  let anyListed = false;
  let cookies = 0;
  let nextColon = text.indexOf(':', 0);
  let nextEq = text.indexOf('=', 0);
  while (cursor < n) {
    if (nextColon >= 0 && nextColon < cursor) nextColon = text.indexOf(':', cursor);
    if (nextEq >= 0 && nextEq < cursor) nextEq = text.indexOf('=', cursor);
    const sep =
      nextColon < 0 ? nextEq : nextEq < 0 ? nextColon : nextColon < nextEq ? nextColon : nextEq;
    if (sep < 0) break;

    let nameEnd = sep;
    while (nameEnd > cursor && isPairWs(text.charCodeAt(nameEnd - 1))) nameEnd--;
    const quote = nameEnd > cursor ? text.charCodeAt(nameEnd - 1) : 0;
    let depth = 0;
    if (isQuote(quote)) {
      nameEnd--;
      depth = depthOf(text, nameEnd, cursor);
      nameEnd = openingOf(nameEnd, depth);
    }
    let nameStart = nameEnd;
    while (
      nameStart > cursor &&
      nameEnd - nameStart < 64 &&
      isNameChar(text.charCodeAt(nameStart - 1))
    )
      nameStart--;
    const opened =
      !isQuote(quote) || (nameStart > cursor && text.charCodeAt(nameStart - 1) === quote);
    cursor = sep + 1;
    if (nameEnd - nameStart < 2 || !opened) continue;
    const name = text.slice(nameStart, nameEnd);
    if (!isSensitiveName(name)) continue;

    let valStart = cursor;
    while (valStart < n && isPairWs(text.charCodeAt(valStart))) valStart++;
    if (valStart >= n) break;
    if (text.startsWith(REDACTED, valStart)) {
      cursor = valStart + REDACTED.length;
      continue;
    }

    let open = valStart;
    while (open < n && text.charCodeAt(open) === 0x5c /* \ */) open++;
    let valEnd: number;
    let wrap = '';
    let listed = false;
    if (isQuote(text.charCodeAt(open))) {
      wrap = text.slice(valStart, open + 1);
      valEnd = scanQuotedEnd(text, open, depthOf(text, open, valStart));
      if (valEnd < 0 && truncated) valEnd = n;
      else if (valEnd < 0) {
        valEnd = open + 1;
        while (valEnd < n && !isBareStop(text.charCodeAt(valEnd))) valEnd++;
      }
    } else if (isOpener(text.charCodeAt(valStart)) && !(byLine && AUTHORIZATION.test(name))) {
      valEnd = scanNestedEnd(text, valStart, depth);
      listed = AUTHORIZATION.test(name);
    } else if (AUTHORIZATION.test(name)) {
      // Digest and custom schemes can contain spaces, quotes and commas.
      valEnd = scanLineEnd(text, valStart);
    } else {
      valEnd = scanPlainEnd(text, valStart, name);
      // The backslashes before a quote are of that quote.
      if (isQuote(text.charCodeAt(valEnd))) {
        valEnd = Math.max(valStart, openingOf(valEnd, depthOf(text, valEnd, valStart)));
      }
    }
    if (valEnd <= valStart + wrap.length) continue;
    ranges.push({ start: valStart, end: valEnd, wrap });
    if (wrap === '' && valStart >= cookies && COOKIE.test(name)) {
      cookies = scanCookiesEnd(text, valStart);
      if (cookies > valEnd) more.push({ start: valStart, end: cookies, wrap: '' });
    }
    if (text.charCodeAt(valStart) === 0x5c /* \ */) {
      const at = skipEscapedWs(text, valStart);
      if (at > valStart) breaks.push({ at, name });
    }
    if (listed) {
      anyListed = true;
      tails.push({ at: valEnd, name: '' });
    } else {
      const next = nameAtEnd(text, valStart, valEnd);
      if (next !== '') tails.push({ at: valEnd, name: next });
    }
    cursor = valEnd;
  }
  return anyListed;
}

/**
 * Redacts what looks like a secret in free text (a log line, a body that is not JSON): `Bearer …`
 * and `Basic …` credentials, JWTs, emails, the value of any `name=value` or `name: value` whose
 * name is sensitive, and the file in a `data:` URL.
 */
export function redactText(text: string): string {
  return redact(text, false);
}

/** `text` with what `pattern` finds redacted. With `steps`, what was hidden is one more of them. */
function hideMatches(text: string, pattern: RegExp, steps: Range[][] | undefined): string {
  const isFile = pattern === DATA_URL;
  if (!steps) return text.replace(pattern, isFile ? `$1$2${REDACTED}` : REDACTED);
  const ranges: Range[] = [];
  for (const match of text.matchAll(pattern)) {
    const header = isFile ? (match[1] ?? match[2] ?? '').length : 0;
    ranges.push({ start: match.index + header, end: match.index + match[0].length, wrap: '' });
  }
  steps.push(ranges);
  let out = '';
  let from = 0;
  for (const { start, end } of ranges) {
    out += text.slice(from, start) + REDACTED;
    from = end;
  }
  return out + text.slice(from);
}

/** Where `ranges` of the text that `step` left are in the text it was given. */
function beforeStep(ranges: readonly Range[], step: readonly Range[]): Range[] {
  // Two that touch the same redacted value overlap once back: starts and ends are followed apart.
  const follow = (isEnd: boolean): ((at: number) => number) => {
    let i = 0;
    let shift = 0;
    return (at) => {
      for (; i < step.length; i++) {
        const { start, end, wrap } = step[i]!;
        const from = start - shift;
        const to = from + REDACTED.length + 2 * wrap.length;
        if (at <= from) break;
        if (at < to) return isEnd ? end : start;
        shift = end - to;
      }
      return at + shift;
    };
  };
  const startOf = follow(false);
  const endOf = follow(true);
  return ranges.map(({ start, end }) => ({ start: startOf(start), end: endOf(end), wrap: '' }));
}

/**
 * `text` without what each of the `steps` hid, one after another, nor `more`. No step reads a text in
 * which `more` is hidden, so none can miss what it finds without it.
 */
function hideSteps(text: string, steps: readonly Range[][], more: Range[]): string {
  const all = more;
  steps.forEach((ranges, i) => {
    let found: readonly Range[] = ranges;
    for (let j = i - 1; j >= 0; j--) found = beforeStep(found, steps[j]!);
    for (const range of found) all.push(range);
  });
  return hideRanges(text, all.sort(byStart));
}

function redact(text: string, truncated: boolean): string {
  if (text === '') return text;
  let out = text;
  if (out.length >= 14 && AUTH_HINT.test(out)) {
    out = out.replace(AUTH_SCHEME, (_all, scheme: string) => `${scheme} ${REDACTED}`);
  }
  const token = out.includes('eyJ');
  if (token) out = out.replace(JWT_OR_RUN, redactJwt);
  const colon = out.includes(':');
  const files = mayHoldDataUrl(out, colon);
  const source = out;
  const more: Range[] = [];
  let steps: Range[][] | undefined;
  if (colon || out.includes('=')) {
    const ranges = findPairs(out, truncated, files, more);
    if (more.length > 0) steps = [[]];
    if (ranges.length > 0) out = hideRanges(out, ranges, steps?.[0]);
  }
  if (out.includes('@')) out = hideMatches(out, EMAIL, steps);
  if (files) out = hideMatches(out, DATA_URL, steps);
  // Last, as the pairs above are read differently after a value that is already redacted.
  if (token && out.includes('\\')) out = hideMatches(out, ESCAPED_JWT, steps);
  return steps ? hideSteps(source, steps, more) : out;
}

/** The end of the longest head of `text` within `limit` that does not split a token. */
function safeCut(text: string, limit: number, form = false): number {
  for (let i = limit - 1; i >= 0; i--) {
    const c = text.charCodeAt(i);
    if (form ? c === 0x26 /* & */ : isCutPoint(c)) return i + 1;
  }
  return 0;
}

/**
 * The first `max` characters of `redactText(text)`, reading only a little more than that. What
 * follows the last safe place to cut is never shown: it may be half of a secret.
 */
export function redactHead(text: string, max: number): string {
  const limit = max + CUT_MARGIN;
  if (text.length <= limit) return clip(redactText(text), max);
  const head = text.slice(0, safeCut(text, limit));
  return clip(redact(head, true) + REDACTED, max);
}

const isJsonWs = (c: number): boolean => c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d;

function scanJsonStringEnd(text: string, quoteStart: number): number {
  let j = quoteStart + 1;
  while (j < text.length) {
    const c = text.charCodeAt(j);
    if (c === 0x5c /* \ */) {
      j += 2;
      continue;
    }
    if (c === 0x22 /* " */) return j;
    j++;
  }
  return -1;
}

function scanBrokenJsonValueEnd(text: string, start: number): number {
  const n = text.length;
  const first = text.charCodeAt(start);
  if (first === 0x22 /* " */) {
    const end = scanJsonStringEnd(text, start);
    return end < 0 ? n : end + 1;
  }
  if (first === 0x7b /* { */ || first === 0x5b /* [ */) {
    let depth = 0;
    for (let q = start; q < n; q++) {
      const c = text.charCodeAt(q);
      if (c === 0x22 /* " */) {
        q = scanJsonStringEnd(text, q);
        if (q < 0) return n;
      } else if (c === 0x7b /* { */ || c === 0x5b /* [ */) {
        depth++;
      } else if (c === 0x7d /* } */ || c === 0x5d /* ] */) {
        depth--;
        if (depth === 0) return q + 1;
      }
    }
    return n;
  }
  let q = start;
  while (q < n) {
    const c = text.charCodeAt(q);
    if (isJsonWs(c) || c === 0x2c /* , */ || c === 0x7d /* } */ || c === 0x5d /* ] */) break;
    q++;
  }
  return q;
}

/**
 * `"name": value` pairs of broken JSON with a sensitive name: the value is a string (cut or not),
 * a nested object/array (closed or cut), or a bare scalar up to the next separator. Single-pass
 * linear scan (immune to ReDoS).
 */
function redactJsonPairs(text: string): string {
  const n = text.length;
  let out = '';
  let i = 0;
  while (i < n) {
    const quote = text.indexOf('"', i);
    if (quote < 0) {
      out += text.slice(i);
      break;
    }
    out += text.slice(i, quote);
    const strEnd = scanJsonStringEnd(text, quote);
    if (strEnd < 0) {
      out += text.slice(quote);
      break;
    }
    const afterKey = strEnd + 1;
    let p = afterKey;
    while (p < n && isJsonWs(text.charCodeAt(p))) p++;
    if (p < n && text.charCodeAt(p) === 0x3a /* : */) {
      p++;
      while (p < n && isJsonWs(text.charCodeAt(p))) p++;
      const rawName = text.slice(quote + 1, strEnd);
      if (p < n && isSensitiveName(rawName)) {
        const valEnd = scanBrokenJsonValueEnd(text, p);
        if (valEnd > p) {
          out += `${text.slice(quote, p)}"${REDACTED}"`;
          i = valEnd;
          continue;
        }
      }
    }
    out += text.slice(quote, afterKey);
    i = afterKey;
  }
  return out;
}

/**
 * A JSON key as a preview shows it. One of letters, digits, `_` and `-` holds nothing to redact, and
 * neither does one shorter than `id=1`.
 */
const redactKey = (key: string): string =>
  key.length < 4 || /^[\w-]*$/.test(key) ? key : redactText(key);

const looksLikeForm = (text: string): boolean => text.includes('=') && !/\s/.test(text);

/**
 * The first `MAX_BODY_PREVIEW` characters of the redacted JSON, as `JSON.stringify` writes it,
 * without walking or redacting what would be cut off anyway.
 */
function redactedJson(root: unknown): string {
  let out = '';
  const write = (value: unknown): void => {
    if (typeof value === 'string') out += JSON.stringify(redactText(value));
    else if (Array.isArray(value)) {
      out += '[';
      for (let i = 0; i < value.length && out.length <= MAX_BODY_PREVIEW; i++) {
        if (i > 0) out += ',';
        write(value[i]);
      }
      out += ']';
    } else if (typeof value === 'object' && value !== null) {
      out += '{';
      let comma = '';
      for (const key of Object.keys(value)) {
        if (out.length > MAX_BODY_PREVIEW) break;
        out += `${comma}${JSON.stringify(redactKey(key))}:`;
        comma = ',';
        if (isSensitiveName(key)) out += JSON.stringify(REDACTED);
        else write((value as Record<string, unknown>)[key]);
      }
      out += '}';
    } else out += JSON.stringify(value);
  };
  write(root);
  return out;
}

type BodyShape = 'json' | 'form' | 'text';

function redactShape(text: string, shape: BodyShape, truncated: boolean): string {
  if (shape === 'json') return redact(redactJsonPairs(text), truncated);
  if (shape === 'text') return redact(text, truncated);
  const pairs = text.split('&').map((pair) => redactPair(pair, false));
  return redact(pairs.join('&'), truncated);
}

/** Cleans as much of a long body as the preview needs, more when redaction leaves it short. */
function redactedHead(text: string, shape: BodyShape, clipped: boolean): string {
  for (let size = MAX_BODY_PREVIEW + CUT_MARGIN; size < text.length; size *= 2) {
    const end = safeCut(text, size, shape === 'form');
    if (end < MAX_BODY_PREVIEW) continue;
    const out = redactShape(text.slice(0, end), shape, true);
    if (out.length >= MAX_BODY_PREVIEW + CUT_SLACK) return out;
  }
  // React Native reads up to 64 KiB (bytes or UTF-16 units) and can drop the split character.
  const possiblyCut =
    clipped || text.length >= 65535 || (text.length >= 21844 && utf8(text).length >= 65532);
  if (!possiblyCut) return redactShape(text, shape, false);
  const end = safeCut(text, text.length, shape === 'form');
  return redactShape(text.slice(0, end) + REDACTED, shape, true);
}

/**
 * Preview of a body with sensitive JSON keys and form fields redacted. Opt-in only. A body that is
 * not JSON or a form (or JSON cut short because it is too large) is still cleaned with
 * {@link redactText}.
 */
export function sanitizeBody(body: string | null | undefined): string | null {
  if (body === null || body === undefined || body === '') return null;
  const text = clip(body, MAX_PARSED_BODY);
  const first = text.trimStart();
  const jsonLike = first.startsWith('{') || first.startsWith('[');
  let result: string;
  try {
    // An object or array that does not end as one cannot parse: not worth trying on a long body.
    if (jsonLike && !/[}\]]$/.test(text.trimEnd())) throw new SyntaxError('cut JSON');
    result = redactedJson(JSON.parse(text));
  } catch {
    // JSON cut at the preview limit does not parse: its pairs are still cleaned, and every
    // fallback goes through `redactText` last.
    const shape = jsonLike ? 'json' : looksLikeForm(text) ? 'form' : 'text';
    result = redactedHead(text, shape, text.length < body.length);
  }
  return clip(result, MAX_BODY_PREVIEW);
}

/** Whether a `Content-Type` is text worth previewing; images, video, PDFs and binaries are not. */
export function isTextContentType(value: string | null | undefined): boolean {
  if (value === null || value === undefined) return false;
  const type = value.toLowerCase();
  return (
    type.startsWith('text/') ||
    ['json', 'x-www-form-urlencoded', 'xml', 'graphql', 'javascript'].some((part) =>
      type.includes(part)
    )
  );
}
