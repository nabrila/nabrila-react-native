import { guard, reportInternalError } from '../guard.ts';
import { markRecorded } from './recorded-errors.ts';
import type { LogRecorder } from './console.ts';

type Handler = (error: unknown, isFatal?: boolean) => void;
type ErrorUtilsLike = {
  getGlobalHandler?: () => Handler | undefined;
  setGlobalHandler?: (h: Handler) => void;
};

const errorUtils = (): ErrorUtilsLike | undefined =>
  (globalThis as { ErrorUtils?: ErrorUtilsLike }).ErrorUtils;

function describe(error: unknown): { message: string; stack?: string } {
  try {
    if (error instanceof Error)
      return { message: `${error.name}: ${error.message}`, stack: error.stack };
    return { message: String(error) };
  } catch {
    return { message: '[unserializable]' };
  }
}

export type ErrorHook = {
  /** Puts the hook back in front when the app replaced the handler without chaining it. */
  ensure(): void;
  uninstall(): void;
};

/**
 * Chains `ErrorUtils.setGlobalHandler`: the error is recorded and then handed, always, to the
 * handler that was there before (Sentry, Crashlytics, React Native's own red box). Never replaces
 * it. A chain of hooks (the app's handler calling ours) records an error once.
 */
export function installErrorHook(record: LogRecorder): ErrorHook {
  let active = true;
  let inHook = false;
  let ours: Handler | null = null;
  let before: Handler | undefined;

  const install = () => {
    const utils = errorUtils();
    if (!utils?.getGlobalHandler || !utils.setGlobalHandler) return;
    const previous = utils.getGlobalHandler();
    if (previous === ours) return;
    before = previous;
    const hook: Handler = (error, isFatal) => {
      if (!active || inHook) return previous?.(error, isFatal);
      inHook = true;
      try {
        guard(() => {
          const { message, stack } = describe(error);
          record('error', message, stack);
          markRecorded(error);
        }, undefined);
        // The app's own handler runs as it always did, and whatever it throws is its own.
        previous?.(error, isFatal);
      } finally {
        inHook = false;
      }
    };
    ours = hook;
    utils.setGlobalHandler(hook);
  };

  guard(install, undefined);
  return {
    ensure() {
      if (active) guard(install, undefined);
    },
    uninstall() {
      active = false;
      try {
        const utils = errorUtils();
        // Only undo it when nobody wrapped us afterwards; otherwise it just passes errors on.
        if (ours && before && utils?.getGlobalHandler?.() === ours)
          utils.setGlobalHandler?.(before);
      } catch (error) {
        reportInternalError(error);
      }
    },
  };
}
