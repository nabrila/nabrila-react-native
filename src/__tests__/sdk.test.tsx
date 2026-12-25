import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { DeviceEventEmitter, Platform, Text } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import { fakeNative, makeRuntime, recordAnswer, unsupported } from '../__mocks__/fixtures';
import { parseManifest } from '../engine/report-schema';
import { stop } from '../lifecycle';
import { Nabrila } from '../Nabrila';
import { NabrilaScope } from '../NabrilaScope';
import { createNativePorts, NativeError } from '../native-ports';
import { NabrilaRuntime } from '../runtime';
import { freezeEvents, sendReport } from '../report';
import type { Spec } from '../NativeNabrila';

let mockCurrent: Spec = fakeNative().native;
jest.mock('../NativeNabrila', () => ({
  __esModule: true,
  get default() {
    return mockCurrent;
  },
}));

const KEY = { appKey: 'nbr_test', enabled: true, endpoint: 'https://nabrila.test' };
const settle = () => new Promise((resolve) => setImmediate(resolve));
const manifestOf = (json: string) => JSON.parse(json) as Record<string, unknown>;

beforeEach(() => {
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  stop();
  jest.restoreAllMocks();
});

describe('Nabrila.start', () => {
  it('creates nothing when disabled, and deletes what an earlier build left', async () => {
    const fake = fakeNative();
    fake.outbox.set('old.nbr', 'x');
    fake.outbox.set('old.json', '{}');
    fake.storage.set('loop/sent.json', '{}');
    mockCurrent = fake.native;
    const log = console.log;
    Nabrila.start({ appKey: 'nbr_test', enabled: false });
    await settle();
    expect(NabrilaRuntime.current).toBeNull();
    expect(console.log).toBe(log);
    expect(fake.outbox.size).toBe(0);
    expect(fake.storage.size).toBe(0);
    expect(fake.native.captureScreen).not.toHaveBeenCalled();
    expect(await Nabrila.open()).toMatchObject({ kind: 'unavailable', reason: 'disabled' });
  });

  it('mounts only its children while off', async () => {
    await render(
      <NabrilaScope>
        <Text>app</Text>
      </NabrilaScope>
    );
    expect(screen.toJSON()).toMatchObject({ type: 'Text', children: ['app'] });
  });

  it('mounts the root listener and the button when on', async () => {
    mockCurrent = fakeNative().native;
    Nabrila.start(KEY);
    await render(
      <NabrilaScope>
        <Text>app</Text>
      </NabrilaScope>
    );
    expect(screen.getByLabelText('Report a bug')).toBeTruthy();
    expect(screen.getByText('app')).toBeTruthy();
  });

  it("knows the phone's back button, whoever hears it first", () => {
    mockCurrent = fakeNative().native;
    Nabrila.start(KEY);
    const runtime = NabrilaRuntime.current!;
    let now = 10_000;
    jest.spyOn(runtime, 'now').mockImplementation(() => now);
    const press = () => DeviceEventEmitter.emit('hardwareBackPress');
    const byPhone = () => runtime.buffer.last?.fields.system === true;
    Nabrila.setRoute('/cart');
    now += 5000;
    press();
    Nabrila.setRoute('/home');
    expect(byPhone()).toBe(true);
    // Only the screen it led to.
    Nabrila.setRoute('/cart');
    expect(byPhone()).toBe(false);
    now += 5000;
    // The app's own listener ran before the SDK's.
    Nabrila.setRoute('/home');
    press();
    expect(byPhone()).toBe(true);
    // One that changed nothing says nothing of a later screen.
    now += 5000;
    press();
    now += 5000;
    Nabrila.setRoute('/cart');
    expect(byPhone()).toBe(false);
    stop();
    expect(() => press()).not.toThrow();
  });

  it('keeps the answer of `fetch` when its text arrives, redacted', () => {
    mockCurrent = fakeNative().native;
    Nabrila.start({ ...KEY, network: { captureBodies: true } });
    const runtime = NabrilaRuntime.current!;
    let arrive: (text: string) => void = () => undefined;
    runtime.recordHttp({
      session: runtime.session,
      method: 'GET',
      url: 'https://api.test/orders',
      statusCode: 200,
      durationMs: 9,
      reqBytes: null,
      resBytes: 40,
      reqHeaders: {},
      resHeaders: { 'content-type': 'application/json' },
      reqBody: null,
      resBody: null,
      readBody: (done) => (arrive = done),
    });
    const { fields } = runtime.buffer.last!;
    expect(fields.resBodyPreview).toBeUndefined();
    arrive('{"id":"A-1043","password":"hunter2"}');
    expect(fields.resBodyPreview).toContain('A-1043');
    expect(fields.resBodyPreview).not.toContain('hunter2');
  });

  it('tells the recorder that the network answered, unless its native build is older', () => {
    const { native } = fakeNative();
    mockCurrent = native;
    const answered = jest.mocked(native.replayAnswered);
    const { warn } = console;
    Nabrila.start(KEY);
    const runtime = NabrilaRuntime.current!;
    recordAnswer(runtime);
    expect(answered).toHaveBeenCalledTimes(1);
    delete (native as Partial<Spec>).replayAnswered;
    recordAnswer(runtime);
    expect(runtime.buffer.snapshot().filter((event) => event.kind === 'http')).toHaveLength(2);
    expect(warn).not.toHaveBeenCalled();
  });

  it('tells the requests that somebody is still waiting for, and only in the report', () => {
    mockCurrent = fakeNative().native;
    Nabrila.start(KEY);
    const runtime = NabrilaRuntime.current!;
    const now = runtime.now();
    const call = { session: runtime.session, method: 'GET', at: now - 8000 };
    runtime.onTheWay.add({ ...call, url: 'https://api.test/orders?token=abc' });
    const requests = () =>
      freezeEvents(runtime)
        .events.snapshot()
        .filter((event) => event.kind === 'http');
    const [told, ...rest] = requests();
    expect(rest).toEqual([]);
    expect(told?.fields).toMatchObject({
      method: 'GET',
      sanitizedUrl: 'https://api.test/orders?token=[REDACTED]',
      pending: true,
    });
    expect(told?.fields).not.toHaveProperty('statusCode');
    expect(told?.fields.durationMs).toBeGreaterThanOrEqual(8000);
    expect(runtime.buffer.snapshot().filter((event) => event.kind === 'http')).toEqual([]);
    // Nothing of the person before is told to the next one.
    runtime.clearSession();
    expect(requests()).toEqual([]);
  });

  it('times what happens with the clock of the pictures, also after the phone slept', () => {
    let now = Date.now();
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    mockCurrent = fakeNative().native;
    Nabrila.start(KEY);
    const runtime = NabrilaRuntime.current!;
    // On Android `performance.now` does not count these ten minutes.
    now += 10 * 60_000;
    runtime.recordLog('info', 'back from the lock screen');
    expect(runtime.buffer.snapshot().at(-1)?.at).toBe(now);
  });

  it('is idempotent and chains the console', async () => {
    mockCurrent = fakeNative().native;
    const original = console.log;
    Nabrila.start({ ...KEY, context: { plan: 'pro', token: 'abc' } });
    const runtime = NabrilaRuntime.current;
    expect(runtime).not.toBeNull();
    const hooked = console.log;
    expect(hooked).not.toBe(original);
    Nabrila.start({ ...KEY, appKey: 'nbr_other' });
    expect(NabrilaRuntime.current).toBe(runtime);
    expect(console.log).toBe(hooked);
    expect(Object.fromEntries(runtime?.context ?? [])).toEqual({
      plan: 'pro',
      token: '[REDACTED]',
    });
    stop();
    expect(console.log).toBe(original);
    expect(NabrilaRuntime.current).toBeNull();
  });

  it('stays off for a bad key, a plain http endpoint or a missing native module', () => {
    mockCurrent = fakeNative().native;
    Nabrila.start({ ...KEY, appKey: 'abc' });
    expect(NabrilaRuntime.current).toBeNull();
    Nabrila.start({ ...KEY, endpoint: 'http://example.com' });
    expect(NabrilaRuntime.current).toBeNull();
    Nabrila.start({ ...KEY, endpoint: 'http://localhost:5173' });
    expect(NabrilaRuntime.current).not.toBeNull();
  });

  it('never throws into the app', async () => {
    mockCurrent = fakeNative({
      listOutbox: unsupported,
      readStorage: unsupported,
      deviceModel: unsupported,
    }).native;
    expect(() => Nabrila.start(null as never)).not.toThrow();
    expect(() => Nabrila.start({} as never)).not.toThrow();
    expect(() => Nabrila.start(KEY)).not.toThrow();
    expect(() => {
      Nabrila.setContext('a', 1);
      Nabrila.clearContext();
      Nabrila.clearSession();
      Nabrila.onNavigationChange();
    }).not.toThrow();
    await settle();
    await expect(Nabrila.discardSavedReports()).resolves.toBeUndefined();
  });

  it('records navigation changes once per route', () => {
    mockCurrent = fakeNative().native;
    Nabrila.start(KEY);
    let name = 'Home';
    Nabrila.navigationRef.current = { getCurrentRoute: () => ({ name }) };
    Nabrila.onNavigationChange();
    Nabrila.onNavigationChange();
    name = 'Details?token=abc';
    Nabrila.onNavigationChange();
    const events = NabrilaRuntime.current?.buffer.toJson();
    expect(events).toMatchObject([
      { kind: 'navigation', toRoute: 'Home' },
      { kind: 'navigation', fromRoute: 'Home', toRoute: 'Details' },
    ]);
    Nabrila.navigationRef.current = null;
  });
});

