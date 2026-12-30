import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { UploadFailure } from '../core/index.ts';
import type { FlowStrings as Strings } from './strings-type.ts';
import { PrimaryButton, SecondaryButton } from './controls.tsx';
import { canEditAgain, canRetry, failureText, isHeldByPlan } from './outcome.ts';
import { colors, softText, title } from './style.ts';

export function SendingView({ s }: { s: Strings }) {
  return (
    <View style={styles.center}>
      <ActivityIndicator color={colors.accent} size="large" />
      <Text style={[softText, styles.centered]}>{s.sending}</Text>
    </View>
  );
}

/** What went wrong, and what the person can do: try again, edit again or close. */
export function FailedView(props: {
  s: Strings;
  failure: UploadFailure;
  saved: boolean;
  drawingLost: boolean;
  /** They took the link while the report was being sent. */
  hasLink?: boolean;
  onRetry: () => void;
  onEditAgain: () => void;
  onClose: () => void;
}) {
  const { s, failure, saved, drawingLost, hasLink } = props;
  const later = hasLink
    ? saved
      ? s.linkOpensLater
      : s.linkWontOpen
    : saved && !isHeldByPlan(failure)
      ? s.savedForLater
      : null;
  return (
    <ScrollView contentContainerStyle={styles.scroll}>
      <Text style={[title, styles.centered]} accessibilityRole="alert">
        {drawingLost ? s.errDrawing : failureText(s, failure, saved)}
      </Text>
      {later ? <Text style={[softText, styles.small, styles.centered]}>{later}</Text> : null}
      {canRetry(failure, drawingLost) ? (
        <PrimaryButton label={s.retry} onPress={props.onRetry} />
      ) : null}
      {canEditAgain(failure, drawingLost) ? (
        <PrimaryButton label={s.editAgain} onPress={props.onEditAgain} />
      ) : null}
      <SecondaryButton label={s.close} onPress={props.onClose} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 16 },
  scroll: { flexGrow: 1, justifyContent: 'center', padding: 24, gap: 12 },
  centered: { textAlign: 'center' },
  small: { fontSize: 13 },
});
