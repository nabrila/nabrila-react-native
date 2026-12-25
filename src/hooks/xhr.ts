import { clip, isTextContentType } from '../core/index.ts';
import { guard } from '../guard.ts';
import type { CallOnTheWay, CallsOnTheWay } from './waiting.ts';

/** Most bytes of a body kept for its preview. */
const MAX_PREVIEW_BYTES = 64 * 1024;

export type HttpCall = {
  /** The SDK's session when the call began. */
  session: number;
  method: string;
  url: string;
  statusCode: number | null;
  durationMs: number;
  reqBytes: number | null;
  resBytes: number | null;
  reqHeaders: Record<string, string>;
  resHeaders: Record<string, string>;
  reqBody: string | null;
  resBody: string | null;
  /** `fetch` gets its answer as a blob, whose text is read apart: it comes later, or never. */
  readBody?: (done: (text: string) => void) => void;
};

export type XhrHookOptions = {
  /** Called once per finished request. Throwing never reaches the app. */
  record: (call: HttpCall) => void;
  now: () => number;
  session: () => number;
  /** Where each call is from when it goes out until it ends. */
  onTheWay?: Pick<CallsOnTheWay, 'add' | 'delete'>;
  captureBodies: boolean;
  /** `true` for a request that must not be listed (the SDK's own, the bundler's). */
  ignore?: (url: string) => boolean;
};

type Pending = CallOnTheWay & {
  headers: Record<string, string>;
  reqBody: string | null;
  reqBytes: number | null;
  /** `send` ran: the next `loadend` closes this call. */
  sent: boolean;
};

type XhrTarget = {
  status?: number;
  responseType?: string;
  responseText?: string;
  response?: unknown;
  getAllResponseHeaders?: () => string;
  getResponseHeader?: (name: string) => string | null | undefined;
  addEventListener?: (type: string, listener: () => void) => void;
};

type Proto = {
  open: (...args: unknown[]) => unknown;
  send: (body?: unknown) => unknown;
  setRequestHeader: (name: string, value: string) => unknown;
};

/** Most of a body counted one by one; the size of a longer one is only informative. */
const MAX_COUNTED = 64 * 1024;

/** UTF-8 bytes of `text`; past `MAX_COUNTED`, estimated from the part that was counted. */
export function utf8Length(text: string): number {
  const length = text.length;
  const end = Math.min(length, MAX_COUNTED);
  let bytes = 0;
  let i = 0;
  for (; i < end; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i++;
      } else {
        // Lone high surrogate encodes as U+FFFD (3 UTF-8 bytes) without skipping the next code unit.
        bytes += 3;
      }
    } else bytes += 3;
  }
  return i >= length ? bytes : Math.round((bytes * length) / i);
}

function sizeOf(body: unknown): number | null {
  if (body === null || body === undefined) return null;
  if (typeof body === 'string') return utf8Length(body);
  const { byteLength, size } = body as { byteLength?: unknown; size?: unknown };
  if (typeof byteLength === 'number') return byteLength;
  return typeof size === 'number' ? size : null;
}

function parseHeaders(text: string | null | undefined): Record<string, string> {
  if (!text) return {};
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    out[name] = name in out ? `${out[name]}, ${value}` : value;
  }
  return out;
}

type BlobLike = { size: number; slice: (start: number, end: number) => unknown };
type Reader = { result: unknown; onload: (() => void) | null; readAsText: (blob: unknown) => void };

const isBlob = (value: unknown): value is BlobLike =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as BlobLike).size === 'number' &&
  typeof (value as BlobLike).slice === 'function';

/** The start of `blob` as text. It reads a view of its own: the app's blob stays as it was. */
function readStart(blob: BlobLike, done: (text: string) => void): void {
  const Reader = (globalThis as { FileReader?: new () => Reader }).FileReader;
  if (!Reader) return;
  const reader = new Reader();
  const cut = blob.size > MAX_PREVIEW_BYTES;
  const part = cut ? blob.slice(0, MAX_PREVIEW_BYTES) : blob;
  reader.onload = () =>
    guard(() => {
      if (typeof reader.result !== 'string') return;
      // The cut may fall inside a character.
      done(cut ? reader.result.replace(/\uFFFD+$/, '') : reader.result);
    }, undefined);
  reader.readAsText(part);
}

const clipBytes = (text: string) => clip(text, MAX_PREVIEW_BYTES);

/** It is 0 until the headers arrive, and for good when they never do. */
const statusOf = ({ status }: { status?: unknown }): number | null =>
  typeof status === 'number' && status > 0 ? status : null;

/**
 * Patches `XMLHttpRequest`'s prototype: in React Native `fetch`, axios and most libraries go
 * through it. Every original runs first-class (same arguments, same `this`, same result or
 * error); the SDK only watches. A failure while recording never reaches the app. Returns the
 * function that puts the originals back, or, if the app patched after us, just stops recording.
 */
