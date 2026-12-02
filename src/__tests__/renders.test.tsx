import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Text } from 'react-native';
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
let renders = 0;
function App() {
  renders++;
  return <Text testID="app">app</Text>;
}

beforeEach(() => {
  renders = 0;
  setStartDeferral((work) => void work());
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  stop();
  setStartDeferral(null);
  jest.restoreAllMocks();
});

// T-55: the SDK must never render the app again. Every recording and the flow opening and closing
// leave the app's own tree as it was rendered the first time.
describe('what the SDK costs the app in renders', () => {
  it('records taps, logs, context and a whole flow without rendering the app again', async () => {
    mockCurrent = fakeNative().native;
    Nabrila.start({ appKey: 'nbr_test', enabled: true, endpoint: 'https://nabrila.test' });
    await render(
      <NabrilaScope>
        <App />
      </NabrilaScope>
    );
    const first = renders;
    for (let i = 0; i < 20; i++) await fireEvent(screen.getByTestId('app'), 'touchStart', {});
    for (let i = 0; i < 20; i++) console.log(`log ${i}`);
    Nabrila.setContext('env', 'bench');
    let open: Promise<unknown> = Promise.resolve();
    await act(async () => {
      open = Nabrila.open();
    });
    await fireEvent.press(await screen.findByLabelText(s.cancel));
    await open;
    const extra = renders - first;
    if (process.env.NABRILA_BENCH) {
      process.stdout.write(
        `NABRILA_BENCH ${JSON.stringify({ 'rn.renders.appRendersDuringRecording': extra })}\n`
      );
    }
    expect(first).toBe(1);
    expect(extra).toBe(0);
  });
});
