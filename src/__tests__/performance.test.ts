import { describe, expect, it, jest } from '@jest/globals';
import { fakeNative, makeRuntime } from '../__mocks__/fixtures';
import { readPerformance } from '../engine/report-performance';
import { performanceJson, type Measured, type NativeReading } from '../performance/log';
import { PerformanceMeter, type NativeMeter } from '../performance/meter';
import { sendReport } from '../report';

jest.mock('../NativeNabrila', () => ({ __esModule: true, default: {} }));

const T0 = 1_700_000_000_000;
const reading = (more: Partial<NativeReading> = {}): NativeReading => ({
  pictures: true,
  hz: 50,
  phoneClass: 'low',
  runs: [],
  late: [],
  stalls: [],
  own: [12, 3],
  phone: [],
  ...more,
});
const measured = (more: Partial<Measured> = {}): Measured => ({
  now: T0 + 20_000,
  build: 'release',
  born: T0,
  mounted: null,
  visits: [{ route: 'Home', at: T0, asked: T0, touched: null }],
  held: [],
  taps: [],
  calls: [],
  ...more,
});
/** Through the reader of the site: what it drops, nobody would see. */
const report = (native: NativeReading, js: Measured, origin = T0) =>
  readPerformance(JSON.parse(JSON.stringify(performanceJson(native, js, origin))));

