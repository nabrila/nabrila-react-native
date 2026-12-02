import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import type { FlowStrings as Strings } from './strings-type.ts';
import { colors, radii, softText, title } from './style.ts';

/** "Discard the report?", asked when closing would lose what the person made. */
export function DiscardDialog(props: {
  s: Strings;
  visible: boolean;
  onKeep: () => void;
  onDiscard: () => void;
}) {
  return (
    <Modal visible={props.visible} transparent animationType="fade" onRequestClose={props.onKeep}>
      <View style={styles.backdrop}>
        <View style={styles.dialog} accessibilityViewIsModal>
          <Text style={title} accessibilityRole="header">
            {props.s.discardTitle}
          </Text>
          <Text style={softText}>{props.s.discardBody}</Text>
          <View style={styles.actions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={props.s.keepEditing}
              onPress={props.onKeep}
              style={styles.action}
            >
              <Text style={styles.keep}>{props.s.keepEditing}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={props.s.discard}
              onPress={props.onDiscard}
              style={styles.action}
            >
              <Text style={styles.discard}>{props.s.discard}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'center',
    padding: 24,
    backgroundColor: colors.glassShadow,
  },
  dialog: { gap: 12, padding: 24, borderRadius: radii.glass, backgroundColor: colors.night700 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
  action: { minHeight: 44, paddingHorizontal: 12, justifyContent: 'center' },
  keep: { color: colors.accent, fontSize: 15, fontWeight: '600' },
  discard: { color: colors.danger, fontSize: 15, fontWeight: '600' },
});
