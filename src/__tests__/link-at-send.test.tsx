import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { BackHandler, Text } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { fakeNative } from '../__mocks__/fixtures';
import { flowStrings } from '../flow-strings';
import { stop } from '../lifecycle';
import { Nabrila } from '../Nabrila';
import { NabrilaScope } from '../NabrilaScope';
import { NabrilaRuntime } from '../runtime';
import type { NativeUploadProgress, Spec } from '../NativeNabrila';
import type { OpenResult } from '../types';

let mockCurrent: Spec = fakeNative().native;
jest.mock('../NativeNabrila', () => ({
  __esModule: true,
  get default() {
    return mockCurrent;
  },
}));

// The report screens while the report is still being sent (D57).

const s = flowStrings('en');
const ID = 'QK_y6dLYki5Hr9RkjmlnSQ';
const KEY = { appKey: 'nbr_test', enabled: true, endpoint: 'https://nabrila.test' };
const SLOW = { timeout: 5000 };

type Answer = { status: number; body: object };
const made = (id = ID, more: object = {}): Answer => ({
  status: 201,
  body: { id, keyCustody: 'none', ...more },
});

let pressBack: () => void = () => undefined;
beforeEach(() => {
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_, handler) => {
    pressBack = handler as () => void;
    return { remove: () => undefined };
  });
});
afterEach(() => {
  stop();
  jest.restoreAllMocks();
});

/** Sends, with an upload that moves and ends when the test says. */
async function send(overrides: Partial<Record<keyof Spec, unknown>> = {}) {
  const listeners = new Set<(progress: NativeUploadProgress) => void>();
  const ends: Array<(answer: Answer | null) => void> = [];
  const fake = fakeNative({
    sealToOutbox: async ({ name }: { name: string }) => {
      fake.outbox.set(`${name}.nbr`, 'envelope');
      return {
        key: 'AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA',
        envelopeBytes: 1000,
        reportId: ID,
      };
    },
    onUploadProgress: (listener: (progress: NativeUploadProgress) => void) => {
      listeners.add(listener);
      return { remove: () => void listeners.delete(listener) };
    },
    upload: ({ method, bodyFile }: { method: string; bodyFile: string }) => {
      if (method === 'GET') return Promise.reject(new Error('offline'));
      for (const listener of listeners) {
        listener({ file: 'another.nbr', last: true });
        listener({ file: bodyFile, last: true });
      }
      return new Promise((resolve, reject) => {
        ends.push((answer) =>
          answer
            ? resolve({ status: answer.status, headers: [], body: JSON.stringify(answer.body) })
            : reject(new Error('cut'))
        );
      });
    },
    ...overrides,
  });
  fake.storage.set(
    'loop/config.json',
    JSON.stringify({
      appKey: KEY.appKey,
      linkAtSend: true,
      refreshAfterSeconds: 86_400,
      fetchedAt: new Date().toISOString(),
    })
  );
  mockCurrent = fake.native;
  Nabrila.start(KEY);
  await render(
    <NabrilaScope>
      <Text>app</Text>
    </NabrilaScope>
  );
  const opened: { result: OpenResult | null } = { result: null };
  await act(async () => {
    void Nabrila.open().then((r) => (opened.result = r));
  });
  await fireEvent.press(await screen.findByLabelText(s.next));
  await fireEvent.press(screen.getByLabelText(s.send));
  await waitFor(() => expect(ends).toHaveLength(1), SLOW);
  const end = (answer: Answer | null) => act(async () => ends[ends.length - 1]?.(answer));
  const copies = () => (fake.native.copySensitive as jest.Mock).mock.calls.map(([link]) => link);
  return { fake, opened, end, ends, copies };
}

describe('the link while the report is being sent', () => {
  it('is on screen and copied before the answer, and the same screen says it arrived', async () => {
    const { opened, end, copies } = await send();
    expect(screen.getByText(s.sending)).toBeTruthy();
    expect(copies()).toEqual([]);
    await screen.findByText(s.linkSending, {}, SLOW);
    expect(copies()).toEqual([expect.stringMatching(new RegExp(`/r/${ID}#k=.+&at=\\d{10}$`))]);
    await end(made());
    await screen.findByText(s.linkReady);
    expect(screen.queryByText(s.linkSending)).toBeNull();
    expect(copies()).toHaveLength(1);
    await fireEvent.press(screen.getByLabelText(s.close));
    await waitFor(() => expect(opened.result).toMatchObject({ kind: 'sent', result: { id: ID } }));
    expect(screen.queryByText(s.closeTitle)).toBeNull();
  });

  it('back closes it; open() says how it ended, and another report may open', async () => {
    const { fake, opened, end, ends } = await send();
    await screen.findByText(s.linkSending, {}, SLOW);
    await act(async () => pressBack());
    expect(screen.queryByText(s.linkSending)).toBeNull();
    expect(opened.result).toBeNull();
    const runtime = NabrilaRuntime.current as NabrilaRuntime;
    expect([runtime.paused, runtime.inFlight]).toEqual([false, null]);
    await act(async () => void (await runtime.delivery.wake()));
    expect(ends).toHaveLength(1);
    await end(made());
    await waitFor(() => expect(opened.result).toMatchObject({ kind: 'sent', result: { id: ID } }));
    expect(ends).toHaveLength(1);
    expect(runtime.undelivered).toEqual([]);
    expect([...fake.outbox.keys()]).toEqual([]);
  });

  it.each<[string, Answer, string[]]>([
    [
      'the month is used up',
      { status: 429, body: { error: 'quota' } },
      [s.errQuotaSaved, s.linkOpensLater],
    ],
    [
      'the server refuses it for good',
      { status: 403, body: { error: 'suspended' } },
      [s.errSuspended, s.linkWontOpen],
    ],
    ['the team must approve it', made(ID, { held: true }), [s.linkHeld]],
    ['it got another id', made('another'), [s.linkReady, s.linkChanged]],
  ])('after the link: %s', async (_, answer, says) => {
    const { end, copies } = await send();
    await screen.findByText(s.linkSending, {}, SLOW);
    await end(answer);
    for (const line of says) expect(await screen.findByText(line)).toBeTruthy();
    expect(screen.queryByText(s.savedForLater)).toBeNull();
    const links = copies().map((link) => String(link).replace(/#.*/, '').split('/r/')[1]);
    expect(links).toEqual(says.includes(s.linkChanged) ? [ID, 'another'] : [ID]);
  });

  it('the network is lost after the link: it is saved and the link opens later', async () => {
    const { end, ends } = await send();
    await screen.findByText(s.linkSending, {}, SLOW);
    for (let i = 1; i <= 3; i++) {
      await waitFor(() => expect(ends).toHaveLength(i), SLOW);
      await end(null);
    }
    expect(await screen.findByText(s.linkOpensLater, {}, SLOW)).toBeTruthy();
    expect(screen.getByText(s.errNetwork)).toBeTruthy();
    expect(screen.queryByText(s.savedForLater)).toBeNull();
  });

  it('an older native build waits for the answer, as always', async () => {
    const { end, copies } = await send({ onUploadProgress: undefined });
    await act(async () => void (await new Promise((r) => setTimeout(r, 1300))));
    expect(screen.getByText(s.sending)).toBeTruthy();
    expect(copies()).toEqual([]);
    await end(made());
    await screen.findByText(s.linkReady);
    expect(copies()).toEqual([expect.stringMatching(/#k=[^&]+$/)]);
  });
});
