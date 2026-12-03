/**
 * The errors the global handler already recorded. React Native's own handler logs every uncaught
 * error again with `console.error(error)` (the same object), and so do some apps and libraries:
 * the console hook skips that echo, so one error is one failure in the report. A `WeakSet`, so an
 * error is forgotten as soon as the app lets it go.
 */
const recorded = new WeakSet<object>();

export function markRecorded(error: unknown): void {
  if (typeof error === 'object' && error !== null) recorded.add(error);
}

/** True when one of the `console.*` arguments is an error the global handler already recorded. */
export function isEcho(args: readonly unknown[]): boolean {
  return args.some((arg) => typeof arg === 'object' && arg !== null && recorded.has(arg));
}
