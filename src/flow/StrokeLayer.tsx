import { StyleSheet, View } from 'react-native';
import { tokens } from '../generated/tokens.ts';
import { strokeSegments, strokeWidths, type Annotation, type Size } from './annotations.ts';

const { stroke: STROKE, halo: HALO, block: BLOCK } = tokens.annotationPalette;

/**
 * The drawings over a picture of `size`, made of plain views: each piece of a stroke is a bar
 * with round ends, rotated into place, with a white edge under it so it reads on any screenshot.
 * The same layer is drawn small in the thumbnail and full size when the drawing is burned in.
 */
export function StrokeLayer({
  annotations,
  size,
}: {
  annotations: readonly Annotation[];
  size: Size;
}) {
  const { line, halo } = strokeWidths(size.width);
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {annotations.map((note, index) =>
        note.kind === 'block' ? (
          <View
            key={index}
            style={{
              position: 'absolute',
              left: note.rect.left * size.width,
              top: note.rect.top * size.height,
              width: (note.rect.right - note.rect.left) * size.width,
              height: (note.rect.bottom - note.rect.top) * size.height,
              backgroundColor: BLOCK,
            }}
          />
        ) : (
          [halo, line].map((width, layer) => [
            ...strokeSegments(note.points, size).map((segment, i) => (
              <View
                key={`${index}-${layer}-s${i}`}
                style={{
                  position: 'absolute',
                  left: segment.cx - (segment.length + width) / 2,
                  top: segment.cy - width / 2,
                  width: segment.length + width,
                  height: width,
                  borderRadius: width / 2,
                  backgroundColor: layer === 0 ? HALO : STROKE,
                  transform: [{ rotate: `${segment.angle}deg` }],
                }}
              />
            )),
            // A round dot on every point closes the joints, so no piece of the line goes missing.
            ...note.points.map((point, i) => (
              <View
                key={`${index}-${layer}-d${i}`}
                style={{
                  position: 'absolute',
                  left: point.x * size.width - width / 2,
                  top: point.y * size.height - width / 2,
                  width,
                  height: width,
                  borderRadius: width / 2,
                  backgroundColor: layer === 0 ? HALO : STROKE,
                }}
              />
            )),
          ])
        )
      )}
    </View>
  );
}
