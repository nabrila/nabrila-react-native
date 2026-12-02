import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { colors, fontWeight, glass, radii, sizes, spacing, tokens } from './style.ts';

/** A round button with a glyph; frosted when it floats over the screenshot. */
export function RoundButton(props: {
  glyph: string;
  label: string;
  onPress?: () => void;
  glass?: boolean;
  disabled?: boolean;
}) {
  const framed = props.glass ?? true;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: props.disabled === true }}
      disabled={props.disabled}
      onPress={props.onPress}
      hitSlop={4}
      style={[styles.round, framed ? glass : styles.roundFlat]}
    >
      <Text style={styles.glyph}>{props.glyph}</Text>
    </Pressable>
  );
}

/** The main action: a stadium filled with the action blue. */
export function PrimaryButton(props: { label: string; onPress: () => void; style?: ViewStyle }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      style={[styles.primary, props.style]}
    >
      <Text style={styles.primaryText}>{props.label}</Text>
    </Pressable>
  );
}

/** A quiet action: outlined, or plain text. */
export function SecondaryButton(props: { label: string; onPress: () => void; outlined?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      style={[styles.secondary, props.outlined && styles.outlined]}
    >
      <Text style={styles.secondaryText}>{props.label}</Text>
    </Pressable>
  );
}

/** Where the person is: a long dot for the current step. */
export function StepDots({ step, count = 2 }: { step: number; count?: number }) {
  return (
    <View style={styles.dots} importantForAccessibility="no-hide-descendants">
      {Array.from({ length: count }, (_, i) => (
        <View key={i} style={[styles.dot, i === step ? styles.dotActive : styles.dotIdle]} />
      ))}
    </View>
  );
}

export function Glass({
  children,
  radius = radii.glass,
  style,
}: {
  children: ReactNode;
  radius?: number;
  style?: ViewStyle;
}) {
  return <View style={[glass, { borderRadius: radius }, style]}>{children}</View>;
}

const styles = StyleSheet.create({
  round: {
    width: sizes.roundButton,
    height: sizes.roundButton,
    borderRadius: radii.roundButton,
    alignItems: 'center',
    justifyContent: 'center',
  },
  roundFlat: {
    backgroundColor: colors.night800,
    borderWidth: 1,
    borderColor: colors.night600,
  },
  glyph: { color: colors.text, fontSize: sizes.roundButtonIcon },
  primary: {
    minWidth: sizes.buttonMinWidth,
    minHeight: sizes.buttonMinHeight,
    paddingHorizontal: 20,
    borderRadius: sizes.buttonMinHeight / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.accent,
  },
  primaryText: {
    color: colors.ink,
    fontSize: tokens.fontSizes.button,
    fontWeight: fontWeight(tokens.fontWeights.button),
  },
  secondary: {
    minHeight: sizes.buttonMinHeight,
    paddingHorizontal: 20,
    borderRadius: sizes.buttonMinHeight / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  outlined: { borderWidth: 1, borderColor: colors.night500 },
  secondaryText: {
    color: colors.accent,
    fontSize: tokens.fontSizes.button,
    fontWeight: fontWeight(tokens.fontWeights.button),
  },
  dots: { flexDirection: 'row', alignItems: 'center' },
  dot: {
    height: spacing.stepDot,
    marginHorizontal: spacing.stepDotGap,
    borderRadius: radii.stepDot,
  },
  dotActive: { width: spacing.stepDotActive, backgroundColor: colors.accent },
  dotIdle: { width: spacing.stepDot, backgroundColor: colors.night500 },
});
