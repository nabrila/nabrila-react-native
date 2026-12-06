import type { ReportOutbox } from './outbox.ts';
import type { PendingReport } from './pending-report.ts';

/**
 * Reports that the team's plan holds back (D38). When one is refused, the other saved reports for
 * the same app wait as long instead of each sending its bytes to hear the same answer; when one
 * goes out, the plan let reports in again and the waiting ones are due now.
 */
export class PlanHolds {
  /** Some saved report waits for the plan; until one does (once scanned), a send never lists the outbox to wake them. */
  planHolds = false;
  /** False until either a drain or a wake has inspected the outbox on disk (handles cold restarts). */
  private scanned = false;

  constructor(
    private readonly outbox: ReportOutbox,
    private readonly claimed: ReadonlySet<string>,
    private readonly drainIfIdle: () => void
  ) {}

  /** Records what a drain pass observed on disk. */
  markScanned(hasHeld: boolean): void {
    this.scanned = true;
    this.planHolds = hasHeld;
  }

  /** `refused` was refused while the tester watched: the others for the same app wait as long. */
  async holdOthers(refused: PendingReport): Promise<void> {
    for (const other of await this.outbox.pending()) {
      if (other.name === refused.name || other.sent) continue;
      if (this.claimed.has(other.name) || !other.sameDestination(refused)) continue;
      await other.waitLike(refused);
    }
  }

  /** `sent` went out: waiting reports for the same app are due now. True when it woke any. */
  async wake(sent: PendingReport): Promise<boolean> {
    if (this.scanned && !this.planHolds) return false;
    let woke = false;
    let remainingHeld = false;
    for (const other of await this.outbox.pending()) {
      if (other.sent || !other.waitsForPlan || other.name === sent.name) continue;
      if (this.claimed.has(other.name) || !other.sameDestination(sent)) {
        remainingHeld = true;
        continue;
      }
      await other.retryNow();
      woke = true;
    }
    this.scanned = true;
    this.planHolds = remainingHeld;
    if (woke) this.drainIfIdle();
    return woke;
  }
}
