import { toBase64url } from '../engine/base64url.ts';

export const DEFAULT_ENDPOINT = 'https://nabrila.com';

/**
 * `<origin>/r/<id>#k=<base64url key, no padding>`; the origin is `https://nabrila.com` unless the
 * app overrides the endpoint.
 */
export function buildShareLink(args: { id: string; key: Uint8Array; origin?: string }): string {
  const origin = args.origin ?? DEFAULT_ENDPOINT;
  const base = origin.endsWith('/') ? origin.slice(0, -1) : origin;
  return `${base}/r/${encodeURIComponent(args.id)}#k=${toBase64url(args.key)}`;
}
