import type { LogLevel } from '../core/index.ts';
import { guard } from '../guard.ts';
import { boundedJson } from './bounded-json.ts';
import { isEcho } from './recorded-errors.ts';

export type LogRecorder = (level: LogLevel, message: string, stackTrace?: string) => void;

const LEVELS = { log: 'info', info: 'info', warn: 'warn', error: 'error', debug: 'debug' } as const;
type Method = keyof typeof LEVELS;
type Fn = (...args: unknown[]) => void;

/**
 * Most characters of one line built from the arguments. Well past what is kept, so the cut that
 * matters (and keeps secrets whole) is the one redaction makes.
 */
const MAX_FORMATTED = 16_000;

function show(value: unknown, room: number): string {
  if (typeof value === 'string') return value.length > room ? value.slice(0, room + 1) : value;
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  try {
    return boundedJson(value, room) ?? String(value);
  } catch {
    try {
      return String(value);
    } catch {
      return '[unserializable]';
    }
  }
}

/** The text of `console.*` arguments and the stack of the first error among them. */
export function formatArgs(args: readonly unknown[]): { message: string; stack?: string } {
  if (args.length === 1 && typeof args[0] === 'string') return { message: args[0] };
  const error = args.find((arg): arg is Error => arg instanceof Error);
  let message = '';
  for (let i = 0; i < args.length && message.length <= MAX_FORMATTED; i++) {
    if (i > 0) message += ' ';
    message += show(args[i], MAX_FORMATTED - message.length);
  }
  return { message, stack: error?.stack };
}

/**
 * Wraps `console.log`, `info`, `warn`, `error` and `debug` so each line is recorded. The original
 * always runs first and its result is returned untouched; a failure while recording never reaches
 * the app. Returns the function that puts everything back (or, when the app wrapped `console`
 * after us, just stops recording).
 */
export function installConsoleHook(record: LogRecorder, target: Console = console): () => void {
  const originals = new Map<Method, Fn>();
  const hooks = new Map<Method, Fn>();
  let active = true;
  let recording = false;
  for (const method of Object.keys(LEVELS) as Method[]) {
    const original = target[method] as Fn | undefined;
    if (typeof original !== 'function') continue;
    const hook: Fn = function (this: unknown, ...args) {
      try {
        return original.apply(this, args);
      } finally {
        if (active && !recording) {
          recording = true;
          try {
            // The original already ran: a failure here is the SDK's, counted and never rethrown.
            guard(() => {
              // The global handler's error, logged again by React Native: already recorded.
              if (isEcho(args)) return;
              const { message, stack } = formatArgs(args);
              record(LEVELS[method], message, stack);
            }, undefined);
          } finally {
            recording = false;
          }
        }
      }
    };
    originals.set(method, original);
    hooks.set(method, hook);
    (target as unknown as Record<Method, Fn>)[method] = hook;
  }
  return () => {
    active = false;
    for (const [method, original] of originals) {
      if ((target as unknown as Record<Method, Fn>)[method] === hooks.get(method)) {
        (target as unknown as Record<Method, Fn>)[method] = original;
      }
    }
  };
}
