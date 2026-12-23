import { isTextContentType } from '../core/index.ts';
import { guard } from '../guard.ts';
import type { HttpCall, XhrHookOptions } from './xhr.ts';

/** Most bytes of a request body kept for its preview, as for `XMLHttpRequest`. */
const MAX_PREVIEW_BYTES = 64 * 1024;

type ResponseLike = { status?: unknown; headers?: { get?: (name: string) => unknown } };
type RequestClass = { prototype: { start?: unknown } };
/** The JS side of Expo's native fetch module, as `requireNativeModule('ExpoFetchModule')` returns it. */
export type ExpoFetchModuleLike = { NativeRequest?: RequestClass };

/** What is known of a call when it starts; the rest comes with the answer. */
type Started = Pick<
  HttpCall,
  'session' | 'method' | 'url' | 'reqHeaders' | 'reqBytes' | 'reqBody'
> & { at: number };

/**
 * Expo's native fetch module, when the app has it. `expo/fetch` reads it from the same place, so
 * the SDK never imports `expo`: an app without Expo simply has none.
 */
export function expoFetchModule(): ExpoFetchModuleLike | undefined {
  return (globalThis as { expo?: { modules?: { ExpoFetchModule?: ExpoFetchModuleLike } } }).expo
    ?.modules?.ExpoFetchModule;
}

/** `[name, value]` pairs, as `expo/fetch` hands them to the native side. */
function headersOf(value: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!Array.isArray(value)) return out;
  for (const pair of value) {
    if (!Array.isArray(pair) || pair.length < 2) continue;
    const name = String(pair[0]).toLowerCase();
    out[name] = name in out ? `${out[name]}, ${String(pair[1])}` : String(pair[1]);
  }
  return out;
}

function previewOf(body: unknown, contentType: string | undefined): string | null {
  if (!(body instanceof Uint8Array) || !isTextContentType(contentType)) return null;
  // Hermes has `TextDecoder`; the build's types (no DOM) do not name it.
  type Decoding = new () => { decode(bytes: Uint8Array): string };
  const Decoder = (globalThis as { TextDecoder?: Decoding }).TextDecoder;
  return Decoder ? new Decoder().decode(body.subarray(0, MAX_PREVIEW_BYTES)) : null;
}

/**
 * Watches Expo's native fetch (`expo/fetch`), which recent Expo versions also make the app's
 * global `fetch`, and which does not go through `XMLHttpRequest`. Every request of it passes
 * through the module's `NativeRequest`: the SDK wraps that class (to learn which response belongs
 * to each request) and its `start` (to learn the URL and time it), never the `fetch` the app
 * holds. So a call is seen even when the app kept its own copy of `fetch` before the SDK started,
 * and what the app gets back does not change: same objects, same promise, same errors.
 *
 * The call is recorded when the answer's headers arrive. The response body is a stream the app
 * reads at its own pace, so the SDK never reads it. Returns the function that puts everything back.
 */
export function installExpoFetchHook(
  options: XhrHookOptions,
  module: ExpoFetchModuleLike | undefined = expoFetchModule()
): () => void {
  const Request = module?.NativeRequest;
  const proto = Request?.prototype;
  const start = proto?.start;
  if (!module || !Request || !proto || typeof start !== 'function') return () => undefined;
  let active = true;
  const responses = new WeakMap<object, ResponseLike>();

  // `expo/fetch` builds each request with the response it will fill: `new NativeRequest(response)`.
  const Wrapped = new Proxy(Request as unknown as new (...args: unknown[]) => object, {
    construct(target, args, newTarget) {
      const request = Reflect.construct(target, args, newTarget) as object;
      const response = args[0];
      if (active && typeof response === 'object' && response !== null) {
        responses.set(request, response as ResponseLike);
      }
      return request;
    },
  });

  function begin(args: unknown[]): Started | null {
    const url = String(args[0] ?? '');
    if (!active || options.ignore?.(url)) return null;
    const init = (args[1] ?? {}) as { method?: unknown; headers?: unknown };
    const reqHeaders = headersOf(init.headers);
    const body = args[2];
    return {
      session: options.session(),
      method: String(init.method ?? 'GET').toUpperCase(),
      url,
      at: options.now(),
      reqHeaders,
      reqBytes: body instanceof Uint8Array ? body.byteLength : null,
      reqBody: options.captureBodies ? previewOf(body, reqHeaders['content-type']) : null,
    };
  }

  function finish({ at, ...call }: Started, response: ResponseLike | undefined) {
    const status =
      typeof response?.status === 'number' && response.status > 0 ? response.status : null;
    const resHeaders: Record<string, string> = {};
    for (const name of ['content-type', 'content-length']) {
      const value = response?.headers?.get?.(name);
      if (typeof value === 'string') resHeaders[name] = value;
    }
    const length = Number(resHeaders['content-length']);
    options.record({
      ...call,
      statusCode: status,
      durationMs: options.now() - at,
      resHeaders,
      resBytes: resHeaders['content-length'] && Number.isFinite(length) ? length : null,
      resBody: null,
    });
  }

  function hooked(this: object, ...args: unknown[]): unknown {
    const call = guard(() => begin(args), null);
    const result = (start as (...a: unknown[]) => unknown).apply(this, args);
    if (call === null) return result;
    guard(() => options.onTheWay?.add(call), undefined);
    const done = (response: ResponseLike | undefined) =>
      guard(() => {
        options.onTheWay?.delete(call);
        if (active) finish(call, response);
      }, undefined);
    // Watches a copy of the promise: the app's own promise and its errors stay untouched.
    Promise.resolve(result).then(
      () => done(responses.get(this)),
      () => done(undefined)
    );
    return result;
  }

  const holder = module as { NativeRequest?: unknown };
  try {
    proto.start = hooked;
    holder.NativeRequest = Wrapped;
  } catch {
    // A module that does not let itself be changed: no Expo calls, never a broken app.
    try {
      if (proto.start === hooked) proto.start = start;
    } catch {
      // Nothing else to undo.
    }
    return () => undefined;
  }
  return () => {
    active = false;
    try {
      if (proto.start === hooked) proto.start = start;
      if (holder.NativeRequest === Wrapped) holder.NativeRequest = Request;
    } catch {
      // Undoing is best effort.
    }
  };
}
