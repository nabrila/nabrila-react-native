import { clip, isTextContentType } from '../core/index.ts';
import { guard } from '../guard.ts';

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
};

export type XhrHookOptions = {
  /** Called once per finished request. Throwing never reaches the app. */
  record: (call: HttpCall) => void;
  now: () => number;
  session: () => number;
  captureBodies: boolean;
  /** `true` for a request that must not be listed (the SDK's own, the bundler's). */
  ignore?: (url: string) => boolean;
};

type Pending = {
  session: number;
  method: string;
  url: string;
  headers: Record<string, string>;
  startedAt: number;
  reqBody: string | null;
  reqBytes: number | null;
  /** `send` ran: the next `loadend` closes this call. */
  sent: boolean;
};

type Proto = {
  open: (...args: unknown[]) => unknown;
  send: (body?: unknown) => unknown;
  setRequestHeader: (name: string, value: string) => unknown;
};

export function utf8Length(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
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
  return bytes;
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

const clipBytes = (text: string) => clip(text, MAX_PREVIEW_BYTES);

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
        if (active && !options.ignore?.(String(args[1] ?? ''))) {
          calls.set(this, {
            method: String(args[0] ?? 'GET').toUpperCase(),
            url: String(args[1] ?? ''),
            session: options.session(),
            headers: {},
            startedAt: 0,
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
      return send.call(this, body);
    },
  };

  function watch(self: object, call: Pending, body: unknown) {
    call.startedAt = options.now();
    call.reqBytes = sizeOf(body);
    if (
      options.captureBodies &&
      typeof body === 'string' &&
      isTextContentType(call.headers['content-type'])
    ) {
      call.reqBody = clipBytes(body);
    }
    const target = self as {
      status?: number;
      responseType?: string;
      responseText?: string;
      getAllResponseHeaders?: () => string;
      addEventListener?: (type: string, listener: () => void) => void;
    };
    call.sent = true;
    if (listened.has(self)) return;
    listened.add(self);
    target.addEventListener?.('loadend', () => {
      // The call this object is on now, never one of its earlier requests.
      const current = calls.get(self);
      if (!current?.sent) return;
      calls.delete(self);
      guard(() => {
        if (active) finish(target, current);
      }, undefined);
    });
  }

  function finish(
    target: {
      status?: number;
      responseType?: string;
      responseText?: string;
      getAllResponseHeaders?: () => string;
    },
    call: Pending
  ) {
    const status = typeof target.status === 'number' && target.status > 0 ? target.status : null;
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
    options.record({
      session: call.session,
      method: call.method,
      url: call.url,
      statusCode: status,
      durationMs: options.now() - call.startedAt,
      reqBytes: call.reqBytes,
      resBytes,
      reqHeaders: call.headers,
      resHeaders,
      reqBody: call.reqBody,
      resBody,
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
