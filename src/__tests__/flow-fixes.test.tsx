import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Button, Pressable, Text } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { MarkStep } from '../flow/MarkStep';
import { stepsBetween } from '../flow/annotations';
import { AnnotationCanvas } from '../flow/AnnotationCanvas';
import type { Annotation } from '../flow/annotations';
import { fakeNative, makeRuntime } from '../__mocks__/fixtures';
import { parseManifest } from '../engine/report-schema';
import { flowStrings } from '../flow-strings';
import { devScriptUrl, isIgnoredUrl } from '../hooks/ignored-urls';
import { installXhrHook, type HttpCall } from '../hooks/xhr';
import { glance, lines, summarize } from '../flow/summary';
import { EventBuffer } from '../core/index';
import { stop } from '../lifecycle';
import { Nabrila } from '../Nabrila';
import { NabrilaScope, recordTouch, settleTouch } from '../NabrilaScope';
import { NabrilaRuntime } from '../runtime';
import { fiberOfEvent, resolveTap, type FiberLike } from '../tap-resolver';
import type { Spec } from '../NativeNabrila';
import type { GestureResponderEvent } from 'react-native';

let mockCurrent: Spec = fakeNative().native;
jest.mock('../NativeNabrila', () => ({
  __esModule: true,
  get default() {
    return mockCurrent;
  },
}));

const s = flowStrings('en');
const KEY = { appKey: 'nbr_test', enabled: true, endpoint: 'https://nabrila.test' };

beforeEach(() => {
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  stop();
  jest.restoreAllMocks();
});

describe('the report says what happened up to the capture', () => {
  it('leaves out the taps and logs made inside the flow, and the summary matches the manifest', async () => {
    const fake = fakeNative();
    mockCurrent = fake.native;
    Nabrila.start(KEY);
    await render(
      <NabrilaScope>
        <Text>app</Text>
      </NabrilaScope>
    );
    const runtime = NabrilaRuntime.current as NabrilaRuntime;
    for (const x of [0.1, 0.2, 0.3])
      runtime.recordTap({ xNorm: x, yNorm: 0.5, targetHint: 'Before' });
    let promise = Promise.resolve<unknown>(null);
    await act(async () => {
      promise = Nabrila.open();
    });
    await screen.findByLabelText(s.next);
    // The flow's own taps never reach the recorder: its screens are not under the touch listener.
    let node = screen.getByLabelText(s.next).parent;
    while (node) {
      expect(node.props.onTouchStartCapture).toBeUndefined();
      node = node.parent;
    }
    // And whatever is recorded while it is open (a log, a tap) is dropped.
    runtime.recordTap({ xNorm: 0.9, yNorm: 0.9, targetHint: 'Next' });
    console.log('a log the flow made');
    await fireEvent.press(screen.getByLabelText(s.next));
    expect(screen.getByText('3 taps, 0 screens and 0 server calls')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText(s.send));
    await screen.findByText(s.linkReady);
    const manifest = parseManifest(JSON.parse(fake.seals[0]?.manifestJson ?? '{}'));
    expect(manifest?.events.filter((e) => e.kind === 'tap')).toHaveLength(3);
    expect(manifest?.events.filter((e) => e.kind === 'log')).toHaveLength(0);
    await fireEvent.press(screen.getByLabelText(s.close));
    await promise;
    // Recording starts again once the flow is closed.
    runtime.recordTap({ xNorm: 0.5, yNorm: 0.5, targetHint: 'After' });
    expect(runtime.buffer.toJson().filter((e) => e.kind === 'tap')).toHaveLength(4);
  });
});

