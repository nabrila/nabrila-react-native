/** What the person drew over the screenshot. Coordinates are `0..1` of the picture, whatever the zoom. */

export type Point = { x: number; y: number };
export type Size = { width: number; height: number };
export type Rect = { left: number; top: number; right: number; bottom: number };

/** Free-hand stroke. */
export type Stroke = { kind: 'stroke'; points: Point[] };
/** Opaque block that hides what is under it. */
export type Block = { kind: 'block'; rect: Rect };
export type Annotation = Stroke | Block;

export type AnnotationTool = 'pen' | 'block' | 'point';

/** Most a person can zoom into the screenshot. */
export const MAX_CANVAS_ZOOM = 5;
/** Stroke width as a fraction of the picture's width. */
export const STROKE_WIDTH_FRACTION = 0.011;
/** The white edge around a stroke, per side, as a fraction of its width. */
export const HALO_FRACTION = 0.35;

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);
export const clamp01 = (value: number) => clamp(value, 0, 1);

/** A piece of a stroke, drawn as a rotated bar: center, length and angle in degrees. */
export type Segment = { cx: number; cy: number; length: number; angle: number };

/**
 * The straight pieces that make a stroke on a canvas of `size`. A single point gives one piece of
 * length 0, which the round caps turn into a dot.
 */
export function strokeSegments(points: readonly Point[], size: Size): Segment[] {
  const at = (p: Point) => ({ x: p.x * size.width, y: p.y * size.height });
  if (points.length === 0) return [];
  if (points.length === 1) {
    const only = at(points[0] as Point);
    return [{ cx: only.x, cy: only.y, length: 0, angle: 0 }];
  }
  const out: Segment[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = at(points[i - 1] as Point);
    const b = at(points[i] as Point);
    out.push({
      cx: (a.x + b.x) / 2,
      cy: (a.y + b.y) / 2,
      length: Math.hypot(b.x - a.x, b.y - a.y),
      angle: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI,
    });
  }
  return out;
}

/** Points in a piece of a stroke: a finger that moves redraws one piece, however long the stroke. */
export const PIECE_POINTS = 16;

/** The points of a stroke cut into pieces of `PIECE_POINTS`, in order; the last one has the rest. */
export function strokePieces(points: readonly Point[]): Point[][] {
  return Array.from({ length: Math.ceil(points.length / PIECE_POINTS) }, (_, i) =>
    points.slice(i * PIECE_POINTS, (i + 1) * PIECE_POINTS)
  );
}

/** The rectangle with corners `a` and `b`, whichever way the finger went. */
export function blockRect(a: Point, b: Point): Rect {
  return {
    left: Math.min(a.x, b.x),
    top: Math.min(a.y, b.y),
    right: Math.max(a.x, b.x),
    bottom: Math.max(a.y, b.y),
  };
}

/** A block too small to see hides nothing: it was a slip of the finger. */
export function isTinyBlock(rect: Rect): boolean {
  return rect.right - rect.left < 0.01 || rect.bottom - rect.top < 0.005;
}

/** Width of a stroke and of its white halo, in pixels, for a picture `pictureWidth` wide. */
export function strokeWidths(pictureWidth: number): { line: number; halo: number } {
  const line = pictureWidth * STROKE_WIDTH_FRACTION;
  return { line, halo: line * (1 + 2 * HALO_FRACTION) };
}

export type View = { scale: number; pan: Point };
export const IDENTITY_VIEW: View = { scale: 1, pan: { x: 0, y: 0 } };

/** Where on the picture (`0..1`) a spot of the box lands, given the zoom and pan. */
export function toPicture(local: Point, view: View, size: Size): Point {
  return {
    x: clamp01((local.x - view.pan.x) / view.scale / (size.width || 1)),
    y: clamp01((local.y - view.pan.y) / view.scale / (size.height || 1)),
  };
}

/** Keeps the zoomed picture covering the box. */
export function clampView(view: View, size: Size): View {
  const scale = clamp(view.scale, 1, MAX_CANVAS_ZOOM);
  return {
    scale,
    pan: {
      x: clamp(view.pan.x, size.width * (1 - scale), 0),
      y: clamp(view.pan.y, size.height * (1 - scale), 0),
    },
  };
}

/** Where the fingers were when a two-finger gesture began. */
export type Pinch = { base: View; focal: Point; distance: number };

export const focalOf = (touches: readonly Point[]): Point => ({
  x: touches.reduce((sum, t) => sum + t.x, 0) / (touches.length || 1),
  y: touches.reduce((sum, t) => sum + t.y, 0) / (touches.length || 1),
});

export const spreadOf = (touches: readonly Point[]): number =>
  touches.length < 2
    ? 0
    : Math.hypot(
        (touches[0] as Point).x - (touches[1] as Point).x,
        (touches[0] as Point).y - (touches[1] as Point).y
      );

/** The view after the fingers moved: the spot of the picture under them stays under them. */
export function pinchTo(start: Pinch, touches: readonly Point[], size: Size): View {
  const ratio = start.distance > 0 && touches.length > 1 ? spreadOf(touches) / start.distance : 1;
  const scale = clamp(start.base.scale * ratio, 1, MAX_CANVAS_ZOOM);
  const anchor = {
    x: (start.focal.x - start.base.pan.x) / start.base.scale,
    y: (start.focal.y - start.base.pan.y) / start.base.scale,
  };
  const now = focalOf(touches);
  return clampView(
    { scale, pan: { x: now.x - anchor.x * scale, y: now.y - anchor.y * scale } },
    size
  );
}

/** Skips points closer than a pixel and a half on screen: they add weight and nothing else. */
export const isWorthAdding = (last: Point | null, next: Point): boolean =>
  last === null || Math.hypot(next.x - last.x, next.y - last.y) >= 1.5;

/** Longest straight piece a stroke keeps between two points, in pixels. */
export const MAX_STEP_PX = 24;

/**
 * The points to add to go from `from` to `to` (both `0..1` on a picture of `size`): `to` alone for
 * a short step, and evenly spaced ones for a long one (a fast swipe, or events that arrived
 * together), so a stroke never depends on one long piece to cover a stretch.
 */
export function stepsBetween(from: Point, to: Point, size: Size): Point[] {
  const distance = Math.hypot((to.x - from.x) * size.width, (to.y - from.y) * size.height);
  const count = Math.max(1, Math.ceil(distance / MAX_STEP_PX));
  return Array.from({ length: count }, (_, i) => ({
    x: from.x + ((to.x - from.x) * (i + 1)) / count,
    y: from.y + ((to.y - from.y) * (i + 1)) / count,
  }));
}
