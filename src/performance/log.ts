/**
 * What the report says of how the app ran (`performance`, architecture.md, section 3.19), put
 * together from two sides: the native one timed the pictures or the main thread, and
 * `meter.ts` what the JavaScript thread did. Numbers only, never what is on the screen. It is the
 * shape the Flutter SDK sends, which `src/lib/engine/report-performance.ts` reads. Pure; every time
 * is in milliseconds of the epoch.
 */

/** What `readPerformance` of the native module answers, as JSON. */
export type NativeReading = {
  /** Whether `runs` are the pictures the app drew (Android) or only the lists on the move (iOS). */
  pictures: boolean;
  hz?: number;
  phoneClass?: string;
  /** When the process began; missing when the system got it ready ahead of time. */
  startedAt?: number;
  /** `[from, to, frames, late, scrolling, lost in build, in raster, in busy, worst]` */
  runs: number[][];
  /** `[at, lost]` */
  late: number[][];
  /** `[from, to, lost, scrolling, part, build, raster, busy]` */
  stalls: number[][];
  /** `[taken by the SDK, lost to it]` */
  own: number[];
  /** `[at, cpu in µs, memory in bytes, heat, saving battery, short of memory]`; -1: not said. */
  phone: number[][];
};

/** One time the person was on a screen. */
export type Visit = { route: string | null; at: number; asked: number; touched: number | null };
export type Span = { from: number; to: number };
/** A finger that left at `at`, and when the app was done with what it does. */
export type Tap = { at: number; done: number };
/** `to` is null while it is on its way. */
export type Call = { from: number; to: number | null };

/** What the JavaScript side measured up to `now`. */
export type Measured = {
  now: number;
  build: 'debug' | 'release';
  /** When the SDK began to run, and when the app was mounted. */
  born: number;
  mounted: number | null;
  visits: Visit[];
  /** Stretches in which the JavaScript thread did one thing and nothing else. */
  held: Span[];
  taps: Tap[];
  calls: Call[];
};

const PARTS = ['build', 'raster', 'busy'] as const;
type Part = (typeof PARTS)[number];

/** From here on it is a freeze: `stallMs` of `performance-rules.ts`. */
export const STALL_MS = 100;
/** This long without a new picture is a screen at rest. */
const REST_MS = 250;
/** A request this close to a change belongs with it. */
const NEAR_MS = 100;
/** A picture this late after the app was done was not made for it. */
const ANSWER_MS = 300;
/** An app this long without a picture since it began was not opened to be seen. */
const LONGEST_WAIT_MS = 10_000;
const MB = 1024 * 1024;

type Run = Span & {
  frames: number;
  late: number;
  scrolling: boolean;
  lost: Record<Part, number>;
  worst: number;
};
type Stall = Span & { lost: number; scrolling: boolean; part: Part; frame: number[] | null };

const runOf = (row: number[]): Run => {
  const [from = 0, to = 0, frames = 0, late = 0, scrolling, build = 0, raster = 0, busy = 0] = row;
  return {
    from,
    to,
    frames,
    late,
    scrolling: scrolling === 1,
    lost: { build, raster, busy },
    worst: row[8] ?? 0,
  };
};
const stallOf = ([from = 0, to = 0, lost = 0, scrolling, part = 2, ...frame]: number[]): Stall => ({
  from,
  to,
  lost,
  scrolling: scrolling === 1,
  part: PARTS[part] ?? 'busy',
  frame,
});

const shared = (a: Span, b: Span) => Math.min(a.to, b.to) - Math.max(a.from, b.from);

/** The same freeze may be seen by the pictures and by the JavaScript thread: it is told once. */
function together(stalls: Stall[], held: Span[]): Stall[] {
  const all = stalls.map((stall) => ({ ...stall }));
  for (const span of held) {
    if (span.to - span.from < STALL_MS) continue;
    const seen = all.find(
      (s) => shared(s, span) * 2 >= Math.min(s.to - s.from, span.to - span.from)
    );
    if (seen) {
      seen.from = Math.min(seen.from, span.from);
      seen.to = Math.max(seen.to, span.to);
      seen.lost = Math.max(seen.lost, span.to - span.from);
    } else {
      all.push({ ...span, lost: span.to - span.from, scrolling: false, part: 'busy', frame: null });
    }
  }
  return all.sort((a, b) => a.from - b.from).slice(-40);
}

type Pictures = { runs: Run[]; stalls: Stall[]; period: number; seen: boolean };

