import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { FlowStrings as Strings } from './strings-type.ts';
import type { Annotation, AnnotationTool, Point } from './annotations.ts';
import { AnnotationCanvas } from './AnnotationCanvas.tsx';
import { PointedChip } from './Chips.tsx';
import { Glass, PrimaryButton, RoundButton, StepDots } from './controls.tsx';
import type { PointedElement } from './locate.ts';
import { colors, sizes, softText } from './style.ts';

type Props = {
  s: Strings;
  imageUri: string | null;
  aspect: number;
  annotations: Annotation[];
  tool: AnnotationTool;
  pointed: PointedElement | null;
  onTool: (tool: AnnotationTool) => void;
  onChange: (next: Annotation[]) => void;
  onPoint: (spot: Point) => void;
  onClearPoint: () => void;
  onClose: () => void;
  onNext: () => void;
};

/**
 * Step 1: the screenshot fills the screen and the person marks it. No keyboard, no fields. The
 * controls float over the picture and fade while a finger is on it, so they never hide what is
 * being marked.
 */
export function MarkStep(props: Props) {
  const { s, pointed } = props;
  const [busy, setBusy] = useState(false);
  const fresh = props.annotations.length === 0 && pointed === null;
  // Without a picture to show, drawing would burn an empty frame into the report: only pointing.
  const canDraw = props.imageUri !== null;
  return (
    <View style={styles.fill}>
      <View style={styles.canvas}>
        <AnnotationCanvas
          imageUri={props.imageUri}
          aspect={props.aspect}
          annotations={props.annotations}
          tool={canDraw ? props.tool : 'point'}
          onChange={props.onChange}
          pointed={pointed ? { x: pointed.xNorm, y: pointed.yNorm } : null}
          onPoint={props.onPoint}
          onBusy={setBusy}
        />
      </View>
      <Floating busy={busy} style={styles.top}>
        <View style={styles.bar}>
          <RoundButton glyph="✕" label={s.cancel} onPress={props.onClose} />
          <View style={styles.dots} pointerEvents="none">
            <Glass radius={16} style={styles.dotsGlass}>
              <StepDots step={0} />
            </Glass>
          </View>
          <PrimaryButton label={s.next} onPress={props.onNext} style={styles.next} />
        </View>
      </Floating>
      <Floating busy={busy} style={styles.bottom}>
        {pointed ? <PointedChip s={s} element={pointed} onClear={props.onClearPoint} /> : null}
        {/* Never unmounted: only faded out, so the first touch changes nothing in the tree. */}
        <View pointerEvents="none" style={{ opacity: fresh && !pointed ? 1 : 0 }}>
          <Glass radius={14} style={styles.hint}>
            <Text style={[softText, styles.hintText]}>{s.zoomHint}</Text>
          </Glass>
        </View>
        <Tools
          s={s}
          tool={props.tool}
          canDraw={canDraw}
          canUndo={props.annotations.length > 0}
          onTool={props.onTool}
          onUndo={() => props.onChange(props.annotations.slice(0, -1))}
        />
      </Floating>
    </View>
  );
}

/** Hidden and out of the way while a finger draws or moves the picture. */
function Floating(props: { busy: boolean; style: object; children: ReactNode }) {
  return (
    <View
      pointerEvents={props.busy ? 'none' : 'box-none'}
      style={[props.style, { opacity: props.busy ? 0 : 1 }]}
    >
      {props.children}
    </View>
  );
}

const TOOLS: Array<{ tool: AnnotationTool; glyph: string; label: keyof Strings }> = [
  { tool: 'pen', glyph: '✎', label: 'pen' },
  { tool: 'block', glyph: '■', label: 'hide' },
  { tool: 'point', glyph: '◎', label: 'point' },
];

/** The tools in one floating capsule; undo sits apart, after a line. */
function Tools(props: {
  s: Strings;
  tool: AnnotationTool;
  canDraw: boolean;
  canUndo: boolean;
  onTool: (tool: AnnotationTool) => void;
  onUndo: () => void;
}) {
  return (
    <Glass radius={30} style={styles.tools}>
      {TOOLS.filter((t) => props.canDraw || t.tool === 'point').map((t) => {
        const selected = props.tool === t.tool;
        return (
          <Pressable
            key={t.tool}
            accessibilityRole="button"
            accessibilityLabel={props.s[t.label]}
            accessibilityState={{ selected }}
            onPress={() => props.onTool(t.tool)}
            style={[styles.tool, selected && styles.toolOn]}
          >
            <Text style={[styles.toolGlyph, selected && styles.toolGlyphOn]}>{t.glyph}</Text>
          </Pressable>
        );
      })}
      <View style={styles.divider} />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.s.undo}
        accessibilityState={{ disabled: !props.canUndo }}
        disabled={!props.canUndo}
        onPress={props.onUndo}
        style={styles.tool}
      >
        <Text style={[styles.toolGlyph, !props.canUndo && styles.toolGlyphOff]}>↶</Text>
      </Pressable>
    </Glass>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  canvas: { flex: 1, paddingHorizontal: 8, paddingTop: 4, paddingBottom: 8 },
  top: { position: 'absolute', top: 10, left: 14, right: 14 },
  bar: {
    height: sizes.roundButton,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  dots: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  dotsGlass: { padding: 10 },
  next: { minHeight: sizes.roundButton, paddingHorizontal: 20 },
  bottom: { position: 'absolute', left: 14, right: 14, bottom: 16, alignItems: 'center', gap: 10 },
  hint: { paddingHorizontal: 12, paddingVertical: 6 },
  hintText: { fontSize: 13 },
  tools: { flexDirection: 'row', alignItems: 'center', padding: 5, gap: 4 },
  tool: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  toolOn: { backgroundColor: colors.accent },
  toolGlyph: { color: colors.text, fontSize: 22 },
  toolGlyphOn: { color: colors.ink },
  toolGlyphOff: { color: colors.night500 },
  divider: { width: 1, height: 26, marginHorizontal: 8, backgroundColor: colors.chromeDivider },
});
