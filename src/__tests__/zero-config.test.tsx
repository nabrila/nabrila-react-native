import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { createContext, useState, type ReactNode } from 'react';
import { Pressable, Text } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { fakeNative } from '../__mocks__/fixtures';
import { installConsoleHook } from '../hooks/console';
import { installErrorHook } from '../hooks/errors';
import { installExpoFetchHook, type ExpoFetchModuleLike } from '../hooks/expo-fetch';
import { CallsOnTheWay } from '../hooks/waiting';
import type { HttpCall } from '../hooks/xhr';
import { stop } from '../lifecycle';
import { Nabrila } from '../Nabrila';
import { NabrilaScope } from '../NabrilaScope';
import {
  currentRootOf,
  findNavigationContainer,
  isNavigationContainer,
} from '../navigation-discovery';
import { refreshNavigation, watchAppTree } from '../navigation';
import { NabrilaRuntime } from '../runtime';
import type { FiberLike } from '../tap-resolver';
import type { Spec } from '../NativeNabrila';

let mockCurrent: Spec = fakeNative().native;
jest.mock('../NativeNabrila', () => ({
  __esModule: true,
  get default() {
    return mockCurrent;
  },
}));

const KEY = { appKey: 'nbr_test', enabled: true, endpoint: 'https://nabrila.test' };

beforeEach(() => {
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  mockCurrent = fakeNative().native;
});
afterEach(() => {
  stop();
  jest.restoreAllMocks();
});

/** A stand-in for React Navigation's container: the methods its context value has. */
function fakeContainer(first: string) {
  let route = first;
  const listeners = new Map<string, Set<() => void>>();
  return {
    getCurrentRoute: () => ({ name: route }),
    getRootState: () => ({}),
    resetRoot: () => undefined,
    isReady: () => true,
    addListener: (type: string, listener: () => void) => {
      const set = listeners.get(type) ?? new Set();
      set.add(listener);
      listeners.set(type, set);
      return () => set.delete(listener);
    },
    go(next: string) {
      route = next;
      listeners.get('state')?.forEach((listener) => listener());
    },
    listening: (type: string) => listeners.get(type)?.size ?? 0,
  };
}

const routes = () =>
  ((NabrilaRuntime.current?.buffer.toJson() ?? []) as Array<{ kind: string; toRoute?: string }>)
    .filter((e) => e.kind === 'navigation')
    .map((e) => e.toRoute);

