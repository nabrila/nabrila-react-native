import { toBase64url } from '../engine/base64url.ts';

export const DEFAULT_ENDPOINT = 'https://nabrila.com';

/** What `Uri.encodeComponent` leaves alone: unreserved characters only. */
const encodeComponent = (value: string): string =>
  encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );

/**
 * `<origin>/r/<id>#k=<base64url key, no padding>`; the origin is `https://nabrila.com` unless the
 * app overrides the endpoint.
 */
export function buildShareLink(args: { id: string; key: Uint8Array; origin?: string }): string {
  const origin = args.origin ?? DEFAULT_ENDPOINT;
  const base = origin.endsWith('/') ? origin.slice(0, -1) : origin;
  return `${base}/r/${encodeComponent(args.id)}#k=${toBase64url(args.key)}`;
}
