import type { PendingReport } from './pending-report.ts';
import type { RandomUnit, Sleep } from './ports.ts';
import type { UploadGoing } from './upload-going.ts';
import { uploadReport, UploadException, type UploadConfig, type UploadResult } from './uploader.ts';

/**
 * Quick retries inside one send, only after failures that came fast (no route, connection reset):
 * a timeout already waited long enough.
 */
export const QUICK_RETRIES_MS = [1000, 3000];
const FAST_FAILURE_MS = 10_000;

/** `ms` with a random ±20 %, so phones that lost the same network do not all retry together. */
export function withJitter(ms: number, random: RandomUnit): number {
  return Math.round(ms * (0.8 + 0.4 * random()));
}

/**
 * Sends `pending` to its own app and server, trying again at once after a fast network failure.
 * `going` hears how each attempt moves.
 */
export async function sendWithQuickRetries(
  base: UploadConfig,
  pending: PendingReport,
  sleep: Sleep,
  random: RandomUnit = Math.random,
  going: UploadGoing | null = null
): Promise<UploadResult> {
  const { endpoint, appKey } = pending;
  const config = { ...base, endpoint, appKey, onTook: going?.took };
  for (let attempt = 0; ; attempt++) {
    const started = base.clock();
    try {
      return await uploadReport(config, pending.sealed());
    } catch (error) {
      going?.restart();
      if (!(error instanceof UploadException)) throw error;
      const fast = base.clock() - started < FAST_FAILURE_MS;
      const again =
        error.retryable &&
        !error.waitsForPlan &&
        error.failure !== 'rateLimited' &&
        fast &&
        attempt < QUICK_RETRIES_MS.length;
      if (!again) throw error;
      await sleep(withJitter(QUICK_RETRIES_MS[attempt] ?? 0, random));
    }
  }
}

export function markSent(
  pending: PendingReport,
  result: UploadResult,
  shown: boolean
): Promise<void> {
  return pending.markSent({
    id: result.id,
    expiresAt: result.expiresAt,
    keyPending: result.keyCustodyFailed,
    keyStoredOnServer: result.keyStoredOnServer,
    held: result.held === true,
    keyToken: result.keyToken,
    shown,
  });
}

/** Runs `work` and ignores its failure: the report is still on disk and the drain will find it. */
export async function quietly(work: () => Promise<unknown>): Promise<void> {
  try {
    await work();
  } catch {
    // Ignored on purpose.
  }
}