describe('Expo fetch is watched at its native request, not at fetch', () => {
  /** What `expo/fetch` does: `new NativeRequest(response)`, then `start`. */
  function fakeExpo(status = 200, fail = false) {
    class NativeRequest {
      constructor(readonly response: unknown) {}
      start(_url: string, _init: unknown, _body: Uint8Array | null): Promise<null> {
        return fail ? Promise.reject(new Error('offline')) : Promise.resolve(null);
      }
    }
    const module: ExpoFetchModuleLike & { NativeRequest: unknown } = { NativeRequest };
    const response = {
      status,
      headers: { get: (name: string) => (name === 'content-type' ? 'application/json' : '42') },
    };
    // Like the app's `fetch`, kept before the SDK starts: it reads the class at each call.
    const appFetch = (url: string, method = 'GET', body: Uint8Array | null = null) => {
      const request = new (module.NativeRequest as typeof NativeRequest)(response);
      return request.start(url, { method, headers: [['Content-Type', 'text/plain']] }, body);
    };
    return { module, appFetch, NativeRequest };
  }

  it('records method, URL, status and time, and the app gets its own promise back', async () => {
    const { module, appFetch, NativeRequest } = fakeExpo(201);
    const record = jest.fn<(call: HttpCall) => void>();
    let now = 1000;
    const undo = installExpoFetchHook(
      { record, now: () => now, session: () => 2, captureBodies: true },
      module
    );
    const body = new TextEncoder().encode('hello');
    const promise = appFetch('https://api.test/items', 'post', body);
    now = 1250;
    await expect(promise).resolves.toBeNull();
    await Promise.resolve();
    expect(record).toHaveBeenCalledTimes(1);
    expect(record.mock.calls[0]?.[0]).toMatchObject({
      session: 2,
      method: 'POST',
      url: 'https://api.test/items',
      statusCode: 201,
      durationMs: 250,
      reqBytes: 5,
      reqBody: 'hello',
      reqHeaders: { 'content-type': 'text/plain' },
      resHeaders: { 'content-type': 'application/json', 'content-length': '42' },
      resBytes: 42,
      resBody: null,
    });
    // The class still is what the app expects.
    expect(new (module.NativeRequest as typeof NativeRequest)({})).toBeInstanceOf(NativeRequest);
    undo();
    expect(module.NativeRequest).toBe(NativeRequest);
    await appFetch('https://api.test/after');
    expect(record).toHaveBeenCalledTimes(1);
  });

  it('follows a call until its answer comes, or its error', async () => {
    for (const fail of [false, true]) {
      const { module, appFetch } = fakeExpo(200, fail);
      const onTheWay = new CallsOnTheWay();
      installExpoFetchHook(
        { record: jest.fn(), onTheWay, now: () => 0, session: () => 1, captureBodies: false },
        module
      );
      const answer = appFetch('https://api.test/orders');
      expect(onTheWay.waiting(3000)).toMatchObject([
        { call: { method: 'GET', url: 'https://api.test/orders', at: 0 }, status: null },
      ]);
      await answer.catch(() => null);
      await Promise.resolve();
      expect(onTheWay.waiting(3000)).toEqual([]);
    }
  });

  it('records a failed call with no status and the app still gets its error', async () => {
    const { module, appFetch } = fakeExpo(200, true);
    const record = jest.fn<(call: HttpCall) => void>();
    installExpoFetchHook({ record, now: () => 0, session: () => 1, captureBodies: false }, module);
    await expect(appFetch('https://api.test/down')).rejects.toThrow('offline');
    await Promise.resolve();
    expect(record.mock.calls[0]?.[0]).toMatchObject({ statusCode: null, reqBody: null });
  });

  it('skips ignored URLs and an app without Expo', async () => {
    const { module, appFetch } = fakeExpo();
    const record = jest.fn();
    installExpoFetchHook(
      { record, now: () => 0, session: () => 1, captureBodies: false, ignore: () => true },
      module
    );
    await appFetch('https://nabrila.test/api/v1/reports');
    await Promise.resolve();
    expect(record).not.toHaveBeenCalled();
    expect(() =>
      installExpoFetchHook(
        { record, now: () => 0, session: () => 1, captureBodies: false },
        undefined
      )()
    ).not.toThrow();
  });
});

describe('an uncaught error is one failure', () => {
  it('skips the console.error echo React Native makes of the same error', () => {
    type Handler = (error: unknown, isFatal?: boolean) => void;
    const original = (globalThis as { ErrorUtils?: unknown }).ErrorUtils;
    const target = {
      log: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
      debug: jest.fn(),
    };
    // React Native's own handler: it logs the error again.
    let handler: Handler | undefined = (error) => target.error(error);
    (globalThis as { ErrorUtils?: unknown }).ErrorUtils = {
      getGlobalHandler: () => handler,
      setGlobalHandler: (h: Handler) => void (handler = h),
    };
    try {
      const record = jest.fn();
      const printed = target.error;
      const undoConsole = installConsoleHook(record, target as unknown as Console);
      const hook = installErrorHook(record);
      const error = new Error('boom');
      handler?.(error, false);
      expect(record).toHaveBeenCalledTimes(1);
      expect(printed).toHaveBeenCalledWith(error);
      // Another error the app logs is still recorded.
      target.error(new Error('other'));
      expect(record).toHaveBeenCalledTimes(2);
      hook.uninstall();
      undoConsole();
    } finally {
      (globalThis as { ErrorUtils?: unknown }).ErrorUtils = original;
    }
  });
});

