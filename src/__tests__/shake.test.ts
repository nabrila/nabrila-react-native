import { beforeEach, describe, expect, it, jest } from '@jest/globals';

const handlers = new Set<() => void>();
const mockNative = {
  onShake: jest.fn((handler: () => void) => {
    handlers.add(handler);
    return { remove: jest.fn(() => handlers.delete(handler)) };
  }),
  startShake: jest.fn(),
  stopShake: jest.fn(),
};
let mockMissing = false;
jest.mock('../native', () => ({ loadNative: () => (mockMissing ? null : mockNative) }));

import { subscribeShake } from '../shake';

const shake = () => handlers.forEach((handler) => handler());

describe('subscribeShake', () => {
  beforeEach(() => {
    handlers.clear();
    mockMissing = false;
    jest.clearAllMocks();
  });

  it('starts the sensor, delivers shakes and stops it when the subscriber leaves', () => {
    const onShake = jest.fn();
    const stop = subscribeShake(onShake);
    expect(mockNative.startShake).toHaveBeenCalledTimes(1);
    shake();
    expect(onShake).toHaveBeenCalledTimes(1);
    stop();
    expect(mockNative.stopShake).toHaveBeenCalledTimes(1);
    shake();
    expect(onShake).toHaveBeenCalledTimes(1);
  });

  it('keeps the sensor on until the last subscriber leaves', () => {
    const a = jest.fn();
    const b = jest.fn();
    const stopA = subscribeShake(a);
    const stopB = subscribeShake(b);
    expect(mockNative.startShake).toHaveBeenCalledTimes(1);
    stopA();
    expect(mockNative.stopShake).not.toHaveBeenCalled();
    shake();
    expect(a).not.toHaveBeenCalled();
    expect(b).toHaveBeenCalledTimes(1);
    stopB();
    expect(mockNative.stopShake).toHaveBeenCalledTimes(1);
  });

  it('unsubscribing twice counts once', () => {
    const stopA = subscribeShake(jest.fn());
    const stopB = subscribeShake(jest.fn());
    stopA();
    stopA();
    expect(mockNative.stopShake).not.toHaveBeenCalled();
    stopB();
    expect(mockNative.stopShake).toHaveBeenCalledTimes(1);
  });

  it('does nothing without the mockNative module', () => {
    mockMissing = true;
    const stop = subscribeShake(jest.fn());
    expect(() => stop()).not.toThrow();
    expect(mockNative.startShake).not.toHaveBeenCalled();
  });
});
