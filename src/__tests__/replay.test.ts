import { describe, expect, it, jest } from '@jest/globals';
import { fakeNative, makeRuntime, recordAnswer } from '../__mocks__/fixtures';
import { EventBuffer, RecordedEvent } from '../core/index.ts';
import { createNativePorts } from '../native-ports';
import { captureForReport, sendReport } from '../report';
import { nativeReplayOptions } from '../replay-options';

describe('nativeReplayOptions', () => {
  it('has the defaults of the Flutter SDK', () => {
    expect(nativeReplayOptions({})).toEqual({
      frameIntervalMs: 1000,
      maxFrames: 120,
      maxMemoryBytes: 6_000_000,
      maxSide: 1440,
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

  it('counts the events from the whole millisecond its pictures count from', async () => {
    // The clock of the events has fractions of a millisecond, and the one of the pictures does not.
    const events = new EventBuffer();
    events.add(RecordedEvent.log({ at: 1000.7, level: 'info', message: 'hi', stackTrace: null }));
    const { native } = fakeNative({
      takeReplay: jest.fn(async (_budget: number, firstEvent: number) => ({
        ref: 'replay-1.mp4',
        bytes: 900,
        metaJson: '{"format":"mp4","frames":[]}',
        originMs: Math.trunc(firstEvent),
      })),
    });
    const port = createNativePorts(native, Date.now, () => events.origin).replay;
    const taken = await port.take(5000);
    expect(taken?.originMs).toBe(1000);
    expect(events.toJson(taken?.originMs)[0]?.tMs).toBeCloseTo(0.7);
  });

  it('returns the meta the native side packed, or nothing for an empty ref', async () => {
    const { native } = fakeNative({
      takeReplay: jest.fn(async () => ({
        ref: 'replay-1.mp4',
        bytes: 900,
        metaJson:
          '{"format":"mp4","bytes":900,"width":540,"height":960,"frames":[],"pace":[{"tMs":0,"ms":900,"why":"memory","paused":true}]}',
      })),
    });
    const taken = await createNativePorts(native).replay.take(5000);
    expect(taken).toMatchObject({
      ref: 'replay-1.mp4',
      bytes: 900,
      meta: { format: 'mp4', pace: [{ tMs: 0, ms: 900, why: 'memory', paused: true }] },
    });
    const empty = fakeNative().native;
    expect(await createNativePorts(empty).replay.take(5000)).toBeNull();
  });
});

describe('the replay switch', () => {
  it('keeps recording stopped through a form without a replay', async () => {
    const replayControl = { start: jest.fn(), stop: jest.fn() };
    const runtime = makeRuntime(fakeNative().native, { replayControl });
    runtime.start();
    runtime.paused = true;
    await captureForReport(runtime);
    expect(replayControl.stop).toHaveBeenCalledTimes(1);
    expect(replayControl.start).toHaveBeenCalledTimes(1);
    runtime.paused = false;
    expect(replayControl.start).toHaveBeenCalledTimes(2);
    runtime.dispose();
  });

  it('retries an oversized seal without the replay, keeping the screenshot', async () => {
    const fake = fakeNative({
      takeReplay: async () => ({
        ref: 'video',
        bytes: 100,
        metaJson: '{"format":"mp4","frames":[]}',
      }),
    });
    const seal = jest
      .spyOn(fake.native, 'sealToOutbox')
      .mockRejectedValueOnce({ code: 'too_large' });
    expect(await sendReport(makeRuntime(fake.native))).toMatchObject({ kind: 'sent' });
    expect(seal.mock.calls.map(([req]) => [req.pngRef, req.replayRef])).toEqual([
      ['png-1', 'video'],
      ['png-1', ''],
    ]);
    expect(JSON.parse(fake.seals[0]!.manifestJson)).not.toHaveProperty('replay');
  });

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

  it('hears of every answer of the network, but not while a report is open', () => {
    const { native } = fakeNative();
    const replayControl = { start: jest.fn(), stop: jest.fn(), answered: jest.fn() };
    const runtime = makeRuntime(native, { replayControl });
    runtime.start();
    recordAnswer(runtime);
    recordAnswer(runtime);
    expect(replayControl.answered).toHaveBeenCalledTimes(2);
    runtime.paused = true;
    recordAnswer(runtime);
    expect(replayControl.answered).toHaveBeenCalledTimes(2);
    runtime.dispose();
  });
});
