import type { ErrorHook } from './hooks/errors.ts';
import type { NabrilaRuntime } from './runtime.ts';

/** What survives a module being evaluated again (Fast Refresh while the SDK's own files change). */
type Session = {
  runtime: NabrilaRuntime | null;
  listeners: Set<() => void>;
  teardown: Array<() => void>;
  errorHook: ErrorHook | null;
  /** Internal errors counted so far in this session. */
  errors: number;
  /** The SDK turned itself off after too many internal errors, or the server said so. */
  off: boolean;
  /** What turns the SDK off for good once it trips. */
  onTrip: (() => void) | null;
};

const KEY = Symbol.for('@nabrila/react-native/session');

/**
 * The one state of the SDK in this JavaScript context. It lives on `globalThis`, not in module
 * variables: when Fast Refresh runs a module of the SDK again, the new copy finds the running
 * runtime, hooks and error count instead of starting a second SDK on top of the first.
 */
export function session(): Session {
  const holder = globalThis as unknown as Record<symbol, Session | undefined>;
  return (holder[KEY] ??= {
    runtime: null,
    listeners: new Set(),
    teardown: [],
    errorHook: null,
    errors: 0,
    off: false,
    onTrip: null,
  });
}
