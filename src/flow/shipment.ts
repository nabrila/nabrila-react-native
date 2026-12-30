import type { DeliveryOutcome, FrozenReplay, PendingReport, Screenshot } from '../core/index.ts';
import { failureOf, sealCaptured, type EventsSnapshot, type ReportInput } from '../report.ts';
import type { NabrilaRuntime } from '../runtime.ts';

/** What sending can end in: the delivery's own outcomes, or that the drawings could not be burned in. */
export type ShipmentOutcome = DeliveryOutcome | { kind: 'drawingLost' };

/**
 * One report on its way. It is sealed once: a retry after a failure sends the same sealed report
 * again (a second seal would make a second, different report), and it only starts over, from the
 * editor, when nothing was sealed.
 */
export class Shipment {
  private pending: PendingReport | null = null;
  private burned: Screenshot | null = null;
  private sending: Promise<unknown> = Promise.resolve();
  private disposed = false;

  constructor(
    private readonly runtime: NabrilaRuntime,
    private readonly png: Screenshot | null,
    private readonly replay: FrozenReplay | null,
    private readonly snapshot: EventsSnapshot
  ) {}

  /**
   * Seals (once), saves, sends. `burn` takes the screen again with the drawings on it; it is
   * `null` when there are none and the screenshot goes as captured. The report is never sent
   * without the drawings the person made: a block they put over something private must not be missing.
   */
  send(input: ReportInput, burn: (() => Promise<Screenshot>) | null): Promise<ShipmentOutcome> {
    const sending = this.sendNow(input, burn);
    this.sending = sending;
    return sending;
  }

  private async sendNow(
    input: ReportInput,
    burn: (() => Promise<Screenshot>) | null
  ): Promise<ShipmentOutcome> {
    try {
      if (this.pending === null) {
        if (burn) {
          // A retry after a failed seal burns again: the earlier picture is let go first.
          this.drop(this.burned);
          this.burned = null;
          try {
            this.burned = await burn();
          } catch {
            return { kind: 'drawingLost' };
          }
        }
        this.pending = await this.seal(input);
      }
      const outcome = await this.runtime.delivery.deliver(this.pending);
      if (outcome.kind === 'failed' && !outcome.saved) {
        // Permanent refusal already removed the envelope from disk: clear so a retry reseals.
        const old = this.pending;
        this.pending = null;
        this.runtime.delivery.release(old);
      }
      return outcome;
    } catch (error) {
      const failure = failureOf(error);
      // Once sealed, the report is on the phone and the drain sends it later.
      return failure.kind === 'failed'
        ? failure
        : { kind: 'failed', failure: 'server', saved: this.pending !== null };
    }
  }

  /**
   * Waits for the video, when it is still being made, and seals. The person may leave the app right
   * after Send: iOS is asked for the time to end this, or the report would not be on the phone yet.
   */
  private async seal(input: ReportInput): Promise<PendingReport> {
    const { background } = this.runtime.deps.ports;
    const task = await background.begin().catch(() => null);
    try {
      const captured = { png: this.burned ?? this.png, replay: (await this.replay?.taken) ?? null };
      return await sealCaptured(this.runtime, input, captured, this.snapshot);
    } finally {
      if (task !== null) void background.end(task).catch(() => undefined);
    }
  }

  /**
   * Back to the editor after a failure that sending again cannot fix: the next send seals a new
   * report with the new edits, so the old one is deleted from the phone and never goes out.
   */
  reset(): void {
    this.drop(this.burned);
    this.burned = null;
    const old = this.pending;
    this.pending = null;
    if (old) {
      void old
        .remove()
        .catch(() => undefined)
        .finally(() => this.runtime.delivery.release(old));
    }
  }

  /**
   * The flow closed: a report still waiting goes out later on its own, and the pictures are let go,
   * once the send that may be using them ends. Safe to repeat.
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    void this.sending.then(() => {
      this.runtime.delivery.release(this.pending);
      for (const attachment of [this.png, this.burned, this.replay]) this.drop(attachment);
    });
  }

  private drop(attachment: { ref: string } | null): void {
    if (attachment)
      void this.runtime.deps.ports.capture.release(attachment.ref).catch(() => undefined);
  }
}
