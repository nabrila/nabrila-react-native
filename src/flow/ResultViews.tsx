import { useState } from 'react';
import { ActivityIndicator, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import type { UploadFailure, UploadResult } from '../core/index.ts';
import type { FlowStrings as Strings } from './strings-type.ts';
import { PrimaryButton, SecondaryButton } from './controls.tsx';
import { canEditAgain, canRetry, failureText, isHeldByPlan, maskedLink } from './outcome.ts';
import { colors, softText, sizes, title } from './style.ts';

export function SendingView({ s }: { s: Strings }) {
  return (
    <View style={styles.center}>
      <ActivityIndicator color={colors.accent} size="large" />
      <Text style={[softText, styles.centered]}>{s.sending}</Text>
    </View>
  );
}

/** The report is on its way: its link, to copy or share. The key is never shown whole. */
export function DoneView(props: {
  s: Strings;
  result: UploadResult;
  copySecret: ((text: string) => Promise<boolean>) | undefined;
  onClose: () => void;
}) {
  const { s, result } = props;
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      if (props.copySecret && (await props.copySecret(result.link))) setCopied(true);
    } catch {
      // The link can still be shared.
    }
  };
  return (
    <ScrollView contentContainerStyle={styles.scroll}>
      <View style={styles.check} accessibilityElementsHidden importantForAccessibility="no">
        <Text style={styles.checkGlyph}>✓</Text>
      </View>
      <Text style={[title, styles.centered]} accessibilityRole="header">
        {s.linkReady}
      </Text>
      <Text selectable={false} style={[softText, styles.link]}>
        {maskedLink(result.link)}
      </Text>
      <Text style={[softText, styles.small]}>{s.linkWarning}</Text>
      {result.keyCustodyFailed ? (
        <Text style={[softText, styles.small]}>{s.keyCustodyFailed}</Text>
      ) : null}
      {props.copySecret ? (
        <PrimaryButton label={copied ? s.copied : s.copy} onPress={() => void copy()} />
      ) : null}
      <SecondaryButton
        outlined
        label={s.share}
        onPress={() => void Share.share({ message: result.link }).catch(() => undefined)}
      />
      <SecondaryButton label={s.close} onPress={props.onClose} />
    </ScrollView>
  );
}

/** What went wrong, and what the person can do: try again, edit again or close. */
export function FailedView(props: {
  s: Strings;
  failure: UploadFailure;
  saved: boolean;
  drawingLost: boolean;
  onRetry: () => void;
  onEditAgain: () => void;
  onClose: () => void;
}) {
  const { s, failure, saved, drawingLost } = props;
  return (
    <ScrollView contentContainerStyle={styles.scroll}>
      <Text style={[title, styles.centered]} accessibilityRole="alert">
        {drawingLost ? s.errDrawing : failureText(s, failure, saved)}
      </Text>
      {saved && !isHeldByPlan(failure) ? (
        <Text style={[softText, styles.small, styles.centered]}>{s.savedForLater}</Text>
      ) : null}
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
  check: {
    alignSelf: 'center',
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: colors.accentTint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkGlyph: { color: colors.accent, fontSize: sizes.roundButtonIcon * 1.7 },
  link: { textAlign: 'center' },
  small: { fontSize: 13 },
});
