import { useCallback, useRef, useState } from 'react';
import { useLatest } from './use-latest.ts';
import type { GestureResponderEvent, LayoutChangeEvent } from 'react-native';
import {
  IDENTITY_VIEW,
  blockRect,
  focalOf,
  isTinyBlock,
  isWorthAdding,
  pinchTo,
  spreadOf,
  stepsBetween,
  toPicture,
  type Annotation,
  type AnnotationTool,
  type Pinch,
  type Point,
  type Size,
  type View,
} from './annotations.ts';

type Mode = 'idle' | 'draw' | 'move' | 'tap';

/** A finger that moves more than this many pixels is no longer a tap. */
const TAP_SLOP = 12;

type Options = {
  annotations: Annotation[];
  tool: AnnotationTool;
  onChange: (next: Annotation[]) => void;
  onPoint: (spot: Point) => void;
  /** True while a finger draws or moves the picture, so the screen can step its controls aside. */
  onBusy: (busy: boolean) => void;
};

const touchesOf = (event: GestureResponderEvent): Point[] =>
  event.nativeEvent.touches.map((t) => ({ x: t.locationX, y: t.locationY }));

/**
 * One finger draws (or, with the point tool, a tap marks a spot); two fingers zoom and move the
 * picture and never leave a line behind. Coordinates are kept on the picture, `0..1`, whatever the
 * zoom. Returns the responder props for the box that takes the touches, and the view to apply.
 */
export function useCanvasGestures(options: Options) {
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  const [view, setView] = useState<View>(IDENTITY_VIEW);
  const live = useLatest({ ...options, size, view });
  const g = useRef({
    mode: 'idle' as Mode,
    start: { x: 0, y: 0 } as Point,
    lastScreen: null as Point | null,
    list: options.annotations,
    made: false,
    pinch: null as Pinch | null,
    tapAt: { x: 0, y: 0 } as Point,
    moved: false,
  });

  const commit = (list: Annotation[]) => {
    g.current.list = list;
    live.current.onChange(list);
  };

  const beginMove = (touches: Point[]) => {
    g.current.mode = 'move';
    return (g.current.pinch = {
      base: live.current.view,
      focal: focalOf(touches),
      distance: spreadOf(touches),
    });
  };

  /** A second finger turns the line the first one began into the start of a pinch: it goes away. */
  const dropMark = () => {
    if (g.current.made) commit(g.current.list.slice(0, -1));
    g.current.made = false;
  };

  const onStart = (event: GestureResponderEvent) => {
    const { tool, size: box, view: now, onBusy } = live.current;
    const touches = touchesOf(event);
    const first = touches[0];
    onBusy(true);
    if (!first) return;
    if (touches.length > 1 && g.current.mode !== 'idle') {
      // A second finger came down on a gesture that already began.
      dropMark();
      return void beginMove(touches);
    }
    g.current.list = live.current.annotations;
    g.current.made = false;
    g.current.moved = false;
    if (touches.length > 1) return void beginMove(touches);
    if (tool === 'point') {
      g.current.mode = 'tap';
      g.current.tapAt = first;
      return;
    }
    const point = toPicture(first, now, box);
    g.current.mode = 'draw';
    g.current.start = point;
    g.current.lastScreen = first;
    g.current.made = true;
    commit([
      ...g.current.list,
      tool === 'pen'
        ? { kind: 'stroke', points: [point] }
        : { kind: 'block', rect: blockRect(point, point) },
    ]);
  };

  const onMove = (event: GestureResponderEvent) => {
    const { size: box, view: now } = live.current;
    const touches = touchesOf(event);
    const first = touches[0];
    if (!first) return;
    if (g.current.mode !== 'move' && touches.length > 1) {
      dropMark();
      beginMove(touches);
    }
    const { mode, pinch } = g.current;
    if (mode === 'move' && pinch) {
      setView(pinchTo(pinch, touches, box));
    } else if (mode === 'tap') {
      const { tapAt } = g.current;
      if (Math.hypot(first.x - tapAt.x, first.y - tapAt.y) > TAP_SLOP) {
        g.current.moved = true;
        if (now.scale > 1) {
          setView(pinchTo(beginMove([tapAt]), touches, box));
        }
      }
    } else if (mode === 'draw') {
      if (!isWorthAdding(g.current.lastScreen, first)) return;
      g.current.lastScreen = first;
      const point = toPicture(first, now, box);
      const list = g.current.list;
      const current = list[list.length - 1];
      if (!current) return;
      const next: Annotation =
        current.kind === 'stroke'
          ? {
              kind: 'stroke',
              points: [
                ...current.points,
                ...stepsBetween(current.points[current.points.length - 1] ?? point, point, box),
              ],
            }
          : { kind: 'block', rect: blockRect(g.current.start, point) };
      commit([...list.slice(0, -1), next]);
    }
  };

  /** A finger lifted: while others stay down the pinch starts over from them, else the gesture ends. */
  const onEnd = (event: GestureResponderEvent) => {
    const rest = touchesOf(event);
    if (rest.length > 0) {
      if (g.current.mode === 'move') beginMove(rest);
      return;
    }
    finish(true);
  };

  const finish = (tapped: boolean) => {
    const { mode, list } = g.current;
    if (mode === 'tap' && tapped && !g.current.moved) {
      live.current.onPoint(toPicture(g.current.tapAt, live.current.view, live.current.size));
    }
    const last = list[list.length - 1];
    if (mode === 'draw' && last?.kind === 'block' && isTinyBlock(last.rect))
      commit(list.slice(0, -1));
    g.current.mode = 'idle';
    g.current.pinch = null;
    g.current.made = false;
    live.current.onBusy(false);
  };

  return {
    size,
    view,
    responder: {
      // The canvas claims the touch at once, so nothing waits for a movement threshold; the
      // gesture itself reads the raw touch events, which start at the exact point of the first
      // finger (the responder's grant can arrive after the finger already moved).
      onStartShouldSetResponder: () => true,
      onMoveShouldSetResponder: () => true,
      onResponderTerminationRequest: () => false,
      onTouchStart: onStart,
      onTouchMove: onMove,
      onTouchEnd: onEnd,
      onTouchCancel: () => finish(false),
      onLayout: useCallback((event: LayoutChangeEvent) => setSize(event.nativeEvent.layout), []),
    },
  };
}
