import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { formatArgs, installConsoleHook } from '../hooks/console';
import { installErrorHook } from '../hooks/errors';
import { CallsOnTheWay } from '../hooks/waiting';
import { installXhrHook, type HttpCall } from '../hooks/xhr';

const fakeConsole = () =>
  ({
    log: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(() => 'kept'),
    debug: jest.fn(),
  }) as unknown as Console & Record<'log' | 'info' | 'warn' | 'error' | 'debug', jest.Mock>;

describe('console hook', () => {
  it('records every level and always calls the original', () => {
    const target = fakeConsole();
    const originals = { ...target };
    const record = jest.fn();
    const undo = installConsoleHook(record, target);
    target.log('a', { b: 1 });
    target.warn('w');
    expect(target.error('boom', new Error('x'))).toBe('kept');
    expect(originals.log).toHaveBeenCalledWith('a', { b: 1 });
    expect(originals.warn).toHaveBeenCalledWith('w');
    expect(record).toHaveBeenNthCalledWith(1, 'info', 'a {"b":1}', undefined);
    expect(record).toHaveBeenNthCalledWith(2, 'warn', 'w', undefined);
    expect(record.mock.calls[2]?.[0]).toBe('error');
    expect(String(record.mock.calls[2]?.[2])).toContain('Error: x');
    undo();
  });

  it('still calls the original when recording throws, and does not record its own logs', () => {
    const target = fakeConsole();
    const original = target.log;
    const record = jest.fn(() => {
      target.log('inside');
      throw new Error('recorder broke');
    });
    installConsoleHook(record, target);
    // The SDK counts its own error and warns once in development; the app sees nothing.
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(() => target.log('hi')).not.toThrow();
    } finally {
      warn.mockRestore();
    }
    expect(original).toHaveBeenCalledTimes(2);
    expect(record).toHaveBeenCalledTimes(1);
  });

  it('restores the originals, unless the app wrapped console afterwards', () => {
    const target = fakeConsole();
    const original = target.log;
    installConsoleHook(jest.fn(), target)();
    expect(target.log).toBe(original);

    const record = jest.fn();
    const undo = installConsoleHook(record, target);
    const wrapped = (target.log = jest.fn());
    undo();
    expect(target.log).toBe(wrapped);
  });

  it('formats arguments', () => {
    expect(formatArgs(['a', 1, null, undefined]).message).toBe('a 1 null undefined');
  });
});

describe('error hook', () => {
  type Handler = (error: unknown, isFatal?: boolean) => void;
  const original = (globalThis as { ErrorUtils?: unknown }).ErrorUtils;
  let handler: Handler | undefined;
  const install = (previous: Handler) => {
    handler = previous;
    (globalThis as { ErrorUtils?: unknown }).ErrorUtils = {
      getGlobalHandler: () => handler,
      setGlobalHandler: (h: Handler) => void (handler = h),
    };
  };
  afterEach(() => {
    (globalThis as { ErrorUtils?: unknown }).ErrorUtils = original;
  });

  it('records the error and hands it on to the previous handler, then restores it', () => {
    const previous = jest.fn();
    install(previous);
    const record = jest.fn();
    const hook = installErrorHook(record);
    expect(handler).not.toBe(previous);
    handler?.(new TypeError('bad'), true);
    expect(record).toHaveBeenCalledWith('error', 'TypeError: bad', expect.any(String));
    expect(previous).toHaveBeenCalledWith(expect.any(TypeError), true);
    hook.uninstall();
    expect(handler).toBe(previous);
  });

  it('calls the previous handler even when recording throws', () => {
    const previous = jest.fn();
    install(previous);
    installErrorHook(() => {
      throw new Error('recorder broke');
    });
    expect(() => handler?.('x')).not.toThrow();
    expect(previous).toHaveBeenCalledTimes(1);
  });

  it('chains again when the app replaced the handler, and records a chained error once', () => {
    install(jest.fn());
    const record = jest.fn();
    const hook = installErrorHook(record);
    const first = handler;
    const appHandler = jest.fn((error: unknown, fatal?: boolean) => first?.(error, fatal));
    handler = appHandler;
    hook.ensure();
    expect(handler).not.toBe(appHandler);
    handler?.(new Error('again'));
    expect(appHandler).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledTimes(1);
  });

  it('does nothing when there is no ErrorUtils', () => {
    (globalThis as { ErrorUtils?: unknown }).ErrorUtils = undefined;
    expect(() => installErrorHook(jest.fn()).uninstall()).not.toThrow();
  });
});

