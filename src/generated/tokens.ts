// GENERATED CODE - DO NOT MODIFY BY HAND.
// Source: packages/sdk-strings/*.json. Regenerate with `node scripts/gen-sdk-strings.mjs`.
// Colors are #RRGGBB or #RRGGBBAA. Durations are milliseconds. Font weights are numbers.

export const tokens = {
  colors: {
    night900: "#121A2E",
    night800: "#18223A",
    night700: "#212C47",
    night600: "#2A3654",
    night500: "#3B4A6B",
    ink: "#0E1526",
    text: "#E6ECF7",
    textSoft: "#C3CDE0",
    muted: "#8A96B0",
    accent: "#8DB2EC",
    light: "#FF8A1F",
    danger: "#F09595",
    seed: "#2F5AA8",
    glassShadow: "#00000040",
    glassBorder: "#FFFFFF24",
    lightGlow: "#FF8A1F55",
    accentTint: "#8DB2EC26",
    chromeDivider: "#FFFFFF33",
    floatingSurface: "#111827",
    floatingIcon: "#FFFFFF",
  },
  annotationPalette: {
    stroke: "#E5484D",
    halo: "#FFFFFF",
    block: "#000000",
  },
  mask: {
    lightPlaceholder: "#E5E7EB",
    darkPlaceholder: "#374151",
    lightSurface: "#FFFFFF",
    darkSurface: "#111827",
    inkOnLight: "#374151",
    inkOnDark: "#E5E7EB",
  },
  nativeView: {
    veil: "#64748B59",
    edge: "#94A3B8",
    label: "#FFFFFF",
    labelBackground: "#1F2937CC",
  },
  alphas: {
    glassFill: 0.74,
  },
  radii: {
    glass: 24,
    roundButton: 22,
    stepDot: 4,
  },
  spacing: {
    stepDotGap: 3,
    stepDot: 7,
    stepDotActive: 20,
    glassShadowBlur: 18,
    glassShadowOffsetY: 6,
    glassBlur: 18,
  },
  sizes: {
    roundButton: 44,
    roundButtonIcon: 22,
    buttonMinWidth: 64,
    buttonMinHeight: 48,
  },
  fontSizes: {
    button: 16,
  },
  fontWeights: {
    button: 600,
    chipLabel: 600,
  },
  durations: {
    stepDot: 200,
  },
} as const;

/** Where each color comes from in src/styles/tokens.css (D41). */
export const colorRoles = {
    night900: "--bg-canvas (dark), palette --night-900",
    night800: "--bg-surface (dark), palette --night-800",
    night700: "--bg-elevated (dark), palette --night-700",
    night600: "--border-subtle (dark), palette --night-600",
    night500: "--border-strong (dark), palette --night-500",
    ink: "--on-accent (dark), palette --night-950",
    text: "SDK only: text on night (web --text-primary dark is #F5F8FC)",
    textSoft: "SDK only: secondary text on night (web --text-secondary dark is #D5DBE7)",
    muted: "SDK only: muted text on night (web --text-muted dark is #9AA5BD)",
    accent: "--accent (dark), palette --dusk-400",
    light: "--light, palette --light-500 (only the spot a person points at)",
    danger: "SDK only: destructive text on night (web --err dark is #FB7185)",
    seed: "palette --dusk-700 (seed of the Material color scheme)",
    glassShadow: "--shadow-color (dark) at 25%",
    glassBorder: "SDK only: white at 14% for the frosted edge",
    lightGlow: "--glow-halo family: the light at 33% around the spot a person points at",
    accentTint: "--accent-soft (dark), --accent at 15%",
    chromeDivider: "SDK only: white at 20% for the divider of the annotation bar",
    floatingSurface: "SDK only: dark button and banner floating over the host app (palette --slate-900 is #1E293B)",
    floatingIcon: "--white, on floatingSurface",
    annotationStroke: "Product data: the red stroke a person draws; not a UI role",
    annotationHalo: "Product data: white halo under the stroke so it reads on any screenshot",
    annotationBlock: "Product data: the black block that hides what a person covers",
    maskLightPlaceholder: "Product data: neutral block over light private areas",
    maskDarkPlaceholder: "Product data: neutral block over dark private areas",
    maskLightSurface: "Product data: surface assumed when the app's own is unknown and the text is dark",
    maskDarkSurface: "Product data: surface assumed when the text is light",
    maskInkOnLight: "Product data: text bar guessed on a light surface",
    maskInkOnDark: "Product data: text bar guessed on a dark surface",
    nativeViewVeil: "Product data: veil that marks a native view in the screenshot (slate-500 at 35%)",
    nativeViewEdge: "Product data: edge of that veil (palette --slate-400)",
    nativeViewLabel: "Product data: text of the native view label",
    nativeViewLabelBackground: "Product data: pill behind the label",
} as const;

export type ColorToken = keyof typeof tokens.colors;
