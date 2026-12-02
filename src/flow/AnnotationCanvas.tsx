import { useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { colors } from './style.ts';
import { tokens } from '../generated/tokens.ts';
import type { Annotation, AnnotationTool, Point } from './annotations.ts';
import { StrokeLayer } from './StrokeLayer.tsx';
import { useCanvasGestures } from './use-canvas-gestures.ts';

export const CANVAS_ID = 'nabrila-canvas';

type Props = {
  /** Where the frozen screenshot is shown from; `null` shows an empty frame (only pointing works). */
  imageUri: string | null;
  /** `width / height` of the screen the picture was taken from. */
  aspect: number;
  annotations: Annotation[];
  tool: AnnotationTool;
  onChange: (next: Annotation[]) => void;
  pointed: Point | null;
  onPoint: (spot: Point) => void;
  onBusy: (busy: boolean) => void;
};

/** The biggest box with `aspect` that fits in `avail`. */
export function fitBox(avail: { width: number; height: number }, aspect: number) {
  const width = Math.min(avail.width, avail.height * aspect);
  return { width, height: aspect > 0 ? width / aspect : 0 };
}

/**
 * The frozen screenshot with a layer to draw strokes or opaque blocks on it. The box that takes
 * the touches never moves; the picture inside it is what zooms, so a finger's position is always
 * read in the box's own space.
 */
export function AnnotationCanvas(props: Props) {
  const { size, view, responder } = useCanvasGestures(props);
  const [avail, setAvail] = useState({ width: 0, height: 0 });
  const box = fitBox(avail, props.aspect);
  const { scale, pan } = view;
  return (
    <View style={styles.center} onLayout={(event) => setAvail(event.nativeEvent.layout)}>
      <View
        testID={CANVAS_ID}
        accessible
        accessibilityRole="image"
        style={[styles.box, box]}
        {...responder}
      >
        <View
          pointerEvents="none"
          style={[
            styles.picture,
            {
              width: size.width,
              height: size.height,
              // Scaling acts from the center; the picture is anchored at its corner.
              transform: [
                { translateX: pan.x + ((scale - 1) * size.width) / 2 },
                { translateY: pan.y + ((scale - 1) * size.height) / 2 },
                { scale },
              ],
            },
          ]}
        >
          {props.imageUri ? (
            <Image
              source={{ uri: props.imageUri }}
              resizeMode="stretch"
              style={StyleSheet.absoluteFill}
            />
          ) : null}
          <StrokeLayer annotations={props.annotations} size={size} />
          {props.pointed ? (
            <PointMark x={props.pointed.x * size.width} y={props.pointed.y * size.height} />
          ) : null}
        </View>
      </View>
    </View>
  );
}

/** The light on the marked spot: a target ring. */
export function PointMark({ x, y }: { x: number; y: number }) {
  return (
    <View pointerEvents="none" style={[styles.ring, { left: x - 18, top: y - 18 }]}>
      <View style={styles.dot} />
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', alignSelf: 'stretch' },
  box: { overflow: 'hidden', backgroundColor: colors.night800 },
  picture: { position: 'absolute', left: 0, top: 0 },
  ring: {
    position: 'absolute',
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 3,
    borderColor: colors.light,
    backgroundColor: tokens.colors.lightGlow,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.light },
});