describe('what a report says of how the app ran', () => {
  it('puts each stretch of pictures on the screen it belongs to', () => {
    const got = report(
      reading({
        runs: [
          [T0 + 100, T0 + 500, 20, 0, 0, 0, 0, 0, 0],
          [T0 + 10_020, T0 + 10_420, 10, 1, 0, 200, 0, 0, 200],
          [T0 + 12_000, T0 + 13_000, 40, 2, 1, 0, 30, 170, 170],
        ],
        late: [
          [T0 + 10_100, 200],
          [T0 + 12_500, 170],
        ],
        stalls: [[T0 + 10_100, T0 + 10_320, 200, 0, 0, 190, 10, 0]],
        startedAt: T0 - 700,
        phone: [
          [T0 + 100, 1_000_000, 100 * 1024 * 1024, 0, 0, 0],
          [T0 + 10_100, 6_000_000, 180 * 1024 * 1024, 2, 1, 0],
        ],
      }),
      measured({
        mounted: T0 + 60,
        visits: [
          { route: 'Home', at: T0, asked: T0, touched: null },
          { route: 'List', at: T0 + 10_000, asked: T0 + 9_900, touched: null },
        ],
        calls: [{ from: T0 + 10_010, to: T0 + 11_000 }],
      })
    );
    expect(got).toMatchObject({
      build: 'release',
      phoneClass: 'low',
      hz: 50,
      startMs: 820,
      own: { ms: 12, lostMs: 3 },
      stalls: [{ tMs: 10_100, ms: 200, part: 'build', held: true }],
      late: [
        { tMs: 10_100, ms: 200 },
        { tMs: 12_500, ms: 170 },
      ],
      phone: [{ cpu: null }, { cpu: 50, heat: 2, powerSave: true }],
    });
    const [home, list] = got!.screens;
    expect(home).toMatchObject({
      route: 'Home',
      ms: 10_000,
      frames: 20,
      openMs: null,
      memoryMb: 100,
    });
    // It opened with the tap before it, and was whole once its request was answered.
    expect(list).toMatchObject({ route: 'List', openMs: 160, readyMs: 1100, frames: 50, late: 3 });
    expect(list!.all).toEqual({
      movingMs: 1400,
      lostMs: 400,
      lostIn: { build: 200, raster: 30, busy: 170 },
      worstMs: 200,
    });
    expect(list!.scroll).toMatchObject({ movingMs: 1000, lostMs: 200 });
  });

  it('tells once a freeze that both threads saw, and times the tap that caused it', () => {
    const got = report(
      reading({
        runs: [[T0 + 1400, T0 + 1500, 5, 0, 0, 0, 0, 0, 0]],
        stalls: [[T0 + 1010, T0 + 1390, 380, 0, 2, 0, 0, 380]],
      }),
      measured({
        held: [
          { from: T0 + 1000, to: T0 + 1400 },
          { from: T0 + 5000, to: T0 + 5300 },
          { from: T0 + 7000, to: T0 + 7050 },
        ],
        taps: [
          { at: T0 + 1000, done: T0 + 1400 },
          // Nothing changed on the screen: there is no answer to time.
          { at: T0 + 9000, done: T0 + 9001 },
        ],
      })
    );
    expect(got!.stalls).toMatchObject([
      { tMs: 1000, ms: 400, part: 'busy', held: true },
      { tMs: 5000, ms: 300, part: 'busy', held: false },
    ]);
    expect(got!.taps).toEqual([{ tMs: 1000, ms: 420 }]);
    expect(got!.screens[0]!.tapMs).toBe(420);
  });

  it('on iOS says when the app was done, as nobody tells when a picture is out', () => {
    const got = report(
      reading({ pictures: false, hz: 60, stalls: [[T0 + 3000, T0 + 3500, 500, 0, 2, 0, 0, 500]] }),
      measured({
        visits: [
          { route: 'Home', at: T0, asked: T0, touched: null },
          { route: 'List', at: T0 + 3100, asked: T0 + 3000, touched: null },
        ],
        taps: [{ at: T0 + 3000, done: T0 + 3100 }],
      })
    );
    expect(got!.screens[1]).toMatchObject({ openMs: 500, readyMs: 500, tapMs: null });
    expect(got!.taps).toEqual([{ tMs: 3000, ms: 500 }]);
    expect(got!.stalls).toMatchObject([{ ms: 500, held: false }]);
  });

  it('on iOS a screen opens when the app is done with its tap, even if it froze after the change', () => {
    const got = report(
      reading({ pictures: false, hz: 100, stalls: [[T0 + 3010, T0 + 3800, 790, 0, 2, 0, 0, 790]] }),
      measured({
        visits: [
          { route: 'Heavy', at: T0, asked: T0, touched: null },
          { route: 'Home', at: T0 + 3000, asked: T0 + 2990, touched: null },
        ],
        taps: [{ at: T0 + 2990, done: T0 + 3805 }],
      })
    );
    expect(got!.screens[1]).toMatchObject({ openMs: 825 });
  });

  it('is not ready while a request has no answer, and has nothing to say with nothing measured', () => {
    const waiting = {
      visits: [{ route: 'A', at: T0, asked: T0, touched: null }],
      calls: [{ from: T0 + 20, to: null }],
    };
    const runs = [[T0, T0 + 200, 10, 0, 0, 0, 0, 0, 0]];
    expect(report(reading({ runs }), measured(waiting))!.screens[0]!.readyMs).toBeNull();
    expect(performanceJson(reading(), measured(), T0)).toBeNull();
  });
});

/** A clock and timers moved by hand: `busy` holds the thread. */
function bench() {
  let now = T0;
  let timers: { id: number; at: number; run: () => void }[] = [];
  let ids = 0;
  const native = {
    start: jest.fn(),
    stop: jest.fn(),
    pause: jest.fn(),
    resume: jest.fn(),
    read: jest.fn(async () =>
      JSON.stringify(reading({ runs: [[T0, T0 + 60_000, 3000, 0, 0, 0, 0, 0, 0]] }))
    ),
  } satisfies NativeMeter;
  const meter = new PerformanceMeter({
    native,
    now: () => now,
    debug: false,
    set: (run, ms) => {
      timers.push({ id: ++ids, at: now + ms, run });
      return ids;
    },
    clear: (id) => void (timers = timers.filter((t) => t.id !== id)),
  });
  const pass = (ms: number) => {
    const until = now + ms;
    for (;;) {
      const next = timers.filter((t) => t.at <= until).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      timers = timers.filter((t) => t !== next);
      now = Math.max(now, next.at);
      next.run();
    }
    now = until;
  };
  return { meter, native, pass, busy: (ms: number) => (now += ms), pending: () => timers.length };
}

