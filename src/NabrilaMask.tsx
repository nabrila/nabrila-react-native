import type { ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { MASK_ID } from './tap-resolver.ts';

/**
 * Marks a zone of the screen that must never leave the phone: the native capture and the replay
 * cover what is inside it, and a tap inside it keeps no coordinates and no label. It is a real
 * native view (`collapsable={false}`) so React Native does not flatten it away. The native side finds
 * it by its `nativeID`, which a screen reader never reads (an `accessibilityLabel` would be spoken).
 */
export function NabrilaMask({
  children,
  style,
}: {
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View collapsable={false} nativeID={MASK_ID} style={style}>
      {children}
    </View>
  );
}
