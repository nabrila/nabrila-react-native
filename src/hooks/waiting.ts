/** What is known of an answer that has not arrived whole. */
export type SoFar = { status: number | null; contentType: string | null };

/** A request of the app from the moment it goes out until its answer has arrived. */
export type CallOnTheWay = {
  /** The SDK's session when it began. */
  session: number;
  method: string;
  url: string;
  /** When it went out. */
  at: number;
  /** Asked only while it is on its way. */
  soFar?: () => SoFar;
};

/**
 * Whoever reports has been waiting for a while. One from long ago is a channel the app keeps open
 * and no answer that somebody waits for, and so is one that sends events for as long as it lasts.
 */
const LEAST_MS = 1000;
const MOST_MS = 5 * 60_000;
const MOST_TOLD = 10;
/** An app that opens requests that never end does not fill the memory. */
const MOST_FOLLOWED = 60;

/** The requests that have no answer yet: the first thing a report about a stuck screen has to tell. */
export class CallsOnTheWay {
  private readonly calls = new Set<CallOnTheWay>();

  add(call: CallOnTheWay): void {
    this.calls.add(call);
    if (this.calls.size <= MOST_FOLLOWED) return;
    for (const oldest of this.calls) {
      this.calls.delete(oldest);
      return;
    }
  }

  delete(call: CallOnTheWay): void {
    this.calls.delete(call);
  }

  clear(): void {
    this.calls.clear();
  }

  /** When each one went out. */
  starts(): number[] {
    return Array.from(this.calls, (call) => call.at);
  }

  /** The ones a report tells apart, with what was known of their answer `now`. */
  waiting(now: number): { call: CallOnTheWay; status: number | null }[] {
    const told: { call: CallOnTheWay; status: number | null }[] = [];
    for (const call of this.calls) {
      const ms = now - call.at;
      if (ms < LEAST_MS || ms > MOST_MS) continue;
      const { status, contentType } = call.soFar?.() ?? { status: null, contentType: null };
      if (contentType?.startsWith('text/event-stream')) continue;
      told.push({ call, status });
    }
    return told.slice(-MOST_TOLD);
  }
}
