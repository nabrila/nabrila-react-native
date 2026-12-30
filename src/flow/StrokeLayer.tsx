import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { tokens } from '../generated/tokens.ts';
import {
  strokePieces,
  strokeSegments,
  strokeWidths,
  type Annotation,
  type Point,
  type Size,
} from './annotations.ts';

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
          <StrokeView key={index} points={note.points} width={size.width} height={size.height} />
        )
      )}
    </View>
  );
}

type StrokeProps = { points: readonly Point[]; width: number; height: number };

/**
 * One stroke, on a picture of `width` by `height`. It takes four views per point, and a finger adds
 * points many times a second: only the pieces with new points are drawn again. The whole halo goes
 * under the whole line, and in each of them the bars go under the dots.
 */
const StrokeView = memo(function StrokeView({ points, width, height }: StrokeProps) {
  const pieces = strokePieces(points);
  const { line, halo } = strokeWidths(width);
  return (
    <View style={StyleSheet.absoluteFill}>
      {[halo, line].map((thickness, layer) => {
        const shared = { width, height, thickness, color: layer === 0 ? HALO : STROKE };
        return [
          ...pieces.map((piece, i) => (
            <Bars key={`${layer}-s${i}`} points={piece} from={pieces[i - 1]?.at(-1)} {...shared} />
          )),
          // A round dot on every point closes the joints, so no piece of the line goes missing.
          ...pieces.map((piece, i) => <Dots key={`${layer}-d${i}`} points={piece} {...shared} />),
        ];
      })}
    </View>
  );
});

type PieceProps = StrokeProps & {
  /** The last point of the piece before, where the first bar of this one starts. */
  from?: Point | undefined;
  thickness: number;
  color: string;
};

/**
 * Whether two pieces draw the same. A point is never edited in place, only replaced, so the same
 * objects are the same places; all of them are compared, whatever was undone or drawn in between.
 */
const samePiece = (a: PieceProps, b: PieceProps): boolean =>
  a.width === b.width &&
  a.height === b.height &&
  a.thickness === b.thickness &&
  a.color === b.color &&
  a.from === b.from &&
  a.points.length === b.points.length &&
  a.points.every((point, i) => point === b.points[i]);

const Bars = memo(function Bars(props: PieceProps) {
  const { points, from, thickness, color } = props;
  return (
    <View style={StyleSheet.absoluteFill}>
      {strokeSegments(from ? [from, ...points] : points, props).map((segment, i) => (
        <View
          key={i}
          style={{
            position: 'absolute',
            left: segment.cx - (segment.length + thickness) / 2,
            top: segment.cy - thickness / 2,
            width: segment.length + thickness,
            height: thickness,
            borderRadius: thickness / 2,
            backgroundColor: color,
            transform: [{ rotate: `${segment.angle}deg` }],
          }}
        />
      ))}
    </View>
  );
}, samePiece);

const Dots = memo(function Dots({ points, width, height, thickness, color }: PieceProps) {
  return (
    <View style={StyleSheet.absoluteFill}>
      {points.map((point, i) => (
        <View
          key={i}
          style={{
            position: 'absolute',
            left: point.x * width - thickness / 2,
            top: point.y * height - thickness / 2,
            width: thickness,
            height: thickness,
            borderRadius: thickness / 2,
            backgroundColor: color,
          }}
        />
      ))}
    </View>
  );
}, samePiece);
