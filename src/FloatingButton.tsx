import { Pressable, StyleSheet, Text } from 'react-native';
import { flowStrings } from './flow-strings.ts';
import { tokens } from './generated/tokens.ts';

/** `nativeID` of the button, so the tap recorder leaves the SDK's own button out. */
export const FLOATING_BUTTON_ID = 'nabrila-floating-button';

/** Placeholder until the real flow lands: one round button that sends a report of this screen. */
export function FloatingButton({ onOpen }: { onOpen: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={flowStrings().floatingButton}
      nativeID={FLOATING_BUTTON_ID}
      onPress={onOpen}
      style={styles.button}
    >
      <Text style={styles.icon}>!</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    position: 'absolute',
    right: 16,
    bottom: 168, // above the LogBox warning toast (debug), whose touch area reaches above it
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: tokens.colors.floatingSurface,
    elevation: 6,
  },
  icon: { color: tokens.colors.floatingIcon, fontSize: 22, fontWeight: '700' },
});
