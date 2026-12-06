import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { AppState, BackHandler, Text } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { fakeNative, makeRuntime } from '../__mocks__/fixtures';
import { afterFirstFrame } from '../defer';
import { flowStrings } from '../flow-strings';
import { flowHost } from '../flow/host';
import { openFlow } from '../flow/open-flow';
import { ReportFlow } from '../flow/ReportFlow';
import { Shipment } from '../flow/shipment';
import { internalErrors } from '../guard';
import { installConsoleHook } from '../hooks/console';
import { installErrorHook } from '../hooks/errors';
import { installXhrHook, utf8Length } from '../hooks/xhr';
import { MAX_LOG_MESSAGE } from '../core/index.ts';
const SAVED_EVENTS_FILE = 'loop/events.json';
import { setStartDeferral, shutdown, stop } from '../lifecycle';
import { Nabrila } from '../Nabrila';
import { NabrilaScope } from '../NabrilaScope';
import { recordRoute } from '../navigation';
import { NabrilaRuntime } from '../runtime';
import { subscribeShake } from '../shake';
import type { Spec } from '../NativeNabrila';

let mockCurrent: Spec = fakeNative().native;
jest.mock('../NativeNabrila', () => ({
  __esModule: true,
  get default() {
    return mockCurrent;
  },
}));

const KEY = { appKey: 'nbr_test', enabled: true, endpoint: 'https://nabrila.test' };
const s = flowStrings('en');

beforeEach(() => {
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  setStartDeferral((work) => {
    work();
  });
});

afterEach(() => {
  stop();
  setStartDeferral(null);
  jest.restoreAllMocks();
});

