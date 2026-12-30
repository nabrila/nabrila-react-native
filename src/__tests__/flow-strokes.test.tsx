import { describe, expect, it } from '@jest/globals';
import { StyleSheet, type ViewStyle } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import {
  PIECE_POINTS,
  strokePieces,
  strokeSegments,
  strokeWidths,
  type Annotation,
  type Point,
  type Size,
} from '../flow/annotations';
import { DescribeStep } from '../flow/DescribeStep';
import { MarkStep } from '../flow/MarkStep';
import { StrokeLayer } from '../flow/StrokeLayer';
import { flowStrings } from '../flow-strings';
import { tokens } from '../generated/tokens';

const s = flowStrings('en');
const { stroke: STROKE, halo: HALO, block: BLOCK } = tokens.annotationPalette;
const SIZE: Size = { width: 200, height: 400 };

type Node = { props: Record<string, unknown>; children: (Node | string)[] };

/** The styles of what the layer paints, in paint order: the same object means it was not redrawn. */
function painted(node: Node | string = screen.root as unknown as Node): ViewStyle[] {
  if (typeof node === 'string') return [];
  const color = (StyleSheet.flatten(node.props.style as ViewStyle) ?? {}).backgroundColor;
  const own = color === HALO || color === STROKE || color === BLOCK;
  return [...(own ? [node.props.style as ViewStyle] : []), ...node.children.flatMap(painted)];
}

function redrawn(before: ViewStyle[]): number {
  const known = new Set(before);
  return painted().filter((style) => !known.has(style)).length;
}

/** A wavy stroke of `count` points that starts at `y`. */
const wave = (count: number, y = 0.1): Annotation => ({
  kind: 'stroke',
  points: Array.from({ length: count }, (_, i) => ({ x: 0.1 + (i % 7) * 0.1, y: y + i * 0.01 })),
});
const block: Annotation = { kind: 'block', rect: { left: 0.1, top: 0.1, right: 0.6, bottom: 0.3 } };

/** What has to be painted, in order: the whole halo, then the whole line; bars, then dots. */
function expected(annotations: Annotation[], size: Size): ViewStyle[] {
  const { line, halo } = strokeWidths(size.width);
  const box = (cx: number, cy: number, length: number, width: number, color: string) => ({
    position: 'absolute' as const,
    left: cx - (length + width) / 2,
    top: cy - width / 2,
    width: length + width,
    height: width,
    borderRadius: width / 2,
    backgroundColor: color,
  });
  return annotations.flatMap((note): ViewStyle[] => {
    if (note.kind === 'block') {
      const { left, top, right, bottom } = note.rect;
      return [
        {
          position: 'absolute',
          left: left * size.width,
          top: top * size.height,
          width: (right - left) * size.width,
          height: (bottom - top) * size.height,
          backgroundColor: BLOCK,
        },
      ];
    }
    return [halo, line].flatMap((width, layer) => {
      const color = layer === 0 ? HALO : STROKE;
      return [
        ...strokeSegments(note.points, size).map((bar) => ({
          ...box(bar.cx, bar.cy, bar.length, width, color),
          transform: [{ rotate: `${bar.angle}deg` }],
        })),
        ...note.points.map((p) => box(p.x * size.width, p.y * size.height, 0, width, color)),
      ];
    });
  });
}

const touches = (...at: [number, number][]) => ({
  nativeEvent: { touches: at.map(([locationX, locationY]) => ({ locationX, locationY })) },
});

function Mark({ initial }: { initial: Annotation[] }) {
  const [annotations, setAnnotations] = useState(initial);
  const nothing = () => undefined;
  return (
    <MarkStep
      s={s}
      imageUri="file:///tmp/png-1.png"
      aspect={0.5}
      annotations={annotations}
      tool="pen"
      pointed={null}
      onTool={nothing}
      onChange={setAnnotations}
      onPoint={nothing}
      onClearPoint={nothing}
      onClose={nothing}
      onNext={nothing}
    />
  );
}

async function mark(initial: Annotation[]) {
  await render(<Mark initial={initial} />);
  const canvas = screen.getByTestId('nabrila-canvas');
  await fireEvent(canvas, 'layout', { nativeEvent: { layout: SIZE } });
  return canvas;
}

