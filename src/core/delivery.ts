/**
 * Sends reports so that none is lost (D28, D38): each one is written to the outbox before its
 * first attempt and deleted only when the server confirms it (and the tester saw its link) or
 * refuses it for good. A refusal of the team's plan (month used up, app paused) is not for good:
 * the report waits for the 1st or for the team to change its plan. Whatever could not go out is
 * tried again when the app starts, when it comes back to the foreground (the platform layer calls
 * {@link ReportDelivery.wake}), when another report reaches the server, and on a growing timer
 * while it stays open.
 *
 * A port of `delivery.dart`. Time, sleeping, timers, storage and the network enter by constructor.
 */

import { buildShareLink } from './link.ts';
import type { ReportOutbox } from './outbox.ts';
import type { PendingReport } from './pending-report.ts';
import type {
  BackgroundPort,
  RandomUnit,
  Scheduler,
  SealResult,
  Sleep,
  TimerHandle,
} from './ports.ts';
import { markSent, quietly, sendWithQuickRetries } from './delivery-support.ts';
import { NetworkWake } from './network-wake.ts';
import { PlanHolds } from './plan-holds.ts';
import {
  askForRoom,
  storeKey,
  uploadReport,
  UploadException,
  type UploadConfig,
  type UploadFailure,
  type UploadResult,
} from './uploader.ts';

/** What happened to a report the tester just sent. */
export type DeliveryOutcome =
  | { kind: 'sent'; result: UploadResult }
  /** `saved` is true when the report stayed on the phone and goes out on its own as soon as it can. */
  | { kind: 'failed'; failure: UploadFailure; saved: boolean };

export type DeliveryOptions = {
  upload: UploadConfig;
  outbox: ReportOutbox;
  background: BackgroundPort;
  sleep: Sleep;
  scheduler: Scheduler;
  /** Jitter of the quick retries; `Math.random` unless a test injects one. */
  random?: RandomUnit;
  /** Told about every report the server made, with the key that opens it. */
  onSent?: (result: UploadResult, key: Uint8Array, endpoint: string, appKey: string) => void;
  /** The links of reports that went out after the tester closed the flow and nobody has seen yet. */
  onDelivered?: (results: readonly UploadResult[]) => void;
};

const MIN_NEXT_MS = 5000;
const MAX_NEXT_MS = 60 * 60_000;

export class ReportDelivery {
  private delivered: UploadResult[] = [];
  private readonly unseen = new Map<string, PendingReport>();
  /** Reports the open capture flow handles itself; the background drain leaves them alone. */
  private readonly claimed = new Set<string>();
  /** Claimed reports invalidated by `discardAll`: deleted on release instead of drained. */
  private readonly discardedClaimed = new Set<string>();
  private readonly holds: PlanHolds;
  private readonly network: NetworkWake;
  private running: Promise<void> | null = null;
  private drainAgain = false;
  /** Bumped by `discardAll`: an upload that started in an earlier epoch does not write back. */
  private epoch = 0;
  private closed = false;
  private timer: TimerHandle | null = null;

  constructor(private readonly options: DeliveryOptions) {
    this.holds = new PlanHolds(options.outbox, this.claimed, () => this.drainIfIdle());
    this.network = new NetworkWake(options.upload.clock, options.random ?? Math.random);
  }

  private get config(): UploadConfig {
    return this.options.upload;
  }

  /** Reports that went out in the background and whose link nobody has seen yet. */
  get undelivered(): readonly UploadResult[] {
    return this.delivered;
  }

  /**
   * Starts the background drain: now, and on the timer after each pass. `wake` says that a person
   * just opened the app (see {@link wake}); a browser extension, whose worker starts again every
   * few seconds, does not say it.
   */
  start(options: { wake?: boolean } = {}): void {
    this.closed = false;
    void (options.wake ? this.wake() : this.drain());
  }

