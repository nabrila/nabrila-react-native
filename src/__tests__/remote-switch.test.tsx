import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { AppState } from 'react-native';
import { fakeNative } from '../__mocks__/fixtures';
import { afterFirstFrame } from '../defer';
import { setStartDeferral, stop } from '../lifecycle';
import { Nabrila } from '../Nabrila';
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
const kept = (sdk: unknown, ageMs = 0) =>
  JSON.stringify({
    appKey: 'nbr_test',
    sdk,
    blockedDevices: [],
    refreshAfterSeconds: 3600,
    fetchedAt: new Date(Date.now() - ageMs).toISOString(),
  });
const answer = (body: unknown) => ({
  upload: jest.fn(async () => ({ status: 200, headers: [], body: JSON.stringify(body) })),
});
const configCalls = (fake: ReturnType<typeof fakeNative>) =>
  (fake.native.upload as unknown as jest.Mock).mock.calls.filter((call) =>
    String((call[0] as { url: string }).url).endsWith('/api/v1/config')
  );

class FakeXhr {
  open() {}
  send() {}
  setRequestHeader() {}
}

let deferred: Array<() => void> = [];
const runDeferred = () => deferred.splice(0).forEach((work) => work());
const realXhr = (globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest;

beforeEach(() => {
  deferred = [];
  setStartDeferral((work) => void deferred.push(work));
  (globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest = FakeXhr;
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  stop();
  setStartDeferral(null);
  (globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest = realXhr;
  jest.restoreAllMocks();
});

describe('the server switch for the SDK', () => {
  it('enabled: false kept on the phone starts nothing, offline too, and deletes no saved report', async () => {
    const fake = fakeNative(answer({}));
    fake.storage.set('loop/config.json', kept({ enabled: false, network: true }));
    fake.outbox.set('r.nbr', 'envelope');
    fake.outbox.set('r.json', '{}');
    mockCurrent = fake.native;
    const log = console.log;
    const open = FakeXhr.prototype.open;
    Nabrila.start(KEY);
    await settle();
    expect(NabrilaRuntime.current).toBeNull();
    expect(console.log).toBe(log);
    expect(FakeXhr.prototype.open).toBe(open);
    expect(fake.native.removeOutboxFile).not.toHaveBeenCalled();
    expect(fake.native.removeStorage).not.toHaveBeenCalled();
    expect(fake.outbox.size).toBe(2);
    await expect(Nabrila.open()).resolves.toMatchObject({ reason: 'disabled' });
  });

  it('still asks for the config after the first frame, so a later enabled: true turns it back on', async () => {
    // The kept answer is older than its refresh time and the server now says on.
    const fake = fakeNative(answer({ sdk: { enabled: true, network: true } }));
    fake.storage.set('loop/config.json', kept({ enabled: false, network: true }, 2 * 3600_000));
    mockCurrent = fake.native;
    Nabrila.start(KEY);
    await settle();
    expect(NabrilaRuntime.current).toBeNull();
    // Nothing is asked before the first frame...
    expect(configCalls(fake)).toHaveLength(0);
    runDeferred();
    await settle();
    // ...and then it is, with no button, hooks or recording in the meantime.
    expect(configCalls(fake)).toHaveLength(1);
    expect(NabrilaRuntime.current).toBeNull();
    expect(JSON.parse(fake.storage.get('loop/config.json') ?? '{}').sdk).toEqual({
      enabled: true,
      network: true,
    });
    // The next start is on.
    stop();
    Nabrila.start(KEY);
    await settle();
    expect(NabrilaRuntime.current).not.toBeNull();
  });

  it('a fresh answer applies from the next start, not in this run', async () => {
    const fake = fakeNative(answer({ sdk: { enabled: false, network: false } }));
    mockCurrent = fake.native;
    Nabrila.start(KEY);
    await settle();
    runDeferred();
    await settle();
    expect(NabrilaRuntime.current).not.toBeNull();
    expect(JSON.parse(fake.storage.get('loop/config.json') ?? '{}').sdk).toEqual({
      enabled: false,
      network: false,
    });
    stop();
    Nabrila.start(KEY);
    await settle();
    expect(NabrilaRuntime.current).toBeNull();
  });

  it('network: false leaves the XMLHttpRequest patch off but keeps the rest', async () => {
    const fake = fakeNative(answer({}));
    fake.storage.set('loop/config.json', kept({ enabled: true, network: false }));
    mockCurrent = fake.native;
    const open = FakeXhr.prototype.open;
    const log = console.log;
    Nabrila.start(KEY);
    await settle();
    expect(FakeXhr.prototype.open).toBe(open);
    expect(console.log).not.toBe(log);
    expect(NabrilaRuntime.current).not.toBeNull();
  });

  it('an absent sdk means on', async () => {
    const fake = fakeNative(answer({ refreshAfterSeconds: 3600 }));
    mockCurrent = fake.native;
    const open = FakeXhr.prototype.open;
    Nabrila.start(KEY);
    await settle();
    expect(NabrilaRuntime.current).not.toBeNull();
    expect(FakeXhr.prototype.open).not.toBe(open);
  });
});

describe('start-up work waits for the first frame (T-54)', () => {
  it('drains the outbox and starts the replay only after the deferral runs', async () => {
    const startReplay = jest.fn();
    mockCurrent = fakeNative({ startReplay }).native;
    const listOutbox = (mockCurrent as unknown as { listOutbox: jest.Mock }).listOutbox;
    Nabrila.start(KEY);
    await settle();
    expect(listOutbox).not.toHaveBeenCalled();
    expect(startReplay).not.toHaveBeenCalled();
    runDeferred();
    await settle();
    expect(listOutbox).toHaveBeenCalled();
    expect(startReplay).toHaveBeenCalledTimes(1);
  });

  it('afterFirstFrame runs once, on idle or at the time cap, and can be cancelled', () => {
    jest.useFakeTimers();
    const work = jest.fn();
    afterFirstFrame(work);
    expect(work).not.toHaveBeenCalled();
    jest.advanceTimersByTime(5000);
    expect(work).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(5000);
    expect(work).toHaveBeenCalledTimes(1);
    const cancelled = jest.fn();
    afterFirstFrame(cancelled)();
    jest.advanceTimersByTime(10_000);
    expect(cancelled).not.toHaveBeenCalled();
    jest.useRealTimers();
  });
});

describe('the last events survive the app going to the background (T-53)', () => {
  let change: ((state: string) => void) | undefined;
  beforeEach(() => {
    jest.spyOn(AppState, 'addEventListener').mockImplementation(((_t: string, h: never) => {
      change = h;
      return { remove: () => undefined };
    }) as never);
  });

  it('saves on background, restores at the next start, and clearSession deletes it', async () => {
    const fake = fakeNative();
    mockCurrent = fake.native;
    Nabrila.start(KEY);
    await settle();
    runDeferred();
    console.log('before the app was switched away');
    change?.('background');
    await settle();
    expect(fake.storage.get('loop/events.json')).toContain('before the app was switched away');
    stop();
    Nabrila.start(KEY);
    await settle();
    runDeferred();
    await settle();
    const runtime = NabrilaRuntime.current as NabrilaRuntime;
    expect(JSON.stringify(runtime.buffer.toJson())).toContain('before the app was switched away');
    Nabrila.clearSession();
    await settle();
    expect(fake.storage.has('loop/events.json')).toBe(false);
    expect(runtime.buffer.length).toBe(0);
  });

  it('enabled: false deletes it, with the other saved data', async () => {
    const fake = fakeNative();
    fake.storage.set('loop/events.json', '{}');
    mockCurrent = fake.native;
    Nabrila.start({ ...KEY, enabled: false });
    await settle();
    expect(fake.storage.has('loop/events.json')).toBe(false);
  });

  it('does not restore events of an earlier session cleared meanwhile', async () => {
    const fake = fakeNative();
    mockCurrent = fake.native;
    Nabrila.start(KEY);
    await settle();
    runDeferred();
    console.log('old');
    change?.('background');
    await settle();
    stop();
    Nabrila.start(KEY);
    await settle();
    Nabrila.clearSession();
    runDeferred();
    await settle();
    expect((NabrilaRuntime.current as NabrilaRuntime).buffer.length).toBe(0);
  });
});
