/** One saved report and its retry state. A port of `PendingReport` in `outbox.dart`. */

import { fromBase64url, toBase64url } from '../engine/base64url.ts';
import type { ReportOutbox } from './outbox.ts';
import type { SealedReport } from './uploader.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The longest wait between two attempts. */
export const MAX_WAIT_MS = HOUR;
/**
 * The longest wait of a report that waits for the plan, even when the month resets later: a team
 * that upgrades mid-month gets the report within a day of the app being open.
 */
export const MAX_PLAN_WAIT_MS = DAY;
/** Up to this much is added to a wait for the plan, so a whole team does not come back at 00:00 UTC. */
export const PLAN_SPREAD_MS = 30 * MINUTE;

export const envelopeFile = (name: string) => `${name}.nbr`;
export const stateFile = (name: string) => `${name}.json`;

export type PendingFields = {
  key: Uint8Array;
  envelopeBytes: number;
  appKey: string;
  endpoint: string;
  createdAt: number;
  nextAt: number;
  reportId?: string;
};

/** One report in the {@link ReportOutbox}. Times are epoch milliseconds. */
export class PendingReport {
  readonly key: Uint8Array;
  readonly envelopeBytes: number;
  readonly appKey: string;
  readonly endpoint: string;
  readonly createdAt: number;
  /** The `id` its bytes give, when the seal said it. Not kept on disk: only its own send uses it. */
  readonly reportId: string | null;
  /** Failed attempts so far. */
  attempts = 0;
  /** Earliest time of the next automatic attempt. */
  nextAt: number;
  /** Set once the server made the report. */
  sentId: string | null = null;
  expiresAt: string | null = null;
  /** The plan keeps the key and the server does not have it yet. */
  keyPending = false;
  keyStoredOnServer = false;
  held = false;
  /** The server's permission to store the key of this report. */
  keyToken: string | null = null;
  /** The tester already saw the link. */
  shown = false;
  /**
   * The `id` of the link the tester already has, given while the report was still being sent
   * (D57). `null` when they have none.
   */
  earlyId: string | null = null;
  /** The team's plan refused it: it waits for the plan instead of backing off. */
  waitsForPlan = false;
  /**
   * It waits only because the network failed: nobody asked for this wait, so it may be cut short
   * (`NetworkWake`). False for an entry saved by an older SDK, whose reason is not known.
   */
  waitsForNetwork = false;
  /** Until when the server last asked to wait (`Retry-After`): never tried early before then. */
  askedUntil: number | null = null;

  constructor(
    private readonly outbox: ReportOutbox,
    readonly name: string,
    fields: PendingFields
  ) {
    this.key = fields.key;
    this.envelopeBytes = fields.envelopeBytes;
    this.appKey = fields.appKey;
    this.endpoint = fields.endpoint;
    this.createdAt = fields.createdAt;
    this.nextAt = fields.nextAt;
    this.reportId = fields.reportId ?? null;
  }

  get sent(): boolean {
    return this.sentId !== null;
  }

  /** Nothing left to do: the link was seen and the key, if needed, stored. */
  get settled(): boolean {
    return this.sent && this.shown && !this.keyPending;
  }

  /**
   * Whether the link the tester already has opens the report the server made: there is nothing new
   * to show them.
   */
  alreadyHas(result: { id: string; held?: boolean }): boolean {
    return this.earlyId === result.id && result.held !== true;
  }

  /** Writes down which link the tester has; throws when the disk refuses. */
  keepEarlyId(id: string | null): Promise<void> {
    this.earlyId = id;
    return this.save();
  }

  /** The report as it was sealed: the envelope file in the outbox and its key. */
  sealed(): SealedReport {
    return {
      body: { kind: 'file', name: envelopeFile(this.name), bytes: this.envelopeBytes },
      key: this.key,
    };
  }

  /**
   * Whether an automatic attempt is due at `now`. A wait longer than the longest backoff means the
   * clock went back: it is due.
   */
  dueAt(now: number): boolean {
    const wait = this.nextAt - now;
    const longest = this.waitsForPlan ? MAX_PLAN_WAIT_MS + PLAN_SPREAD_MS : MAX_WAIT_MS;
    return wait <= 0 || wait > longest * 1.25;
  }

  /**
   * Whether this report, not due yet, may be tried at `now`: only the network delays it, and any
   * wait the server asked for has passed.
   */
  mayGoEarly(now: number): boolean {
    return this.waitsForNetwork && (this.askedUntil === null || now >= this.askedUntil);
  }

