import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { AppState, Text } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { fakeNative } from '../__mocks__/fixtures';
import { flowHost } from '../flow/host';
import { flowStrings } from '../flow-strings';
import { setStartDeferral, shutdown, stop } from '../lifecycle';
import { Nabrila } from '../Nabrila';
import { NabrilaScope } from '../NabrilaScope';
import { NabrilaRuntime } from '../runtime';
import type { NativeReplayTake, Spec } from '../NativeNabrila';

let mockCurrent: Spec = fakeNative().native;
jest.mock('../NativeNabrila', () => ({
  __esModule: true,
  get default() {
    return mockCurrent;
  },
}));

const s = flowStrings('en');
const KEY = { appKey: 'nbr_test', enabled: true, endpoint: 'https://nabrila.test' };
const REF = 'replay-1.take';
const EMPTY = { ref: '', bytes: 0, metaJson: '' };
/** A video of the last `seconds` seconds. */
const video = (seconds: number): NativeReplayTake => ({
  ref: REF,
  bytes: 900,
  metaJson: JSON.stringify({
    format: 'mp4',
    bytes: 900,
    width: 540,
    height: 960,
    frames: [
      { tMs: 0, vMs: 0 },
      { tMs: seconds * 1000, vMs: 1500 },
    ],
  }),
  originMs: 1_700_000_000_000,
});

beforeEach(() => {
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  setStartDeferral((work) => work());
});
afterEach(() => {
  stop();
  setStartDeferral(null);
  jest.restoreAllMocks();
});

