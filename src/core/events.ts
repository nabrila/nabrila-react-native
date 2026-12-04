/**
 * Event kinds of `ReportManifestV1` (architecture.md, section 3.4) and the ring buffer that holds
 * them. A port of the Flutter SDK's `events.dart`; times are epoch milliseconds.
 */

import { clip } from './clip.ts';

/** Ring buffer capacity: the viewer keeps the last 150 events too. */
export const MAX_EVENTS = 150;
/** Longest log message kept. */
export const MAX_LOG_MESSAGE = 4000;
export const MAX_STACK_TRACE = 16_000;
const MAX_ROUTE = 300;
const MAX_URL = 2000;
const MAX_HINT = 80;

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type EventFields = Record<string, unknown>;

/**
 * A recorded event. `fields` already hold plain JSON values; `toJson` adds `kind` and `tMs`
 * (milliseconds since the origin, never negative).
 */
export class RecordedEvent {
  private constructor(
    readonly at: number,
    readonly kind: 'tap' | 'navigation' | 'log' | 'http',
    readonly fields: EventFields
  ) {}

  /**
   * `xNorm` and `yNorm` are relative to the screen, `0..1`. Both are `null` for a tap inside a
   * `NabrilaMask`: where a finger lands on a masked PIN pad tells the PIN.
   */
  static tap(args: {
    at: number;
    xNorm: number | null;
    yNorm: number | null;
    targetHint: string | null;
  }): RecordedEvent {
    const unit = (v: number | null) => (v === null ? null : Math.min(1, Math.max(0, v)));
    return new RecordedEvent(args.at, 'tap', {
      xNorm: unit(args.xNorm),
      yNorm: unit(args.yNorm),
      targetHint: args.targetHint === null ? null : clip(args.targetHint, MAX_HINT),
    });
  }

  static navigation(args: {
    at: number;
    action: string;
    fromRoute: string | null;
    toRoute: string;
  }): RecordedEvent {
    return new RecordedEvent(args.at, 'navigation', {
      action: args.action,
      ...(args.fromRoute === null ? {} : { fromRoute: clip(args.fromRoute, MAX_ROUTE) }),
      toRoute: clip(args.toRoute, MAX_ROUTE),
    });
  }

  static log(args: {
    at: number;
    level: LogLevel;
    message: string;
    stackTrace?: string | null;
  }): RecordedEvent {
    return new RecordedEvent(args.at, 'log', {
      level: args.level,
      message: clip(args.message, MAX_LOG_MESSAGE),
      ...(typeof args.stackTrace === 'string'
        ? { stackTrace: clip(args.stackTrace, MAX_STACK_TRACE) }
        : {}),
    });
  }

  /** Everything in the fields must already be sanitized (see `redaction.ts`). */
  static http(args: {
    at: number;
    method: string;
    sanitizedUrl: string;
    statusCode: number | null;
    durationMs: number;
    reqBytes?: number | null;
    resBytes?: number | null;
    reqHeaders?: Record<string, string> | null;
    resHeaders?: Record<string, string> | null;
    reqBodyPreview?: string | null;
    resBodyPreview?: string | null;
  }): RecordedEvent {
    const present = <T>(key: string, value: T | null | undefined) =>
      value === null || value === undefined ? {} : { [key]: value };
    const headers = (key: string, value: Record<string, string> | null | undefined) =>
      value && Object.keys(value).length > 0 ? { [key]: value } : {};
    return new RecordedEvent(args.at, 'http', {
      method: clip(args.method, 16),
      sanitizedUrl: clip(args.sanitizedUrl, MAX_URL),
      ...present('statusCode', args.statusCode),
      durationMs: args.durationMs < 0 ? 0 : args.durationMs,
      ...present('reqBytes', args.reqBytes),
      ...present('resBytes', args.resBytes),
      ...headers('reqHeaders', args.reqHeaders),
      ...headers('resHeaders', args.resHeaders),
      ...present('reqBodyPreview', args.reqBodyPreview),
      ...present('resBodyPreview', args.resBodyPreview),
    });
  }