describe('what a tap touched', () => {
  const fiberOf = (testID: string): FiberLike =>
    (screen.getByTestId(testID) as unknown as { unstable_fiber: FiberLike }).unstable_fiber;

  it('names a Button by its title from the host view and the text', async () => {
    await render(<Button testID="button" title="Log something" onPress={() => {}} />);
    expect(resolveTap(fiberOf('button')).hint).toBe('Log something');
    const text = screen.getByText('Log something') as unknown as { unstable_fiber: FiberLike };
    expect(resolveTap(text.unstable_fiber).hint).toBe('Log something');
  });

  it('records the hint of a touch through recordTouch, from either place React keeps the fiber', async () => {
    await render(<Button testID="button" title="Log something" onPress={() => {}} />);
    const fiber = fiberOf('button');
    const runtime = makeRuntime(fakeNative().native);
    const nativeEvent = { pageX: 10, pageY: 10 };
    recordTouch({ _targetInst: fiber, nativeEvent } as unknown as GestureResponderEvent, runtime);
    recordTouch(
      {
        target: { __internalInstanceHandle: fiber },
        nativeEvent,
      } as unknown as GestureResponderEvent,
      runtime
    );
    recordTouch({ nativeEvent } as unknown as GestureResponderEvent, runtime);
    const hints = runtime.buffer.toJson().map((e) => e.targetHint);
    expect(hints).toEqual(['Log something', 'Log something', null]);
    expect(fiberOfEvent({ _targetInst: null, target: null })).toBeNull();
  });

  it('tells a finger that dragged something from one that tapped it', async () => {
    const runtime = makeRuntime(fakeNative().native);
    const at = (identifier: string, pageX: number, pageY: number) =>
      ({ nativeEvent: { identifier, pageX, pageY } }) as unknown as GestureResponderEvent;
    // Two fingers at once, one of them only a little shaky.
    recordTouch(at('1', 100, 400), runtime);
    recordTouch(at('2', 200, 400), runtime);
    settleTouch(at('1', 103, 250), false);
    settleTouch(at('2', 206, 404), false);
    // A list takes the finger as soon as it knows.
    recordTouch(at('1', 100, 400), runtime);
    settleTouch(at('1', 100, 408), true);
    recordTouch(at('1', 100, 400), runtime);
    settleTouch(at('1', 100, 401), true);
    settleTouch(at('1', 100, 900), false);
    const swipes = runtime.buffer.toJson().map((event) => event.swipe);
    expect(swipes).toEqual(['up', undefined, 'down', undefined]);
  });
});

describe("requests that are not the app's", () => {
  const dev = 'http://10.0.2.2:8081/index.bundle?platform=android&dev=true';
  const options = { endpoint: 'https://nabrila.com', scriptUrl: dev };

  it("ignores the SDK's own server and the bundler's tooling", () => {
    expect(isIgnoredUrl('https://nabrila.com/api/v1/reports', options)).toBe(true);
    for (const path of ['symbolicate', 'logs', 'message', 'status', 'index.bundle?x=1', 'a.map']) {
      expect(isIgnoredUrl(`http://10.0.2.2:8081/${path}`, options)).toBe(true);
      expect(isIgnoredUrl(`http://localhost:8081/${path}`, options)).toBe(true);
    }
  });

  it("keeps the app's own calls, even to the same machine", () => {
    expect(isIgnoredUrl('https://api.test/symbolicate', options)).toBe(false);
    expect(isIgnoredUrl('http://localhost:3000/symbolicate', options)).toBe(false);
    expect(isIgnoredUrl('http://localhost:8081/api/todos', options)).toBe(false);
    expect(isIgnoredUrl('http://localhost:8081/symbolicate', { ...options, scriptUrl: null })).toBe(
      false
    );
    expect(isIgnoredUrl('not a url', options)).toBe(false);
  });

  it('reads the bundler address only in development', () => {
    const modules = { SourceCode: { getConstants: () => ({ scriptURL: dev }) } };
    expect(devScriptUrl(modules, true)).toBe(dev);
    expect(devScriptUrl(modules, false)).toBeNull();
    expect(devScriptUrl({ SourceCode: { scriptURL: dev } }, true)).toBe(dev);
    expect(devScriptUrl({ SourceCode: { scriptURL: 'index.android.bundle' } }, true)).toBeNull();
    expect(devScriptUrl(undefined, true)).toBeNull();
  });

  it('never records an ignored request in the XHR hook', () => {
    class FakeXhr {
      listeners: Array<() => void> = [];
      status = 200;
      open() {}
      send() {}
      setRequestHeader() {}
      addEventListener(_type: string, listener: () => void) {
        this.listeners.push(listener);
      }
      getAllResponseHeaders() {
        return '';
      }
    }
    const calls: HttpCall[] = [];
    const undo = installXhrHook(
      {
        record: (call) => calls.push(call),
        now: () => 1,
        session: () => 0,
        captureBodies: false,
        ignore: (url) => isIgnoredUrl(url, options),
      },
      FakeXhr
    );
    for (const url of ['http://10.0.2.2:8081/symbolicate', 'https://api.test/todos']) {
      const xhr = new FakeXhr();
      (xhr.open as (...a: unknown[]) => void).call(xhr, 'POST', url);
      xhr.send();
      for (const listener of xhr.listeners) listener();
    }
    undo();
    expect(calls.map((c) => c.url)).toEqual(['https://api.test/todos']);
  });
});