export function installXhrHook(
  options: XhrHookOptions,
  xhr: { prototype: object } | undefined = (
    globalThis as { XMLHttpRequest?: { prototype: object } }
  ).XMLHttpRequest
): () => void {
  if (!xhr) return () => undefined;
  const proto = xhr.prototype as Proto;
  const { open, send, setRequestHeader } = proto;
  const calls = new WeakMap<object, Pending>();
  /** Objects already listened to: an app may reuse one `XMLHttpRequest` for many requests. */
  const listened = new WeakSet<object>();
  let active = true;

  const hooks: Proto = {
    open(this: object, ...args: unknown[]) {
      guard(() => {
        leave(this);
        if (active && !options.ignore?.(String(args[1] ?? ''))) {
          calls.set(this, {
            method: String(args[0] ?? 'GET').toUpperCase(),
            url: String(args[1] ?? ''),
            session: options.session(),
            headers: {},
            at: 0,
            reqBody: null,
            reqBytes: null,
            sent: false,
          });
        } else {
          // Drop any previous unsent open() on a reused XHR so ignored requests never log a stale URL.
          calls.delete(this);
        }
      }, undefined);
      return open.apply(this, args);
    },
    setRequestHeader(this: object, name: string, value: string) {
      guard(() => {
        const call = calls.get(this);
        if (call) call.headers[String(name).toLowerCase()] = String(value);
      }, undefined);
      return setRequestHeader.call(this, name, value);
    },
    send(this: object, body?: unknown) {
      guard(() => {
        const call = active ? calls.get(this) : undefined;
        if (call) watch(this, call, body);
      }, undefined);
      try {
        return send.call(this, body);
      } catch (error) {
        // It never went out, and nobody will say that it ended.
        guard(() => leave(this), undefined);
        throw error;
      }
    },
  };

  /** What this object was on before, if anything, is no longer on its way. */
  function leave(self: object) {
    const call = calls.get(self);
    if (call) options.onTheWay?.delete(call);
  }

  function watch(self: object, call: Pending, body: unknown) {
    call.at = options.now();
    call.reqBytes = sizeOf(body);
    if (
      options.captureBodies &&
      typeof body === 'string' &&
      isTextContentType(call.headers['content-type'])
    ) {
      call.reqBody = clipBytes(body);
    }
    const target = self as XhrTarget;
    call.sent = true;
    call.soFar = () => ({
      status: statusOf(target),
      contentType: target.getResponseHeader?.('content-type') ?? null,
    });
    options.onTheWay?.add(call);
    if (listened.has(self)) return;
    listened.add(self);
    target.addEventListener?.('loadend', () => {
      // The call this object is on now, never one of its earlier requests.
      const current = calls.get(self);
      if (!current?.sent) return;
      calls.delete(self);
      guard(() => {
        options.onTheWay?.delete(current);
        if (active) finish(target, current);
      }, undefined);
    });
  }

  function finish(target: XhrTarget, call: Pending) {
    const status = statusOf(target);
    const resHeaders =
      options.captureBodies || status !== null
        ? parseHeaders(target.getAllResponseHeaders?.())
        : {};
    const length = Number(resHeaders['content-length']);
    let resBody: string | null = null;
    let resBytes: number | null =
      Number.isFinite(length) && resHeaders['content-length'] ? length : null;
    if (
      options.captureBodies &&
      (target.responseType === '' ||
        target.responseType === 'text' ||
        target.responseType === undefined) &&
      isTextContentType(resHeaders['content-type'])
    ) {
      const text = target.responseText;
      if (typeof text === 'string') {
        resBody = clipBytes(text);
        resBytes ??= utf8Length(text);
      }
    }
    let readBody: HttpCall['readBody'];
    if (
      options.captureBodies &&
      target.responseType === 'blob' &&
      isTextContentType(resHeaders['content-type'])
    ) {
      const blob = target.response;
      if (isBlob(blob) && blob.size > 0) {
        resBytes ??= blob.size;
        readBody = (done) => guard(() => readStart(blob, done), undefined);
      }
    }
    options.record({
      session: call.session,
      method: call.method,
      url: call.url,
      statusCode: status,
      durationMs: options.now() - call.at,
      reqBytes: call.reqBytes,
      resBytes,
      reqHeaders: call.headers,
      resHeaders,
      reqBody: call.reqBody,
      resBody,
      readBody,
    });
  }

  proto.open = hooks.open;
  proto.setRequestHeader = hooks.setRequestHeader;
  proto.send = hooks.send;
  return () => {
    active = false;
    if (proto.open === hooks.open) proto.open = open;
    if (proto.setRequestHeader === hooks.setRequestHeader)
      proto.setRequestHeader = setRequestHeader;
    if (proto.send === hooks.send) proto.send = send;
  };
}