  /** What is written to disk when the app goes to the background (T-53). */
  toSaved(): { at: number; kind: RecordedEvent['kind']; fields: EventFields } {
    return { at: this.at, kind: this.kind, fields: this.fields };
  }

  /**
   * An event read back from disk, or `null` when it is not one. It goes through the same
   * constructors as a new event, so every size limit applies again.
   */
  static fromSaved(value: unknown): RecordedEvent | null {
    if (typeof value !== 'object' || value === null) return null;
    const { at, kind, fields } = value as { at?: unknown; kind?: unknown; fields?: unknown };
    if (typeof at !== 'number' || !Number.isFinite(at)) return null;
    if (typeof fields !== 'object' || fields === null || Array.isArray(fields)) return null;
    const f = fields as Record<string, unknown>;
    const text = (v: unknown) => (typeof v === 'string' ? v : null);
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    const strings = (v: unknown) => {
      if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
      return Object.fromEntries(
        Object.entries(v).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
      );
    };
    if (kind === 'tap') {
      return RecordedEvent.tap({
        at,
        xNorm: num(f.xNorm),
        yNorm: num(f.yNorm),
        targetHint: text(f.targetHint),
      });
    }
    if (kind === 'navigation') {
      const to = text(f.toRoute);
      const action = text(f.action);
      if (to === null || action === null) return null;
      return RecordedEvent.navigation({ at, action, fromRoute: text(f.fromRoute), toRoute: to });
    }
    if (kind === 'log') {
      const message = text(f.message);
      const level = f.level;
      if (message === null) return null;
      if (level !== 'debug' && level !== 'info' && level !== 'warn' && level !== 'error')
        return null;
      return RecordedEvent.log({ at, level, message, stackTrace: text(f.stackTrace) });
    }
    if (kind === 'http') {
      const method = text(f.method);
      const sanitizedUrl = text(f.sanitizedUrl);
      if (method === null || sanitizedUrl === null) return null;
      return RecordedEvent.http({
        at,
        method,
        sanitizedUrl,
        statusCode: num(f.statusCode),
        durationMs: num(f.durationMs) ?? 0,
        reqBytes: num(f.reqBytes),
        resBytes: num(f.resBytes),
        reqHeaders: strings(f.reqHeaders),
        resHeaders: strings(f.resHeaders),
        reqBodyPreview: text(f.reqBodyPreview),
        resBodyPreview: text(f.resBodyPreview),
      });
    }
    return null;
  }

  toJson(origin: number): Record<string, unknown> {
    const ms = this.at - origin;
    return { kind: this.kind, tMs: ms < 0 ? 0 : ms, ...this.fields };
  }
}

/** In-memory ring buffer. It reaches the disk only through `saved-events.ts`. */
export class EventBuffer {
  private events: RecordedEvent[] = [];

  constructor(readonly capacity: number = MAX_EVENTS) {}

  get length(): number {
    return this.events.length;
  }

  /** The newest event, or `null` while empty. */
  get last(): RecordedEvent | null {
    return this.events.at(-1) ?? null;
  }

  /** The instant `tMs` counts from, or `null` while empty. */
  get origin(): number | null {
    return this.events[0]?.at ?? null;
  }

  add(event: RecordedEvent): void {
    this.events.push(event);
    if (this.events.length > this.capacity) {
      this.events.splice(0, this.events.length - this.capacity);
    }
  }

  snapshot(): readonly RecordedEvent[] {
    return [...this.events];
  }

  clear(): void {
    this.events = [];
  }

  /** Puts `older` before what is already recorded; the oldest go first when it does not fit. */
  prepend(older: readonly RecordedEvent[]): void {
    this.events = [...older, ...this.events];
    if (this.events.length > this.capacity) {
      this.events.splice(0, this.events.length - this.capacity);
    }
  }

  /** Chronological JSON; `tMs` counts from the oldest kept event. */
  toJson(): Record<string, unknown>[] {
    const origin = this.origin;
    return origin === null ? [] : this.events.map((event) => event.toJson(origin));
  }
}

/** The route name without its query or fragment: an OAuth callback's `#access_token=` must never reach a report. */
export function routeName(route: string): string {
  const cut = route.search(/[?#]/);
  return cut < 0 ? route : route.slice(0, cut);
}