describe('finding React Navigation in the tree', () => {
  const fiber = (props: unknown, children: FiberLike[] = []): FiberLike => {
    const self: FiberLike = { memoizedProps: props, child: children[0] ?? null };
    children.forEach((c, i) => {
      c.return = self;
      c.sibling = children[i + 1] ?? null;
    });
    return self;
  };

  it('takes the outermost container and never a screen navigation object', () => {
    const outer = fakeContainer('Home');
    const inner = fakeContainer('Nested');
    const screenNavigation = { navigate: () => undefined, addListener: () => undefined };
    const tree = fiber({}, [
      fiber({ value: screenNavigation }),
      fiber({}, [fiber({}, [fiber({ value: outer }, [fiber({ value: inner })])])]),
    ]);
    expect(isNavigationContainer(screenNavigation)).toBe(false);
    expect(findNavigationContainer(tree)).toBe(outer);
    expect(findNavigationContainer(fiber({}, [fiber({})]))).toBeNull();
    expect(findNavigationContainer(null)).toBeNull();
  });

  it('climbs to the tree on screen, not an old copy', () => {
    const live = fiber({});
    const top: FiberLike = { tag: 3, stateNode: { current: live } };
    const old = fiber({});
    old.return = top;
    expect(currentRootOf(old)).toBe(live);
    expect(currentRootOf({})).toBeNull();
  });

  it('follows the container it finds and the one mounted later', () => {
    Nabrila.start(KEY);
    const first = fakeContainer('Login');
    let root = fiber({}, [fiber({ value: first })]);
    const stop = watchAppTree(() => root);
    expect(routes()).toEqual(['Login']);
    first.go('Signup');
    expect(routes()).toEqual(['Login', 'Signup']);
    const second = fakeContainer('Feed');
    root = fiber({}, [fiber({ value: second })]);
    refreshNavigation(Date.now() + 5000);
    expect(routes()).toEqual(['Login', 'Signup', 'Feed']);
    expect(first.listening('state')).toBe(0);
    stop();
    expect(second.listening('state')).toBe(0);
  });

  it('the app’s own ref wins and stops the search', () => {
    Nabrila.start(KEY);
    const found = fakeContainer('Found');
    const own = fakeContainer('Own');
    watchAppTree(() => fiber({}, [fiber({ value: found })]));
    Nabrila.trackNavigation({ current: own });
    expect(NabrilaRuntime.current?.activeRoute).toBe('Own');
    refreshNavigation(Date.now() + 5000);
    expect(NabrilaRuntime.current?.activeRoute).toBe('Own');
    expect(found.listening('state')).toBe(0);
  });
});

describe('with no code from the app', () => {
  // The context React Navigation's container renders around the app, with its container.
  const RefContext = createContext<unknown>(null);
  function FakeNavigationContainer({ value, children }: { value: unknown; children: ReactNode }) {
    return <RefContext.Provider value={value}>{children}</RefContext.Provider>;
  }

  it('names the screens of an app whose navigation sits deep under its providers', async () => {
    Nabrila.start(KEY);
    const container = fakeContainer('Home');
    function App() {
      const [signedIn, setSignedIn] = useState(false);
      return (
        <RefContext.Provider value={{ theme: 'dark' }}>
          {signedIn ? (
            <FakeNavigationContainer value={container}>
              <Text>feed</Text>
            </FakeNavigationContainer>
          ) : (
            <Pressable testID="login" onPress={() => setSignedIn(true)}>
              <Text>Sign in</Text>
            </Pressable>
          )}
        </RefContext.Provider>
      );
    }
    await render(
      <NabrilaScope>
        <App />
      </NabrilaScope>
    );
    expect(routes()).toEqual([]);
    await fireEvent.press(screen.getByTestId('login'));
    // The next tap (or report) looks again and finds the container the login mounted.
    await act(async () => {
      refreshNavigation(Date.now() + 5000);
    });
    expect(routes()).toEqual(['Home']);
    await act(() => container.go('Profile'));
    expect(routes()).toEqual(['Home', 'Profile']);
  });
});