describe('what is drawn again', () => {
  it('is only the end of the stroke when the finger moves', async () => {
    const canvas = await mark([wave(40)]);
    await fireEvent(canvas, 'touchStart', touches([10, 10]));
    for (let y = 20; y <= 400; y += 10) await fireEvent(canvas, 'touchMove', touches([10, y]));
    const before = painted();
    // Two strokes of 40 points; each point has a dot, each pair a bar, in the halo and the line.
    expect(before).toHaveLength(2 * 2 * (40 + 39));
    await fireEvent(canvas, 'touchMove', touches([20, 400]));
    expect(painted()).toHaveLength(before.length + 4);
    const again = redrawn(before);
    expect(again).toBeGreaterThan(0);
    expect(again).toBeLessThanOrEqual(4 * PIECE_POINTS);
  });

  it('is nothing when two fingers zoom', async () => {
    const canvas = await mark([wave(40), block]);
    await fireEvent(canvas, 'touchStart', touches([50, 50], [100, 100]));
    const strokes = painted().filter((style) => style.backgroundColor !== BLOCK);
    await fireEvent(canvas, 'touchMove', touches([40, 40], [140, 140]));
    // The block is one plain view: it is not worth remembering.
    expect(redrawn(strokes)).toBe(1);
  });

  it('is nothing when a key is typed in the note', async () => {
    function Describe() {
      const [note, setNote] = useState('');
      const [annotations] = useState([wave(40)]);
      const nothing = () => undefined;
      return (
        <DescribeStep
          s={s}
          imageUri="file:///tmp/png-1.png"
          aspect={0.5}
          annotations={annotations}
          summary={{
            taps: 0,
            screens: 0,
            requests: 0,
            logs: 0,
            bodies: false,
            replaySeconds: null,
            contextKeys: [],
          }}
          sent={async () => []}
          copySecret={undefined}
          note={note}
          kind={null}
          pointed={null}
          onNote={setNote}
          onKind={nothing}
          onClearPoint={nothing}
          onBack={nothing}
          onSend={nothing}
        />
      );
    }
    await render(<Describe />);
    const before = painted();
    expect(before.length).toBeGreaterThan(0);
    await fireEvent.changeText(screen.getByLabelText(s.notePlaceholder), 'It');
    expect(screen.getByDisplayValue('It')).toBeTruthy();
    expect(redrawn(before)).toBe(0);
  });
});

describe('what the layer paints', () => {
  const layer = (annotations: Annotation[], size: Size) => (
    <StrokeLayer annotations={annotations} size={size} />
  );

  it('is every piece in order, whatever the length, small or full size', async () => {
    const counts = [1, 2, PIECE_POINTS, PIECE_POINTS + 1, 2 * PIECE_POINTS + 1];
    for (const count of counts) {
      const notes = [wave(count), block, wave(count, 0.5)];
      const { rerender } = await render(layer(notes, SIZE));
      expect(painted()).toEqual(expected(notes, SIZE));
      const thumbnail = { width: 72, height: 144 };
      await rerender(layer(notes, thumbnail));
      expect(painted()).toEqual(expected(notes, thumbnail));
      const turned = { width: 400, height: 200 };
      await rerender(layer(notes, turned));
      expect(painted()).toEqual(expected(notes, turned));
    }
  });

  it('follows a stroke that takes the place of another one, also with the same ends', async () => {
    const first = wave(40);
    const { rerender } = await render(layer([first], SIZE));
    const points: Point[] = first.kind === 'stroke' ? first.points : [];
    const swapped = points.map((p, i) => (i === 5 || i === 20 ? { x: 0.9, y: 0.9 } : p));
    const others: Annotation[] = [wave(40, 0.3), { kind: 'stroke', points: swapped }, wave(17)];
    for (const other of others) {
      await rerender(layer([other], SIZE));
      expect(painted()).toEqual(expected([other], SIZE));
      await rerender(layer([first], SIZE));
      expect(painted()).toEqual(expected([first], SIZE));
    }
  });
});

it('cuts a stroke in pieces and leaves no point out', () => {
  const points = Array.from({ length: 2 * PIECE_POINTS + 1 }, (_, i) => ({ x: i, y: i }));
  expect(strokePieces(points).map((piece) => piece.length)).toEqual([
    PIECE_POINTS,
    PIECE_POINTS,
    1,
  ]);
  expect(strokePieces(points).flat()).toEqual(points);
  expect(strokePieces([])).toEqual([]);
});