  /**
   * Records a failed attempt and waits longer before the next one: 30 s, 1, 2, 4, 8 minutes and so
   * on, up to an hour, with some jitter so many phones that lost the same network do not all come
   * back at once. The server's `Retry-After` (`retryAfter`, in milliseconds), when longer, wins.
   *
   * With `waitsForPlan` the plan refused it: it waits what the server asked (the reset of the
   * month), a day at most, plus a spread, and lives up to {@link MAX_PLAN_AGE_MS} from then on.
   *
   * `network` says that nothing answered. An `early` attempt, made before its time, does not count:
   * the report keeps the wait it had, unless the server asked for a longer one.
   */
  async failed(
    options: {
      retryAfter?: number | null;
      waitsForPlan?: boolean;
      network?: boolean;
      early?: boolean;
    } = {}
  ): Promise<void> {
    if (options.retryAfter != null && !options.waitsForPlan)
      this.askedUntil = this.outbox.clock() + options.retryAfter;
    if (options.early && !options.waitsForPlan) {
      if (options.retryAfter == null) return;
      this.nextAt = Math.max(this.nextAt, this.askedUntil ?? 0);
      return this.save();
    }
    this.attempts++;
    this.waitsForPlan = options.waitsForPlan === true;
    this.waitsForNetwork = options.network === true;
    if (this.waitsForPlan) {
      const rawWait = options.retryAfter ?? MAX_PLAN_WAIT_MS;
      const wait = Math.min(Math.max(0, rawWait), MAX_PLAN_WAIT_MS);
      this.nextAt = this.outbox.clock() + wait + Math.round(PLAN_SPREAD_MS * this.outbox.random());
      return this.save();
    }
    const base = Math.min(30_000 * 2 ** Math.min(this.attempts - 1, 7), MAX_WAIT_MS);
    let wait = Math.round(base * (0.8 + 0.4 * this.outbox.random()));
    if (options.retryAfter != null && options.retryAfter > wait) wait = options.retryAfter;
    this.nextAt = this.outbox.clock() + wait;
    return this.save();
  }

  /**
   * Another report for the same app was just held by the plan: this one would be refused the same
   * way, so it waits as long instead of sending its bytes for nothing.
   */
  async waitLike(held: PendingReport): Promise<void> {
    this.waitsForPlan = true;
    this.waitsForNetwork = false;
    if (held.nextAt > this.nextAt) this.nextAt = held.nextAt;
    await this.save();
  }

  /** The plan lets reports in again: this one is due now instead of at its next daily try. */
  async retryNow(): Promise<void> {
    this.nextAt = this.outbox.clock();
    await this.save();
  }

  /** Whether this report goes to the same app on the same server as `other`. */
  sameDestination(other: PendingReport): boolean {
    return this.appKey === other.appKey && this.endpoint === other.endpoint;
  }

  /** The server made the report. The envelope is no longer needed; the state stays until settled. */
  async markSent(args: {
    id: string;
    expiresAt: string | null;
    keyPending: boolean;
    keyStoredOnServer?: boolean;
    held?: boolean;
    shown: boolean;
    keyToken: string | null;
  }): Promise<void> {
    this.sentId = args.id;
    this.waitsForNetwork = false;
    this.askedUntil = null;
    this.expiresAt = args.expiresAt;
    this.keyPending = args.keyPending;
    this.keyStoredOnServer = args.keyStoredOnServer === true;
    this.held = args.held === true;
    this.keyToken = args.keyPending ? args.keyToken : null;
    this.shown = args.shown;
    this.attempts = 0;
    this.nextAt = this.outbox.clock();
    if (this.settled) return this.remove();
    await this.save();
    await this.outbox.files.remove(envelopeFile(this.name));
  }

  /** Saves `shown` and `keyPending`, merging with the latest on-disk state, and deletes once settled. */
  async update(changes: {
    shown?: boolean;
    keyPending?: boolean;
    keyStoredOnServer?: boolean;
  }): Promise<void> {
    return this.outbox.serial(async () => {
      const text = await this.outbox.files.readText(stateFile(this.name));
      if (text === null) return;
      const latest = await PendingReport.parse(this.outbox, this.name, text);
      if (latest !== null) {
        this.sentId = latest.sentId;
        this.expiresAt = latest.expiresAt;
        this.shown = latest.shown;
        this.earlyId = latest.earlyId;
        this.keyPending = latest.keyPending;
        this.keyStoredOnServer = latest.keyStoredOnServer;
        this.held = latest.held;
        this.keyToken = latest.keyToken;
        this.attempts = latest.attempts;
        this.nextAt = latest.nextAt;
        this.waitsForPlan = latest.waitsForPlan;
        this.waitsForNetwork = latest.waitsForNetwork;
        this.askedUntil = latest.askedUntil;
      }
      if (changes.shown !== undefined) this.shown = changes.shown;
      if (changes.keyPending !== undefined) this.keyPending = changes.keyPending;
      if (changes.keyStoredOnServer !== undefined)
        this.keyStoredOnServer = changes.keyStoredOnServer;
      if (!this.keyPending) this.keyToken = null;
      if (this.settled) return this.outbox.removeFiles(this.name);
      await this.write();
    });
  }

