/** The most the start-up work waits for a quiet moment, so it always runs. */
const LONGEST_WAIT_MS = 4000;

type Idle = (run: () => void, options?: { timeout: number }) => unknown;

/**
 * Runs `work` once the app has drawn its first frame and the JavaScript thread is idle (T-54):
 * the config request, the outbox drain and the replay start are not urgent and must not compete
 * with the app's own start-up. `InteractionManager` is gone from React Native core, so this waits
 * for the next frame and then for an idle callback. Whichever comes first, that or a time cap,
 * runs it, and only once. Returns the function that cancels it.
 */
export function afterFirstFrame(work: () => void): () => void {
  let done = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let innerTimer: ReturnType<typeof setTimeout> | undefined;
  let rafId: number | undefined;
  const once = () => {
    if (done) return;
    done = true;
    if (timer !== undefined) clearTimeout(timer);
    if (innerTimer !== undefined) clearTimeout(innerTimer);
    work();
  };
  timer = setTimeout(once, LONGEST_WAIT_MS);
  try {
    rafId = requestAnimationFrame(() => {
      if (done) return;
      const idle = (globalThis as { requestIdleCallback?: Idle }).requestIdleCallback;
      if (typeof idle === 'function') idle(once, { timeout: 1000 });
      else innerTimer = setTimeout(once, 0);
    });
  } catch {
    once();
  }
  // Cancelling: the SDK was stopped before the quiet moment came.
  return () => {
    done = true;
    if (timer !== undefined) clearTimeout(timer);
    if (innerTimer !== undefined) clearTimeout(innerTimer);
    if (rafId !== undefined && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId);
    }
  };
}
