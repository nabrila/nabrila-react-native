import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Share, Text } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { fakeNative } from '../__mocks__/fixtures';
import { parseManifest } from '../engine/report-schema';
import { flowHost } from '../flow/host';
import { flowStrings } from '../flow-strings';
import { stop } from '../lifecycle';
import { Nabrila } from '../Nabrila';
import { NabrilaScope } from '../NabrilaScope';
import { NabrilaRuntime } from '../runtime';
import type { Spec } from '../NativeNabrila';
import type { OpenResult } from '../types';

let mockCurrent: Spec = fakeNative().native;
jest.mock('../NativeNabrila', () => ({
  __esModule: true,
  get default() {
    return mockCurrent;
  },
}));

const s = flowStrings('en');
const KEY = { appKey: 'nbr_test', enabled: true, endpoint: 'https://nabrila.test' };
const canvasLayout = { nativeEvent: { layout: { x: 0, y: 0, width: 200, height: 400 } } };
const touch = (x: number, y: number) => ({
  nativeEvent: { touches: [{ locationX: x, locationY: y }] },
});

beforeEach(() => {
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  stop();
  jest.restoreAllMocks();
});

async function setup(
  overrides: Partial<Record<keyof Spec, unknown>> = {},
  before?: (runtime: NabrilaRuntime) => void
) {
  const fake = fakeNative(overrides);
  mockCurrent = fake.native;
  Nabrila.start(KEY);
  await render(
    <NabrilaScope>
      <Text>app</Text>
    </NabrilaScope>
  );
  if (before) before(NabrilaRuntime.current as NabrilaRuntime);
  const opened: { result: OpenResult | null } = { result: null };
  let promise = Promise.resolve<unknown>(null);
  await act(async () => {
    promise = Nabrila.open().then((r) => (opened.result = r));
  });
  await screen.findByLabelText(s.next);
  return { fake, opened, promise };
}

const posts = (fake: ReturnType<typeof fakeNative>) =>
  fake.uploads.filter((u) => u.method === 'POST');

const manifestOf = (fake: ReturnType<typeof fakeNative>) =>
  parseManifest(JSON.parse(fake.seals[0]?.manifestJson ?? '{}'));