/** When the first picture after `at` was on the screen; null when none came because of it. */
function pictureAfter(at: number, { runs, stalls, period, seen }: Pictures): number | null {
  // Whatever held the thread at that moment held the picture too.
  const free = stalls.reduce((t, s) => (s.from <= t && s.to > t ? s.to : t), at);
  if (free > at) return free;
  // iOS does not say when a picture is out: the next refresh is the soonest it can be.
  if (!seen) return at + period;
  const run = runs.find((r) => r.to > at);
  if (!run || run.from - at > ANSWER_MS) return null;
  return Math.min(run.to, Math.max(run.from, at) + (run.to - run.from) / Math.max(1, run.frames));
}

/** Stretches with a picture after another, from `at` on, to tell when a screen went still. */
function painted(at: number, until: number, runs: Run[]): Span[] {
  const out: Span[] = [];
  for (const run of runs) {
    if (run.to <= at || run.from >= until) continue;
    const last = out.at(-1);
    if (last && run.from - last.to < REST_MS) last.to = run.to;
    else out.push({ from: Math.max(at, run.from), to: run.to });
  }
  return out;
}

/** When a screen had everything on it: the first time it went still with every request it made answered. */
function readyAt(visit: Visit, opened: number, left: number, pictures: Pictures, calls: Call[]) {
  const stretches = pictures.seen
    ? painted(visit.at, left, pictures.runs)
    : [{ from: visit.at, to: opened }];
  // A person who scrolls right away keeps it painting, and that is not the screen opening.
  const endOf = ({ from, to }: Span) =>
    visit.touched === null || visit.touched >= to ? to : Math.max(visit.touched, from, opened);
  let still = stretches[0] ? Math.max(opened, endOf(stretches[0])) : opened;
  for (let i = 0; i < 24; i++) {
    const awaited = calls.filter(
      (c) => c.from <= still + NEAR_MS && c.from >= visit.asked - NEAR_MS
    );
    if (awaited.some((c) => c.to === null)) return null;
    const answered = Math.max(still, ...awaited.map((c) => c.to ?? 0));
    if (answered === still) break;
    // What the last answer changed on the screen, if it changed anything.
    const next = stretches.find((s) => s.to > answered && s.from <= answered + NEAR_MS);
    still = next ? Math.max(answered, endOf(next)) : answered;
  }
  return left - still >= REST_MS ? still : null;
}

function fluency(runs: { run: Run; share: number }[]): Record<string, unknown> {
  let [moving, worst] = [0, 0];
  const lost: Record<Part, number> = { build: 0, raster: 0, busy: 0 };
  for (const { run, share } of runs) {
    moving += (run.to - run.from) * share;
    for (const part of PARTS) lost[part] += run.lost[part] * share;
    if (share >= 0.5) worst = Math.max(worst, run.worst);
  }
  const lostIn = Object.fromEntries(
    PARTS.map((part) => [part, Math.round(lost[part])] as const).filter(([, ms]) => ms > 0)
  );
  const lostMs = Math.round(lost.build + lost.raster + lost.busy);
  return {
    movingMs: Math.round(moving),
    ...(lostMs > 0 ? { lostMs, lostIn, worstMs: Math.round(worst) } : {}),
  };
}

/** `[t0, ms, Δt, ms, …]`: each counts from the one before, as the movements of the replay do. */
function moments(items: { at: number; ms: number }[], origin: number): number[] {
  let before = 0;
  return items
    .sort((a, b) => a.at - b.at)
    .flatMap(({ at, ms }) => {
      const t = Math.round(at - origin);
      const step = t - before;
      before = t;
      return [step, Math.round(ms)];
    });
}

function phoneSamples(rows: number[][], origin: number) {
  return rows.map(([at = 0, cpu = -1, memory = -1, heat = 0, saving, low], i) => {
    const [beforeAt = 0, beforeCpu = -1] = rows[i - 1] ?? [];
    const wall = (at - beforeAt) * 1000;
    return {
      tMs: Math.round(at - origin),
      ...(i > 0 && cpu >= 0 && beforeCpu >= 0 && wall > 0
        ? { cpu: Math.max(0, Math.round(((cpu - beforeCpu) * 100) / wall)) }
        : {}),
      ...(memory >= 0 ? { memoryMb: Math.round(memory / MB) } : {}),
      ...(heat > 0 ? { heat } : {}),
      ...(saving === 1 ? { powerSave: true } : {}),
      ...(low === 1 ? { lowMemory: true } : {}),
    };
  });
}

