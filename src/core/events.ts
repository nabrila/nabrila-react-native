/**
 * Event kinds of `ReportManifestV1` (architecture.md, section 3.4) and the ring buffer that holds
 * them. A port of the Flutter SDK's `events.dart`; times are epoch milliseconds.
 */

import { clip } from './clip.ts';
import { redactSegment } from './redaction.ts';

/** Ring buffer capacity: the viewer keeps the last 150 events too. */
export const MAX_EVENTS = 150;
/** Longest log message kept. */
export const MAX_LOG_MESSAGE = 4000;
export const MAX_STACK_TRACE = 16_000;
const MAX_ACTION = 40;
const MAX_BODY_PREVIEW = 8000;
const MAX_ROUTE = 300;
const MAX_URL = 2000;
const MAX_HINT = 80;

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type EventFields = Record<string, unknown>;

/** Which way a finger set off. */
export type SwipeWay = 'up' | 'down' | 'left' | 'right';
const SWIPE_WAYS: readonly SwipeWay[] = ['up', 'down', 'left', 'right'];

/** `dx` and `dy` are what it moved, with y growing downwards. */
export const swipeWay = (dx: number, dy: number): SwipeWay =>
  Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up';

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
   * `NabrilaMask` (or if either coordinate is missing/non-finite): where a finger lands on a masked
   * PIN pad tells the PIN, and the viewer drops half-null coordinates.
   *
   * It is noted when the finger lands. If it goes on to drag something, `swipe` says which way,
   * never for a tap without a position.
   */
  static tap(args: {
    at: number;
    xNorm: number | null;
    yNorm: number | null;
    targetHint: string | null;
    swipe?: SwipeWay | null;
  }): RecordedEvent {
    const placed =
      args.xNorm !== null &&
      args.yNorm !== null &&
      Number.isFinite(args.xNorm) &&
      Number.isFinite(args.yNorm);
    const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
    return new RecordedEvent(args.at, 'tap', {
      xNorm: placed ? clamp01(args.xNorm as number) : null,
      yNorm: placed ? clamp01(args.yNorm as number) : null,
      targetHint: args.targetHint === null ? null : clip(args.targetHint, MAX_HINT),
      ...(placed && args.swipe ? { swipe: args.swipe } : {}),
    });
  }

  /** The finger of this tap turned out to be dragging something. */
  swiped(way: SwipeWay): void {
    if (this.kind === 'tap' && this.fields.xNorm !== null) this.fields.swipe = way;
  }

  static navigation(args: {
    at: number;
    action: string;
    fromRoute: string | null;
    toRoute: string;
    /** The phone's own back button or gesture did it. */
    system?: boolean;
  }): RecordedEvent {
    return new RecordedEvent(args.at, 'navigation', {
      action: clip(args.action, MAX_ACTION),
      ...(args.fromRoute === null ? {} : { fromRoute: clip(args.fromRoute, MAX_ROUTE) }),
      toRoute: clip(args.toRoute, MAX_ROUTE),
      ...(args.system ? { system: true } : {}),
    });
  }

  /** This change of screen turned out to be the phone's back button. */
  byPhone(): void {
    if (this.kind === 'navigation') this.fields.system = true;
  }

  /** The body of this answer, read after it was noted and already sanitized. */
  answeredWith(preview: string | null): void {
    if (this.kind === 'http' && preview !== null)
      this.fields.resBodyPreview = clip(preview, MAX_BODY_PREVIEW);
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
    /** On its way still, at the moment of the report. */
    pending?: boolean;
  }): RecordedEvent {
    const present = <T>(key: string, value: T | null | undefined) =>
      value === null || value === undefined ? {} : { [key]: value };
    const whole = (key: string, value: number | null | undefined) =>
      typeof value === 'number' && Number.isFinite(value) ? { [key]: Math.trunc(value) } : {};
    const headers = (key: string, value: Record<string, string> | null | undefined) =>
      value && Object.keys(value).length > 0 ? { [key]: value } : {};
    return new RecordedEvent(args.at, 'http', {
      method: clip(args.method, 16),
      sanitizedUrl: clip(args.sanitizedUrl, MAX_URL),
      ...whole('statusCode', args.statusCode),
      durationMs:
        Number.isFinite(args.durationMs) && args.durationMs >= 0 ? Math.trunc(args.durationMs) : 0,
      ...(args.pending ? { pending: true } : {}),
      ...whole('reqBytes', args.reqBytes),
      ...whole('resBytes', args.resBytes),
      ...headers('reqHeaders', args.reqHeaders),
      ...headers('resHeaders', args.resHeaders),
      ...present(
        'reqBodyPreview',
        args.reqBodyPreview == null ? null : clip(args.reqBodyPreview, MAX_BODY_PREVIEW)
      ),
      ...present(
        'resBodyPreview',
        args.resBodyPreview == null ? null : clip(args.resBodyPreview, MAX_BODY_PREVIEW)
      ),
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
        swipe: SWIPE_WAYS.find((way) => way === f.swipe) ?? null,
      });
    }
    if (kind === 'navigation') {
      const to = text(f.toRoute);
      const action = text(f.action);
      if (to === null || action === null) return null;
      return RecordedEvent.navigation({
        at,
        action,
        fromRoute: text(f.fromRoute),
        toRoute: to,
        system: f.system === true,
      });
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

/**
 * In-memory ring buffer. It reaches the disk only through `saved-events.ts`. Slots grow up to
 * `capacity`; once full, `add` overwrites the oldest slot in O(1) and moves `start` on.
 */
export class EventBuffer {
  readonly capacity: number;
  private slots: RecordedEvent[] = [];
  /** Index in `slots` of the oldest event (always 0 until the buffer is full). */
  private start = 0;

  constructor(capacity: number = MAX_EVENTS) {
    this.capacity = Number.isFinite(capacity) && capacity > 0 ? Math.trunc(capacity) : 0;
  }

  get length(): number {
    return this.slots.length;
  }

  /** The newest event, or `null` while empty. */
  get last(): RecordedEvent | null {
    const size = this.slots.length;
    return size === 0 ? null : (this.slots[(this.start + size - 1) % size] ?? null);
  }

  /** The instant `tMs` counts from, or `null` while empty. */
  get origin(): number | null {
    return this.slots[this.start]?.at ?? null;
  }

  add(event: RecordedEvent): void {
    if (this.slots.length < this.capacity) {
      this.slots.push(event);
    } else if (this.capacity > 0) {
      this.slots[this.start] = event;
      this.start = (this.start + 1) % this.capacity;
    }
  }

  snapshot(): readonly RecordedEvent[] {
    return this.start === 0
      ? [...this.slots]
      : [...this.slots.slice(this.start), ...this.slots.slice(0, this.start)];
  }

  clear(): void {
    this.slots = [];
    this.start = 0;
  }

  /** Puts `older` before what is already recorded; the oldest go first when it does not fit. */
  prepend(older: readonly RecordedEvent[]): void {
    const all = [...older, ...this.snapshot()];
    this.slots = all.length > this.capacity ? all.slice(all.length - this.capacity) : all;
    this.start = 0;
  }

  /**
   * Chronological JSON; `tMs` counts from the oldest kept event, or from `from` when something else
   * in the report (the replay) began before it.
   */
  toJson(from?: number | null): Record<string, unknown>[] {
    const oldest = this.origin;
    if (oldest === null) return [];
    const origin = Math.min(oldest, from ?? oldest);
    return this.snapshot().map((event) => event.toJson(origin));
  }
}

/** The route name without its query or fragment, with secret path segments (emails, JWTs, long tokens) redacted. */
export function routeName(route: string): string {
  const cut = route.search(/[?#]/);
  const path = cut < 0 ? route : route.slice(0, cut);
  return path.split('/').map(redactSegment).join('/');
}