describe('singular and plural in what is sent', () => {
  const summary = (taps: number, screens: number, requests: number, logs: number) => ({
    taps,
    screens,
    requests,
    logs,
    bodies: false,
    replaySeconds: null,
    contextKeys: [],
  });

  it('says "1 server call" and "3 server calls" in the three languages', () => {
    const at = (tag: string, n: ReturnType<typeof summary>) => glance(flowStrings(tag), n)[1]?.text;
    expect(at('en', summary(1, 1, 1, 1))).toBe('1 tap, 1 screen and 1 server call');
    expect(at('en', summary(3, 2, 0, 0))).toBe('3 taps, 2 screens and 0 server calls');
    expect(at('es', summary(1, 1, 1, 1))).toBe('1 toque, 1 pantalla y 1 llamada al servidor');
    expect(at('es', summary(0, 2, 5, 0))).toBe('0 toques, 2 pantallas y 5 llamadas al servidor');
    expect(at('pt', summary(1, 1, 1, 1))).toBe('1 toque, 1 tela e 1 chamada ao servidor');
    expect(at('pt', summary(2, 1, 3, 0))).toBe('2 toques, 1 tela e 3 chamadas ao servidor');
  });

  it('does the same in the full list, with its last line', () => {
    const full = (tag: string, n: ReturnType<typeof summary>) =>
      lines(flowStrings(tag), n).find((line) => /\d/.test(line) && !/ s,/.test(line));
    expect(full('en', summary(1, 1, 1, 1))).toBe(
      '1 tap, 1 screen change, 1 network request and 1 log line.'
    );
    expect(full('en', summary(2, 3, 4, 5))).toBe(
      '2 taps, 3 screen changes, 4 network requests and 5 log lines.'
    );
    expect(full('es', summary(1, 1, 1, 1))).toBe(
      '1 toque, 1 cambio de pantalla, 1 solicitud de red y 1 línea de registro.'
    );
    expect(full('pt', summary(2, 2, 2, 2))).toBe(
      '2 toques, 2 trocas de tela, 2 requisições de rede e 2 linhas de log.'
    );
    expect(summarize(new EventBuffer(), null, []).taps).toBe(0);
  });
});

describe('the first point of a stroke', () => {
  it('is the point where the finger came down, before any movement', async () => {
    const changes: Annotation[][] = [];
    await render(
      <AnnotationCanvas
        imageUri={null}
        aspect={0.5}
        annotations={[]}
        tool="pen"
        onChange={(next) => changes.push(next)}
        pointed={null}
        onPoint={() => undefined}
        onBusy={() => undefined}
      />
    );
    const canvas = screen.getByTestId('nabrila-canvas');
    await fireEvent(canvas, 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 200, height: 400 } },
    });
    expect(canvas.props.onStartShouldSetResponder()).toBe(true);
    const at = (x: number, y: number) => ({
      nativeEvent: { touches: [{ locationX: x, locationY: y }] },
    });
    await fireEvent(canvas, 'touchStart', at(60, 100));
    await fireEvent(canvas, 'touchMove', at(160, 300));
    await fireEvent(canvas, 'touchEnd', { nativeEvent: { touches: [] } });
    // The stroke exists from the first touch, and its first point is that touch, not the first move.
    expect(changes[0]).toEqual([{ kind: 'stroke', points: [{ x: 0.3, y: 0.25 }] }]);
    const last = changes[changes.length - 1]?.[0];
    // The long jump is filled with evenly spaced points, from the first touch to the last one.
    const points = last?.kind === 'stroke' ? last.points : [];
    expect(points[0]).toEqual({ x: 0.3, y: 0.25 });
    expect(points[points.length - 1]).toEqual({ x: 0.8, y: 0.75 });
    expect(points.length).toBeGreaterThan(2);
  });
});

it('distinguishes a point from a pan after zooming in', async () => {
  const point = jest.fn();
  await render(
    <AnnotationCanvas
      imageUri={null}
      aspect={1}
      annotations={[]}
      tool="point"
      onChange={() => undefined}
      pointed={null}
      onPoint={point}
      onBusy={() => undefined}
    />
  );
  const canvas = screen.getByTestId('nabrila-canvas');
  await fireEvent(canvas, 'layout', { nativeEvent: { layout: { width: 200, height: 200 } } });
  const touch = (kind: string, ...xs: number[]) =>
    fireEvent(canvas, kind, {
      nativeEvent: { touches: xs.map((locationX) => ({ locationX, locationY: 100 })) },
    });
  await touch('touchStart', 60, 140);
  await touch('touchMove', 20, 180);
  await touch('touchEnd');
  await touch('touchStart', 50);
  await touch('touchEnd');
  expect(point).toHaveBeenCalledWith({ x: 0.375, y: 0.5 });
  await touch('touchStart', 50);
  await touch('touchMove', 90);
  await touch('touchEnd');
  expect(point).toHaveBeenCalledTimes(1);
  await touch('touchStart', 90);
  await touch('touchEnd');
  expect(point).toHaveBeenLastCalledWith({ x: 0.375, y: 0.5 });
});