describe('the JavaScript side of the meter', () => {
  it('sees the thread held after a tap, and rests a second later', async () => {
    const { meter, pass, busy, pending } = bench();
    meter.appMounted();
    meter.screen('Home');
    pass(2000);
    meter.touched(500);
    meter.tapped(550);
    busy(400);
    pass(5000);
    expect(pending()).toBe(0);
    const got = readPerformance((await meter.read([]))!(T0))!;
    expect(got.stalls).toMatchObject([{ tMs: 2000, ms: 400, part: 'busy' }]);
    expect(got.taps[0]).toMatchObject({ tMs: 2000 });
    expect(got.taps[0]!.ms).toBeGreaterThanOrEqual(400);
    expect(got.screens).toHaveLength(1);
    expect(got.screens[0]!.route).toBe('Home');
  });

  it('counts a tap from the finger, even when the thread heard of it late', async () => {
    const { meter, pass, busy } = bench();
    meter.tapped(1000);
    pass(3000);
    busy(600);
    // The finger left 600 ms ago, on the clock of the touches.
    meter.tapped(4000);
    pass(1000);
    const got = readPerformance((await meter.read([]))!(T0))!;
    expect(got.taps[1]).toMatchObject({ tMs: 3000 });
    expect(got.taps[1]!.ms).toBeGreaterThanOrEqual(600);
  });

  it('times what the app did with a tap before the SDK heard of it', async () => {
    const { meter, pass, busy } = bench();
    meter.appMounted();
    meter.screen('Home');
    meter.tapped(1000);
    pass(2000);
    // `onPress` runs first: it holds the thread and opens a screen.
    busy(300);
    meter.screen('List');
    meter.tapped(3000);
    pass(3000);
    const got = readPerformance((await meter.read([]))!(T0))!;
    expect(got.stalls).toMatchObject([{ tMs: 2000, ms: 300, part: 'busy' }]);
    expect(got.screens[1]!.openMs).toBeGreaterThanOrEqual(300);
    expect(got.screens[1]!.openMs).toBeLessThan(400);
  });

  it('measures nothing under the report or out of sight, and forgets on request', async () => {
    const { meter, native, pass, busy, pending } = bench();
    meter.setPaused(true);
    meter.tapped();
    meter.screen('Inside');
    expect(native.pause).toHaveBeenCalledTimes(1);
    expect(pending()).toBe(0);
    meter.setPaused(false);
    meter.tapped();
    meter.setAway(true);
    busy(60_000);
    meter.setAway(false);
    pass(1000);
    const got = readPerformance((await meter.read([]))!(T0))!;
    expect(got.stalls).toEqual([]);
    meter.screen('Secret');
    meter.clear();
    expect(native.stop).toHaveBeenCalled();
    expect(JSON.stringify((await meter.read([]))!(T0))).not.toContain('Secret');
  });
});

describe('a report', () => {
  it('carries it, and goes out without it when the native side fails', async () => {
    for (const fails of [false, true]) {
      const { meter, native: half } = bench();
      if (fails) half.read.mockRejectedValue(new Error('old build'));
      const { native, seals } = fakeNative();
      const runtime = makeRuntime(native, { performance: meter });
      runtime.recordNavigation({ action: 'push', fromRoute: null, toRoute: '/home' });
      expect((await sendReport(runtime)).kind).toBe('sent');
      const manifest = JSON.parse(seals[0]!.manifestJson) as { performance?: unknown };
      expect(readPerformance(manifest.performance) !== null).toBe(!fails);
    }
  });
});
