import { describe, expect, it, jest } from '@jest/globals';
import { fakeNative, makeRuntime } from '../__mocks__/fixtures';
import { createNativePorts } from '../native-ports';
import { nativeReplayOptions } from '../replay-options';

describe('nativeReplayOptions', () => {
  it('has the defaults of the Flutter SDK', () => {
    expect(nativeReplayOptions({})).toEqual({
      frameIntervalMs: 1000,
      maxFrames: 120,
      maxMemoryBytes: 4_000_000,
      maxSide: 960,
      imageQuality: 45,
      videoQuality: 0.5,
      maskAllText: false,
      maskAllImages: false,
    });
  });

  it('brings values back into range and ignores what is not a number', () => {
    const options = nativeReplayOptions({
      frameIntervalMs: 5,
      maxFrames: 1,
      maxMemoryBytes: 10,
      maxSide: 99_999,
      imageQuality: 500,
      videoQuality: Number.NaN,
      maskAllText: true,
      maskAllImages: true,
    });
    expect(options).toMatchObject({
      frameIntervalMs: 100,
      maxFrames: 2,
      maxMemoryBytes: 200_000,
      maxSide: 4096,
      imageQuality: 100,
      videoQuality: 0.5,
      maskAllText: true,
      maskAllImages: true,
    });
  });
});

describe('the replay port', () => {
  it('passes the event origin so frames and events share it, or 0 without events', async () => {
    const { native } = fakeNative();
    const take = native.takeReplay as jest.Mock;
    await createNativePorts(native, Date.now, () => 1234).replay.take(5000);
    expect(take).toHaveBeenLastCalledWith(5000, 1234);
    await createNativePorts(native).replay.take(5000);
    expect(take).toHaveBeenLastCalledWith(5000, 0);
  });

  it('returns the meta the native side packed, or nothing for an empty ref', async () => {
    const { native } = fakeNative({
      takeReplay: jest.fn(async () => ({
        ref: 'replay-1.mp4',
        bytes: 900,
        metaJson: '{"format":"mp4","bytes":900,"width":540,"height":960,"frames":[]}',
      })),
    });
    const taken = await createNativePorts(native).replay.take(5000);
    expect(taken).toMatchObject({ ref: 'replay-1.mp4', bytes: 900, meta: { format: 'mp4' } });
    const empty = fakeNative().native;
    expect(await createNativePorts(empty).replay.take(5000)).toBeNull();
  });
});

describe('the replay switch', () => {
  const blocked = {
    upload: jest.fn(async () => ({
      status: 200,
      headers: [],
      body: '{"replay":{"blockedDevices":["test phone"]},"refreshAfterSeconds":3600}',
    })),
  };

  it('starts the recorder with the SDK and stops it for a blocked phone model', async () => {
    const { native } = fakeNative(blocked);
    const replayControl = { start: jest.fn(), stop: jest.fn() };
    const runtime = makeRuntime(native, { replayControl });
    runtime.start();
    expect(replayControl.start).toHaveBeenCalledTimes(1);
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    expect(runtime.replayOn).toBe(false);
    expect(replayControl.stop).toHaveBeenCalledTimes(1);
    runtime.dispose();
  });

  it('never starts the recorder when the replay is off', () => {
    const { native } = fakeNative();
    const replayControl = { start: jest.fn(), stop: jest.fn() };
    const runtime = makeRuntime(native, { replayControl, replay: null });
    runtime.start();
    expect(replayControl.start).not.toHaveBeenCalled();
    runtime.dispose();
  });
});