describe('the first stroke of a drawing session', () => {
  const at = (x: number, y: number) => ({
    nativeEvent: { touches: [{ locationX: x, locationY: y }] },
  });

  function Harness({ seen }: { seen: Annotation[][] }) {
    const [annotations, setAnnotations] = useState<Annotation[]>([]);
    return (
      <MarkStep
        s={s}
        imageUri="file:///tmp/png-1.png"
        aspect={0.5}
        annotations={annotations}
        tool="pen"
        pointed={null}
        onTool={() => undefined}
        onChange={(next) => {
          seen.push(next);
          setAnnotations(next);
        }}
        onPoint={() => undefined}
        onClearPoint={() => undefined}
        onClose={() => undefined}
        onNext={() => undefined}
      />
    );
  }

  it('keeps all its points while the zoom hint is on screen, and does not unmount the hint', async () => {
    const seen: Annotation[][] = [];
    await render(<Harness seen={seen} />);
    const canvas = screen.getByTestId('nabrila-canvas');
    await fireEvent(canvas, 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 200, height: 400 } },
    });
    const hint = screen.getByText(s.zoomHint);
    await fireEvent(canvas, 'touchStart', at(20, 20));
    await fireEvent(canvas, 'touchMove', at(30, 30));
    await fireEvent(canvas, 'touchMove', at(40, 40));
    await fireEvent(canvas, 'touchMove', at(50, 50));
    await fireEvent(canvas, 'touchEnd', { nativeEvent: { touches: [] } });
    // The canvas and the hint are the same nodes after the first touch.
    expect(screen.getByTestId('nabrila-canvas')).toBe(canvas);
    expect(screen.getByText(s.zoomHint)).toBe(hint);
    const stroke = seen[seen.length - 1]?.[0];
    expect(stroke?.kind === 'stroke' && stroke.points).toHaveLength(4);
    expect(stroke?.kind === 'stroke' && stroke.points[0]).toEqual({ x: 0.1, y: 0.05 });
  });

  it('fills a long jump between two events with evenly spaced points', () => {
    const steps = stepsBetween({ x: 0, y: 0 }, { x: 1, y: 0 }, { width: 200, height: 400 });
    expect(steps).toHaveLength(9);
    expect(steps[steps.length - 1]).toEqual({ x: 1, y: 0 });
    expect(
      stepsBetween({ x: 0, y: 0 }, { x: 0.05, y: 0 }, { width: 200, height: 400 })
    ).toHaveLength(1);
  });
});

describe("touches on the SDK's own screens", () => {
  it('are not recorded: the floating button and its glyph, nor the delivered banner', async () => {
    const fake = fakeNative();
    mockCurrent = fake.native;
    Nabrila.start(KEY);
    await render(
      <NabrilaScope>
        <Pressable testID="app" onPress={() => undefined}>
          <Text>Pay</Text>
        </Pressable>
      </NabrilaScope>
    );
    const runtime = NabrilaRuntime.current as NabrilaRuntime;
    const fiberOfNode = (node: unknown) => (node as { unstable_fiber: FiberLike }).unstable_fiber;
    const touch = (fiber: FiberLike) =>
      recordTouch(
        {
          _targetInst: fiber,
          nativeEvent: { pageX: 1, pageY: 1 },
        } as unknown as GestureResponderEvent,
        runtime
      );
    touch(fiberOfNode(screen.getByLabelText(s.floatingButton)));
    touch(fiberOfNode(screen.getByText('!')));
    expect(runtime.buffer.length).toBe(0);
    await act(async () =>
      runtime.setUndelivered([
        {
          id: 'r',
          link: 'https://x/r/r#k=abcd',
          expiresAt: null,
          keyCustodyFailed: false,
          keyStoredOnServer: false,
          keyToken: null,
        },
      ])
    );
    touch(fiberOfNode(screen.getByText(s.deliveredLater)));
    expect(runtime.buffer.length).toBe(0);
    touch(fiberOfNode(screen.getByText('Pay')));
    expect(runtime.buffer.toJson()).toMatchObject([{ kind: 'tap', targetHint: 'Pay' }]);
  });
});
