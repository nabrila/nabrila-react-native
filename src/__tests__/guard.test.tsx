import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { AppState, Text } from 'react-native';
import { act, render, screen } from '@testing-library/react-native';
import { fakeNative } from '../__mocks__/fixtures';
import { MAX_INTERNAL_ERRORS, internalErrors, guard, guardAsync } from '../guard';
import { setStartDeferral, stop } from '../lifecycle';
import { Nabrila } from '../Nabrila';
import { NabrilaScope, recordTouch } from '../NabrilaScope';
import { NabrilaRuntime } from '../runtime';
import type { Spec } from '../NativeNabrila';

let mockCurrent: Spec = fakeNative().native;
jest.mock('../NativeNabrila', () => ({
  __esModule: true,
  get default() {
    return mockCurrent;
  },
}));

const KEY = { appKey: 'nbr_test', enabled: true, endpoint: 'https://nabrila.test' };
const boom = () => {
  throw new Error('sdk bug');
};
const settle = () => new Promise((resolve) => setImmediate(resolve));
type G = { ErrorUtils?: unknown; XMLHttpRequest?: unknown };
const globals = globalThis as G;
const realErrorUtils = globals.ErrorUtils;
const realXhr = globals.XMLHttpRequest;

function started(native: Spec = fakeNative().native) {
  mockCurrent = native;
  Nabrila.start(KEY);
  return NabrilaRuntime.current as NabrilaRuntime;
}

beforeEach(() => {
  setStartDeferral((work) => work());
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  stop();
  setStartDeferral(null);
  globals.ErrorUtils = realErrorUtils;
  globals.XMLHttpRequest = realXhr;
  jest.restoreAllMocks();
});

describe('an SDK error never reaches the app', () => {
  it('guard and guardAsync count, answer the fallback and never rethrow', async () => {
    expect(guard(boom, 'fallback')).toBe('fallback');
    await expect(guardAsync(() => Promise.reject(new Error('x')), 7)).resolves.toBe(7);
    expect(internalErrors()).toBe(2);
  });

  it('Nabrila.setContext, clearContext and clearSession', () => {
    const runtime = started();
    jest.spyOn(runtime, 'setContext').mockImplementation(boom);
    Object.defineProperty(runtime, 'context', { get: boom });
    jest.spyOn(runtime, 'clearSession').mockImplementation(boom);
    expect(() => {
      Nabrila.setContext('a', 1);
      Nabrila.clearContext();
      Nabrila.clearSession();
    }).not.toThrow();
    expect(internalErrors()).toBe(3);
  });

  it('Nabrila.open and Nabrila.send resolve instead of rejecting', async () => {
    const runtime = started();
    Object.defineProperty(runtime, 'inFlight', { get: boom, set: () => {} });
    await expect(Nabrila.open()).resolves.toMatchObject({
      kind: 'unavailable',
      reason: 'internal',
    });
    await expect(Nabrila.send()).resolves.toMatchObject({
      kind: 'unavailable',
      reason: 'internal',
    });
    expect(internalErrors()).toBe(2);
  });

  it('the touch recorder of NabrilaScope', () => {
    const runtime = started();
    jest.spyOn(runtime, 'recordTap').mockImplementation(boom);
    const event = { nativeEvent: { pageX: 1, pageY: 1 } } as never;
    expect(() => recordTouch(event, runtime)).not.toThrow();
    expect(internalErrors()).toBe(1);
  });

  it('the console hook: the original still runs and returns', () => {
    const original = jest.fn(() => 'kept');
    console.error = original as never;
    const runtime = started();
    jest.spyOn(runtime, 'recordLog').mockImplementation(boom);
    expect(console.error('x')).toBe('kept');
    expect(original).toHaveBeenCalledWith('x');
    expect(internalErrors()).toBe(1);
  });

  it('the ErrorUtils hook: the previous handler runs, and its own throw is the app’s', () => {
    type Handler = (error: unknown, isFatal?: boolean) => void;
    let handler: Handler | undefined;
    const previous = jest.fn((error: unknown) => {
      if (error === 'app') throw new Error('app handler threw');
    });
    handler = previous as Handler;
    globals.ErrorUtils = {
      getGlobalHandler: () => handler,
      setGlobalHandler: (h: Handler) => void (handler = h),
    };
    const runtime = started();
    jest.spyOn(runtime, 'recordLog').mockImplementation(boom);
    handler?.(new Error('crash'), true);
    expect(previous).toHaveBeenCalledTimes(1);
    expect(internalErrors()).toBe(1);
    expect(() => handler?.('app')).toThrow('app handler threw');
    expect(internalErrors()).toBe(2);
  });

  it('the XHR hook: originals behave exactly as before, errors included', () => {
    class FakeXhr {
      listeners: Array<() => void> = [];
      status = 200;
      open(..._args: unknown[]) {
        if (_args[1] === 'throw') throw new Error('app open threw');
        return 'opened';
      }
      setRequestHeader() {}
      send() {
        return 'sent';
      }
      addEventListener(_t: string, l: () => void) {
        this.listeners.push(l);
      }
      getAllResponseHeaders() {
        return '';
      }
    }
    globals.XMLHttpRequest = FakeXhr;
    const runtime = started();
    jest.spyOn(runtime, 'recordHttp').mockImplementation(boom);
    const xhr = new FakeXhr();
    expect(xhr.open('GET', 'https://app.test/a')).toBe('opened');
    expect(xhr.send()).toBe('sent');
    xhr.listeners.forEach((l) => l());
    expect(internalErrors()).toBe(1);
    expect(() => xhr.open('GET', 'throw')).toThrow('app open threw');
    expect(internalErrors()).toBe(1);
  });

  it('the navigation callbacks', () => {
    const runtime = started();
    Nabrila.navigationRef.current = { getCurrentRoute: boom };
    expect(() => Nabrila.onNavigationChange()).not.toThrow();
    Nabrila.navigationRef.current = { getCurrentRoute: () => ({ name: 'Home' }) };
    jest.spyOn(runtime, 'recordNavigation').mockImplementation(boom);
    expect(() => Nabrila.onNavigationChange()).not.toThrow();
    expect(internalErrors()).toBe(2);
    Nabrila.navigationRef.current = null;
  });

  it('the native shake listener', () => {
    let shake: (() => void) | undefined;
    const fake = fakeNative({
      onShake: jest.fn((cb: () => void) => {
        shake = cb;
        return { remove: () => undefined };
      }),
    });
    const runtime = started(fake.native);
    Object.defineProperty(runtime, 'inFlight', { get: boom, set: () => {} });
    expect(() => shake?.()).not.toThrow();
    expect(internalErrors()).toBe(1);
  });

  it('the AppState listener', async () => {
    let change: ((state: string) => void) | undefined;
    jest.spyOn(AppState, 'addEventListener').mockImplementation(((_t: string, h: never) => {
      change = h;
      return { remove: () => undefined };
    }) as never);
    const runtime = started();
    await settle(); // the deferred start has run
    jest.spyOn(runtime, 'saveEvents').mockRejectedValue(new Error('x'));
    jest.spyOn(runtime.delivery, 'drain').mockImplementation(boom);
    expect(() => change?.('background')).not.toThrow();
    expect(() => change?.('active')).not.toThrow();
    await settle();
    expect(internalErrors()).toBe(2);
  });

  it('the scheduler callbacks of the runtime', () => {
    jest.useFakeTimers();
    started();
    const runtime = NabrilaRuntime.current as NabrilaRuntime;
    runtime.deps.scheduler.set(boom, 10);
    expect(() => jest.advanceTimersByTime(20)).not.toThrow();
    jest.useRealTimers();
    expect(internalErrors()).toBe(1);
  });

  it('a screen of the SDK that throws while rendering disappears; the app stays', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const runtime = started();
    runtime.subscribeDelivered = boom as never;
    await render(
      <NabrilaScope>
        <Text>app</Text>
      </NabrilaScope>
    );
    expect(screen.getByText('app')).toBeTruthy();
    expect(internalErrors()).toBeGreaterThanOrEqual(1);
  });
});

