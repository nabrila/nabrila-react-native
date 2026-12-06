import { useEffect } from 'react';
import { routeName } from './core/index.ts';
import { guard } from './guard.ts';
import { findNavigationContainer } from './navigation-discovery.ts';
import { NabrilaRuntime } from './runtime.ts';
import type { FiberLike } from './tap-resolver.ts';

/** Records that the screen is now `route`; the same route twice in a row is one event. */
export function recordRoute(route: string | null | undefined, action = 'navigate'): void {
  guard(() => {
    const runtime = NabrilaRuntime.current;
    if (!runtime || !route) return;
    const clean = routeName(route);
    if (!clean || clean === runtime.activeRoute) return;
    runtime.recordNavigation({ action, fromRoute: runtime.activeRoute, toRoute: clean });
  }, undefined);
}

/**
 * Sets the screen by hand, for an app with its own navigation (no React Navigation, no Expo
 * Router). `null` clears it: a report from a screen outside any router then carries no route
 * instead of the last one that was known.
 */
export function setRoute(name: string | null): void {
  guard(() => {
    if (name === null) {
      const runtime = NabrilaRuntime.current;
      if (runtime) runtime.activeRoute = null;
      return;
    }
    if (typeof name === 'string') recordRoute(name);
  }, undefined);
}

type Container = {
  getCurrentRoute?: () => { name?: unknown } | undefined;
  isReady?: () => boolean;
  addListener?: (type: string, listener: () => void) => unknown;
};

/**
 * Where the container came from. `app`: the app handed it over (`trackNavigation`, or the
 * `navigationRef` of 0.1); the SDK then never looks for another. `found`: the SDK found it in the
 * app's tree by itself, and looks again when the app mounts a new one.
 */
type Source = 'app' | 'found';

let container: unknown = null;
let source: Source | null = null;
let unsubscribe: Array<() => void> = [];

const routeOf = (): string | null => {
  const name = (container as Container | null)?.getCurrentRoute?.()?.name;
  return typeof name === 'string' ? name : null;
};

/** Reads the focused route of the container the SDK follows; `onStateChange` of 0.1 calls it. */
export function onNavigationChange(): void {
  guard(() => recordRoute(routeOf()), undefined);
}

function detach(): void {
  for (const off of unsubscribe.splice(0)) {
    try {
      off();
    } catch {
      // Already gone.
    }
  }
}

/**
 * Follows a React Navigation container: every change of its state names the screen, and the
 * screen it opens on is read as soon as it is ready. Only the container's public methods are used
 * (`addListener('state')`, `getCurrentRoute`), the ones its docs offer for analytics. They may
 * throw while it mounts: that is not an error of the SDK, the next change reads it.
 */
function attach(value: unknown, from: Source): void {
  detach();
  container = value;
  source = value ? from : null;
  const ref = value as Container | null;
  if (!ref) return;
  for (const type of typeof ref.addListener === 'function' ? ['state', 'ready'] : []) {
    try {
      const remove = ref.addListener!(type, onNavigationChange);
      if (typeof remove === 'function') unsubscribe.push(remove as () => void);
    } catch {
      // A container that does not take this event: the others still name the screen.
    }
  }
  try {
    if (typeof ref.isReady === 'function' && ref.isReady()) recordRoute(routeOf());
  } catch {
    // Not ready to be read yet: its `ready` event will be.
  }
}

/**
 * Follows the app's own React Navigation container, for the rare app the SDK cannot find by
 * itself (a container outside `NabrilaScope`). Takes what the app already has: the container, a
 * `createNavigationContainerRef()` or a `useRef` object; nothing on the container changes.
 */
export function trackNavigation(ref: unknown): void {
  guard(() => {
    const value =
      typeof (ref as Container | null)?.getCurrentRoute === 'function'
        ? ref
        : ((ref as { current?: unknown } | null)?.current ?? null);
    if (value !== container || source !== 'app') attach(value, 'app');
  }, undefined);
}

/**
 * The `ref` of React Navigation's `NavigationContainer`, from 0.1. Still works, and is no longer
 * needed: the SDK finds the container by itself.
 */
// `any` on purpose: `<NavigationContainer ref={navigationRef}>` type-checks whatever version of
// React Navigation the app has. The setter accepts anything and checks it at run time.
// oxlint-disable-next-line typescript/no-explicit-any
export const navigationRef: { current: any } = {
  get current() {
    return source === 'app' ? container : null;
  },
  set current(value: unknown) {
    guard(() => attach(value, 'app'), undefined);
  },
};

/** The fiber under which the app's tree hangs, given by `NabrilaScope`. */
let appRoot: (() => FiberLike | null) | null = null;
let lastLook = -Infinity;
let retry: ReturnType<typeof setTimeout> | null = null;
/** Waits between the first looks: an app may show a splash or a login before its container. */
const FIRST_LOOKS_MS = [0, 250, 1000, 3000, 10_000];
/** At most one look per second when a tap asks for one. */
const LOOK_EVERY_MS = 1000;

/** Looks once in the app's tree; follows what it finds. True when a container is followed. */
function look(): boolean {
  if (source === 'app' || !appRoot) return source === 'app';
  const found = findNavigationContainer(appRoot());
  if (found && found !== container) attach(found, 'found');
  else if (!found && source === 'found') attach(null, 'found');
  return found !== null;
}

/**
 * `NabrilaScope` calls it once it is mounted: the SDK looks for the app's React Navigation
 * container (Expo Router's included) with no code from the app, a few times while the app starts.
 */
export function watchAppTree(root: () => FiberLike | null): () => void {
  appRoot = root;
  let attempt = 0;
  const next = () => {
    retry = null;
    const done = guard(look, false);
    attempt += 1;
    if (!done && attempt < FIRST_LOOKS_MS.length) {
      retry = setTimeout(next, FIRST_LOOKS_MS[attempt]);
    }
  };
  next();
  return () => {
    if (retry) clearTimeout(retry);
    retry = null;
    if (appRoot === root) appRoot = null;
    if (source === 'found') attach(null, 'found');
  };
}

/**
 * Looks again, at most once a second: on a tap and before a report. It notices a container that
 * mounted late (after a login) or that the app swapped for another.
 */
export function refreshNavigation(now: number = Date.now()): void {
  guard(() => {
    if (source === 'app' || !appRoot || now - lastLook < LOOK_EVERY_MS) return;
    lastLook = now;
    look();
  }, undefined);
}

/** Forgets the container and the tree. Not public: `stop` and the tests use it. */
export function resetNavigation(): void {
  if (retry) clearTimeout(retry);
  retry = null;
  appRoot = null;
  lastLook = -Infinity;
  attach(null, 'found');
}

/**
 * Expo Router: pass the path from its hook, `useNabrilaExpoRouter(usePathname())`. Not needed
 * any more (the SDK finds Expo Router's container by itself); kept for apps on 0.1.
 */
export function useNabrilaExpoRouter(pathname: string | null | undefined): void {
  useEffect(() => {
    recordRoute(pathname);
  }, [pathname]);
}