  /**
   * The app was opened or came back to the foreground: a drain that also tries the reports delayed
   * only by the network, at most once every few minutes (`WAKE_FLOOR_MS`) while it keeps failing.
   */
  wake(): Promise<void> {
    this.network.request();
    return this.drain();
  }

  dispose(): void {
    this.closed = true;
    this.clearTimer();
  }

  /** Deletes every saved report and every link not seen yet. */
  async discardAll(): Promise<void> {
    this.clearTimer();
    this.epoch++;
    this.setDelivered([]);
    this.unseen.clear();
    for (const name of this.claimed) this.discardedClaimed.add(name);
    for (const pending of await this.options.outbox.pending()) {
      if (!this.claimed.has(pending.name)) await quietly(() => pending.remove());
    }
  }

  /**
   * Writes a report to disk before it is sent: `seal` makes the envelope under the name it gets.
   * Throws when the disk refuses or the envelope is too large; nothing stays on the phone then.
   */
  async keep(seal: (name: string) => Promise<SealResult>): Promise<PendingReport> {
    const epoch = this.epoch;
    const pending = await this.options.outbox.add({
      appKey: this.config.appKey,
      endpoint: this.config.endpoint,
      seal,
    });
    this.claimed.add(pending.name);
    if (epoch !== this.epoch) this.discardedClaimed.add(pending.name);
    return pending;
  }

  /**
   * Sends a kept report while the tester watches. A failure that may pass leaves it on disk for the
   * drain; a refusal deletes it.
   */
  deliver(pending: PendingReport): Promise<DeliveryOutcome> {
    return this.inBackground(() => this.deliverNow(pending));
  }

  private async deliverNow(pending: PendingReport): Promise<DeliveryOutcome> {
    if (this.discardedClaimed.delete(pending.name)) {
      await quietly(() => pending.remove());
      return { kind: 'failed', failure: 'network', saved: false };
    }
    const epoch = this.epoch;
    try {
      const result = await sendWithQuickRetries(
        this.config,
        pending,
        this.options.sleep,
        this.options.random
      );
      if (epoch !== this.epoch) {
        this.discardedClaimed.delete(pending.name);
        await quietly(() => pending.remove());
        return { kind: 'sent', result };
      }
      this.options.onSent?.(result, pending.key, pending.endpoint, pending.appKey);
      // The tester sees the link now; only a key still to store keeps it.
      await quietly(() => markSent(pending, result, true));
      await quietly(() => this.holds.wake(pending));
      if (this.network.reachedWatched(pending.endpoint)) this.drainIfIdle();
      return { kind: 'sent', result };
    } catch (error) {
      if (!(error instanceof UploadException)) throw error;
      if (epoch !== this.epoch) {
        this.discardedClaimed.delete(pending.name);
        await quietly(() => pending.remove());
        return { kind: 'failed', failure: error.failure, saved: false };
      }
      if (!error.retryable) {
        await quietly(() => pending.remove());
        return { kind: 'failed', failure: error.failure, saved: false };
      }
      await quietly(() => this.failed(pending, error));
      if (error.waitsForPlan) {
        this.holds.planHolds = true;
        await quietly(() => this.holds.holdOthers(pending));
      }
      return { kind: 'failed', failure: error.failure, saved: true };
    }
  }

  /** Records why `pending` did not go out, on disk and for the reports waiting with it. */
  private failed(pending: PendingReport, error: UploadException, early = false): Promise<void> {
    const { retryAfter, waitsForPlan } = error;
    const limited = error.failure === 'rateLimited';
    this.network.failed(pending, waitsForPlan ? null : retryAfter, { early, limited });
    // Its turn came while the key was over its limit: it waits for room, not for a longer backoff.
    if (limited && !early && pending.waitsForNetwork)
      return pending.failed({ retryAfter: this.network.floorLeft(), early: true });
    const network = error.failure === 'network';
    return pending.failed({ retryAfter, waitsForPlan, network, early });
  }

