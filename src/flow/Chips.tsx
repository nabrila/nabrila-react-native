import { Pressable, StyleSheet, Text, View } from 'react-native';
import { REPORT_KINDS, type ReportKind } from '../engine/report-schema.ts';
import type { FlowStrings as Strings } from './strings-type.ts';
import type { PointedElement } from './locate.ts';
import { colors, fontWeight, tokens } from './style.ts';

const kindLabel = (s: Strings, kind: ReportKind): string =>
  kind === 'bug'
    ? s.kindBug
    : kind === 'visual'
      ? s.kindVisual
      : kind === 'data'
        ? s.kindData
        : s.kindSuggestion;

/** The kinds a person can pick. None is picked at first: it is optional, and a second tap clears it. */
export function KindPicker(props: {
  s: Strings;
  value: ReportKind | null;
  onChange: (kind: ReportKind | null) => void;
}) {
  return (
    <View style={styles.wrap}>
      {REPORT_KINDS.map((kind) => {
        const selected = props.value === kind;
        return (
          <Pressable
            key={kind}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            accessibilityLabel={kindLabel(props.s, kind)}
            onPress={() => props.onChange(selected ? null : kind)}
            style={[styles.chip, selected && styles.chipOn]}
          >
            <Text style={[styles.chipText, selected && styles.chipTextOn]}>
              {selected ? '✓ ' : ''}
              {kindLabel(props.s, kind)}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** What the person pointed at, with a way to take the point back. */
export function PointedChip(props: { s: Strings; element: PointedElement; onClear: () => void }) {
  const parts = [
    props.element.widget,
    props.element.label ? `"${props.element.label}"` : undefined,
  ].filter(Boolean);
  return (
    <View style={styles.pointed}>
      <Text style={styles.pointedText} numberOfLines={1}>
        {'◎ '}
        {parts.length === 0 ? props.s.pointMarked : parts.join(' · ')}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.s.clearPoint}
        onPress={props.onClear}
        hitSlop={8}
        style={styles.clear}
      >
        <Text style={styles.pointedText}>✕</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, flex: 1 },
  chip: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.night500,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipOn: { backgroundColor: colors.accent },
  chipText: { color: colors.text, fontSize: 14 },
  chipTextOn: { color: colors.ink, fontWeight: fontWeight(tokens.fontWeights.chipLabel) },
  pointed: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    maxWidth: '100%',
    minHeight: 44,
    paddingLeft: 14,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.night500,
    backgroundColor: colors.night800,
  },
  pointedText: { color: colors.text, fontSize: 14, flexShrink: 1 },
  clear: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