/** The `performance` of a report whose moments count from `origin`; null when nothing was measured. */
export function performanceJson(
  native: NativeReading,
  js: Measured,
  origin: number
): Record<string, unknown> | null {
  const runs = native.runs.map(runOf);
  const pictures: Pictures = {
    runs,
    stalls: together(native.stalls.map(stallOf), js.held),
    period: 1000 / (native.hz || 60),
    seen: native.pictures,
  };
  const answers = js.taps.flatMap(({ at, done }) => {
    const shown = pictureAfter(done, pictures);
    return shown === null ? [] : [{ at, ms: shown - at }];
  });
  const first = js.mounted === null ? null : pictureAfter(js.mounted, pictures);
  const start = native.startedAt;
  const opened =
    first !== null &&
    start !== undefined &&
    js.born - start <= LONGEST_WAIT_MS &&
    first - js.born <= LONGEST_WAIT_MS &&
    first > start;

  const screens = js.visits.flatMap((visit, i) => {
    const left = js.visits[i + 1]?.at ?? js.now;
    const mine = runs
      .map((run) => ({
        run,
        share: shared(run, { from: visit.at, to: left }) / (run.to - run.from),
      }))
      .filter(({ share }) => share > 0);
    // iOS tells no pictures: the screen is there when the app was done with the tap that opened it.
    const tap = native.pictures ? undefined : js.taps.find(({ at }) => at === visit.asked);
    const shown = pictureAfter(Math.max(visit.at, tap?.done ?? 0), pictures);
    if (shown === null && mine.length === 0) return [];
    const count = (of: 'frames' | 'late') =>
      Math.round(mine.reduce((sum, { run, share }) => sum + run[of] * share, 0));
    const ready = shown === null ? null : readyAt(visit, shown, left, pictures, js.calls);
    const scrolled = mine.filter(({ run }) => run.scrolling);
    const slowest = Math.max(
      -1,
      ...answers.filter(({ at }) => at >= visit.at && at < left).map(({ ms }) => ms)
    );
    const memory = native.phone
      .filter(([at = 0, , bytes = -1]) => at >= visit.at && at <= left && bytes >= 0)
      .at(-1)?.[2];
    return [
      {
        ...(visit.route === null ? {} : { route: visit.route }),
        tMs: Math.round(visit.at - origin),
        ms: Math.round(left - visit.at),
        // The first one opens with the app: how long that took is its start.
        ...(shown !== null && i > 0 ? { openMs: Math.round(shown - visit.asked) } : {}),
        ...(ready !== null ? { readyMs: Math.round(ready - visit.asked) } : {}),
        frames: count('frames'),
        ...(count('late') > 0 ? { late: count('late') } : {}),
        ...fluency(mine),
        ...(scrolled.length > 0 ? { scroll: fluency(scrolled) } : {}),
        ...(slowest >= 0 ? { tapMs: Math.round(slowest) } : {}),
        ...(memory === undefined ? {} : { memoryMb: Math.round(memory / MB) }),
      },
    ];
  });
  if (screens.length === 0 && pictures.stalls.length === 0) return null;
  const late = moments(
    native.late.map(([at = 0, ms = 0]) => ({ at, ms })),
    origin
  );
  const taps = moments(answers, origin);
  const phone = phoneSamples(native.phone, origin);
  return {
    build: js.build,
    ...(native.hz ? { hz: native.hz } : {}),
    ...(native.phoneClass ? { phoneClass: native.phoneClass } : {}),
    ...(opened ? { startMs: Math.round(first - start) } : {}),
    ...(screens.length > 0 ? { screens } : {}),
    ...(pictures.stalls.length > 0
      ? {
          stalls: pictures.stalls.map(({ from, lost, part, scrolling, frame }) => ({
            tMs: Math.round(from - origin),
            ms: Math.round(lost),
            in: part,
            ...(scrolling ? { scroll: true } : {}),
            // A picture waited for it: what it took is also in the movement of its screen.
            ...(frame && (native.pictures || scrolling)
              ? { buildMs: frame[0] ?? 0, rasterMs: frame[1] ?? 0, busyMs: frame[2] ?? 0 }
              : {}),
          })),
        }
      : {}),
    ...(late.length > 0 ? { late } : {}),
    ...(taps.length > 0 ? { taps } : {}),
    ...(phone.length > 0 ? { phone } : {}),
    own: { ms: native.own[0] ?? 0, lostMs: native.own[1] ?? 0 },
  };
}
