import type { Spec } from './NativeNabrila';

/**
 * The native module, or `null` when this build does not have it (Expo Go, a missing link). The
 * spec file throws as soon as it is imported without its module, so it is only loaded here, and
 * only when the SDK is on: an app that never calls `Nabrila.start` must not break.
 */
export function loadNative(): Spec | null {
  try {
    return (require('./NativeNabrila') as { default: Spec }).default;
  } catch {
    return null;
  }
}
