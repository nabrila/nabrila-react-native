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

/** What a key may send per minute (`UPLOAD_LIMITER` in `cloudflare.config.ts`); the rest is refused. */
const BURST = 10;
const BURST_WINDOW_MS = 60_000;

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
  /** Servers that said in this pass that they take reports (`askForRoom`). */
  private readonly roomy = new Set<string>();
  /** Servers whose key went over its limit: every pass asks them first, until nothing waits. */
  private readonly busy = new Set<string>();
  /** Requests of this phone since `burstFrom`. */
  private burst = 0;
  private burstFrom = 0;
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
    this.roomy.clear();
    if (reports.every((p) => p.sent)) this.busy.clear();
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
      (this.all || this.reached.has(endpoint)) &&
      !this.burstSpent()
    );
  }

  /**
   * Whether to ask `endpoint` for room before a report goes there: once per pass, so that without a
   * network, or with the key over its limit, the try costs one byte and not a whole report.
   */
  mustAsk(endpoint: string, early: boolean): boolean {
    if (this.reached.has(endpoint) || this.roomy.has(endpoint)) return false;
    return early || this.busy.has(endpoint);
  }

  /** `endpoint` takes reports now. */
  hasRoom(endpoint: string): void {
    this.roomy.add(endpoint);
  }

  /** A question or a report goes out: both count for the limit of the key. */
  count(): void {
    if (this.burstLeft() === 0) {
      this.burstFrom = this.clock();
      this.burst = 0;
    }
    this.burst++;
  }

  /** Whether this phone alone used up the minute of the key: what is left goes in the next one. */
  private burstSpent(): boolean {
    const left = this.burstLeft();
    if (this.burst < BURST || left === 0) return false;
    this.wanted = true;
    this.hold(left);
    return true;
  }

  private burstLeft(): number {
    const passed = this.clock() - this.burstFrom;
    return passed < 0 ? 0 : Math.max(0, BURST_WINDOW_MS - passed);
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
    this.count();
    if (this.delayed) this.reachedNext.add(endpoint);
    return this.delayed;
  }

  /**
   * An attempt failed: nothing else goes early to that server in this pass, nor anywhere for a
   * while. `limited`: its key is over the limit, so the rest is tried again when the floor ends.
   */
  failed(
    pending: PendingReport,
    retryAfter: number | null,
    { early = false, limited = false } = {}
  ): void {
    this.delayed = true;
    if (limited) {
      this.busy.add(pending.endpoint);
      this.wanted = true;
    } else {
      // Whatever answered the question may let a report through: the next one goes at its time.
      this.busy.delete(pending.endpoint);
    }
    this.roomy.delete(pending.endpoint);
    this.refused.add(pending.endpoint);
    this.reached.delete(pending.endpoint);
    this.reachedNext.delete(pending.endpoint);
    if (early) this.lost.add(pending.name);
    const spread = retryAfter === null ? 1 : 1 + 2 * this.random();
    const floor = withJitter(WAKE_FLOOR_MS * spread, this.random);
    this.hold(Math.max(floor, retryAfter ?? 0));
  }

  private hold(ms: number): void {
    const wait = Math.max(ms, this.floorLeft());
    this.floorFrom = this.clock();
    this.floorUntil = this.floorFrom + wait;
  }

  /** Milliseconds until the reports asked for with `request` may be tried; `null` when nobody asked. */
  get waitMs(): number | null {
    return this.wanted ? this.floorLeft() : null;
  }

  /** What is left of the floor. A clock set back ends it instead of stretching it. */
  floorLeft(): number {
    const now = this.clock();
    return now < this.floorFrom ? 0 : Math.max(0, this.floorUntil - now);
  }
}
