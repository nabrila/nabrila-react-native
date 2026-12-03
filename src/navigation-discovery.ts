import type { FiberLike } from './tap-resolver.ts';

/**
 * Most fibers looked at in one search. React Navigation's container sits near the top of an app
 * (under its providers), and the search goes level by level, so it is found long before this; the
 * cap only bounds the cost of an app that has none.
 */
const MAX_FIBERS = 5000;

/** React's tag for the fiber at the top of a tree (`HostRoot`), stable since React 16. */
const HOST_ROOT = 3;
const MAX_CLIMB = 500;

/**
 * The top of the tree `fiber` lives in, as React shows it now. A fiber kept from an earlier
 * render may point at an old copy of the tree; the top one's `stateNode` is React's root, whose
 * `current` is always the tree on screen.
 */
export function currentRootOf(fiber: FiberLike | null | undefined): FiberLike | null {
  let f = fiber ?? null;
  for (let steps = 0; f && steps < MAX_CLIMB; steps++) {
    if (f.tag === HOST_ROOT) {
      const current = (f.stateNode as { current?: FiberLike } | null | undefined)?.current;
      return current ?? f;
    }
    f = f.return ?? null;
  }
  return null;
}

const fn = (value: unknown, name: string) =>
  typeof (value as Record<string, unknown>)[name] === 'function';

/**
 * True for the object React Navigation's container hands to its children through
 * `NavigationContainerRefContext`: the same object its `ref` gives the app. Only a container has
 * all of these; the `navigation` of a screen has no `getRootState` nor `resetRoot`. Read by shape,
 * so the SDK never imports React Navigation and works with any version that has them (5 to 7).
 */
export function isNavigationContainer(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  return ['getCurrentRoute', 'getRootState', 'resetRoot', 'isReady', 'addListener'].every((name) =>
    fn(value, name)
  );
}

/**
 * Finds the app's React Navigation container under `root` (the top of the app's tree), with no
 * code from the app. It looks for the context provider every container renders,
 * level by level, so the outermost container wins over a nested independent one. Expo Router
 * renders the same container, so it is found the same way. Fibers are internal to React: every
 * read is defensive, and a tree it cannot read simply yields `null`.
 */
export function findNavigationContainer(root: FiberLike | null | undefined): unknown {
  if (!root) return null;
  const queue: FiberLike[] = [];
  const add = (first: FiberLike | null | undefined) => {
    for (let f = first; f && queue.length < MAX_FIBERS; f = f.sibling) queue.push(f);
  };
  add(root.child);
  for (let i = 0; i < queue.length; i++) {
    const fiber = queue[i]!;
    const value = (fiber.memoizedProps as { value?: unknown } | null | undefined)?.value;
    if (isNavigationContainer(value)) return value;
    add(fiber.child);
  }
  return null;
}
