import type { EventBuffer } from '../core/index.ts';
import type { Point } from './annotations.ts';

/** What the person pointed at: where, and what the app's code says about it when known. */
export type PointedElement = {
  xNorm: number;
  yNorm: number;
  widget?: string;
  label?: string;
};

/** How far from the spot (`0..1`, as a share of the screen) a recorded tap still counts as the same element. */
const NEAR = 0.06;

/**
 * Names the element at `spot` from the taps recorded in this session: a React Native screen has
 * no public way to ask the live app what sits at a point, so the newest tap that landed close to
 * the spot lends its hint (the button's own label or component name, never a masked or typed text).
 * Without one, only the position travels.
 */
export function locate(spot: Point, events: EventBuffer): PointedElement {
  const found = [...events.toJson()].reverse().find(
    (event) =>
      event.kind === 'tap' &&
      // What a swipe landed on has moved away since.
      event.swipe == null &&
      typeof event.xNorm === 'number' &&
      typeof event.yNorm === 'number' &&
      typeof event.targetHint === 'string' &&
      Math.hypot(event.xNorm - spot.x, event.yNorm - spot.y) <= NEAR
  );
  const hint = found?.targetHint;
  return {
    xNorm: spot.x,
    yNorm: spot.y,
    ...(typeof hint === 'string' ? { label: hint } : {}),
  };
}
