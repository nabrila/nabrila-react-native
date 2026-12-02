import type { TextStyle, ViewStyle } from 'react-native';
import { tokens } from '../generated/tokens.ts';

export { tokens };

/** Every color of the report screens comes from the generated tokens; none is written here. */
export const colors = tokens.colors;
export const { radii, sizes, spacing } = tokens;

export const fontWeight = (weight: number): TextStyle['fontWeight'] =>
  String(weight) as TextStyle['fontWeight'];

/** `color` (`#RRGGBB`) at `alpha` (`0..1`), as the `#RRGGBBAA` React Native reads. */
export function withAlpha(color: string, alpha: number): string {
  const byte = Math.round(Math.min(Math.max(alpha, 0), 1) * 255)
    .toString(16)
    .padStart(2, '0');
  return `${color.slice(0, 7)}${byte}`;
}

/** The dark pill that floats over the screenshot. There is no blur behind it, so the fill is a bit denser. */
export const glass: ViewStyle = {
  backgroundColor: withAlpha(colors.night900, tokens.alphas.glassFill + 0.1),
  borderWidth: 1,
  borderColor: colors.glassBorder,
  shadowColor: colors.glassShadow.slice(0, 7),
  shadowOpacity: 0.25,
  shadowRadius: spacing.glassShadowBlur / 2,
  shadowOffset: { width: 0, height: spacing.glassShadowOffsetY },
  elevation: 6,
};

export const text: TextStyle = { color: colors.text, fontSize: 15 };
export const softText: TextStyle = { color: colors.textSoft, fontSize: 14 };
export const title: TextStyle = { color: colors.text, fontSize: 20, fontWeight: '600' };
