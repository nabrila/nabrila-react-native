import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import type { FlowStrings as Strings } from './strings-type.ts';
import { colors, radii, softText, title } from './style.ts';

type Props = {
  s: Strings;
  visible: boolean;
  onKeep: () => void;
  onDiscard: () => void;
};

/** "Discard the report?", asked when closing would lose what the person made. */
export function DiscardDialog({ s, ...rest }: Props) {
  return (
    <Question
      {...rest}
      title={s.discardTitle}
      body={s.discardBody}
      stay={s.keepEditing}
      leave={s.discard}
    />
  );
}

/** "Close without the link?", asked when it was neither copied nor shared. */
export function CloseDialog({ s, kept, ...rest }: Props & { kept: boolean }) {
  return (
    <Question
      {...rest}
      title={s.closeTitle}
      body={kept ? s.closeBody : s.closeBodyLost}
      stay={s.back}
      leave={s.close}
    />
  );
}

function Question(props: {
  visible: boolean;
  title: string;
  body: string;
  stay: string;
  leave: string;
  onKeep: () => void;
  onDiscard: () => void;
}) {
  return (
    <Modal visible={props.visible} transparent animationType="fade" onRequestClose={props.onKeep}>
      <View style={styles.backdrop}>
        <View style={styles.dialog} accessibilityViewIsModal>
          <Text style={title} accessibilityRole="header">
            {props.title}
          </Text>
          <Text style={softText}>{props.body}</Text>
          <View style={styles.actions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={props.stay}
              onPress={props.onKeep}
              style={styles.action}
            >
              <Text style={styles.keep}>{props.stay}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={props.leave}
              onPress={props.onDiscard}
              style={styles.action}
            >
              <Text style={styles.discard}>{props.leave}</Text>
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
