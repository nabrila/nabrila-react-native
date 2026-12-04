import { describe, expect, it, jest } from '@jest/globals';
import type { GestureResponderEvent } from 'react-native';
import { Pressable, Text, TextInput, View } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import { fakeNative, makeRuntime } from '../__mocks__/fixtures';
import { NabrilaMask } from '../NabrilaMask';
import { recordTouch } from '../NabrilaScope';
import { resolveTap, type FiberLike } from '../tap-resolver';

jest.mock('../NativeNabrila', () => ({ __esModule: true, default: {} }));

const fiberOf = (testID: string): FiberLike =>
  (screen.getByTestId(testID) as unknown as { unstable_fiber: FiberLike }).unstable_fiber;

describe('tap label resolution', () => {
  it('prefers the accessibilityLabel, then the visible text of the button, then testID, then the component', async () => {
    function Checkout() {
      return (
        <View>
          <Pressable testID="labelled" accessibilityLabel="Pay with card" onPress={() => {}}>
            <Text>ignored text</Text>
          </Pressable>
          <Pressable testID="texted" onPress={() => {}}>
            <View>
              <Text testID="inner">Add to cart</Text>
            </View>
          </Pressable>
          <View testID="bare" />
        </View>
      );
    }
    await render(<Checkout />);
    expect(resolveTap(fiberOf('labelled'))).toEqual({ hint: 'Pay with card', masked: false });
    expect(resolveTap(fiberOf('texted')).hint).toBe('Add to cart');
    expect(resolveTap(fiberOf('inner')).hint).toBe('Add to cart');
    expect(resolveTap(fiberOf('bare')).hint).toBe('bare');
  });

  it('names a text field by its placeholder and never reads what was typed', async () => {
    await render(
      <TextInput
        testID="field"
        placeholder="Email address"
        defaultValue="me@secret.com"
        onChangeText={() => {}}
      />
    );
    expect(resolveTap(fiberOf('field'))).toEqual({ hint: 'Email address', masked: false });
    await render(<TextInput testID="plain" defaultValue="hunter2" secureTextEntry />);
    expect(resolveTap(fiberOf('plain')).hint).toBe('TextInput');
  });

  it('does not name a button by text that sits inside a text field or a mask', async () => {
    await render(
      <Pressable testID="btn" onPress={() => {}}>
        <NabrilaMask>
          <Text>4242 4242</Text>
        </NabrilaMask>
        <Text>Confirm</Text>
      </Pressable>
    );
    expect(resolveTap(fiberOf('btn')).hint).toBe('Confirm');
  });

  it('gives no label for a touch inside NabrilaMask', async () => {
    await render(
      <NabrilaMask>
        <Pressable testID="pin" accessibilityLabel="PIN 5" onPress={() => {}}>
          <Text>5</Text>
        </Pressable>
      </NabrilaMask>
    );
    expect(resolveTap(fiberOf('pin'))).toEqual({ hint: null, masked: true });
  });

  it('gives nothing for a missing or odd fiber', () => {
    expect(resolveTap(null)).toEqual({ hint: null, masked: false });
    expect(resolveTap({ memoizedProps: 5, return: { type: 7 } } as unknown as FiberLike)).toEqual({
      hint: null,
      masked: false,
    });
  });
});

describe('recordTouch', () => {
  const event = (fiber: FiberLike) =>
    ({
      _targetInst: fiber,
      nativeEvent: { pageX: 100, pageY: 200 },
    }) as unknown as GestureResponderEvent;

  it('keeps the position and the label of a tap, and no coordinates inside a mask', async () => {
    await render(
      <View>
        <Pressable testID="ok" accessibilityLabel="Save" onPress={() => {}} />
        <NabrilaMask>
          <Pressable testID="secret" onPress={() => {}}>
            <Text>1234</Text>
          </Pressable>
        </NabrilaMask>
      </View>
    );
    const runtime = makeRuntime(fakeNative().native);
    recordTouch(event(fiberOf('ok')), runtime);
    recordTouch(event(fiberOf('secret')), runtime);
    const [open, masked] = runtime.buffer.toJson();
    expect(open).toMatchObject({ kind: 'tap', targetHint: 'Save' });
    expect(typeof open?.xNorm).toBe('number');
    expect(masked).toMatchObject({ kind: 'tap', xNorm: null, yNorm: null, targetHint: null });
  });

  it('never throws on a strange event', () => {
    const runtime = makeRuntime(fakeNative().native);
    // The SDK counts its own error and warns once in development; the app sees nothing.
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(() => recordTouch({} as GestureResponderEvent, runtime)).not.toThrow();
    } finally {
      warn.mockRestore();
    }
  });
});