describe('the report flow', () => {
  it('opens over the app with the screenshot taken first, and cancelling sends nothing', async () => {
    const { fake, opened, promise } = await setup();
    expect(screen.queryByLabelText(s.floatingButton)).toBeNull();
    expect(fake.native.captureScreen).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText(s.pen)).toBeTruthy();
    expect(screen.getByLabelText(s.point)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText(s.cancel));
    await promise;
    expect(opened.result).toEqual({ kind: 'cancelled' });
    expect(posts(fake)).toHaveLength(0);
    expect(fake.seals).toHaveLength(0);
    expect(fake.native.releaseAttachment).toHaveBeenCalledWith('png-1');
    expect(screen.getByLabelText(s.floatingButton)).toBeTruthy();
  });

  it('asks before throwing away what the person made', async () => {
    const { fake, opened, promise } = await setup();
    await fireEvent.press(screen.getByLabelText(s.next));
    await fireEvent.press(screen.getByLabelText(s.kindVisual));
    await fireEvent.press(screen.getByLabelText(s.back));
    await fireEvent.press(screen.getByLabelText(s.cancel));
    expect(screen.getByText(s.discardTitle)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText(s.keepEditing));
    expect(opened.result).toBeNull();
    await fireEvent.press(screen.getByLabelText(s.cancel));
    await fireEvent.press(screen.getByLabelText(s.discard));
    await promise;
    expect(opened.result).toEqual({ kind: 'cancelled' });
    expect(fake.seals).toHaveLength(0);
  });

  it('sends the note and the kind the person chose, and shows the link', async () => {
    const { fake, opened, promise } = await setup();
    await fireEvent.press(screen.getByLabelText(s.next));
    expect(screen.getByText(s.included)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText(s.kindBug));
    await fireEvent.changeText(screen.getByLabelText(s.notePlaceholder), 'The button does nothing');
    await fireEvent.press(screen.getByLabelText(s.send));
    await screen.findByText(s.linkReady);
    const parsed = manifestOf(fake);
    expect(parsed).toMatchObject({ note: 'The button does nothing', kind: 'bug', element: null });
    // No drawings: the screenshot goes as captured.
    expect(fake.native.captureScreen).toHaveBeenCalledTimes(1);
    expect(fake.seals[0]).toMatchObject({ pngRef: 'png-1' });
    // The full link is copied as the screen opens, and never shown (CL-26).
    expect(fake.native.copySensitive).toHaveBeenCalledWith(expect.stringContaining('#k='));
    expect(await screen.findByText(s.linkCopiedAuto)).toBeTruthy();
    expect(screen.queryByText(/#k=/)).toBeNull();
    await fireEvent.press(screen.getByLabelText(s.close));
    await promise;
    expect(opened.result).toMatchObject({ kind: 'sent', result: { id: 'rep_1' } });
  });

  it('points at an element and names it from the taps recorded near it', async () => {
    // The tap was made in the app, before the flow opened.
    const { fake, promise } = await setup({}, (runtime) =>
      runtime.recordTap({ xNorm: 0.5, yNorm: 0.5, targetHint: 'Pay now' })
    );
    const canvas = screen.getByTestId('nabrila-canvas');
    await fireEvent(canvas, 'layout', canvasLayout);
    await fireEvent.press(screen.getByLabelText(s.point));
    await fireEvent(canvas, 'touchStart', touch(100, 200));
    await fireEvent(canvas, 'touchEnd', { nativeEvent: { touches: [] } });
    expect(screen.getByLabelText(s.clearPoint)).toBeTruthy();
    expect(screen.getByText(/Pay now/)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText(s.next));
    await fireEvent.press(screen.getByLabelText(s.send));
    await screen.findByText(s.linkReady);
    expect(manifestOf(fake)?.element).toMatchObject({ xNorm: 0.5, yNorm: 0.5, label: 'Pay now' });
    await fireEvent.press(screen.getByLabelText(s.close));
    await promise;
  });

  it('burns the drawings into a new capture and sends that one', async () => {
    const { fake, promise } = await setup();
    const canvas = screen.getByTestId('nabrila-canvas');
    await fireEvent(canvas, 'layout', canvasLayout);
    await fireEvent(canvas, 'touchStart', touch(20, 20));
    await fireEvent(canvas, 'touchMove', touch(60, 80));
    await fireEvent(canvas, 'touchMove', touch(120, 90));
    await fireEvent(canvas, 'touchEnd', { nativeEvent: { touches: [] } });
    await fireEvent.press(screen.getByLabelText(s.undo));
    await fireEvent(canvas, 'touchStart', touch(20, 20));
    await fireEvent(canvas, 'touchMove', touch(60, 80));
    await fireEvent(canvas, 'touchEnd', { nativeEvent: { touches: [] } });
    await fireEvent.press(screen.getByLabelText(s.next));
    await fireEvent.press(screen.getByLabelText(s.send));
    const burn = await screen.findByTestId('nabrila-burn');
    await fireEvent(burn, 'layout', canvasLayout);
    await fireEvent(screen.getByTestId('nabrila-burn-image'), 'load');
    await screen.findByText(s.linkReady);
    expect(fake.native.captureScreen).toHaveBeenCalledTimes(2);
    expect(fake.seals[0]).toMatchObject({ pngRef: 'png-2' });
    await fireEvent.press(screen.getByLabelText(s.close));
    await promise;
    expect(fake.native.releaseAttachment).toHaveBeenCalledWith('png-1');
    expect(fake.native.releaseAttachment).toHaveBeenCalledWith('png-2');
  });

  it('does not send a report whose drawings could not be burned in', async () => {
    let calls = 0;
    const { fake, opened, promise } = await setup({
      captureScreen: async () => {
        if (++calls > 1) throw new Error('no capture');
        return { ref: 'png-1', bytes: 100, width: 400, height: 800 };
      },
    });
    const canvas = screen.getByTestId('nabrila-canvas');
    await fireEvent(canvas, 'layout', canvasLayout);
    await fireEvent(canvas, 'touchStart', touch(20, 20));
    await fireEvent(canvas, 'touchMove', touch(80, 80));
    await fireEvent(canvas, 'touchEnd', { nativeEvent: { touches: [] } });
    await fireEvent.press(screen.getByLabelText(s.next));
    await fireEvent.press(screen.getByLabelText(s.send));
    await fireEvent(await screen.findByTestId('nabrila-burn'), 'layout', canvasLayout);
    await fireEvent(screen.getByTestId('nabrila-burn-image'), 'load');
    await screen.findByText(s.errDrawing);
    expect(fake.seals).toHaveLength(0);
    expect(posts(fake)).toHaveLength(0);
    expect(screen.getByLabelText(s.editAgain)).toBeTruthy();
    await fireEvent.press(screen.getByLabelText(s.close));
    await promise;
    expect(opened.result).toEqual({ kind: 'cancelled' });
  });

  it('answers a refusal on screen, without a retry that cannot help', async () => {
    const { opened, promise } = await setup({
      upload: async () => ({
        status: 403,
        headers: [],
        body: JSON.stringify({ error: 'invalid_key' }),
      }),
    });
    await fireEvent.press(screen.getByLabelText(s.next));
    await fireEvent.press(screen.getByLabelText(s.send));
    await screen.findByText(s.errInvalidKey);
    expect(screen.queryByLabelText(s.retry)).toBeNull();
    await fireEvent.press(screen.getByLabelText(s.close));
    await promise;
    expect(opened.result).toMatchObject({ kind: 'failed', failure: 'invalidKey' });
  });

  it('seals a new report with the new edits after the server finds it too large', async () => {
    let tooLarge = true;
    const { fake, opened, promise } = await setup({
      upload: async () => {
        return tooLarge
          ? { status: 413, headers: [], body: JSON.stringify({ error: 'too_large' }) }
          : {
              status: 201,
              headers: [],
              body: JSON.stringify({ id: 'r2', url: 'https://nabrila.test/r/r2' }),
            };
      },
    });
    await fireEvent.press(screen.getByLabelText(s.next));
    await fireEvent.press(screen.getByLabelText(s.send));
    await fireEvent.press(await screen.findByLabelText(s.editAgain));
    tooLarge = false;
    await fireEvent.changeText(screen.getByLabelText(s.notePlaceholder), 'smaller now');
    await fireEvent.press(screen.getByLabelText(s.send));
    await fireEvent.press(await screen.findByLabelText(s.close));
    await promise;
    expect(fake.seals).toHaveLength(2);
    expect(parseManifest(JSON.parse(fake.seals[1]?.manifestJson ?? '{}'))?.note).toBe(
      'smaller now'
    );
    expect(opened.result).toMatchObject({ kind: 'sent' });
  });

  it('ends as cancelled when the app takes the scope away, and opens again later', async () => {
    const fake = fakeNative();
    mockCurrent = fake.native;
    Nabrila.start(KEY);
    const tree = await render(
      <NabrilaScope>
        <Text>app</Text>
      </NabrilaScope>
    );
    let first: Promise<OpenResult> = Promise.resolve({ kind: 'cancelled' });
    await act(async () => {
      first = Nabrila.open();
    });
    await screen.findByLabelText(s.next);
    await act(async () => {
      tree.unmount();
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(await first).toEqual({ kind: 'cancelled' });
    const runtime = NabrilaRuntime.current as NabrilaRuntime;
    expect(runtime.paused).toBe(false);
    expect(runtime.inFlight).toBeNull();
    expect(fake.native.releaseAttachment).toHaveBeenCalledWith('png-1');
  });

  it('says a report held by the plan stays saved on the phone', async () => {
    const { fake, opened, promise } = await setup({
      upload: async () => ({
        status: 429,
        headers: [],
        body: JSON.stringify({ error: 'quota' }),
      }),
    });
    await fireEvent.press(screen.getByLabelText(s.next));
    await fireEvent.press(screen.getByLabelText(s.send));
    await screen.findByText(s.errQuotaSaved);
    expect([...fake.outbox.keys()].some((f) => f.endsWith('.nbr'))).toBe(true);
    await fireEvent.press(screen.getByLabelText(s.close));
    await promise;
    expect(opened.result).toMatchObject({ kind: 'failed', failure: 'quota', saved: true });
  });

  it('shows the link of a saved report that went out later, until it is closed', async () => {
    mockCurrent = fakeNative().native;
    Nabrila.start(KEY);
    await render(
      <NabrilaScope>
        <Text>app</Text>
      </NabrilaScope>
    );
    expect(screen.queryByText(s.deliveredLater)).toBeNull();
    const runtime = NabrilaRuntime.current as NabrilaRuntime;
    const result = {
      id: 'rep_9',
      link: 'https://nabrila.test/r/rep_9#k=abcd',
      expiresAt: null,
      keyCustodyFailed: false,
      keyStoredOnServer: false,
      keyToken: null,
    };
    await act(async () => runtime.setUndelivered([result]));
    expect(screen.getByText(s.deliveredLater)).toBeTruthy();
    await act(async () => flowHost.setCapturing(true));
    expect(screen.queryByText(s.deliveredLater)).toBeNull();
    await act(async () => flowHost.setCapturing(false));
    const seen = jest.spyOn(runtime.delivery, 'seen');
    jest
      .spyOn(mockCurrent, 'copySensitive')
      .mockResolvedValueOnce(false)
      .mockRejectedValueOnce(new Error('blocked'));
    await fireEvent.press(screen.getByLabelText(s.copy));
    await fireEvent.press(screen.getByLabelText(s.copy));
    jest
      .spyOn(Share, 'share')
      .mockResolvedValueOnce({ action: Share.dismissedAction, activityType: undefined });
    await fireEvent.press(screen.getByLabelText(s.share));
    expect(seen).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByLabelText(s.copy));
    expect(seen).toHaveBeenCalledWith(result, { dismiss: false });
    await fireEvent.press(screen.getByLabelText(s.close));
    // The close is the person's: the banner leaves once the delivery forgets the link.
    await act(async () => runtime.setUndelivered([]));
    expect(screen.queryByText(s.deliveredLater)).toBeNull();
  });

  it('sends with no screen at all through Nabrila.send, and when there is no scope', async () => {
    const fake = fakeNative();
    mockCurrent = fake.native;
    Nabrila.start(KEY);
    expect(await Nabrila.send({ note: 'quick', kind: 'data' })).toMatchObject({ kind: 'sent' });
    expect(manifestOf(fake)).toMatchObject({ note: 'quick', kind: 'data' });
    expect(await Nabrila.open()).toMatchObject({ kind: 'sent' });
    expect(fake.uploads.filter((u) => u.method === 'POST')).toHaveLength(2);
  });
});