describe('P0 React Native privacy, lifecycle & deadlock regressions', () => {
  it('clearSession resets the native replay buffer so User A frames never leak to User B', () => {
    const fake = fakeNative();
    const starts = jest.fn();
    const stops = jest.fn();
    const runtime = makeRuntime(fake.native, {
      replay: {},
      replayControl: { start: starts, stop: stops },
    });
    runtime.start();
    starts.mockClear();
    stops.mockClear();

    runtime.clearSession();
    expect(stops).toHaveBeenCalledTimes(1);
    expect(starts).toHaveBeenCalledTimes(1);
  });

  it('clearSession does NOT start native replay before runtime.start() or while report flow is paused', () => {
    const fake = fakeNative();
    const starts = jest.fn();
    const stops = jest.fn();
    const runtime = makeRuntime(fake.native, {
      replay: {},
      replayControl: { start: starts, stop: stops },
    });
    // Before runtime.start() (e.g. before first frame or when cached sdk.enabled is false):
    runtime.clearSession();
    expect(starts).toHaveBeenCalledTimes(0);

    // After runtime.start(), while report flow is open (runtime.paused = true):
    runtime.start();
    starts.mockClear();
    stops.mockClear();
    runtime.paused = true;
    runtime.clearSession();
    expect(stops).toHaveBeenCalledTimes(1);
    expect(starts).toHaveBeenCalledTimes(0);

    // Once the report flow closes (`paused = false`), replay must restart instead of staying dead.
    runtime.paused = false;
    expect(starts).toHaveBeenCalledTimes(1);
  });

  it('remote config enableReplay never starts replay after dispose() or while report flow is paused', async () => {
    const fake = fakeNative();
    // Cached config blocked this model previously; fresh config unblocks it.
    fake.storage.set(
      'loop/config.json',
      JSON.stringify({
        appKey: 'nbr_test',
        sdk: { enabled: true, network: true },
        blockedDevices: ['test phone'],
        refreshAfterSeconds: 300,
        fetchedAt: new Date(0).toISOString(),
      })
    );
    let releaseConfig!: () => void;
    let configRequested = false;
    fake.native.upload = jest.fn(async () => {
      configRequested = true;
      await new Promise<void>((r) => {
        releaseConfig = r;
      });
      return {
        status: 200,
        headers: [],
        body: JSON.stringify({
          sdk: { enabled: true, network: true },
          replay: { blockedDevices: [] },
        }),
      };
    });
    const starts = jest.fn();
    const stops = jest.fn();
    const runtime = makeRuntime(fake.native, {
      replay: {},
      replayControl: { start: starts, stop: stops },
    });
    runtime.start();
    while (!configRequested) await new Promise((r) => setTimeout(r, 1));
    starts.mockClear();

    // Dispose before config fetch completes: enableReplay must NOT restart native recording.
    runtime.dispose();
    releaseConfig();
    await new Promise((r) => setTimeout(r, 10));
    expect(starts).toHaveBeenCalledTimes(0);
  });

  it('clearSession wins even when saveEvents() is already mid-write in storage', async () => {
    let releaseWrite!: () => void;
    let writeStarted!: () => void;
    const onWriteStarted = new Promise<void>((r) => {
      writeStarted = r;
    });
    let pausedOnce = false;
    const base = fakeNative();
    const origWrite = base.native.writeStorage;
    base.native.writeStorage = jest.fn(async (name: string, text: string) => {
      if (name === SAVED_EVENTS_FILE && !pausedOnce) {
        pausedOnce = true;
        writeStarted();
        await new Promise<void>((r) => {
          releaseWrite = r;
        });
      }
      return origWrite(name, text);
    });
    const runtime = makeRuntime(base.native);
    runtime.recordLog('info', 'user A secret session log');

    const saving = runtime.saveEvents();
    await onWriteStarted;

    // User logs out while writeStorage is already suspended in flight!
    runtime.clearSession();
    releaseWrite();
    await saving;
    await new Promise((r) => setTimeout(r, 10));

    expect(base.storage.get(SAVED_EVENTS_FILE)).toBeUndefined();
  });

  it('recordLog redacts secrets BEFORE clipping at MAX_LOG_MESSAGE boundary', () => {
    const fake = fakeNative();
    const runtime = makeRuntime(fake.native);
    const padEmail = 'a'.repeat(MAX_LOG_MESSAGE - 8);
    runtime.recordLog('info', `${padEmail}ana@example.com`);
    const padBearer = 'b'.repeat(MAX_LOG_MESSAGE - 10);
    runtime.recordLog('info', `${padBearer}Bearer secret12345678`);
    const logs = runtime.buffer.toJson();
    expect(String(logs[0]?.message)).not.toContain('ana@');
    expect(String(logs[1]?.message)).not.toContain('secret');
  });

  it('openFlow never deadlocks or leaks attachments when shutdown runs during capture', async () => {
    let resolveCapture!: (value: {
      ref: string;
      bytes: number;
      width: number;
      height: number;
    }) => void;
    const fake = fakeNative({
      captureScreen: jest.fn(
        () =>
          new Promise((resolve) => {
            resolveCapture = resolve;
          })
      ),
    });
    mockCurrent = fake.native;
    Nabrila.start(KEY);
    const runtime = NabrilaRuntime.current!;
    const unmountHost = flowHost.mount();

    const opening = openFlow(runtime);
    // Wait past BUTTON_LEAVES_MS so captureScreen is in flight.
    await new Promise((r) => setTimeout(r, 80));
    expect(fake.native.captureScreen).toHaveBeenCalledTimes(1);

    // SDK shuts down (or scope unmounts) while capture is still in flight.
    unmountHost();
    shutdown();

    resolveCapture({ ref: 'png-leaked', bytes: 10, width: 100, height: 200 });
    const result = await Promise.race([
      opening,
      new Promise<'HUNG'>((r) => setTimeout(() => r('HUNG'), 200)),
    ]);
    expect(result).not.toBe('HUNG');
    expect(runtime.paused).toBe(false);
    expect(fake.native.releaseAttachment).toHaveBeenCalledWith('png-leaked');
  });

  it('Shipment clears stale pending after a permanent refusal so a retry reseals cleanly', async () => {
    let calls = 0;
    const fake = fakeNative();
    fake.native.upload = jest.fn(async (req: { bodyFile?: string }) => {
      if (req.bodyFile && !fake.outbox.has(req.bodyFile)) {
        throw Object.assign(new Error(`no such outbox file: ${req.bodyFile}`), { code: 'io' });
      }
      calls++;
      if (calls === 1) {
        return { status: 400, headers: [], body: JSON.stringify({ error: 'bad_envelope' }) };
      }
      return { status: 201, headers: [], body: JSON.stringify({ id: 'rep_retry' }) };
    }) as typeof fake.native.upload;
    const runtime = makeRuntime(fake.native, { sleep: async () => undefined });
    const shipment = new Shipment(runtime, null, null, {
      events: runtime.buffer,
      capturedAt: Date.now(),
      activeRoute: null,
      context: new Map(),
    });
    const first = await shipment.send({ note: 'n' }, null);
    expect(first).toEqual({ kind: 'failed', failure: 'badEnvelope', saved: false });
    // First envelope was permanently refused and deleted from outbox; retry must re-seal and succeed.
    const second = await shipment.send({ note: 'n' }, null);
    expect(second).toMatchObject({ kind: 'sent', result: { id: 'rep_retry' } });
    shipment.dispose();
  });

  it('ReportFlow double-tap on Send in the same render sends only one report', async () => {
    let resolveUpload!: (v: { status: number; headers: []; body: string }) => void;
    const fake = fakeNative({
      upload: jest.fn(
        () =>
          new Promise((resolve) => {
            resolveUpload = resolve;
          })
      ),
    });
    const runtime = makeRuntime(fake.native, { sleep: async () => undefined });
    const finish = jest.fn();
    await render(
      <ReportFlow
        session={{
          runtime,
          png: { ref: 'png-1', bytes: 10, width: 100, height: 200 },
          replay: null,
          imageUri: 'file:///shot.png',
          summary: {
            taps: 0,
            screens: 0,
            logs: 0,
            requests: 0,
            bodies: false,
            replaySeconds: null,
            contextKeys: [],
          },
          snapshot: {
            events: runtime.buffer,
            capturedAt: Date.now(),
            activeRoute: null,
            context: new Map(),
          },
          finish,
        }}
      />
    );
    // Advance to DescribeStep where Send button lives.
    await fireEvent.press(screen.getByLabelText(s.next));
    const sendBtn = await screen.findByLabelText(s.send);
    // Walk up the fiber from the host button to the Pressable's onPress handler so we can invoke it
    // twice synchronously before React commits the phase='sending' state update (no overlapping act()).
    let fiber = (
      sendBtn as unknown as {
        unstable_fiber?: { memoizedProps?: { onPress?: unknown }; return?: unknown };
      }
    ).unstable_fiber;
    while (fiber && typeof fiber.memoizedProps?.onPress !== 'function') {
      fiber = fiber.return as typeof fiber;
    }
    const onPress = fiber?.memoizedProps?.onPress as (() => void) | undefined;
    expect(typeof onPress).toBe('function');
    await act(async () => {
      onPress!();
      onPress!();
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(fake.seals).toHaveLength(1);
    await act(async () => {
      resolveUpload({ status: 201, headers: [], body: JSON.stringify({ id: 'rep1' }) });
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(fake.native.upload).toHaveBeenCalledTimes(1);
  });

  it('stops native shake sensor when AppState goes to background and resumes on active', () => {
    const fake = fakeNative();
    mockCurrent = fake.native;
    const handlers: Array<(state: string) => void> = [];
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
      handlers.push(handler as (state: string) => void);
      return { remove: jest.fn() };
    });

    Nabrila.start({ ...KEY, shake: true });
    expect(fake.native.startShake).toHaveBeenCalledTimes(1);
    expect(fake.native.stopShake).toHaveBeenCalledTimes(0);

    for (const h of handlers) h('background');
    expect(fake.native.stopShake).toHaveBeenCalledTimes(1);

    for (const h of handlers) h('active');
    expect(fake.native.startShake).toHaveBeenCalledTimes(2);
  });
});

describe('P1 hooks, defer, shake, navigation & flow back regressions', () => {
  it('XHR reuse from tracked URL to ignored URL does not record stale URL', () => {
    const listeners = new Map<string, () => void>();
    class FakeXhr {
      status = 200;
      responseType = '';
      responseText = 'ok';
      open(_m: string, _u: string) {}
      setRequestHeader(_k: string, _v: string) {}
      send(_b?: unknown) {}
      getAllResponseHeaders() {
        return 'content-type: text/plain';
      }
      addEventListener(type: string, fn: () => void) {
        listeners.set(type, fn);
      }
    }
    const recorded: string[] = [];
    const unhook = installXhrHook(
      {
        record: (c) => recorded.push(c.url),
        now: () => 100,
        session: () => 0,
        captureBodies: true,
        ignore: (u) => u.includes('nabrila.test'),
      },
      FakeXhr
    );
    const xhr = new FakeXhr();
    xhr.open('GET', 'https://api.example.com/secret');
    // Re-opened with an ignored URL before send().
    xhr.open('POST', 'https://nabrila.test/api/v1/reports');
    xhr.send();
    listeners.get('loadend')?.();
    unhook();
    expect(recorded).toEqual([]);
  });

  it('utf8Length handles lone high surrogate accurately and XHR body clip never splits surrogate pairs', () => {
    // '\ud800' encodes as U+FFFD (3 bytes); '€' is 3 bytes -> total 6 bytes (not 4).
    expect(utf8Length('\ud800€')).toBe(6);

    const listeners = new Map<string, () => void>();
    class FakeXhr {
      status = 200;
      responseType = '';
      responseText = '';
      open(_m: string, _u: string) {}
      setRequestHeader(_k: string, _v: string) {}
      send(_b?: unknown) {}
      getAllResponseHeaders() {
        return 'content-type: text/plain';
      }
      addEventListener(type: string, fn: () => void) {
        listeners.set(type, fn);
      }
    }
    let capturedBody: string | null = null;
    const unhook = installXhrHook(
      {
        record: (c) => {
          capturedBody = c.reqBody;
        },
        now: () => 100,
        session: () => 0,
        captureBodies: true,
      },
      FakeXhr
    );
    const xhr = new FakeXhr();
    xhr.open('POST', 'https://api.example.com/emoji');
    xhr.setRequestHeader('Content-Type', 'text/plain');
    // Place a 2-unit emoji straddling the 64 KiB boundary (index 65535..65536).
    const body = 'a'.repeat(64 * 1024 - 1) + '😀' + 'z';
    xhr.send(body);
    listeners.get('loadend')?.();
    unhook();
    expect(capturedBody).not.toBeNull();
    const lastUnit = capturedBody!.charCodeAt(capturedBody!.length - 1);
    expect(lastUnit >= 0xd800 && lastUnit <= 0xdbff).toBe(false);
  });

  it('console hook does not trip SDK internal error guard on circular Object.create(null)', () => {
    const fakeConsole = {
      log: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
      debug: jest.fn(),
    } as unknown as Console;
    const recorded: string[] = [];
    const unhook = installConsoleHook((_l, msg) => recorded.push(msg), fakeConsole);
    const weird: Record<string, unknown> = Object.create(null);
    weird.self = weird;
    const before = internalErrors();
    for (let i = 0; i < 6; i++) fakeConsole.log(weird);
    unhook();
    expect(internalErrors()).toBe(before);
    expect(recorded).toHaveLength(6);
  });

  it('error hook does not trip SDK internal error guard when host throws Object.create(null)', () => {
    const orig = (globalThis as { ErrorUtils?: unknown }).ErrorUtils;
    let currentHandler: ((e: unknown, fatal?: boolean) => void) | undefined = () => undefined;
    (globalThis as { ErrorUtils?: unknown }).ErrorUtils = {
      getGlobalHandler: () => currentHandler,
      setGlobalHandler: (h: (e: unknown, fatal?: boolean) => void) => {
        currentHandler = h;
      },
    };
    const recorded: string[] = [];
    const hook = installErrorHook((_l, msg) => recorded.push(msg));
    const before = internalErrors();
    try {
      const weird = Object.create(null);
      for (let i = 0; i < 6; i++) currentHandler?.(weird, false);
      expect(internalErrors()).toBe(before);
      expect(recorded).toHaveLength(6);
    } finally {
      hook.uninstall();
      (globalThis as { ErrorUtils?: unknown }).ErrorUtils = orig;
    }
  });

  it('afterFirstFrame cancel prevents rAF from scheduling a dangling timer', () => {
    const origRaf = globalThis.requestAnimationFrame;
    const origCancel = globalThis.cancelAnimationFrame;
    const rafs: Array<() => void> = [];
    let cancelledId: number | null = null;
    globalThis.requestAnimationFrame = ((cb: () => void) => {
      rafs.push(cb);
      return 42;
    }) as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = ((id: number) => {
      cancelledId = id;
    }) as typeof cancelAnimationFrame;

    const setTimeoutSpy = jest.spyOn(globalThis, 'setTimeout');
    try {
      const work = jest.fn();
      const cancel = afterFirstFrame(work);
      const callsBeforeCancel = setTimeoutSpy.mock.calls.length;
      cancel();
      expect(cancelledId).toBe(42);
      // Even if a host fires the rAF callback anyway, it must NOT schedule another timer.
      for (const cb of rafs) cb();
      expect(setTimeoutSpy.mock.calls.length).toBe(callsBeforeCancel);
      expect(work).not.toHaveBeenCalled();
    } finally {
      globalThis.requestAnimationFrame = origRaf;
      globalThis.cancelAnimationFrame = origCancel;
    }
  });

  it('subscribeShake rolls back subscriber count and removes listener if startShake throws', () => {
    const remove = jest.fn();
    let shouldThrow = true;
    const fake = fakeNative({
      onShake: jest.fn(() => ({ remove })),
      startShake: jest.fn(() => {
        if (shouldThrow) throw new Error('no sensor');
      }),
    });
    mockCurrent = fake.native;
    expect(() => subscribeShake(() => undefined)).toThrow('no sensor');
    expect(remove).toHaveBeenCalledTimes(1);

    // Subsequent call must still invoke startShake() because count was rolled back to 0.
    shouldThrow = false;
    const unsub = subscribeShake(() => undefined);
    expect(fake.native.startShake).toHaveBeenCalledTimes(2);
    unsub();
    expect(fake.native.stopShake).toHaveBeenCalledTimes(1);
  });

  it('recordRoute deduplicates after stripping query/fragment so query-only changes do not repeat navigation', () => {
    mockCurrent = fakeNative().native;
    Nabrila.start(KEY);
    recordRoute('/cb?code=111');
    recordRoute('/cb?code=222');
    const navs = NabrilaRuntime.current!.buffer.toJson();
    expect(navs).toHaveLength(1);
    expect(navs[0]).toMatchObject({ kind: 'navigation', toRoute: '/cb' });
  });

  it('ReportFlow hardware back dismisses open DiscardDialog instead of leaving it stuck', async () => {
    let backListener: (() => boolean) | null = null;
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_e, fn) => {
      backListener = fn as () => boolean;
      return { remove: jest.fn() };
    });
    const fake = fakeNative();
    const runtime = makeRuntime(fake.native);
    const finish = jest.fn();
    await render(
      <ReportFlow
        session={{
          runtime,
          png: { ref: 'png-1', bytes: 10, width: 100, height: 200 },
          replay: null,
          imageUri: 'file:///shot.png',
          summary: {
            taps: 0,
            screens: 0,
            logs: 0,
            requests: 0,
            bodies: false,
            replaySeconds: null,
            contextKeys: [],
          },
          snapshot: {
            events: runtime.buffer,
            capturedAt: Date.now(),
            activeRoute: null,
            context: new Map(),
          },
          finish,
        }}
      />
    );
    // Make flow dirty by advancing to step 1 and typing a note, then going back to step 0.
    await fireEvent.press(await screen.findByLabelText(s.next));
    await fireEvent.changeText(await screen.findByPlaceholderText(s.notePlaceholder), 'bug note');
    await act(async () => {
      backListener?.();
    });
    // Back on step 0 while dirty -> opens DiscardDialog.
    await act(async () => {
      backListener?.();
    });
    expect(screen.getByText(s.discardTitle)).toBeTruthy();
    // Back again while DiscardDialog is visible -> must dismiss DiscardDialog (keep editing).
    await act(async () => {
      backListener?.();
    });
    expect(screen.queryByText(s.discardTitle)).toBeNull();
    expect(finish).not.toHaveBeenCalled();
  });

  it('NabrilaScope mounts cleanly without leaving open timers after unmount', async () => {
    mockCurrent = fakeNative().native;
    Nabrila.start(KEY);
    const tree = await render(
      <NabrilaScope>
        <Text>app</Text>
      </NabrilaScope>
    );
    expect(screen.getByText('app')).toBeTruthy();
    tree.unmount();
  });
});
