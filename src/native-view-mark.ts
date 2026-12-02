import { flowStrings } from './flow-strings.ts';
import { tokens } from './generated/tokens.ts';

/** `#RRGGBB` or `#RRGGBBAA` as the 0xAARRGGBB number the native side paints with. */
export function argbOf(hex: string): number {
  const rgb = hex.slice(1, 7);
  const alpha = hex.length === 9 ? hex.slice(7, 9) : 'FF';
  return parseInt(alpha + rgb, 16);
}

/**
 * What the native capture paints over maps, web views and video players (the same veil, edge and
 * label as the Flutter SDK, from the shared tokens), in the order of `setNativeViewMark`.
 */
export function nativeViewMark(language?: string): [number, number, number, number, string] {
  const { veil, edge, label, labelBackground } = tokens.nativeView;
  return [
    argbOf(veil),
    argbOf(edge),
    argbOf(label),
    argbOf(labelBackground),
    flowStrings(language).nativeView,
  ];
}