  /** Deletes the report, serialized with other outbox operations. */
  remove(): Promise<void> {
    return this.outbox.serial(() => this.outbox.removeFiles(this.name));
  }

  private save(): Promise<void> {
    return this.outbox.serial(async () => {
      if (!(await this.outbox.files.exists(stateFile(this.name)))) return;
      await this.write();
    });
  }

  write(): Promise<void> {
    return this.outbox.files.writeText(
      stateFile(this.name),
      JSON.stringify({
        v: 1,
        key: toBase64url(this.key),
        envelopeBytes: this.envelopeBytes,
        appKey: this.appKey,
        endpoint: this.endpoint,
        createdAt: new Date(this.createdAt).toISOString(),
        attempts: this.attempts,
        nextAt: new Date(this.nextAt).toISOString(),
        sentId: this.sentId,
        expiresAt: this.expiresAt,
        ...(this.earlyId !== null && { earlyId: this.earlyId }),
        keyPending: this.keyPending,
        ...(this.keyStoredOnServer && { keyStoredOnServer: true }),
        ...(this.held && { held: true }),
        keyToken: this.keyToken,
        shown: this.shown,
        ...(this.waitsForPlan ? { waitsForPlan: true } : {}),
        ...(this.waitsForNetwork ? { waitsForNetwork: true } : {}),
        ...(this.askedUntil !== null && { askedUntil: new Date(this.askedUntil).toISOString() }),
      })
    );
  }

  /** The entry called `name`, or `null` when it is broken for good (bad JSON, no envelope to send). */
  static async parse(
    outbox: ReportOutbox,
    name: string,
    text: string
  ): Promise<PendingReport | null> {
    try {
      const json = JSON.parse(text) as Record<string, unknown>;
      const sentId = typeof json.sentId === 'string' ? json.sentId : null;
      // Not sent yet and no envelope: nothing to send.
      if (sentId === null && !(await outbox.files.exists(envelopeFile(name)))) return null;
      if (typeof json.key !== 'string') return null;
      const key = fromBase64url(json.key);
      const createdAt = Date.parse(String(json.createdAt));
      const nextAt = Date.parse(String(json.nextAt));
      if (key === null || Number.isNaN(createdAt) || Number.isNaN(nextAt)) return null;
      if (typeof json.appKey !== 'string' || typeof json.endpoint !== 'string') return null;
      const report = new PendingReport(outbox, name, {
        key,
        envelopeBytes:
          typeof json.envelopeBytes === 'number' &&
          Number.isFinite(json.envelopeBytes) &&
          json.envelopeBytes >= 0
            ? json.envelopeBytes
            : 0,
        appKey: json.appKey,
        endpoint: json.endpoint,
        createdAt,
        nextAt,
      });
      if (typeof json.attempts === 'number' && json.attempts < 0) return null;
      report.attempts =
        typeof json.attempts === 'number' && Number.isFinite(json.attempts) && json.attempts >= 0
          ? Math.trunc(json.attempts)
          : 0;
      report.sentId = sentId;
      report.expiresAt = typeof json.expiresAt === 'string' ? json.expiresAt : null;
      report.keyPending = json.keyPending === true;
      report.keyStoredOnServer = json.keyStoredOnServer === true;
      report.held = json.held === true;
      report.keyToken = typeof json.keyToken === 'string' ? json.keyToken : null;
      report.shown = json.shown === true;
      report.earlyId = typeof json.earlyId === 'string' ? json.earlyId : null;
      report.waitsForPlan = json.waitsForPlan === true;
      report.waitsForNetwork = json.waitsForNetwork === true;
      if (json.askedUntil != null) {
        const asked = Date.parse(String(json.askedUntil));
        // Unreadable: the reason of the wait is not known, so it is not cut short.
        if (Number.isNaN(asked)) report.waitsForNetwork = false;
        else report.askedUntil = asked;
      }
      return report;
    } catch {
      return null;
    }
  }
}