describe('five internal errors turn the SDK off until the next start', () => {
  it('hides the button, passes the hooks through, stops the replay and keeps saved reports', async () => {
    const stopReplay = jest.fn();
    const fake = fakeNative({ stopReplay });
    const log = console.log;
    const runtime = started(fake.native);
    await act(async () => settle());
    const hooked = console.log;
    expect(hooked).not.toBe(log);
    await render(
      <NabrilaScope>
        <Text>app</Text>
      </NabrilaScope>
    );
    expect(screen.getByLabelText('Report a bug')).toBeTruthy();
    jest.spyOn(runtime, 'recordTap').mockImplementation(boom);
    const event = { nativeEvent: { pageX: 1, pageY: 1 } } as never;
    for (let i = 0; i < MAX_INTERNAL_ERRORS - 1; i++) recordTouch(event, runtime);
    expect(NabrilaRuntime.current).toBe(runtime);
    await act(async () => recordTouch(event, runtime));
    expect(NabrilaRuntime.current).toBeNull();
    expect(console.log).toBe(log);
    expect(screen.queryByLabelText('Report a bug')).toBeNull();
    expect(screen.getByText('app')).toBeTruthy();
    expect(stopReplay).toHaveBeenCalled();
    // Turning itself off deletes nothing the phone holds.
    expect(fake.native.removeOutboxFile).not.toHaveBeenCalled();
    expect(fake.uploads.filter((u) => u.method === 'POST')).toHaveLength(0);
    await expect(Nabrila.open()).resolves.toMatchObject({ reason: 'disabled' });
    await expect(Nabrila.send()).resolves.toMatchObject({ reason: 'disabled' });
    // Off stays off in this session, even when the app calls start again.
    Nabrila.start(KEY);
    expect(NabrilaRuntime.current).toBeNull();
    stop();
    Nabrila.start(KEY);
    expect(NabrilaRuntime.current).not.toBeNull();
  });
});

describe('Nabrila.start under Fast Refresh', () => {
  it('a second copy of the modules finds the running SDK instead of starting another', () => {
    const original = console.log;
    const runtime = started();
    const hooked = console.log;
    jest.isolateModules(() => {
      const again = require('../Nabrila') as typeof import('../Nabrila');
      const other = require('../runtime') as typeof import('../runtime');
      again.Nabrila.start({ ...KEY, appKey: 'nbr_other' });
      expect(other.NabrilaRuntime.current).toBe(runtime);
    });
    expect(console.log).toBe(hooked);
    expect(hooked).not.toBe(original);
    expect(NabrilaRuntime.current).toBe(runtime);
  });
});
