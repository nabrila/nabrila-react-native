import { guarded } from './guard.ts';
import { loadNative } from './native';

let subscribers = 0;

/**
 * Calls `onShake` on every shake of the phone. The native sensor runs only while somebody is
 * subscribed: the first subscriber starts it and the last one to leave stops it. Returns the
 * function that unsubscribes (safe to call twice). Does nothing when the native module is missing.
 */
export function subscribeShake(onShake: () => void): () => void {
  const native = loadNative();
  if (!native) return () => {};
  const subscription = native.onShake(guarded(onShake));
  if (subscribers === 0) {
    try {
      native.startShake();
    } catch (error) {
      subscription.remove();
      throw error;
    }
  }
  subscribers++;
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    subscription.remove();
    if (--subscribers === 0) native.stopShake();
  };
}
