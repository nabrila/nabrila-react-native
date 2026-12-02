import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Dimensions, I18nManager, PixelRatio, Text } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { fakeNative } from '../__mocks__/fixtures';
import { flowStrings } from '../flow-strings';
import { setStartDeferral, stop } from '../lifecycle';
import { Nabrila } from '../Nabrila';
import { NabrilaScope } from '../NabrilaScope';
import type { Spec } from '../NativeNabrila';

let mockCurrent: Spec = fakeNative().native;
jest.mock('../NativeNabrila', () => ({
  __esModule: true,
  get default() {
    return mockCurrent;
  },
}));

const s = flowStrings('en');
const KEY = { appKey: 'nbr_test', enabled: true, endpoint: 'https://nabrila.test' };
const layout = (width: number, height: number) => ({
  nativeEvent: { layout: { x: 0, y: 0, width, height } },
});
const touch = (x: number, y: number) => ({
  nativeEvent: { touches: [{ locationX: x, locationY: y }] },
});
const lift = { nativeEvent: { touches: [] } };

beforeEach(() => {
  setStartDeferral((work) => work());
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  stop();
  setStartDeferral(null);
  jest.restoreAllMocks();
});

async function open() {
  const fake = fakeNative();
  mockCurrent = fake.native;
  Nabrila.start(KEY);
  await render(
    <NabrilaScope>
      <Text>app</Text>
    </NabrilaScope>
  );
  let promise: Promise<unknown> = Promise.resolve();
  await act(async () => {
    promise = Nabrila.open();
  });
  await screen.findByLabelText(s.next);
  return { fake, promise };
}

/** Every step of the flow, from the marks to the link, with the controls found by their labels. */
async function throughTheFlow(fake: ReturnType<typeof fakeNative>, promise: Promise<unknown>) {
  await fireEvent.press(screen.getByLabelText(s.next));
  await fireEvent.press(screen.getByLabelText(s.send));
  await screen.findByText(s.linkReady);
  expect(fake.seals).toHaveLength(1);
  await fireEvent.press(screen.getByLabelText(s.close));
  await promise;
}

describe('the report flow on other screens and settings', () => {
  it('with the system font at 200 %: every control is still there and the report goes out', async () => {
    jest.spyOn(PixelRatio, 'getFontScale').mockReturnValue(2);
    Dimensions.set({ window: { width: 360, height: 640, scale: 2, fontScale: 2 } });
    const { fake, promise } = await open();
    for (const label of [s.pen, s.point, s.undo, s.cancel, s.next]) {
      expect(screen.getByLabelText(label)).toBeTruthy();
    }
    await throughTheFlow(fake, promise);
  });

  it('right to left: the flow opens and the report goes out', async () => {
    jest.replaceProperty(I18nManager, 'isRTL', true);
    const { fake, promise } = await open();
    const canvas = screen.getByTestId('nabrila-canvas');
    await fireEvent(canvas, 'layout', layout(200, 400));
    await fireEvent(canvas, 'touchStart', touch(190, 20));
    await fireEvent(canvas, 'touchMove', touch(150, 80));
    await fireEvent(canvas, 'touchEnd', lift);
    await fireEvent.press(screen.getByLabelText(s.next));
    await fireEvent.press(screen.getByLabelText(s.send));
    const burn = await screen.findByTestId('nabrila-burn');
    await fireEvent(burn, 'layout', layout(200, 400));
    await fireEvent(screen.getByTestId('nabrila-burn-image'), 'load');
    await screen.findByText(s.linkReady);
    await fireEvent.press(screen.getByLabelText(s.close));
    await promise;
    expect(fake.seals).toHaveLength(1);
  });

  it('on a tablet: the canvas takes the room it is given and keeps its aspect', async () => {
    Dimensions.set({ window: { width: 1024, height: 1366, scale: 2, fontScale: 1 } });
    const { fake, promise } = await open();
    const canvas = screen.getByTestId('nabrila-canvas');
    await fireEvent(canvas.parent as never, 'layout', layout(1024, 1200));
    // The screenshot is 400 x 800 (1:2): the box fits the room by height.
    const box = screen.getByTestId('nabrila-canvas');
    const style = Object.assign({}, ...[box.props.style].flat(Infinity)) as {
      width: number;
      height: number;
    };
    expect(style.width).toBeLessThanOrEqual(1024);
    expect(style.height).toBeLessThanOrEqual(1200);
    expect(style.width / style.height).toBeCloseTo(0.5, 2);
    await throughTheFlow(fake, promise);
  });

  it('a rotation in the middle of a drawing keeps the drawings', async () => {
    Dimensions.set({ window: { width: 400, height: 800, scale: 2, fontScale: 1 } });
    const { fake, promise } = await open();
    const canvas = screen.getByTestId('nabrila-canvas');
    await fireEvent(canvas, 'layout', layout(200, 400));
    await fireEvent(canvas, 'touchStart', touch(20, 20));
    await fireEvent(canvas, 'touchMove', touch(60, 80));
    await fireEvent(canvas, 'touchMove', touch(120, 90));
    await fireEvent(canvas, 'touchEnd', lift);
    // The phone turns: the window and the canvas now have another shape.
    await act(async () => {
      Dimensions.set({ window: { width: 800, height: 400, scale: 2, fontScale: 1 } });
    });
    await fireEvent(canvas, 'layout', layout(400, 200));
    // The drawing is still there: it is burned into a new capture when sending.
    await fireEvent.press(screen.getByLabelText(s.next));
    await fireEvent.press(screen.getByLabelText(s.send));
    const burn = await screen.findByTestId('nabrila-burn');
    await fireEvent(burn, 'layout', layout(400, 200));
    await fireEvent(screen.getByTestId('nabrila-burn-image'), 'load');
    await screen.findByText(s.linkReady);
    expect(fake.native.captureScreen).toHaveBeenCalledTimes(2);
    await fireEvent.press(screen.getByLabelText(s.close));
    await promise;
  });
});
