import { jest } from '@jest/globals';
import type { Spec } from '../NativeNabrila';
import { createNativePorts } from '../native-ports';
import { NabrilaRuntime } from '../runtime';

/** An in-memory native module. `upload` answers a created report unless told otherwise. */
export function fakeNative(overrides: Partial<Record<keyof Spec, unknown>> = {}) {
  const outbox = new Map<string, string>();
  const storage = new Map<string, string>();
  let captures = 0;
  const seals: Array<Parameters<Spec['sealToOutbox']>[0]> = [];
  const uploads: Array<Parameters<Spec['upload']>[0]> = [];
  const native = {
    nativeProbe: jest.fn(async () => 'test'),
    deviceModel: jest.fn(async () => 'Test Phone'),
    deviceInfo: jest.fn(async () => ({
      platform: 'android',
      osVersion: '15',
      logicalWidth: 400,
      logicalHeight: 800,
      pixelRatio: 2,
      textScaleFactor: 1,
      locale: 'es-BO',
    })),
    appInfo: jest.fn(async () => ({ appName: 'Example', appVersion: '1.2.3', buildNumber: '45' })),
    captureScreen: jest.fn(async () => ({
      ref: `png-${++captures}`,
      bytes: 100,
      width: 400,
      height: 800,
    })),
    attachmentUri: jest.fn(async (ref: string) => `file:///tmp/${ref}.png`),
    copySensitive: jest.fn(async () => true),
    onShake: jest.fn(() => ({ remove: () => undefined })),
    startShake: jest.fn(),
    stopShake: jest.fn(),
    takeReplay: jest.fn(async () => ({ ref: '', bytes: 0, metaJson: '{}' })),
    freezeReplay: jest.fn(async () => ({ ref: '', spanMs: 0 })),
    packReplay: jest.fn(async () => ({ ref: '', bytes: 0, metaJson: '{}' })),
    setNativeViewMark: jest.fn(),
    replayAnswered: jest.fn(),
    startPerformance: jest.fn(),
    stopPerformance: jest.fn(),
    pausePerformance: jest.fn(),
    resumePerformance: jest.fn(),
    readPerformance: jest.fn(async () => ''),
    releaseAttachment: jest.fn(async () => undefined),
    sealToOutbox: jest.fn(async (request: Parameters<Spec['sealToOutbox']>[0]) => {
      seals.push(request);
      outbox.set(`${request.name}.nbr`, 'envelope');
      return { key: 'AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA', envelopeBytes: 1000 };
    }),
    listOutbox: jest.fn(async () => [...outbox.keys()]),
    readOutboxText: jest.fn(async (file: string) => outbox.get(file) ?? null),
    writeOutboxText: jest.fn(async (file: string, text: string) => void outbox.set(file, text)),
    outboxFileExists: jest.fn(async (file: string) => outbox.has(file)),
    removeOutboxFile: jest.fn(async (file: string) => void outbox.delete(file)),
    upload: jest.fn(async (request: Parameters<Spec['upload']>[0]) => {
      uploads.push(request);
      return {
        status: 201,
        headers: [],
        body: JSON.stringify({ id: 'rep_1', keyCustody: 'device', expiresAt: null }),
      };
    }),
    onUploadProgress: jest.fn(() => ({ remove: () => undefined })),
    beginBackground: jest.fn(async () => -1),
    endBackground: jest.fn(async () => undefined),
    readStorage: jest.fn(async (name: string) => storage.get(name) ?? null),
    writeStorage: jest.fn(async (name: string, text: string) => void storage.set(name, text)),
    removeStorage: jest.fn(async (name: string) => void storage.delete(name)),
    ...overrides,
  } as unknown as Spec;
  return { native, outbox, storage, seals, uploads };
}

export const unsupported = () =>
  Promise.reject(Object.assign(new Error('not implemented'), { code: 'unsupported' }));

/** A runtime on a fake native module, with time and timers under the test's control. */
export function makeRuntime(
  native: Spec,
  extra: Partial<ConstructorParameters<typeof NabrilaRuntime>[0]> = {}
) {
  let now = 1_700_000_000_000;
  return new NabrilaRuntime({
    appKey: 'nbr_test',
    endpoint: 'https://nabrila.test',
    ports: createNativePorts(native, () => now),
    appInfo: () => native.appInfo(),
    platform: 'android',
    shake: true,
    replay: {},
    keepKeyOnDevice: false,
    captureBodies: false,
    now: () => (now += 10),
    scheduler: { set: () => 0, clear: () => undefined },
    sleep: async () => undefined,
    log: () => undefined,
    ...extra,
  });
}

export function recordAnswer(runtime: NabrilaRuntime) {
  runtime.recordHttp({
    session: runtime.session,
    method: 'POST',
    url: 'https://api.test/pay',
    statusCode: 402,
    durationMs: 900,
    reqBytes: null,
    resBytes: null,
    reqHeaders: {},
    resHeaders: {},
    reqBody: null,
    resBody: null,
  });
}
