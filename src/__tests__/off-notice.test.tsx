import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import { fakeNative } from '../__mocks__/fixtures';
import { stop } from '../lifecycle';
import { Nabrila } from '../Nabrila';
import { NabrilaMask } from '../NabrilaMask';
import type { Spec } from '../NativeNabrila';

let mockCurrent: Spec = fakeNative().native;
jest.mock('../NativeNabrila', () => ({
  __esModule: true,
  get default() {
    return mockCurrent;
  },
}));

let warn: jest.SpiedFunction<typeof console.warn>;
beforeEach(() => {
  warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  mockCurrent = fakeNative().native;
});
afterEach(() => {
  stop();
  jest.restoreAllMocks();
});

const NOTICE =
  'Nabrila is off (enabled: false). See https://nabrila.com/en/docs/react-native-sdk#test-builds-only';

describe('a build with the SDK off', () => {
  it('says so once in development, and never again', () => {
    Nabrila.start({ appKey: 'nbr_test', enabled: false });
    Nabrila.start({ appKey: 'nbr_test', enabled: false });
    expect(warn.mock.calls.filter(([message]) => message === NOTICE)).toHaveLength(1);
  });

  it('stays quiet when the SDK is on', () => {
    Nabrila.start({ appKey: 'nbr_test', enabled: true, endpoint: 'https://nabrila.test' });
    expect(warn.mock.calls.filter(([message]) => message === NOTICE)).toHaveLength(0);
  });
});

describe('NabrilaMask', () => {
  it('is found by its nativeID and says nothing to a screen reader', async () => {
    await render(<NabrilaMask />);
    const view = screen.toJSON() as { props: Record<string, unknown> };
    expect(view.props.nativeID).toBe('nabrila-mask');
    expect(view.props.accessibilityLabel).toBeUndefined();
  });
});
