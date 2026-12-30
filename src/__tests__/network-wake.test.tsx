import { afterEach, expect, it, jest } from '@jest/globals';
import { AppState } from 'react-native';
import { fakeNative } from '../__mocks__/fixtures';
import { ReportDelivery } from '../core/delivery';
import { setStartDeferral, stop } from '../lifecycle';
import { Nabrila } from '../Nabrila';
import type { Spec } from '../NativeNabrila';

const mockCurrent: Spec = fakeNative().native;
jest.mock('../NativeNabrila', () => ({
  __esModule: true,
  get default() {
    return mockCurrent;
  },
}));

afterEach(() => {
  stop();
  setStartDeferral(null);
  jest.restoreAllMocks();
});

it('the start of the app and every return to it wake the reports the network delayed', async () => {
  let change: ((state: string) => void) | undefined;
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_t: string, h: never) => {
    change = h;
    return { remove: () => undefined };
  }) as never);
  const wake = jest.spyOn(ReportDelivery.prototype, 'wake').mockResolvedValue(undefined);
  setStartDeferral((work) => work());
  Nabrila.start({ appKey: 'nbr_test', enabled: true, endpoint: 'https://nabrila.test' });
  await new Promise((resolve) => setImmediate(resolve));
  expect(wake).toHaveBeenCalledTimes(1);
  for (const state of ['inactive', 'background', 'inactive']) change?.(state);
  expect(wake).toHaveBeenCalledTimes(1);
  change?.('active');
  expect(wake).toHaveBeenCalledTimes(2);
});
