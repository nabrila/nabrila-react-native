import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fakeNative } from '../__mocks__/fixtures';
import { stop } from '../lifecycle';
import { Nabrila } from '../Nabrila';
import { argbOf, nativeViewMark } from '../native-view-mark';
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
const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
};
const routes = () =>
  ((NabrilaRuntime.current?.buffer.toJson() ?? []) as Array<{ kind: string; toRoute: string }>).map(
    (e) => e.toRoute
  );
let warn: jest.SpiedFunction<typeof console.warn>;

beforeEach(() => {
  warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  mockCurrent = fakeNative().native;
});
afterEach(() => {
  Nabrila.navigationRef.current = null;
  stop();
  jest.restoreAllMocks();
});

describe('Nabrila.setRoute', () => {
  it('names the screen and clears it with null', () => {
    Nabrila.start(KEY);
    Nabrila.setRoute('Checkout');
    expect(NabrilaRuntime.current?.activeRoute).toBe('Checkout');
    Nabrila.setRoute('Checkout');
    Nabrila.setRoute(null);
    expect(NabrilaRuntime.current?.activeRoute).toBeNull();
    Nabrila.setRoute('Profile');
    expect(routes()).toEqual(['Checkout', 'Profile']);
  });

  it('does nothing while off and never throws', () => {
    expect(() => Nabrila.setRoute('A')).not.toThrow();
    Nabrila.start(KEY);
    expect(() => Nabrila.setRoute(5 as never)).not.toThrow();
    expect(NabrilaRuntime.current?.activeRoute).toBeNull();
  });
});

describe('navigationRef', () => {
  it('names the first screen when the container attaches ready', () => {
    Nabrila.start(KEY);
    Nabrila.navigationRef.current = {
      isReady: () => true,
      getCurrentRoute: () => ({ name: 'Home' }),
    };
    expect(NabrilaRuntime.current?.activeRoute).toBe('Home');
    expect(Nabrila.navigationRef.current).not.toBeNull();
  });

  it('waits for ready when the container is not ready yet, and stops after detaching', () => {
    Nabrila.start(KEY);
    let ready = false;
    const listeners: Array<() => void> = [];
    const remove = jest.fn();
    Nabrila.navigationRef.current = {
      isReady: () => ready,
      getCurrentRoute: () => (ready ? { name: 'Home' } : undefined),
      addListener: (type: string, listener: () => void) => {
        // It follows every change of state, and reads the first screen when ready.
        expect(['state', 'ready']).toContain(type);
        if (type === 'ready') listeners.push(listener);
        return remove;
      },
    };
    expect(NabrilaRuntime.current?.activeRoute).toBeNull();
    ready = true;
    listeners.forEach((listener) => listener());
    expect(NabrilaRuntime.current?.activeRoute).toBe('Home');
    Nabrila.navigationRef.current = null;
    expect(remove).toHaveBeenCalledTimes(2);
  });

  it('survives a container that throws while it mounts', () => {
    Nabrila.start(KEY);
    expect(() => {
      Nabrila.navigationRef.current = {
        isReady: () => {
          throw new Error('mounting');
        },
      };
    }).not.toThrow();
  });
});

describe('the commit', () => {
  const dev = (value: boolean) => {
    (globalThis as { __DEV__?: boolean }).__DEV__ = value;
  };
  afterEach(() => {
    dev(true);
  });

  it('warns once in development when it is not 7 to 40 hex characters', () => {
    Nabrila.start({ ...KEY, commit: 'not-a-commit' });
    const said = warn.mock.calls.filter(([m]) => String(m).includes('commit'));
    expect(said).toHaveLength(1);
    expect(String(said[0]?.[0])).toContain('7 to 40 hex');
  });

  it('is silent for a good commit, for none, and in release', () => {
    Nabrila.start({ ...KEY, commit: 'ABC1234def' });
    stop();
    Nabrila.start(KEY);
    stop();
    dev(false);
    Nabrila.start({ ...KEY, commit: 'nope' });
    expect(warn.mock.calls.filter(([m]) => String(m).includes('commit'))).toHaveLength(0);
  });
});

describe('native view mark', () => {
  it('turns the shared tokens into 0xAARRGGBB numbers', () => {
    expect(argbOf('#64748B59')).toBe(0x5964748b);
    expect(argbOf('#94A3B8')).toBe(0xff94a3b8);
  });

  it('tells the native side how to mark maps, web views and video, in the phone language', async () => {
    const fake = fakeNative();
    mockCurrent = fake.native;
    Nabrila.start(KEY);
    await settle();
    expect(fake.native.setNativeViewMark).toHaveBeenCalledWith(...nativeViewMark());
    const [veil, edge, label, background, text] = nativeViewMark('es-BO');
    expect([veil, edge, label, background]).toEqual([
      0x5964748b, 0xff94a3b8, 0xffffffff, 0xcc1f2937,
    ]);
    expect(text).toBe('Vista nativa · puede diferir');
    expect(nativeViewMark('xx')[4]).toBe('Native view · may differ');
  });

  it('tells it to stop looking at the app when the SDK stops', async () => {
    const fake = fakeNative();
    mockCurrent = fake.native;
    Nabrila.start(KEY);
    await settle();
    stop();
    expect(fake.native.setNativeViewMark).toHaveBeenLastCalledWith(0, 0, 0, 0, '');
  });

  it('starts even when the native module has no such method', () => {
    mockCurrent = fakeNative({
      setNativeViewMark: () => {
        throw new Error('missing');
      },
    }).native;
    Nabrila.start(KEY);
    expect(NabrilaRuntime.current).not.toBeNull();
  });
});
