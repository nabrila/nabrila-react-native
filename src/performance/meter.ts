import {
  STALL_MS,
  performanceJson,
  type Call,
  type NativeReading,
  type Span,
  type Tap,
  type Visit,
} from './log.ts';

/** The native half; each method may be missing in an older build of the app. */
export type NativeMeter = {
  start: () => void;
  stop: () => void;
  pause: () => void;
  resume: () => void;
  /** JSON of a `NativeReading`; empty when it measured nothing. */
  read: () => Promise<string>;
};

export type MeterDeps = {
  native: NativeMeter;
  now: () => number;
  debug: boolean;
  set: (run: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
};

/** Writes the `performance` of a report whose moments count from `origin`. */
export type Reading = (origin: number) => Record<string, unknown> | null;

/** How often it looks at whether the thread is free, and for how long after something happens. */
const BEAT_MS = 50;
const WATCH_MS = 1000;
/** A screen that opens this soon after a tap was asked for by it. */
const TAP_REACH_MS = 3000;
/** What the app shows for longer than this without a name is something of its own. */
const NAME_REACH_MS = 1500;
/** A touch older than this was not waiting for the app: the phone slept. */
const LONGEST_DELAY_MS = 10_000;

const keep = <T>(items: T[], item: T, most: number) => {
  items.push(item);
  if (items.length > most) items.splice(0, items.length - most);
};

/**
 * Measures the JavaScript side of how the app runs: when the thread is held, what a tap and a new
 * screen wait for, and which requests each screen made. For a second after a tap, an answer or a
 * change of screen a timer looks at whether the thread is free: that is when an app freezes with
 * nothing moving to show it. The rest of the time nothing runs.
 */
export class PerformanceMeter {
  private readonly born: number;
  private mounted: number | null = null;
  private visits: Visit[] = [];
  private held: Span[] = [];
  private taps: Tap[] = [];
  private calls: Call[] = [];
  private named = false;
  private lastTap: number | null = null;
  private paused = false;
  private away = false;
  private beat: unknown = null;
  private beatDue = 0;
  private watchUntil = 0;
  /** The least a touch took to get here: how far the clock of the touches is from this one. */
  private touchGap = Infinity;

  constructor(private readonly deps: MeterDeps) {
    this.born = deps.now();
    this.visits.push({ route: null, at: this.born, asked: this.born, touched: null });
  }

  private get measuring() {
    return !this.paused && !this.away;
  }

  start(): void {
    this.deps.native.start();
  }

  /** The app is on the screen: the next picture is its first. */
  appMounted(): void {
    this.mounted ??= this.deps.now();
  }

  /** The app left the screen or came back: its timers were asleep. */
  setAway(away: boolean): void {
    this.away = away;
    this.touchGap = Infinity;
    this.rest();
  }

  /** While the report is open nothing on the screen is the app's. */
  setPaused(paused: boolean): void {
    if (paused === this.paused) return;
    this.paused = paused;
    this.rest();
    if (paused) this.deps.native.pause();
    else this.deps.native.resume();
  }

  /** Forgets what it measured, for when the signed-in person changes. */
  clear(): void {
    const now = this.deps.now();
    this.visits = [{ route: null, at: now, asked: now, touched: null }];
    [this.held, this.taps, this.calls] = [[], [], []];
    this.lastTap = null;
    this.mounted = null;
    this.rest();
    this.deps.native.stop();
    this.deps.native.start();
    if (this.paused) this.deps.native.pause();
  }

  dispose(): void {
    this.rest();
    this.deps.native.stop();
  }

  private rest(): void {
    if (this.beat !== null) this.deps.clear(this.beat);
    this.beat = null;
  }

  /** When a finger really came or left: the thread may hear of it late. */
  private stampOf(timestamp: unknown): number {
    const now = this.deps.now();
    if (typeof timestamp !== 'number' || !Number.isFinite(timestamp)) return now;
    const gap = now - timestamp;
    if (gap < this.touchGap) this.touchGap = gap;
    const delay = gap - this.touchGap;
    if (delay < LONGEST_DELAY_MS) return now - delay;
    this.touchGap = gap;
    return now;
  }

  touched(timestamp?: unknown): void {
    if (!this.measuring) return;
    const at = this.stampOf(timestamp);
    const visit = this.visits.at(-1);
    if (visit) visit.touched ??= at;
  }

  /**
   * A finger left without dragging. React Native has already told the app, whose handler may have
   * run whole before this: what it took is what went by since the finger left.
   */
  tapped(timestamp?: unknown): void {
    if (!this.measuring) return;
    const at = this.stampOf(timestamp);
    const now = this.deps.now();
    if (now - at >= STALL_MS) keep(this.held, { from: at, to: now }, 40);
    const visit = this.visits.at(-1);
    if (visit && this.visits.length > 1 && visit.at >= at) visit.asked = at;
    else this.lastTap = at;
    this.watch();
    this.deps.set(() => {
      if (this.measuring) keep(this.taps, { at, done: this.deps.now() }, 100);
    }, 0);
  }

  screen(route: string): void {
    if (!this.measuring) return;
    const at = this.deps.now();
    const last = this.visits.at(-1);
    const first = !this.named && this.visits.length === 1 && last;
    this.named = true;
    // The SDK learns the name of the first screen after the app has shown it.
    if (first && first.route === null && at - (this.mounted ?? at) <= NAME_REACH_MS) {
      first.route = route;
      return;
    }
    const asked = this.lastTap !== null && at - this.lastTap <= TAP_REACH_MS ? this.lastTap : at;
    keep(this.visits, { route, at, asked, touched: null }, 30);
    // One tap opens one screen.
    this.lastTap = null;
    this.watch();
  }

  /** A request that took `ms` just ended: the app reads its answer now. */
  answered(ms: number): void {
    if (!this.measuring) return;
    const to = this.deps.now();
    keep(this.calls, { from: to - ms, to }, 60);
    this.watch();
  }

  private watch(): void {
    const now = this.deps.now();
    if (this.beat !== null) {
      this.heard(now);
      this.deps.clear(this.beat);
    }
    this.watchUntil = now + WATCH_MS;
    this.next(now, 0);
  }

  private next(now: number, wait: number): void {
    this.beatDue = now + wait;
    this.beat = this.deps.set(() => {
      const at = this.deps.now();
      this.heard(at);
      this.beat = null;
      if (at < this.watchUntil) this.next(at, BEAT_MS);
    }, wait);
  }

  /** A beat that comes late was waiting for the thread since it was due. */
  private heard(now: number): void {
    if (now - this.beatDue >= STALL_MS) keep(this.held, { from: this.beatDue, to: now }, 40);
    this.beatDue = Math.max(this.beatDue, now);
  }

  /** Freezes what is known now. `waiting`: when the requests with no answer yet went out. */
  async read(waiting: readonly number[]): Promise<Reading | null> {
    const js = {
      now: this.deps.now(),
      build: this.deps.debug ? ('debug' as const) : ('release' as const),
      born: this.born,
      mounted: this.mounted,
      visits: this.visits.map((visit) => ({ ...visit })),
      held: [...this.held],
      taps: [...this.taps],
      calls: [...this.calls, ...waiting.map((from) => ({ from, to: null }))],
    };
    const text = await this.deps.native.read();
    if (!text) return null;
    const native = JSON.parse(text) as NativeReading;
    return (origin) => performanceJson(native, js, origin);
  }
}