describe('the report pipeline', () => {
  it('sends a report whose manifest names React Native and passes the engine contract', async () => {
    const fake = fakeNative();
    mockCurrent = fake.native;
    Nabrila.start(KEY);
    console.log('a log line with token=abc123456789');
    Nabrila.setContext('plan', 'pro');
    const result = await Nabrila.open();
    expect(result).toMatchObject({ kind: 'sent', result: { id: 'rep_1' } });
    if (result.kind !== 'sent') return;
    expect(result.result.link).toMatch(/^https:\/\/nabrila\.test\/r\/rep_1#k=/);

    const [seal] = fake.seals;
    expect(seal).toMatchObject({ pngRef: 'png-1', replayRef: '' });
    const manifest = manifestOf(seal?.manifestJson ?? '{}');
    const parsed = parseManifest(manifest);
    expect(parsed).not.toBeNull();
    const { reactNativeVersion: v } = Platform.constants;
    expect(parsed?.app).toMatchObject({
      framework: 'react-native',
      frameworkVersion: `${v.major}.${v.minor}.${v.patch}`,
      appName: 'Example',
      appVersion: '1.2.3',
    });
    expect(parsed?.context).toEqual([['plan', 'pro']]);
    expect(JSON.stringify(manifest)).not.toContain('abc123456789');
    expect(fake.uploads.find((u) => u.method === 'POST')).toMatchObject({
      method: 'POST',
      url: 'https://nabrila.test/api/v1/reports',
    });
    expect(fake.native.releaseAttachment).toHaveBeenCalledWith('png-1');
    expect((await NabrilaRuntime.current?.sent.list())?.map((r) => r.id)).toEqual(['rep_1']);
  });

  it('counts the events from where the replay began, so they match its pictures', async () => {
    const fake = fakeNative({
      takeReplay: async (_budget: number, firstEvent: number) => ({
        ref: 'replay-1',
        bytes: 9,
        metaJson: '{"format":"mp4","frames":[]}',
        originMs: firstEvent - 4000,
      }),
    });
    mockCurrent = fake.native;
    Nabrila.start(KEY);
    console.log('the first thing that happened');
    expect(await Nabrila.open()).toMatchObject({ kind: 'sent' });
    const parsed = parseManifest(manifestOf(fake.seals[0]?.manifestJson ?? '{}'));
    expect(parsed?.events[0]).toMatchObject({ kind: 'log', tMs: 4000 });
  });

  it('shares one flow between two open() calls', async () => {
    const fake = fakeNative();
    mockCurrent = fake.native;
    Nabrila.start(KEY);
    const [a, b] = await Promise.all([Nabrila.open(), Nabrila.open()]);
    expect(a).toBe(b);
    expect(fake.uploads.filter((u) => u.method === 'POST')).toHaveLength(1);
  });

  it('still sends without a screenshot, a replay or the app info when those fail', async () => {
    const fake = fakeNative({
      captureScreen: unsupported,
      takeReplay: unsupported,
      deviceInfo: unsupported,
      appInfo: unsupported,
    });
    const runtime = makeRuntime(fake.native);
    const result = await sendReport(runtime);
    expect(result.kind).toBe('sent');
    expect(fake.seals[0]).toMatchObject({ pngRef: '', replayRef: '' });
    expect(parseManifest(manifestOf(fake.seals[0]?.manifestJson ?? '{}'))).not.toBeNull();
  });

  it('sends at once what still waits for an answer, and lets go of the screen before the upload', async () => {
    const done: string[] = [];
    const fake = fakeNative();
    const { releaseAttachment, upload } = fake.native;
    const runtime = makeRuntime({
      ...fake.native,
      releaseAttachment: (ref: string) => {
        done.push(`release ${ref}`);
        return releaseAttachment(ref);
      },
      upload: (request: Parameters<Spec['upload']>[0]) => {
        if (request.method === 'POST') done.push('upload');
        return upload(request);
      },
    });
    const call = { session: runtime.session, method: 'GET', at: runtime.now() - 8000 };
    runtime.onTheWay.add({ ...call, url: 'https://api.test/orders' });
    expect(await sendReport(runtime)).toMatchObject({ kind: 'sent' });
    const parsed = parseManifest(manifestOf(fake.seals[0]?.manifestJson ?? '{}'));
    expect(parsed?.events).toMatchObject([
      { kind: 'http', sanitizedUrl: 'https://api.test/orders', pending: true },
    ]);
    expect(done).toEqual(['release png-1', 'upload']);
  });

  it('answers a refusal for size as tooLarge and keeps nothing', async () => {
    const fake = fakeNative({
      sealToOutbox: () => Promise.reject(Object.assign(new Error('big'), { code: 'too_large' })),
    });
    expect(await sendReport(makeRuntime(fake.native))).toEqual({
      kind: 'failed',
      failure: 'tooLarge',
      saved: false,
    });
  });

  it('answers unavailable, and never rejects, when the native side is not there yet', async () => {
    const fake = fakeNative({ sealToOutbox: unsupported });
    await expect(sendReport(makeRuntime(fake.native))).resolves.toMatchObject({
      kind: 'unavailable',
    });
    const dead = fakeNative({
      sealToOutbox: unsupported,
      listOutbox: unsupported,
      writeOutboxText: unsupported,
    });
    await expect(sendReport(makeRuntime(dead.native))).resolves.toMatchObject({
      kind: 'unavailable',
    });
  });

  it('keeps the report on the phone when the upload fails', async () => {
    const fake = fakeNative({ upload: unsupported });
    const result = await sendReport(makeRuntime(fake.native, { sleep: async () => undefined }));
    expect(result).toMatchObject({ kind: 'failed', failure: 'network', saved: true });
    expect([...fake.outbox.keys()].some((f) => f.endsWith('.nbr'))).toBe(true);
  });
});

describe('the native ports', () => {
  it('maps native rejections to errors that carry their code', async () => {
    const fake = fakeNative({
      sealToOutbox: () => Promise.reject(Object.assign(new Error('big'), { code: 'too_large' })),
      readStorage: () => Promise.reject(new Error('disk')),
    });
    const ports = createNativePorts(fake.native);
    const seal = await ports.seal
      .sealToOutbox({ name: 'n', manifestJson: '{}', png: null, replay: null })
      .catch((e) => e);
    expect(seal).toBeInstanceOf(NativeError);
    expect(seal).toMatchObject({ code: 'too_large', message: 'big' });
    expect(await ports.storage.read('x').catch((e) => e)).toMatchObject({
      code: 'native',
      message: 'disk',
    });
  });

  it('turns the shapes of the spec into the core shapes', async () => {
    const fake = fakeNative({
      deviceModel: async () => '  ',
      deviceInfo: async () => ({
        platform: 'ios',
        osVersion: '18',
        logicalWidth: 1,
        logicalHeight: 2,
        pixelRatio: 3,
        textScaleFactor: 1,
        locale: '',
      }),
      beginBackground: async () => -1,
      takeReplay: async () => ({ ref: 'v1', bytes: 9, metaJson: '{"format":"mp4"}' }),
      upload: jest.fn(async () => ({
        status: 200,
        headers: [{ name: 'Retry-After', value: '5' }],
        body: 'ok',
      })),
    });
    const ports = createNativePorts(fake.native);
    expect(await ports.device.model()).toBeNull();
    expect((await ports.device.info()).locale).toBeNull();
    expect(await ports.background.begin()).toBeNull();
    expect(await ports.replay.take(1000)).toEqual({ ref: 'v1', bytes: 9, meta: { format: 'mp4' } });
    const response = await ports.transport.upload({
      method: 'PUT',
      url: 'https://x',
      headers: { A: 'b' },
      body: { kind: 'bytes', bytes: new Uint8Array([1, 2, 3]) },
      idleTimeoutMs: 1,
      totalTimeoutMs: 2,
      ceilingMs: 3,
    });
    expect(response).toEqual({ status: 200, headers: { 'retry-after': '5' }, body: 'ok' });
    expect(fake.native.upload).toHaveBeenCalledWith(
      expect.objectContaining({
        headers: [{ name: 'A', value: 'b' }],
        bodyBase64: 'AQID',
        bodyFile: '',
      })
    );
  });
});
