/**
 * `loop/sent.json`: the reports this phone sent, each with its id and key, so the tester can find
 * them again. A port of `loop_store.dart`. Every read-modify-write runs one at a time.
 */

import { fromBase64url, toBase64url } from '../engine/base64url.ts';
import type { Clock, TextStore } from './ports.ts';
import { SerialQueue } from './serial.ts';

const FILE = 'loop/sent.json';
export const MAX_SENT_REPORTS = 50;
export const MAX_SENT_AGE_MS = 31 * 24 * 60 * 60_000;

export type SentReport = {
  id: string;
  key: Uint8Array;
  endpoint: string;
  appKey: string;
  /** Epoch milliseconds. */
  sentAt: number;
  expiresAt: string | null;
};

type Stored = {
  key: string;
  endpoint: string;
  appKey: string;
  sentAt: string;
  expiresAt: string | null;
};

export class SentList {
  private readonly queue = new SerialQueue();

  constructor(
    private readonly store: TextStore,
    private readonly clock: Clock
  ) {}

  /** Keeps a sent report so the tester can find it again. */
  remember(report: {
    id: string;
    key: Uint8Array;
    endpoint: string;
    appKey: string;
    expiresAt?: string | null;
  }): Promise<void> {
    return this.queue.run(async () => {
      const all = await this.read();
      all[report.id] = {
        key: toBase64url(report.key),
        endpoint: report.endpoint,
        appKey: report.appKey,
        sentAt: new Date(this.clock()).toISOString(),
        expiresAt: report.expiresAt ?? null,
      };
      await this.store.write(FILE, JSON.stringify({ reports: this.prune(all) }));
    });
  }

  /** What is still alive, newest first. */
  list(): Promise<SentReport[]> {
    return this.queue.run(async () => {
      const alive = this.prune(await this.read());
      return Object.entries(alive).flatMap(([id, stored]) => {
        if (
          typeof stored.key !== 'string' ||
          typeof stored.endpoint !== 'string' ||
          typeof stored.appKey !== 'string'
        )
          return [];
        const key = fromBase64url(stored.key);
        return key === null
          ? []
          : [
              {
                id,
                key,
                endpoint: stored.endpoint,
                appKey: stored.appKey,
                sentAt: Date.parse(stored.sentAt),
                expiresAt: typeof stored.expiresAt === 'string' ? stored.expiresAt : null,
              },
            ];
      });
    });
  }

  /** Deletes the file. */
  delete(): Promise<void> {
    return this.queue.run(() => this.store.remove(FILE));
  }

  private async read(): Promise<Record<string, Stored>> {
    try {
      const text = await this.store.read(FILE);
      const json: unknown = text === null ? null : JSON.parse(text);
      const raw = (json as { reports?: unknown } | null)?.reports;
      if (typeof raw !== 'object' || raw === null) return {};
      return Object.fromEntries(
        Object.entries(raw).filter(([, value]) => typeof value === 'object' && value !== null)
      ) as Record<string, Stored>;
    } catch {
      return {};
    }
  }

  /** Drops what is too old or expired and keeps the newest {@link MAX_SENT_REPORTS}. */
  private prune(reports: Record<string, Stored>): Record<string, Stored> {
    const now = this.clock();
    const alive = Object.entries(reports)
      .filter(([, stored]) => {
        const sent = Date.parse(stored.sentAt);
        const expires = Date.parse(String(stored.expiresAt));
        if (Number.isNaN(sent) || Math.abs(now - sent) > MAX_SENT_AGE_MS) return false;
        return Number.isNaN(expires) || expires > now;
      })
      .sort(([, a], [, b]) => (a.sentAt < b.sentAt ? 1 : a.sentAt > b.sentAt ? -1 : 0));
    return Object.fromEntries(alive.slice(0, MAX_SENT_REPORTS));
  }
}