class FakeXhr {
  static opened: unknown[][] = [];
  status = 0;
  responseType = '';
  responseText = '';
  headers = '';
  listeners: Array<() => void> = [];
  open(...args: unknown[]) {
    FakeXhr.opened.push(args);
    return 'opened';
  }
  setRequestHeader(_name: string, _value: string) {}
  send(_body?: unknown) {
    return 'sent';
  }
  addEventListener(_type: string, listener: () => void) {
    this.listeners.push(listener);
  }
  getAllResponseHeaders() {
    return this.headers;
  }
  contentType: string | null = null;
  getResponseHeader(_name: string) {
    return this.contentType;
  }
  finish(status: number) {
    this.status = status;
    for (const listener of this.listeners) listener();
  }
}

describe('XMLHttpRequest hook', () => {
  const originals = { open: FakeXhr.prototype.open, send: FakeXhr.prototype.send };
  const hook = (record: (call: HttpCall) => void, captureBodies = false) =>
    installXhrHook({ record, now: () => 1000, session: () => 3, captureBodies }, FakeXhr);

  it('records the call, passes everything to the original and restores the prototype', () => {
    const calls: HttpCall[] = [];
    const undo = hook((call) => calls.push(call));
    const xhr = new FakeXhr();
    expect(xhr.open('post', 'https://api.test/pay?token=abc')).toBe('opened');
    xhr.setRequestHeader('Authorization', 'Bearer secret-secret');
    expect(xhr.send('{"a":1}')).toBe('sent');
    xhr.headers = 'Content-Type: application/json\r\nContent-Length: 12\r\n';
    xhr.finish(201);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      method: 'POST',
      url: 'https://api.test/pay?token=abc',
      statusCode: 201,
      session: 3,
      reqBytes: 7,
      resBytes: 12,
      reqBody: null,
      resBody: null,
    });
    undo();
    expect(FakeXhr.prototype.open).toBe(originals.open);
    expect(FakeXhr.prototype.send).toBe(originals.send);
  });

  it('records each request of a reused object once, with its own URL', () => {
    const calls: HttpCall[] = [];
    const undo = hook((call) => calls.push(call));
    const xhr = new FakeXhr();
    for (const url of ['https://api.test/1', 'https://api.test/2', 'https://api.test/3']) {
      xhr.open('GET', url);
      xhr.send();
      xhr.finish(200);
    }
    expect(calls.map((call) => call.url)).toEqual([
      'https://api.test/1',
      'https://api.test/2',
      'https://api.test/3',
    ]);
    expect(xhr.listeners).toHaveLength(1);
    undo();
  });

  it('reports a failed request without a status and keeps bodies only when asked', () => {
    const calls: HttpCall[] = [];
    const undo = hook((call) => calls.push(call), true);
    const xhr = new FakeXhr();
    xhr.open('POST', 'https://api.test/x');
    xhr.setRequestHeader('content-type', 'application/json');
    xhr.send('{"password":"p"}');
    xhr.responseText = '{"ok":true}';
    xhr.headers = 'content-type: application/json';
    xhr.finish(0);
    expect(calls[0]).toMatchObject({
      statusCode: null,
      reqBody: '{"password":"p"}',
      resBody: '{"ok":true}',
    });
    undo();
  });

  it('reads the answer of `fetch`, a blob, without touching it', () => {
    const slices: unknown[][] = [];
    const read: unknown[] = [];
    class FakeReader {
      result: unknown = null;
      onload: (() => void) | null = null;
      readAsText(blob: unknown) {
        read.push(blob);
        this.result = '{"address":null}\uFFFD';
        this.onload?.();
      }
    }
    const saved = globalThis.FileReader;
    (globalThis as { FileReader?: unknown }).FileReader = FakeReader;
    const answer = (size: number, contentType: string, captureBodies = true) => {
      const calls: HttpCall[] = [];
      const undo = hook((call) => calls.push(call), captureBodies);
      const xhr = new FakeXhr() as FakeXhr & { response?: unknown };
      xhr.open('GET', 'https://api.test/orders');
      xhr.responseType = 'blob';
      xhr.send();
      const slice = (...args: unknown[]) => (slices.push(args), 'part');
      xhr.response = { size, slice };
      xhr.headers = `content-type: ${contentType}`;
      xhr.finish(200);
      undo();
      const bodies: string[] = [];
      calls[0]?.readBody?.((text) => bodies.push(text));
      return { call: calls[0], bodies, blob: xhr.response };
    };
    try {
      const small = answer(16, 'application/json');
      expect(small.call).toMatchObject({ resBody: null, resBytes: 16 });
      expect(small.bodies).toEqual(['{"address":null}\uFFFD']);
      expect(read).toEqual([small.blob]);
      // A long one is read only from its start, and a character cut in half is left out.
      expect(answer(70_000, 'application/json').bodies).toEqual(['{"address":null}']);
      expect(slices).toEqual([[0, 65_536]]);
      expect(answer(16, 'image/png').call?.readBody).toBeUndefined();
      expect(answer(16, 'application/json', false).call?.readBody).toBeUndefined();
      expect(read).toHaveLength(2);
    } finally {
      globalThis.FileReader = saved;
    }
  });

  it('never breaks the app: a failing recorder is ignored and the original error still propagates', () => {
    const undo = hook(() => {
      throw new Error('recorder broke');
    });
    const xhr = new FakeXhr();
    xhr.open('GET', 'https://api.test/');
    expect(() => {
      xhr.send();
      xhr.finish(200);
    }).not.toThrow();
    undo();

    class Down extends FakeXhr {
      override send(): string {
        throw new Error('network down');
      }
    }
    const failing = installXhrHook(
      { record: jest.fn(), now: () => 0, session: () => 0, captureBodies: false },
      Down
    );
    const down = new Down();
    down.open('GET', 'https://api.test/');
    expect(() => down.send()).toThrow('network down');
    failing();
  });

  describe('while a call is on its way', () => {
    let clock = 0;
    const onTheWay = new CallsOnTheWay();
    const watching = (record: (call: HttpCall) => void = jest.fn()) =>
      installXhrHook(
        { record, onTheWay, now: () => clock, session: () => 3, captureBodies: false },
        FakeXhr
      );
    /** What a report opened now would tell. */
    const told = () =>
      onTheWay
        .waiting(clock)
        .map(({ call, status }) => [call.method, call.url, clock - call.at, status]);
    const send = (url: string) => {
      const xhr = new FakeXhr();
      xhr.open('get', url);
      xhr.send();
      return xhr;
    };
    beforeEach(() => {
      clock = 0;
      onTheWay.clear();
    });

    it('is told once somebody has waited for it, and no longer when it ends', () => {
      const undo = watching();
      const stuck = send('https://api.test/orders');
      const quick = send('https://api.test/me');
      clock = 200;
      quick.finish(200);
      expect(told()).toEqual([]);
      clock = 9000;
      expect(told()).toEqual([['GET', 'https://api.test/orders', 9000, null]]);
      // Its headers came, and the rest of the body has not.
      stuck.status = 200;
      expect(told()).toEqual([['GET', 'https://api.test/orders', 9000, 200]]);
      stuck.finish(200);
      expect(told()).toEqual([]);
      undo();
    });

    it('never waits for a call that did not go out or was opened again', () => {
      class Down extends FakeXhr {
        override send(): string {
          throw new Error('network down');
        }
      }
      const undoDown = installXhrHook(
        { record: jest.fn(), onTheWay, now: () => clock, session: () => 0, captureBodies: false },
        Down
      );
      const down = new Down();
      down.open('GET', 'https://api.test/down');
      expect(() => down.send()).toThrow('network down');
      undoDown();
      const undo = watching();
      const xhr = send('https://api.test/first');
      xhr.open('GET', 'https://api.test/second');
      xhr.send();
      clock = 2000;
      expect(told()).toEqual([['GET', 'https://api.test/second', 2000, null]]);
      undo();
    });

    it('leaves out the channels an app keeps open, and never piles up', () => {
      const undo = watching();
      send('https://api.test/forever');
      clock = 5 * 60_000 + 1;
      const events = send('https://api.test/events');
      events.status = 200;
      events.contentType = 'text/event-stream; charset=utf-8';
      clock += 2000;
      expect(told()).toEqual([]);
      for (let i = 0; i < 200; i++) send(`https://api.test/${i}`);
      clock += 2000;
      expect(told().map(([, url]) => url)).toEqual(
        Array.from({ length: 10 }, (_, i) => `https://api.test/${190 + i}`)
      );
      undo();
    });
  });
});
