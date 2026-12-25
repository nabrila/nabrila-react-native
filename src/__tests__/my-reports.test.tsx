import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Platform, Share, Text } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { fakeNative } from '../__mocks__/fixtures';
import { flowStrings } from '../flow-strings';
import { shareLink, whenSent } from '../flow/MyReports';
import { stop } from '../lifecycle';
import { Nabrila } from '../Nabrila';
import { NabrilaScope } from '../NabrilaScope';
import type { Spec } from '../NativeNabrila';

// The link of a report is the only way in: nobody loses it by closing the last screen, and the
// phone that sent it can find it again.

let mockCurrent: Spec = fakeNative().native;
jest.mock('../NativeNabrila', () => ({
  __esModule: true,
  get default() {
    return mockCurrent;
  },
}));

const s = flowStrings('en');

beforeEach(() => {
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  stop();
  jest.restoreAllMocks();
});

async function start(overrides: Partial<Record<keyof Spec, unknown>> = {}) {
  const fake = fakeNative(overrides);
  mockCurrent = fake.native;
  Nabrila.start({ appKey: 'nbr_test', enabled: true, endpoint: 'https://nabrila.test' });
  await render(
    <NabrilaScope>
      <Text>app</Text>
    </NabrilaScope>
  );
  return fake;
}

async function toDescribe() {
  await act(async () => void Nabrila.open());
  await fireEvent.press(await screen.findByLabelText(s.next));
}

async function send() {
  await toDescribe();
  await fireEvent.press(screen.getByLabelText(s.send));
  await screen.findByText(s.linkReady);
}

const press = (label: string) => fireEvent.press(screen.getAllByLabelText(label).at(-1)!);

describe('my reports', () => {
  it('cannot confirm that an Android chooser handed the link to another app', async () => {
    const original = Platform.OS;
    try {
      Platform.OS = 'android';
      jest
        .spyOn(Share, 'share')
        .mockResolvedValueOnce({ action: Share.sharedAction, activityType: undefined });
      expect(await shareLink('test')).toBe(false);
    } finally {
      Platform.OS = original;
    }
  });
  it('explains why a held link cannot be opened yet', async () => {
    await start({
      upload: async () => ({
        status: 201,
        headers: [],
        body: JSON.stringify({ id: 'rep_held', held: true }),
      }),
    });
    await toDescribe();
    await fireEvent.press(screen.getByLabelText(s.send));
    expect(await screen.findByText(s.linkHeld)).toBeTruthy();
    expect(screen.queryByText(s.linkReady)).toBeNull();
  });

  it('asks about a link nobody took, and finds it again later', async () => {
    const copySensitive = jest.fn(async () => false);
    await start({ copySensitive });
    await send();
    await press(s.close);
    expect(await screen.findByText(s.closeTitle)).toBeTruthy();
    expect(screen.getByText(s.closeBody)).toBeTruthy();
    await press(s.back);
    expect(screen.getByText(s.linkReady)).toBeTruthy();
    await press(s.close);
    await screen.findByText(s.closeTitle);
    await press(s.close);
    expect(screen.queryByText(s.linkReady)).toBeNull();

    await toDescribe();
    await fireEvent.press(await screen.findByLabelText(`${s.myReports} (1)`));
    expect(screen.queryByText(/#k=/)).toBeNull();
    copySensitive.mockClear();
    copySensitive.mockImplementation(async () => true);
    await press(s.copy);
    expect(await screen.findByLabelText(s.copied)).toBeTruthy();
    expect(copySensitive).toHaveBeenCalledWith(
      expect.stringMatching(/^https:\/\/nabrila\.test\/r\/rep_1#k=/)
    );
  });

  it('says so when the phone could not keep it', async () => {
    await start({
      copySensitive: async () => false,
      writeStorage: async () => Promise.reject(new Error('disk full')),
    });
    await send();
    await press(s.close);
    expect(await screen.findByText(s.closeBodyLost)).toBeTruthy();
  });

  it('a shared link closes with no question; a share left halfway does not count', async () => {
    const share = jest.spyOn(Share, 'share');
    share.mockResolvedValueOnce({ action: Share.dismissedAction, activityType: undefined });
    share.mockResolvedValueOnce({ action: Share.sharedAction, activityType: undefined });
    await start({ copySensitive: async () => false });
    await send();
    await press(s.share);
    await press(s.close);
    await screen.findByText(s.closeTitle);
    await press(s.back);
    await press(s.share);
    await press(s.close);
    expect(screen.queryByText(s.closeTitle)).toBeNull();
    expect(screen.queryByText(s.linkReady)).toBeNull();
  });

  it('is not there before the first report, and tells the date the same everywhere', async () => {
    await start();
    await toDescribe();
    expect(screen.queryByLabelText(new RegExp(s.myReports))).toBeNull();
    expect(whenSent(new Date(2026, 0, 5, 9, 3).getTime())).toBe('2026-01-05 09:03');
  });
});
