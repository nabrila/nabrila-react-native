/** Why an upload failed, and how the API's refusals map to it. A port of the errors in `uploader.dart`. */

import { uploadRetryAfter } from '../engine/report-rules.ts';
import type { UploadResponse } from './ports.ts';

/** Why an upload failed. The UI maps each one to a message for the tester. */
export type UploadFailure =
  | 'invalidKey'
  | 'suspended'
  | 'tooLarge'
  | 'quota'
  | 'planLimit'
  | 'rateLimited'
  | 'badEnvelope'
  | 'network'
  | 'server';

export class UploadException extends Error {
  /**
   * `retryAfter` is how long the server asked to wait, in milliseconds. `permanent` is true only
   * when the Nabrila API itself refused the report with a code that never changes on a retry: a
   * bare 401, 403 or 400 from a hotel login page, a proxy or a firewall is not permanent.
   */
  constructor(
    readonly failure: UploadFailure,
    readonly statusCode: number | null = null,
    readonly retryAfter: number | null = null,
    readonly permanent = false
  ) {
    super(`UploadException(${failure}, ${statusCode})`);
  }

  /** Whether the same bytes may succeed later. */
  get retryable(): boolean {
    return !this.permanent;
  }

  /**
   * The API refused it for the team's plan: the month's reports are used up (`quota`) or the app
   * is paused (`plan_limit`). The report waits on the phone for the month to reset or the team to
   * change its plan; no quick retry helps.
   */
  get waitsForPlan(): boolean {
    return !this.permanent && (this.failure === 'quota' || this.failure === 'planLimit');
  }
}

/** Codes of the API that a retry never changes. */
const PERMANENT = new Map<string, UploadFailure>([
  ['invalid_key', 'invalidKey'],
  ['suspended', 'suspended'],
  ['too_large', 'tooLarge'],
  ['bad_envelope', 'badEnvelope'],
]);

/** Codes that pass when the team's plan allows it again (D38). */
const WAIT_FOR_PLAN = new Map<string, UploadFailure>([
  ['quota', 'quota'],
  ['plan_limit', 'planLimit'],
]);

/** A month's reset is never further away than 31 days. Other codes wait an hour at most. */
const LONGEST_PLAN_WAIT_S = 32 * 86_400;
const LONGEST_OTHER_WAIT_S = 3600;

function apiCode(body: string): string | null {
  try {
    const json: unknown = JSON.parse(body);
    if (typeof json !== 'object' || json === null) return null;
    const { error, reason } = json as { error?: unknown; reason?: unknown };
    const value = error ?? reason;
    return typeof value === 'string' ? value : null;
  } catch {
    return null;
  }
}

function headerValue(headers: Record<string, string>, lowerName: string): string {
  if (Object.hasOwn(headers, lowerName)) return headers[lowerName] ?? '';
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lowerName) return v;
  }
  return '';
}

/** The failure of a response that was not a `200` or `201`. */
export function failureOf(response: UploadResponse, now: Date): UploadException {
  const code = apiCode(response.body);
  const status = response.status;
  const plan = code === null ? undefined : WAIT_FOR_PLAN.get(code);
  const ceiling = plan === undefined ? LONGEST_OTHER_WAIT_S : LONGEST_PLAN_WAIT_S;
  const header = headerValue(response.headers, 'retry-after').trim();
  // The header is the server's word; the engine's rule is the same answer for a proxy that dropped it.
  const seconds = /^[+-]?\d+$/.test(header)
    ? Number(header)
    : uploadRetryAfter(code ?? '', status, now);
  const retryAfter = seconds === null || seconds < 0 ? null : Math.min(seconds, ceiling) * 1000;
  const permanent = code === null ? undefined : PERMANENT.get(code);
  if (permanent !== undefined) return new UploadException(permanent, status, retryAfter, true);
  if (plan !== undefined) return new UploadException(plan, status, retryAfter);
  // Anything else did not come from the API's own refusals: it is a server problem, retried.
  const failure = status === 429 || code === 'rate_limited' ? 'rateLimited' : 'server';
  return new UploadException(failure, status, retryAfter);
}