/** An app whose video is only made when the test says so, with what the native side was asked. */
async function app(overrides: Partial<Record<keyof Spec, unknown>> = {}) {
  let finish!: (taken: NativeReplayTake) => void;
  let fail!: (error: unknown) => void;
  const encoding = new Promise<NativeReplayTake>((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  const calls: string[] = [];
  const told = (name: string, answer?: () => unknown) =>
    jest.fn((...args: unknown[]) => {
      calls.push([name, ...args.filter((arg) => typeof arg === 'string')].join(' '));
      return answer?.();
    });
  const fake = fakeNative({
    startReplay: told('startReplay'),
    stopReplay: told('stopReplay'),
    // The whole thing, as an SDK that waits for the video asks for it.
    takeReplay: told('takeReplay', () => encoding),
    freezeReplay: told('freezeReplay', async () => ({ ref: REF, spanMs: 12_000 })),
    packReplay: told('packReplay', () => encoding),
    releaseAttachment: told('release', async () => undefined),
    readPerformance: told('readPerformance', async () => ''),
    pausePerformance: told('pausePerformance'),
    resumePerformance: told('resumePerformance'),
    beginBackground: told('beginBackground', async () => 7),
    endBackground: told('endBackground', async () => undefined),
    ...overrides,
  });
  mockCurrent = fake.native;
  Nabrila.start(KEY);
  await render(
    <NabrilaScope>
      <Text>app</Text>
    </NabrilaScope>
  );
  calls.length = 0;
  const settle = (work: () => void) =>
    act(async () => {
      work();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  return {
    fake,
    calls,
    finish: (taken: NativeReplayTake) => settle(() => finish(taken)),
    fail: (error: unknown) => settle(() => fail(error)),
    runtime: NabrilaRuntime.current as NabrilaRuntime,
  };
}

/** Asks for a report and lets everything that does not wait for the video happen. */
async function open(): Promise<{ result: unknown }> {
  const opened: { result: unknown } = { result: null };
  await act(async () => {
    void Nabrila.open().then((result) => (opened.result = result));
    await new Promise((resolve) => setTimeout(resolve, 100));
  });
  return opened;
}

const press = (label: string) => fireEvent.press(screen.getByLabelText(label));
const included = (seconds: number) => s.sendsReplay.replace('{n}', String(seconds));

describe('the report opens before its video is made', () => {
  it('shows the screens while the video is still being made, once the app was frozen', async () => {
    const { calls, finish } = await app();
    await open();
    expect(screen.getByLabelText(s.next)).toBeTruthy();
    // What the app did is read, and what comes next is no longer measured, before the encoder works.
    expect(calls).toEqual([
      'readPerformance',
      'pausePerformance',
      'freezeReplay',
      `packReplay ${REF}`,
    ]);
    await finish(video(12));
  });

  it('lets go of the video when the person cancels while it is being made', async () => {
    const { calls, fake, finish, runtime } = await app();
    await open();
    calls.length = 0;
    await press(s.cancel);
    expect(calls).toContain(`release ${REF}`);
    expect(calls).toContain('release png-1');
    expect(calls).toContain('resumePerformance');
    expect(runtime.paused).toBe(false);
    // The native side answers so when it was released meanwhile.
    await finish(EMPTY);
    expect(fake.seals).toHaveLength(0);
    expect(flowHost.getState().session).toBeNull();
  });

  it('waits for the video when Send comes first, saying that it is sending', async () => {
    const { calls, fake, finish } = await app();
    await open();
    await press(s.next);
    calls.length = 0;
    await press(s.send);
    expect(screen.getByText(s.sending)).toBeTruthy();
    expect(fake.seals).toHaveLength(0);
    // The person may leave now: iOS is asked for time until the report is on the phone.
    expect(calls).toEqual(['beginBackground']);
    await finish(video(12));
    await screen.findByText(s.linkReady);
    expect(fake.seals.map((seal) => [seal.pngRef, seal.replayRef])).toEqual([['png-1', REF]]);
    expect(JSON.parse(fake.seals[0]!.manifestJson).replay.frames).toHaveLength(2);
    expect(calls.filter((call) => call === 'beginBackground')).toHaveLength(
      calls.filter((call) => call === 'endBackground').length
    );
    expect(calls).not.toContain(`release ${REF}`);
    await press(s.close);
    expect(calls).toContain(`release ${REF}`);
  });

  it.each([
    ['fails', (it: Awaited<ReturnType<typeof app>>) => it.fail(new Error('no encoder'))],
    ['has nothing to give', (it: Awaited<ReturnType<typeof app>>) => it.finish(EMPTY)],
  ])('promises no video and sends the rest when it %s', async (_, end) => {
    const it_ = await app();
    await open();
    await press(s.next);
    expect(screen.getByText(included(12))).toBeTruthy();
    it_.calls.length = 0;
    await end(it_);
    expect(screen.queryByText(included(12))).toBeNull();
    // The form is still open: nothing may start the recording again until it closes.
    expect(it_.calls).toEqual([]);
    await press(s.send);
    await screen.findByText(s.linkReady);
    expect(it_.fake.seals.map((seal) => [seal.pngRef, seal.replayRef])).toEqual([['png-1', '']]);
    expect(JSON.parse(it_.fake.seals[0]!.manifestJson)).not.toHaveProperty('replay');
    await press(s.close);
    expect(it_.calls).toContain(`release ${REF}`);
  });

  it('says the seconds of the video once it is known to cover less', async () => {
    const { finish } = await app();
    await open();
    await press(s.next);
    expect(screen.getByText(included(12))).toBeTruthy();
    await finish(video(6));
    expect(screen.getByText(included(6))).toBeTruthy();
  });

  it('sends without the video, and makes no other, when the report is too large with it', async () => {
    const { calls, fake, finish } = await app();
    const seal = jest
      .spyOn(fake.native, 'sealToOutbox')
      .mockRejectedValueOnce({ code: 'too_large' });
    await open();
    await press(s.next);
    await press(s.send);
    await finish(video(12));
    await screen.findByText(s.linkReady);
    expect(seal.mock.calls.map(([request]) => request.replayRef)).toEqual([REF, '']);
    expect(calls.filter((call) => call.startsWith('packReplay'))).toHaveLength(1);
  });

  it('lets go of everything when the SDK is shut down meanwhile', async () => {
    const { calls, finish } = await app();
    const opened = await open();
    await act(async () => {
      shutdown();
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(opened.result).toEqual({ kind: 'cancelled' });
    expect(calls).toContain('stopReplay');
    expect(calls).toContain(`release ${REF}`);
    expect(calls).toContain('release png-1');
    expect(calls).not.toContain('startReplay');
    await finish(EMPTY);
  });

  it('lets go of what was frozen when the scope is gone before the screens', async () => {
    let uri!: (value: string) => void;
    const { calls, finish } = await app({
      attachmentUri: () => new Promise<string>((resolve) => (uri = resolve)),
    });
    const opened = await open();
    await act(async () => {
      shutdown();
      uri('file:///shot.png');
    });
    expect(opened.result).toEqual({ kind: 'cancelled' });
    expect(calls).toContain(`release ${REF}`);
    await finish(EMPTY);
  });

  it('keeps the video of a report whose session is cleared, and records again only after it', async () => {
    const { calls, fake, finish } = await app();
    await open();
    calls.length = 0;
    await act(async () => Nabrila.clearSession());
    expect(calls.filter((call) => call.endsWith('Replay'))).toEqual(['stopReplay']);
    await finish(video(12));
    await press(s.next);
    await press(s.send);
    await screen.findByText(s.linkReady);
    expect(fake.seals[0]?.replayRef).toBe(REF);
    expect(calls).not.toContain('startReplay');
    await press(s.close);
    expect(calls).toContain('startReplay');
  });

  it('keeps the video when the remote switch turns the recorder off meanwhile', async () => {
    const { calls, fake, finish, runtime } = await app({
      upload: jest.fn(async (request: { method: string }) => ({
        status: request.method === 'POST' ? 201 : 200,
        headers: [],
        body: JSON.stringify(
          request.method === 'POST'
            ? { id: 'rep_1', keyCustody: 'device', expiresAt: null }
            : { replay: { blockedDevices: ['test phone'] }, refreshAfterSeconds: 3600 }
        ),
      })),
    });
    // The answer came with the start of the SDK: asked for again, it comes with the form open.
    runtime.replayOn = true;
    await open();
    calls.length = 0;
    await act(async () => {
      runtime.start();
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(runtime.replayOn).toBe(false);
    expect(calls).toContain('stopReplay');
    await finish(video(12));
    await press(s.next);
    await press(s.send);
    await screen.findByText(s.linkReady);
    expect(fake.seals[0]?.replayRef).toBe(REF);
  });

  it('goes on when the app goes to the background meanwhile', async () => {
    const listeners: Array<(state: string) => void> = [];
    jest.spyOn(AppState, 'addEventListener').mockImplementation(((
      _: string,
      listener: (state: string) => void
    ) => {
      listeners.push(listener);
      return { remove: () => undefined };
    }) as typeof AppState.addEventListener);
    const { calls, fake, finish } = await app();
    await open();
    await press(s.next);
    await press(s.send);
    await act(async () => listeners.forEach((listener) => listener('background')));
    expect(calls).not.toContain(`release ${REF}`);
    await finish(video(12));
    await act(async () => listeners.forEach((listener) => listener('active')));
    await screen.findByText(s.linkReady);
    expect(fake.seals[0]?.replayRef).toBe(REF);
  });

  it('freezes once for two requests at once', async () => {
    const { calls, finish } = await app();
    await act(async () => {
      void Nabrila.open();
      void Nabrila.open();
      void Nabrila.send();
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    expect(calls.filter((call) => /(freeze|pack|take)Replay/.test(call))).toEqual([
      'freezeReplay',
      `packReplay ${REF}`,
    ]);
    await finish(video(12));
  });

  it('waits for the whole video on a native build that cannot freeze', async () => {
    const { calls, fake, finish } = await app({ freezeReplay: undefined, packReplay: undefined });
    await open();
    expect(screen.queryByLabelText(s.next)).toBeNull();
    await finish(video(12));
    await press(s.next);
    expect(screen.getByText(included(12))).toBeTruthy();
    await press(s.send);
    await screen.findByText(s.linkReady);
    expect(fake.seals[0]?.replayRef).toBe(REF);
    expect(calls).toContain('takeReplay');
  });

  it('takes it whole for a report with no screens', async () => {
    const { calls, fake, finish } = await app();
    let sent = Promise.resolve<unknown>(null);
    await act(async () => {
      sent = Nabrila.send();
    });
    await finish(video(12));
    expect(await sent).toMatchObject({ kind: 'sent' });
    expect(fake.seals[0]?.replayRef).toBe(REF);
    expect(calls).toContain('takeReplay');
    expect(calls).not.toContain('freezeReplay');
    expect(calls).toContain(`release ${REF}`);
  });
});

/** The native calls that say what is held, in the order they were made. */
const held = (calls: string[]) =>
  calls.filter((call) => /^(release|freezeReplay|packReplay|startReplay|stopReplay)/.test(call));
const reportScreens = () => JSON.stringify(screen.toJSON()).split('"nativeID":"nabrila-report"');
const canvasLayout = { nativeEvent: { layout: { x: 0, y: 0, width: 200, height: 400 } } };
const touch = (x: number, y: number) => ({
  nativeEvent: { touches: [{ locationX: x, locationY: y }] },
});
const draw = async () => {
  const canvas = screen.getByTestId('nabrila-canvas');
  await fireEvent(canvas, 'layout', canvasLayout);
  await fireEvent(canvas, 'touchStart', touch(20, 20));
  await fireEvent(canvas, 'touchMove', touch(80, 80));
  await fireEvent(canvas, 'touchEnd', { nativeEvent: { touches: [] } });
};
const burn = async () => {
  await fireEvent(await screen.findByTestId('nabrila-burn'), 'layout', canvasLayout);
  await fireEvent(screen.getByTestId('nabrila-burn-image'), 'load');
};
/** A replay with another ref each time. */
const refs = () => {
  let count = 0;
  return jest.fn(async () => ({ ref: `replay-${++count}.take`, spanMs: 12_000 }));
};

describe('what a report holds, and when it lets go', () => {
  it('marks every screen of the report, for the recorder to wait until they are gone', async () => {
    const { finish } = await app();
    expect(reportScreens()).toHaveLength(1);
    await open();
    expect(reportScreens()).toHaveLength(2);
    await finish(video(12));
    await draw();
    await press(s.next);
    expect(reportScreens()).toHaveLength(2);
    await press(s.send);
    // Only the drawings, to take them: this too is the report.
    await screen.findByTestId('nabrila-burn');
    expect(reportScreens()).toHaveLength(2);
    await burn();
    await screen.findByText(s.linkReady);
    expect(reportScreens()).toHaveLength(2);
    await press(s.close);
    expect(reportScreens()).toHaveLength(1);
  });

  it('lets go when the SDK is shut down before the screens are there', async () => {
    const { calls, finish } = await app();
    const present = flowHost.present;
    jest.spyOn(flowHost, 'present').mockImplementation((session) => {
      present(session);
      shutdown();
    });
    const opened = await open();
    expect(screen.queryByLabelText(s.next)).toBeNull();
    expect(opened.result).toEqual({ kind: 'cancelled' });
    expect(calls.filter((call) => call === `release ${REF}`)).toHaveLength(1);
    expect(calls.filter((call) => call === 'release png-1')).toHaveLength(1);
    expect(flowHost.getState().session).toBeNull();
    await finish(EMPTY);
  });

  it('keeps what a send is using when the SDK is shut down, and lets go once it ends', async () => {
    const { calls, finish } = await app();
    await open();
    await press(s.next);
    await press(s.send);
    calls.length = 0;
    await act(async () => {
      shutdown();
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(calls.filter((call) => call.startsWith('release'))).toEqual([]);
    await finish(video(12));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(calls.filter((call) => call === `release ${REF}`)).toHaveLength(1);
    expect(calls.filter((call) => call === 'release png-1')).toHaveLength(1);
  });

  it('lets go of one report before it freezes the next, and an old close does not end it', async () => {
    const { calls } = await app({
      freezeReplay: refs(),
      packReplay: jest.fn(async (ref: string) => ({ ...video(12), ref })),
    });
    await open();
    const first = flowHost.getState().session!;
    calls.length = 0;
    await press(s.cancel);
    await open();
    expect(held(calls)).toEqual(['release png-1', 'release replay-1.take']);
    const second = flowHost.getState().session!;
    expect(second.replay?.ref).toBe('replay-2.take');
    await act(async () => first.finish({ kind: 'cancelled' }));
    expect(flowHost.getState().session).toBe(second);
    expect(second.runtime.paused).toBe(true);
    await press(s.cancel);
    expect(held(calls)).toEqual([
      'release png-1',
      'release replay-1.take',
      'release png-2',
      'release replay-2.take',
    ]);
  });

  it('keeps the video from a failure to the next try, with the drawings taken again', async () => {
    let captures = 0;
    const { calls, fake, finish } = await app({
      captureScreen: jest.fn(async () => {
        if (++captures === 2) throw new Error('no capture');
        return { ref: `png-${captures}`, bytes: 100, width: 400, height: 800 };
      }),
    });
    await open();
    await finish(video(12));
    await draw();
    await press(s.next);
    calls.length = 0;
    await press(s.send);
    await burn();
    await screen.findByText(s.errDrawing);
    await press(s.editAgain);
    expect(held(calls)).toEqual([]);
    await press(s.send);
    await burn();
    await screen.findByText(s.linkReady);
    expect(fake.seals.map((seal) => [seal.pngRef, seal.replayRef])).toEqual([['png-3', REF]]);
    expect(held(calls)).toEqual([]);
    await press(s.close);
    expect(held(calls)).toEqual(['release png-1', 'release png-3', `release ${REF}`]);
  });

  it('does not start to record over a report opened before the SDK had started', async () => {
    let begin = () => {};
    setStartDeferral((work) => void (begin = work));
    const { calls, finish } = await app();
    await open();
    await act(async () => begin());
    expect(calls).not.toContain('startReplay');
    await press(s.cancel);
    expect(calls.filter((call) => call === 'startReplay')).toHaveLength(1);
    await finish(EMPTY);
  });
});
