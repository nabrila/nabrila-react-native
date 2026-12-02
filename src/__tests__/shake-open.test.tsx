import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Text } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { fakeNative } from '../__mocks__/fixtures';
import { flowStrings } from '../flow-strings';
import { stop } from '../lifecycle';
import { Nabrila } from '../Nabrila';
import { NabrilaScope } from '../NabrilaScope';
import type { Spec } from '../NativeNabrila';

let mockCurrent: Spec = fakeNative().native;
jest.mock('../NativeNabrila', () => ({
  __esModule: true,
  get default() {
    return mockCurrent;
  },
}));

const mockUnsubscribe = jest.fn();
let mockOnShake: (() => void) | null = null;
const mockSubscribe = jest.fn((onShake: () => void) => {
  mockOnShake = onShake;
  return mockUnsubscribe;
});
jest.mock('../shake', () => ({
  subscribeShake: (onShake: () => void) => mockSubscribe(onShake),
}));

const s = flowStrings('en');
const KEY = { appKey: 'nbr_test', enabled: true, endpoint: 'https://nabrila.test' };

beforeEach(() => {
  mockCurrent = fakeNative().native;
  mockSubscribe.mockClear();
  mockUnsubscribe.mockClear();
  mockOnShake = null;
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  stop();
  jest.restoreAllMocks();
});

describe('shaking the phone', () => {
  it('opens the report flow, once, and stops listening when the SDK stops', async () => {
    const fake = fakeNative();
    mockCurrent = fake.native;
    Nabrila.start(KEY);
    expect(mockSubscribe).toHaveBeenCalledTimes(1);
    await render(
      <NabrilaScope>
        <Text>app</Text>
      </NabrilaScope>
    );
    await act(async () => mockOnShake?.());
    await screen.findByLabelText(s.next);
    // A second shake while the flow is open does nothing.
    await act(async () => mockOnShake?.());
    expect(fake.native.captureScreen).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByLabelText(s.cancel));
    expect(fake.seals).toHaveLength(0);
    await act(async () => stop());
    expect(mockUnsubscribe).toHaveBeenCalledTimes(1);
  });

  it('does not listen with shake: false', () => {
    Nabrila.start({ ...KEY, shake: false });
    expect(mockSubscribe).not.toHaveBeenCalled();
  });
});
