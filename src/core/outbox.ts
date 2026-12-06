/**
 * Sealed reports wait here, on the phone's disk, until the server confirms them (D28, D38). A
 * report is written before its first upload attempt, so a lost connection, a timeout or the app
 * being closed never loses it; the next attempt sends the very same bytes, and the server answers
 * a repeat with the report it already made. A port of `outbox.dart`.
 *
 * Each report is two files: `<name>.nbr` (the encrypted envelope, written by the native side and
 * never read here) and `<name>.json` (its key, where it goes and its retry state). Once sent, the
 * envelope is deleted and the state stays only until the tester has seen the link (and the team
 * plan has the key), so a link is never lost to the app closing at the wrong moment.
 */

import { fromBase64url } from '../engine/base64url.ts';
import type { Clock, OutboxFiles, RandomUnit, SealResult } from './ports.ts';
import { PendingReport } from './pending-report.ts';
import { SerialQueue } from './serial.ts';

const DAY = 24 * 60 * 60_000;

/** Reports older than this are dropped: the tester has long moved on. */
export const MAX_AGE_MS = 7 * DAY;
/**
 * A report the team's plan holds back lives longer: a month used up on the 2nd resets 29 days
 * later, and the app may not be opened again until a few days after the 1st.
 */
export const MAX_PLAN_AGE_MS = 35 * DAY;
/** At most this many reports wait; the oldest go first. */
export const MAX_REPORTS = 10;
/**
 * At most this many bytes of envelopes wait on the phone (T-52): a few big reports with a video
 * never fill a phone that is already short of disk. The oldest go first; the newest always stays.
 */
export const MAX_OUTBOX_BYTES = 10 * 1024 * 1024;
const envelopeFile = (name: string) => `${name}.nbr`;
const stateFile = (name: string) => `${name}.json`;

export class ReportOutbox {
  /** Every write and listing runs one at a time: a listing never sees a report halfway written. */
  private readonly queue = new SerialQueue();

  constructor(
    readonly files: OutboxFiles,
    readonly clock: Clock,
    readonly random: RandomUnit = Math.random
  ) {}

  serial<T>(work: () => Promise<T>): Promise<T> {
    return this.queue.run(work);
  }

  /**
   * Keeps a report bound for `appKey` at `endpoint` and returns its handle. `seal` writes the
   * envelope under the name it is given (see `SealPort`). A later build with another key or server
   * still sends it where it was meant to go.
   */
  add(args: {
    appKey: string;
    endpoint: string;
    seal: (name: string) => Promise<SealResult>;
  }): Promise<PendingReport> {
    return this.serial(async () => {
      const now = this.clock();
      const name = `${now * 1000}-${Math.floor(this.random() * 2 ** 32).toString(16)}`;
      // Envelope first, then the state that points to it: a crash in between leaves an envelope
      // without state, which `pending` cleans up.
      const { key, envelopeBytes } = await args.seal(name);
      const bytes = fromBase64url(key);
      if (bytes === null) throw new Error('the sealed key is not base64url');
      const report = new PendingReport(this, name, {
        key: bytes,
        envelopeBytes,
        appKey: args.appKey,
        endpoint: args.endpoint,
        createdAt: now,
        nextAt: now,
      });
      await report.write();
      await this.trim(report.name);
      return report;
    });
  }

  /** Every report still waiting or still to be seen, oldest first. Broken or expired ones are deleted. */
  pending(): Promise<PendingReport[]> {
    return this.serial(() => this.list());
  }

  private async list(): Promise<PendingReport[]> {
    const names = new Set<string>();
    for (const file of await this.files.list()) {
      if (file.endsWith('.tmp')) {
        await this.files.remove(file);
        continue;
      }
      const dot = file.lastIndexOf('.');
      if (dot > 0) names.add(file.slice(0, dot));
    }
    const now = this.clock();
    const out: PendingReport[] = [];
    for (const name of names) {
      let text: string | null;
      try {
        text = await this.files.readText(stateFile(name));
      } catch {
        // Locked (iOS before the first unlock) or busy: not broken. Read on a later pass.
        continue;
      }
      const report = text === null ? null : await PendingReport.parse(this, name, text);
      // A clock moved by days either way counts as old too: better than a report that never expires.
      const life = report?.waitsForPlan ? MAX_PLAN_AGE_MS : MAX_AGE_MS;
      if (report === null || Math.abs(now - report.createdAt) > life) {
        await this.removeFiles(name);
        continue;
      }
      out.push(report);
    }
    return out.sort((a, b) => a.createdAt - b.createdAt);
  }

  private async trim(keepName: string): Promise<void> {
    const all = await this.list();
    // Never evict the report just added, even if the system clock jumped backwards.
    const candidates = all.filter((r) => r.name !== keepName);
    const excess = Math.max(0, all.length - MAX_REPORTS);
    const dropped = new Set<string>();
    for (const old of candidates.slice(0, excess)) {
      await this.removeFiles(old.name);
      dropped.add(old.name);
    }
    // A sent report keeps only its small state: only the ones still to send weigh.
    const waiting = all.filter((r) => !dropped.has(r.name) && !r.sent);
    let bytes = waiting.reduce((sum, r) => sum + r.envelopeBytes, 0);
    for (const old of waiting) {
      if (bytes <= MAX_OUTBOX_BYTES) break;
      if (old.name === keepName) continue;
      bytes -= old.envelopeBytes;
      await this.removeFiles(old.name);
    }
  }

  async removeFiles(name: string): Promise<void> {
    await this.files.remove(envelopeFile(name));
    await this.files.remove(stateFile(name));
  }
}