  /** The capture flow closed: its report, if still waiting, now belongs to the drain. */
  release(pending: PendingReport | null): void {
    if (!pending || !this.claimed.delete(pending.name)) return;
    if (this.discardedClaimed.delete(pending.name)) {
      void quietly(() => pending.remove());
      return;
    }
    void this.drain();
  }

  /** The tester saw (copied, shared or closed) the link of `result`. */
  async seen(result: UploadResult, options: { dismiss?: boolean } = {}): Promise<void> {
    if (options.dismiss) this.setDelivered(this.delivered.filter((r) => r !== result));
    const pending = this.unseen.get(result.id);
    this.unseen.delete(result.id);
    if (pending) await quietly(() => pending.update({ shown: true }));
  }

  /**
   * Sends every waiting report that is due (or that `NetworkWake` lets go early), oldest first. A
   * call during a running drain makes it go round once more and waits for it.
   */
  drain(): Promise<void> {
    if (this.closed) return Promise.resolve();
    if (this.running) {
      this.drainAgain = true;
      return this.running;
    }
    const run = this.inBackground(() => this.drainLoop()).finally(() => {
      this.running = null;
    });
    this.running = run;
    return run;
  }

  private drainIfIdle(): void {
    if (this.running !== null) {
      this.drainAgain = true;
    } else {
      void this.drain();
    }
  }

  private async drainLoop(): Promise<void> {
    do {
      this.drainAgain = false;
      try {
        await this.drainOnce();
      } catch (error) {
        this.config.log?.(`outbox drain failed: ${String(error)}`);
      }
      if (this.drainAgain && !this.closed) continue;
      // A listing that fails now must not end as an unhandled rejection in the app.
      await quietly(() => this.scheduleNext());
    } while (this.drainAgain && !this.closed);
  }

  private async drainOnce(): Promise<void> {
    const epoch = this.epoch;
    const all = await this.options.outbox.pending();
    if (this.closed || epoch !== this.epoch) return;
    // Reports the plan holds back (still waiting from an earlier round, or refused in this one):
    // the others for the same app would be refused too, so they wait with them.
    const now = this.config.clock();
    const held = all.filter((p) => !p.sent && p.waitsForPlan && !p.dueAt(now));
    this.holds.markScanned(held.length > 0);
    for (const pending of this.network.begin(all)) {
      if (this.closed || epoch !== this.epoch) return;
      if (this.claimed.has(pending.name)) continue;
      const like = pending.sent
        ? undefined
        : held.find((h) => h !== pending && pending.sameDestination(h));
      if (like) {
        if (pending.dueAt(this.config.clock())) await quietly(() => pending.waitLike(like));
        continue;
      }
      const early = !pending.dueAt(this.config.clock()) && this.network.allows(pending);
      // One odd report never stops the others.
      try {
        if (!(await this.drainOne(pending, held, early))) return;
      } catch (error) {
        if (epoch !== this.epoch) return;
        this.config.log?.(`could not send a saved report: ${String(error)}`);
        if (!early || pending.sent) await quietly(() => pending.failed());
      }
    }
  }

