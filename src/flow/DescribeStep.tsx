import { useState } from 'react';
import {
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { SentReport } from '../core/index.ts';
import { MAX_NOTE_LENGTH } from '../core/manifest.ts';
import type { ReportKind } from '../engine/report-schema.ts';
import type { FlowStrings as Strings } from './strings-type.ts';
import type { Annotation } from './annotations.ts';
import { KindPicker, PointedChip } from './Chips.tsx';
import { PrimaryButton, RoundButton, StepDots } from './controls.tsx';
import type { PointedElement } from './locate.ts';
import { MyReports } from './MyReports.tsx';
import { SentCard } from './SentCard.tsx';
import { StrokeLayer } from './StrokeLayer.tsx';
import type { ReportSummary } from './summary.ts';
import { colors, fontWeight, sizes, tokens } from './style.ts';

const THUMB_WIDTH = 72;

type Props = {
  s: Strings;
  imageUri: string | null;
  aspect: number;
  annotations: Annotation[];
  summary: ReportSummary;
  /** The reports this phone sent before. */
  sent: () => Promise<SentReport[]>;
  copySecret: ((text: string) => Promise<boolean>) | undefined;
  note: string;
  kind: ReportKind | null;
  pointed: PointedElement | null;
  onNote: (note: string) => void;
  onKind: (kind: ReportKind | null) => void;
  onClearPoint: () => void;
  onBack: () => void;
  onSend: () => void;
};

/**
 * Step 2: what kind of report, a note if the person wants one, and what is sent, in plain words,
 * right above Send. Nothing here is required: the taps, the screens and the video already tell
 * the steps. The keyboard never traps the person: "Done" or a drag of the page closes it.
 */
export function DescribeStep(props: Props) {
  const { s } = props;
  const [focused, setFocused] = useState(false);
  const near = props.note.length >= MAX_NOTE_LENGTH * 0.8;
  return (
    <KeyboardAvoidingView
      style={styles.fill}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View style={styles.bar}>
        <RoundButton glyph="←" label={s.back} onPress={props.onBack} glass={false} />
        <View style={styles.dots}>
          <StepDots step={1} />
        </View>
        {focused ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={s.done}
            onPress={Keyboard.dismiss}
            style={styles.done}
          >
            <Text style={styles.doneText}>{s.done}</Text>
          </Pressable>
        ) : null}
      </View>
      <ScrollView
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.body}
      >
        <View style={styles.top}>
          <Thumbnail {...props} />
          <KindPicker s={s} value={props.kind} onChange={props.onKind} />
        </View>
        {props.pointed ? (
          <PointedChip s={s} element={props.pointed} onClear={props.onClearPoint} />
        ) : null}
        <TextInput
          accessibilityLabel={s.notePlaceholder}
          placeholder={s.notePlaceholder}
          placeholderTextColor={colors.muted}
          value={props.note}
          onChangeText={props.onNote}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          maxLength={MAX_NOTE_LENGTH}
          multiline
          textAlignVertical="top"
          style={[styles.input, focused && styles.inputFocused]}
        />
        {near ? (
          <Text style={styles.counter}>{`${props.note.length} / ${MAX_NOTE_LENGTH}`}</Text>
        ) : null}
        <SentCard s={s} summary={props.summary} />
        <MyReports s={s} load={props.sent} copySecret={props.copySecret} />
      </ScrollView>
      <View style={styles.footer}>
        <PrimaryButton label={s.send} onPress={props.onSend} style={styles.send} />
      </View>
    </KeyboardAvoidingView>
  );
}

/** The marked screenshot, small. A tap goes back to the drawing. */
function Thumbnail(props: Props) {
  const width = THUMB_WIDTH;
  const height = Math.min(160, width / props.aspect);
  const size = { width: height * props.aspect, height };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.s.editDrawing}
      onPress={props.onBack}
      style={[styles.thumb, size]}
    >
      {props.imageUri ? (
        <Image
          source={{ uri: props.imageUri }}
          resizeMode="stretch"
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      <StrokeLayer annotations={props.annotations} size={size} />
      <View style={styles.edit} pointerEvents="none">
        <Text style={styles.editGlyph}>✎</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  bar: {
    height: sizes.roundButton + 16,
    paddingHorizontal: 14,
    paddingTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  dots: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    top: 10,
    height: sizes.roundButton,
    justifyContent: 'center',
  },
  done: { minHeight: sizes.roundButton, justifyContent: 'center', paddingHorizontal: 8 },
  doneText: {
    color: colors.accent,
    fontSize: tokens.fontSizes.button,
    fontWeight: fontWeight(tokens.fontWeights.button),
  },
  body: { padding: 16, paddingTop: 8, gap: 12 },
  top: { flexDirection: 'row', alignItems: 'flex-start', gap: 14 },
  thumb: {
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: colors.night800,
  },
  edit: {
    position: 'absolute',
    right: 4,
    bottom: 4,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  editGlyph: { color: colors.ink, fontSize: 14 },
  input: {
    minHeight: 96,
    maxHeight: 200,
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.night500,
    backgroundColor: colors.night800,
    color: colors.text,
    fontSize: 15,
  },
  inputFocused: { borderColor: colors.accent, borderWidth: 1.5 },
  counter: { color: colors.muted, fontSize: 12, textAlign: 'right' },
  footer: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 12 },
  send: { alignSelf: 'stretch', minHeight: 52 },
});
