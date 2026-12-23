import type { NativeReplayOptions } from './NativeNabrila';
import type { NabrilaReplayOptions } from './types.ts';

const between = (value: number | undefined, fallback: number, min: number, max: number): number =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fallback;

/**
 * What the native recorder is told: the options of `NabrilaReplay` in the Flutter SDK with the same
 * defaults, limited to the same ranges (a value outside them is brought back in, never rejected).
 */
export function nativeReplayOptions(options: NabrilaReplayOptions): NativeReplayOptions {
  return {
    frameIntervalMs: between(options.frameIntervalMs, 1000, 100, 60_000),
    maxFrames: Math.round(between(options.maxFrames, 120, 2, 1000)),
    maxMemoryBytes: Math.round(between(options.maxMemoryBytes, 6_000_000, 200_000, 100_000_000)),
    maxSide: Math.round(between(options.maxSide, 1440, 240, 4096)),
    imageQuality: Math.round(between(options.imageQuality, 45, 10, 100)),
    videoQuality: between(options.videoQuality, 0.5, 0.05, 1),
    maskAllText: options.maskAllText === true,
    maskAllImages: options.maskAllImages === true,
  };
}
