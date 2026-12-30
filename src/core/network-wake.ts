import { withJitter } from './delivery-support.ts';
import type { PendingReport } from './pending-report.ts';
import type { Clock, RandomUnit } from './ports.ts';

/**
 * After a failed attempt, no report goes out before its time for this long (±20 %), however many
 * times the app is opened: without a network each try costs battery and maybe the whole upload.
 * After a refusal of the server it is up to three times longer, at random: a whole team whose Wi-Fi
 * just came back is over the limit of its key, and must not come back together again.
 */
export const WAKE_FLOOR_MS = 5 * 60_000;

/**
 * Reports that wait only because the network failed. Their backoff grows up to an hour, so when the
 * app is opened, or when another report reaches the same server, they are tried before their time.
 * A wait the server asked for is never cut short. A port of `network_wake.dart`.
 */
export class NetworkWake {
  /** The app was opened and the reports were not tried yet: the floor may still hold them. */
  private wanted = false;
  /** Some saved report waits for the network; assumed until a pass has looked. */
  private delayed = true;
  /** This pass tries them all, whatever their server. */
  private all = false;
  /** Servers that took a report: in this pass, and for the next one. */
  private reached = new Set<string>();
  private reachedNext = new Set<string>();
  /** Servers that failed in this pass. */
  private readonly refused = new Set<string>();
  /** Reports whose early try failed: they go last, so one that never fits does not block the rest. */
  private readonly lost = new Set<string>();
  private floorFrom = 0;
  private floorUntil = 0;

  constructor(
    private readonly clock: Clock,
    private readonly random: RandomUnit
  ) {}

  /** The app started or came back to the foreground. */
  request(): void {
    this.wanted = true;
  }

  /** Starts a pass over `reports` and returns the order to try them in. */
  begin(reports: PendingReport[]): PendingReport[] {
    const delayed = reports.filter((p) => !p.sent && p.waitsForNetwork);
    this.delayed = delayed.length > 0;
    this.all = this.wanted && this.delayed && this.floorLeft() === 0;
    if (this.all || !this.delayed) this.wanted = false;
    this.reached = this.reachedNext;
    this.reachedNext = new Set();
    this.refused.clear();
    if (delayed.every((p) => this.lost.has(p.name))) this.lost.clear();
    if (this.lost.size === 0 || (!this.all && this.reached.size === 0)) return reports;
    const last = (p: PendingReport) => this.lost.has(p.name);
    return [...reports.filter((p) => !last(p)), ...reports.filter(last)];
  }

  /** Whether `pending`, which is not due yet, is tried now. */
  allows(pending: PendingReport): boolean {
    const { endpoint } = pending;
    return (
      pending.mayGoEarly(this.clock()) &&
      !this.refused.has(endpoint) &&
      (this.all || this.reached.has(endpoint))
    );
  }

  /** A report reached `endpoint` in this pass. True when another pass has to send the ones skipped. */
  reachedInPass(endpoint: string): boolean {
    if (!this.delayed || this.all || this.reached.has(endpoint)) return false;
    this.reached.add(endpoint);
    this.reachedNext.add(endpoint);
    return true;
  }

  /** A report reached `endpoint` while the tester watched. True when others may be waiting for it. */
  reachedWatched(endpoint: string): boolean {
    if (this.delayed) this.reachedNext.add(endpoint);
    return this.delayed;
  }

  /** An attempt failed: nothing else goes early to that server in this pass, nor anywhere for a while. */
  failed(pending: PendingReport, retryAfter: number | null, early = false): void {
    this.delayed = true;
    this.refused.add(pending.endpoint);
    this.reached.delete(pending.endpoint);
    this.reachedNext.delete(pending.endpoint);
    if (early) this.lost.add(pending.name);
    const spread = retryAfter === null ? 1 : 1 + 2 * this.random();
    const floor = withJitter(WAKE_FLOOR_MS * spread, this.random);
    const wait = Math.max(floor, retryAfter ?? 0, this.floorLeft());
    this.floorFrom = this.clock();
    this.floorUntil = this.floorFrom + wait;
  }

  /** Milliseconds until the reports asked for with `request` may be tried; `null` when nobody asked. */
  get waitMs(): number | null {
    return this.wanted ? this.floorLeft() : null;
  }

  /** A clock set back ends the floor instead of stretching it. */
  private floorLeft(): number {
    const now = this.clock();
    return now < this.floorFrom ? 0 : Math.max(0, this.floorUntil - now);
  }
}
