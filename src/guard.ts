import { session } from './session.ts';

/** Internal errors in one session after which the SDK turns itself off until the next start. */
export const MAX_INTERNAL_ERRORS = 5;

declare const __DEV__: boolean;

/** True once the SDK turned itself off: every guarded entry point then does nothing. */
export function isOff(): boolean {
  return session().off;
}

/** Turns the SDK off for the rest of the session and runs what undoes it. Never throws. */
export function turnOff(): void {
  const state = session();
  if (state.off) return;
  state.off = true;
  try {
    state.onTrip?.();
  } catch {
    // Undoing is best effort.
  }
}

/**
 * Counts an error that came from the SDK itself, never from the app. The fifth one turns the SDK
 * off: no button, no recording, no uploads, hooks that pass everything through.
 */
let reporting = false;

export function reportInternalError(error: unknown): void {
  // Our own warning goes through the console hook: it must not count as a second error.
  if (reporting) return;
  reporting = true;
  try {
    const state = session();
    state.errors++;
    if (typeof __DEV__ !== 'undefined' && __DEV__ && state.errors === 1) {
      // One line, once: a developer should hear about it, the app never breaks.
      console.warn(`nabrila: internal error (the app is not affected): ${String(error)}`);
    }
    if (state.errors >= MAX_INTERNAL_ERRORS) turnOff();
  } catch {
    // Counting must not throw either.
  } finally {
    reporting = false;
  }
}

export const internalErrors = (): number => session().errors;

/** Forgets the count and the off switch: a new start, or a test. */
export function resetGuard(): void {
  const state = session();
  state.errors = 0;
  state.off = false;
}

/**
 * The central guard. Runs `work` and, if the SDK itself throws, counts the error and answers
 * `fallback`; it never rethrows. With the SDK off it does not run `work` at all. Never wrap what
 * the app owns (the original of a hooked function, an app's error handler) in it: those keep
 * throwing exactly as they did.
 */
export function guard<T>(work: () => T, fallback: T): T {
  if (session().off) return fallback;
  try {
    return work();
  } catch (error) {
    reportInternalError(error);
    return fallback;
  }
}

/**
 * {@link guard} for a promise: a rejection is counted and the promise resolves to `fallback`.
 * `evenWhenOff` is for the one request an off SDK still makes: the config that may turn it on.
 */
export function guardAsync<T>(
  work: () => Promise<T>,
  fallback: T,
  evenWhenOff = false
): Promise<T> {
  if (session().off && !evenWhenOff) return Promise.resolve(fallback);
  try {
    return work().catch((error: unknown) => {
      reportInternalError(error);
      return fallback;
    });
  } catch (error) {
    reportInternalError(error);
    return Promise.resolve(fallback);
  }
}

/** A function that runs through {@link guard}; the one handed to listeners and timers. */
export function guarded<A extends unknown[]>(fn: (...args: A) => void): (...args: A) => void {
  return (...args) => guard(() => fn(...args), undefined);
}