  /** Handles one waiting report. False when the network is down and the round should stop. */
  private async drainOne(
    pending: PendingReport,
    held: PendingReport[],
    early: boolean
  ): Promise<boolean> {
    if (pending.sent) {
      if (!pending.shown) this.announce(pending);
      if (pending.keyPending && pending.dueAt(this.config.clock()))
        await this.storeKeyLater(pending);
      return true;
    }
    if (!early && !pending.dueAt(this.config.clock())) return true;
    const epoch = this.epoch;
    try {
      const { endpoint, appKey } = pending;
      const config = { ...this.config, endpoint, appKey, saved: true };
      if (this.network.mustAsk(pending.endpoint, early)) {
        this.network.count();
        await askForRoom(config);
        if (this.closed || epoch !== this.epoch) return true;
        this.network.hasRoom(pending.endpoint);
      }
      this.network.count();
      const result = await uploadReport(config, pending.sealed());
      if (epoch !== this.epoch) return true;
      this.options.onSent?.(result, pending.key, pending.endpoint, pending.appKey);
      await markSent(pending, result, false);
      if (this.closed || epoch !== this.epoch) return true;
      this.announce(pending);
      if (this.network.reachedInPass(pending.endpoint)) this.drainAgain = true;
      if (await this.holds.wake(pending)) this.drainAgain = true;
    } catch (error) {
      if (!(error instanceof UploadException)) throw error;
      if (epoch !== this.epoch) return true;
      if (!error.retryable) {
        await pending.remove();
        return true;
      }
      await this.failed(pending, error, early);
      if (error.waitsForPlan) {
        this.holds.planHolds = true;
        held.push(pending);
      }
      // Still no network: the others would fail the same way.
      if (error.failure === 'network') return false;
    }
    return true;
  }

  /** Shows the link of a report sent in the background, once. */
  private announce(pending: PendingReport): void {
    const id = pending.sentId;
    if (id === null || this.unseen.has(id)) return;
    this.unseen.set(id, pending);
    this.setDelivered([
      ...this.delivered,
      {
        id,
        link: buildShareLink({ id, key: pending.key, origin: pending.endpoint }),
        expiresAt: pending.expiresAt,
        keyStoredOnServer: pending.keyStoredOnServer,
        held: pending.held,
        keyCustodyFailed: pending.keyPending,
        keyToken: null,
      },
    ]);
  }

  /**
   * The team plan keeps the key, and the first try to give it failed. It is tried again with the
   * permission the upload got; without one (or when the app now keeps keys on the phone) it is not
   * sent.
   */
  private async storeKeyLater(pending: PendingReport): Promise<void> {
    const keyToken = pending.keyToken;
    if (keyToken === null || this.config.keepKeyOnDevice) {
      this.config.log?.(`the key of ${pending.sentId} stays on the phone.`);
      return pending.update({ keyPending: false });
    }
    const epoch = this.epoch;
    const outcome = await storeKey(
      { ...this.config, endpoint: pending.endpoint, appKey: pending.appKey },
      { id: pending.sentId ?? '', key: pending.key, keyToken }
    );
    if (epoch !== this.epoch) return;
    if (outcome === 'failed') return pending.failed();
    if (outcome === 'refused')
      this.config.log?.(`the server refused the key of ${pending.sentId}.`);
    await pending.update({ keyPending: false, keyStoredOnServer: outcome === 'stored' });
  }

  private async scheduleNext(): Promise<void> {
    this.clearTimer();
    if (this.closed) return;
    const waiting = (await this.options.outbox.pending()).filter(
      (p) => !this.claimed.has(p.name) && (!p.sent || p.keyPending)
    );
    if (waiting.length === 0 || this.closed) return;
    const next = Math.min(...waiting.map((p) => p.nextAt)) - this.config.clock();
    const wait = Math.min(
      Math.max(Math.min(next, this.network.waitMs ?? next), MIN_NEXT_MS),
      MAX_NEXT_MS
    );
    this.timer = this.options.scheduler.set(() => void this.drain(), wait);
  }

  private clearTimer(): void {
    if (this.timer !== null) this.options.scheduler.clear(this.timer);
    this.timer = null;
  }

  private setDelivered(results: UploadResult[]): void {
    this.delivered = results;
    this.options.onDelivered?.(results);
  }

  /** Runs `work` with the time the system grants to finish it in the background (iOS, ~30 s). */
  private async inBackground<T>(work: () => Promise<T>): Promise<T> {
    const { background } = this.options;
    const task = await background.begin().catch(() => null);
    try {
      return await work();
    } finally {
      if (task !== null) void background.end(task).catch(() => undefined);
    }
  }
}
