import type { UploadFailure } from '../core/index.ts';
import type { FlowStrings as Strings } from './strings-type.ts';

/** What went wrong. A report the plan holds back on the phone says when it goes out. */
export function failureText(s: Strings, failure: UploadFailure, saved: boolean): string {
  switch (failure) {
    case 'invalidKey':
      return s.errInvalidKey;
    case 'suspended':
      return s.errSuspended;
    case 'tooLarge':
      return s.errTooLarge;
    case 'quota':
      return saved ? s.errQuotaSaved : s.errQuota;
    case 'planLimit':
      return saved ? s.errPlanLimitSaved : s.errPlanLimit;
    case 'rateLimited':
      return s.errRateLimited;
    case 'badEnvelope':
      return s.errBadEnvelope;
    case 'network':
      return s.errNetwork;
    default:
      return s.errServer;
  }
}

/** Failures that sending again cannot fix. */
const HOLDS = new Set<UploadFailure>(['quota', 'planLimit', 'suspended', 'invalidKey']);

/** Those texts already say the report is saved and when it goes out. */
export const isHeldByPlan = (failure: UploadFailure): boolean =>
  failure === 'quota' || failure === 'planLimit';

export const canRetry = (failure: UploadFailure, drawingLost: boolean): boolean =>
  !drawingLost && failure !== 'tooLarge' && !HOLDS.has(failure);

/** Back to the editor: the next send seals a new report. */
export const canEditAgain = (failure: UploadFailure, drawingLost: boolean): boolean =>
  drawingLost || failure === 'tooLarge';

/** The link with its key cut to the first characters: the whole key is copied or shared, never shown. */
export function maskedLink(link: string): string {
  const at = link.indexOf('#k=');
  if (at < 0) return link;
  return `${link.slice(0, at + 3)}${link.slice(at + 3, at + 7)}…`;
}
