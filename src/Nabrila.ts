import { guard, guardAsync, isOff } from './guard.ts';
import { discardSavedReports, start, ensureHooks } from './lifecycle.ts';
import { navigationRef, onNavigationChange, setRoute, trackNavigation } from './navigation.ts';
import { INTERNAL, requestOpen } from './flow/open-flow.ts';
import { sendReport, type ReportInput } from './report.ts';
import { NabrilaRuntime } from './runtime.ts';
import type { OpenResult } from './types.ts';

const DISABLED: OpenResult = {
  kind: 'unavailable',
  reason: 'disabled',
  message: 'Nabrila is off: call Nabrila.start with enabled: true.',
};

/** Every call is safe: with the SDK off it does nothing, and nothing here throws into the app. */
export const Nabrila = {
  /**
   * Starts the SDK. With `enabled: false` nothing is created: no button, no recording, no
   * uploads, and the reports an earlier build left on the phone are deleted. Calling it again
   * does nothing. Call it before the first render of `NabrilaScope`.
   */
  start,

  /** Adds a pair every report from now on carries; a `null` value removes it. */
  setContext(key: string, value: unknown): void {
    guard(() => NabrilaRuntime.current?.setContext(key, value), undefined);
  },

  /** Removes every pair added with `setContext`. */
  clearContext(): void {
    guard(() => NabrilaRuntime.current?.context.clear(), undefined);
  },

  /**
   * Forgets the taps, screens, logs and calls recorded so far. Call it when the signed-in person
   * changes, so a report never carries what the previous person did.
   */
  clearSession(): void {
    guard(() => NabrilaRuntime.current?.clearSession(), undefined);
  },

  /** Deletes every report saved on this phone that was not sent yet, and the links not seen yet. */
  discardSavedReports,

  /**
   * Opens the report flow over the app: mark the screenshot, say what happened, send. Resolves
   * with what happened (`cancelled` when the person closes it without sending); never rejects.
   * Needs a mounted `NabrilaScope`; without one it sends straight away, as `send` does.
   */
  open(): Promise<OpenResult> {
    if (isOff()) return Promise.resolve(DISABLED);
    return guardAsync(async () => {
      const runtime = NabrilaRuntime.current;
      if (!runtime) return DISABLED;
      ensureHooks();
      return requestOpen(runtime);
    }, INTERNAL);
  },

  /**
   * Sends a report of the current screen with no screen of the SDK. Never rejects. While the
   * report flow is open it resolves with the flow's result and sends nothing else.
   */
  send(input: ReportInput = {}): Promise<OpenResult> {
    if (isOff()) return Promise.resolve(DISABLED);
    return guardAsync(async () => {
      const runtime = NabrilaRuntime.current;
      if (!runtime) return DISABLED;
      ensureHooks();
      runtime.inFlight ??= sendReport(runtime, input).finally(() => {
        runtime.inFlight = null;
      });
      return runtime.inFlight as Promise<OpenResult>;
    }, INTERNAL);
  },

  /**
   * Names the screen by hand, for an app with its own navigation. `null` clears it: a report from
   * a screen outside any router then carries no route instead of the last one.
   */
  setRoute,

  /**
   * Follows a React Navigation container the SDK cannot find by itself (one rendered outside
   * `NabrilaScope`). Takes what the app already has: the container, a
   * `createNavigationContainerRef()` or a `useRef` object. Any other app needs nothing: the SDK
   * finds React Navigation and Expo Router inside `NabrilaScope` with no code.
   */
  trackNavigation,

  /** From 0.1: still works and is no longer needed, the SDK finds the container by itself. */
  navigationRef,
  /** From 0.1: still works and is no longer needed. */
  onNavigationChange,
} as const;
