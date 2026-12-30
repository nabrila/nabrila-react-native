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
  return token || jwt || EMAIL_TEST.test(text) || AUTH_SCHEME_TEST.test(text);
}

/**
 * A path segment that is a credential or a person, not a route: a JWT, a long mixed token (reset
 * links, API keys) or an email. `/users/42/orders` and `/orders/<uuid>` stay as they are.
 */
export function redactSegment(segment: string): string {
  return looksLikeSecret(decode(segment)) ? REDACTED : segment;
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
const MEDIA_TYPE = /^[\w.+-]+\/[\w.+-]+/;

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
  const path = parsed.path.split('/').map(redactSegment).join('/');
  const base = `${originOf(parsed)}${path}`;
  if (parsed.query === null) return base;
  const query = parsed.query
    .split('&')
    .map((pair) => redactPair(pair, true))
    .join('&');
  return `${base}?${query}`;
}

function sanitizeUrlText(value: string): string {
  const trimmed = value.trim();
  if (parseUrl(trimmed)) return sanitizeUrl(trimmed);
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

const AUTH_SCHEME = /\b(Bearer|Basic)\s+[A-Za-z0-9\-._~+/]{8,}=*/gi;
const AUTH_HINT = /(?:bearer|basic)\s/i;
/**
 * A JWT, or a run that starts like one and has no such end. Every later `eyJ` of that run ends at the
 * same place, so none of them is a JWT either: the run is taken whole and left as it is. With the end
 * required, each `eyJ` was tried again, 273 ms on Hermes for 20,000 characters of `eyJ-eyJ-…`. Only a
 * JWT holds a dot.
 */
const JWT_OR_RUN = /\beyJ[A-Za-z0-9_-]{5,}(?:\.[A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]*)+)?/g;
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

/**
 * Linear O(N) redaction of the values in `name=value`, `name: value` and `"name": "value"`, anchored on
 * `:` and `=`. What the value of any other name holds is read too: a URL, or JSON kept as text. Returns
 * `text` untouched with zero allocations when nothing changes. With `truncated`, a sensitive value whose
 * closing quote was cut off is redacted to the end.
 */
function redactPairs(text: string, truncated: boolean): string {
  const n = text.length;
  let cursor = 0;
  let outStart = 0;
  let out = '';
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
    if (nameEnd - nameStart < 2 || !opened || !isSensitiveName(text.slice(nameStart, nameEnd)))
      continue;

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
    if (isQuote(text.charCodeAt(open))) {
      wrap = text.slice(valStart, open + 1);
      valEnd = scanQuotedEnd(text, open, depthOf(text, open, valStart));
      if (valEnd < 0 && truncated) valEnd = n;
      else if (valEnd < 0) {
        valEnd = open + 1;
        while (valEnd < n && !isBareStop(text.charCodeAt(valEnd))) valEnd++;
      }
    } else if (isOpener(text.charCodeAt(valStart))) {
      valEnd = scanNestedEnd(text, valStart, depth);
    } else if (/authorization$/i.test(text.slice(nameStart, nameEnd))) {
      // Digest and custom schemes can contain spaces, quotes and commas.
      valEnd = valStart;
      while (valEnd < n && text[valEnd] !== '\r' && text[valEnd] !== '\n') valEnd++;
    } else {
      valEnd = scanBareEnd(text, valStart);
      // One cookie after another: `Cookie: theme=dark; sid=abc`.
      while (
        text.charCodeAt(valEnd) === 0x3b /* ; */ &&
        COOKIE.test(text.slice(nameStart, nameEnd))
      ) {
        do valEnd++;
        while (isPairWs(text.charCodeAt(valEnd)));
        valEnd = scanBareEnd(text, valEnd);
      }
      // The backslashes before a quote are of that quote.
      if (isQuote(text.charCodeAt(valEnd))) {
        valEnd = Math.max(valStart, openingOf(valEnd, depthOf(text, valEnd, valStart)));
      }
    }
    if (valEnd <= valStart + wrap.length) continue;
    out += text.slice(outStart, valStart) + wrap + REDACTED + wrap;
    outStart = valEnd;
    cursor = valEnd;
  }
  if (outStart === 0) return text;
  return out + text.slice(outStart);
}

/**
 * Redacts what looks like a secret in free text (a log line, a body that is not JSON): `Bearer …`
 * and `Basic …` credentials, JWTs, emails, and the value of any `name=value` or `name: value`
 * whose name is sensitive.
 */
export function redactText(text: string): string {
  return redact(text, false);
}

function redact(text: string, truncated: boolean): string {
  if (text === '') return text;
  let out = text;
  if (out.length >= 14 && AUTH_HINT.test(out)) {
    out = out.replace(AUTH_SCHEME, (_all, scheme: string) => `${scheme} ${REDACTED}`);
  }
  if (out.includes('eyJ')) out = out.replace(JWT_OR_RUN, redactJwt);
  if (out.includes(':') || out.includes('=')) out = redactPairs(out, truncated);
  if (out.includes('@')) out = out.replace(EMAIL, REDACTED);
  return out;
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
        out += `${comma}${JSON.stringify(key)}:`;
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
