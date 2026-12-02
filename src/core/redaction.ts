/**
 * What is redacted before anything leaves memory. A port of the Flutter SDK's `redaction.dart`:
 * `test/fixtures/redaction.json` holds the cases both SDKs must answer the same way.
 */

import { clip } from './clip.ts';
import { originOf, parseUrl } from './url.ts';

/** Placeholder that replaces anything sensitive. */
export const REDACTED = '[REDACTED]';

const MAX_BODY_PREVIEW = 8000;
const MAX_PARSED_BODY = 200_000;
const MAX_HEADERS = 50;
const MAX_HEADER_VALUE = 1000;

/** A name that contains any of these is sensitive. */
const SENSITIVE_PARTS = [
  'authorization',
  'cookie',
  'token',
  'password',
  'passwd',
  'passcode',
  'secret',
  'api_key',
  'api-key',
  'apikey',
  'private_key',
  'private-key',
  'privatekey',
  'access_key',
  'access-key',
  'accesskey',
  'session',
  'credential',
  'signature',
  'jwt',
  'bearer',
  'csrf',
  'xsrf',
  'x-auth',
];

/**
 * Short names that are sensitive only as a whole word of the name, so `pin_code` is redacted and
 * `shipping` is not: one-time codes, card codes and national IDs.
 */
const SENSITIVE_WORD = /^(otp|cvv|cvc|cpf|dni|curp|pin|ssn|sig)\d*$/;

/** Query names that carry a credential only in a URL: the OAuth `code` and the `key` of some APIs. */
const SENSITIVE_QUERY_NAMES = new Set(['code', 'key']);

/** Headers whose value is a URL: they are cleaned like one, not dropped. */
const URL_HEADERS = new Set(['location', 'content-location', 'referer']);

/** True for names like `Authorization`, `access_token`, `x-api-key`, `JSESSIONID` or `cvv`. */
export function isSensitiveName(name: string): boolean {
  const lower = name.toLowerCase();
  if (SENSITIVE_PARTS.some((part) => lower.includes(part))) return true;
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .some((word) => SENSITIVE_WORD.test(word));
}

const LONG_TOKEN = /^[A-Za-z0-9_-]{24,}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Lookbehind: a match starts only where a run of local-part characters starts. Without it a long
 * run with no `@` was rescanned from every position.
 */
const EMAIL =
  /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * A path segment that is a credential or a person, not a route: a JWT, a long mixed token (reset
 * links, API keys) or an email. `/users/42/orders` and `/orders/<uuid>` stay as they are.
 */
function redactSegment(segment: string): string {
  const text = decode(segment);
  const token =
    LONG_TOKEN.test(text) && !UUID.test(text) && /[0-9]/.test(text) && /[A-Za-z]/.test(text);
  const jwt = text.startsWith('eyJ') && text.includes('.');
  return token || jwt || new RegExp(EMAIL.source).test(text) ? REDACTED : segment;
}

/** `name=value` with the value redacted when the name is sensitive. */
function redactPair(pair: string, query: boolean): string {
  const eq = pair.indexOf('=');
  if (eq < 0) return pair;
  const raw = pair.slice(0, eq);
  const name = decode(raw.replace(/\+/g, ' '));
  const sensitive =
    isSensitiveName(name) || (query && SENSITIVE_QUERY_NAMES.has(name.toLowerCase()));
  return sensitive ? `${raw}=${REDACTED}` : pair;
}

/** Drops user info and fragment, and redacts sensitive query values and credential-like segments. */
export function sanitizeUrl(url: string): string {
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
  return parseUrl(value) ? sanitizeUrl(value) : redactText(value);
}

/** Sensitive headers become `[REDACTED]`; at most 50 are kept, names in lowercase. */
export function sanitizeHeaders(
  headers: Record<string, string | readonly string[]>
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [rawName, rawValue] of Object.entries(headers)) {
    if (Object.keys(out).length >= MAX_HEADERS) break;
    const name = rawName.toLowerCase();
    const joined = typeof rawValue === 'string' ? rawValue : rawValue.join(', ');
    const value = isSensitiveName(name)
      ? REDACTED
      : URL_HEADERS.has(name)
        ? sanitizeUrlText(joined)
        : redactText(joined);
    out[name] = clip(value, MAX_HEADER_VALUE);
  }
  return out;
}

const AUTH_SCHEME = /\b(Bearer|Basic)\s+[A-Za-z0-9\-._~+/]{8,}=*/gi;
const JWT = /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g;
/** `name: value`, `name=value` and `"name": "value"`, quoted or not. */
const PAIR =
  /(["']?)([A-Za-z0-9_.-]{2,64})\1(\s*[:=]\s*)("(?:[^"\\]|\\.)*"|'[^']*'|\[REDACTED\]|[^\s&,;"'}\]]+)/g;

/**
 * Redacts what looks like a secret in free text (a log line, a body that is not JSON): `Bearer …`
 * and `Basic …` credentials, JWTs, emails, and the value of any `name=value` or `name: value`
 * whose name is sensitive.
 */
export function redactText(text: string): string {
  if (text === '') return text;
  return text
    .replace(AUTH_SCHEME, (_all, scheme: string) => `${scheme} ${REDACTED}`)
    .replace(JWT, REDACTED)
    .replace(PAIR, (all, quote: string, name: string, sep: string, value: string) => {
      if (!isSensitiveName(name)) return all;
      const wrap = value.startsWith('"') ? '"' : value.startsWith("'") ? "'" : '';
      return `${quote}${name}${quote}${sep}${wrap}${REDACTED}${wrap}`;
    })
    .replace(EMAIL, REDACTED);
}

/**
 * `"name": value` pairs of broken JSON with a sensitive name: the value is a string (cut or not),
 * or a bare number, boolean, null, object or array start up to the next separator.
 */
function redactJsonPairs(text: string): string {
  const pair = /"((?:[^"\\]|\\.)*)"(\s*:\s*)("(?:[^"\\]|\\.)*"?|[^\s,}\]]+)/g;
  return text.replace(pair, (all, name: string, sep: string) =>
    isSensitiveName(name) ? `"${name}"${sep}"${REDACTED}"` : all
  );
}

const looksLikeForm = (text: string): boolean => text.includes('=') && !/\s/.test(text);

function redactJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactJson);
  if (typeof value === 'string') return redactText(value);
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value)) {
      out[key] = isSensitiveName(key) ? REDACTED : redactJson(child);
    }
    return out;
  }
  return value;
}

/**
 * Preview of a body with sensitive JSON keys and form fields redacted. Opt-in only. A body that is
 * not JSON or a form (or JSON cut short because it is too large) is still cleaned with
 * {@link redactText}.
 */
export function sanitizeBody(body: string | null | undefined): string | null {
  if (body === null || body === undefined || body === '') return null;
  const text = clip(body, MAX_PARSED_BODY);
  let result: string;
  try {
    result = JSON.stringify(redactJson(JSON.parse(text)));
  } catch {
    const first = text.trimStart();
    const jsonLike = first.startsWith('{') || first.startsWith('[');
    // JSON cut at the preview limit does not parse: its pairs are still cleaned, and every
    // fallback goes through `redactText` last.
    result = jsonLike
      ? redactText(redactJsonPairs(text))
      : looksLikeForm(text)
        ? redactText(
            text
              .split('&')
              .map((pair) => redactPair(pair, false))
              .join('&')
          )
        : redactText(text);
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
