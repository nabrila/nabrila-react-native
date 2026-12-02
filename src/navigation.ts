import { useEffect } from 'react';
import { guard } from './guard.ts';
import { NabrilaRuntime } from './runtime.ts';

/** Records that the screen is now `route`; the same route twice in a row is one event. */
export function recordRoute(route: string | null | undefined, action = 'navigate'): void {
  guard(() => {
    const runtime = NabrilaRuntime.current;
    if (!runtime || !route || route === runtime.activeRoute) return;
    runtime.recordNavigation({ action, fromRoute: runtime.activeRoute, toRoute: route });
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

let container: unknown = null;
let unsubscribe: (() => void) | null = null;

const routeOf = (): string | null => {
  const name = (container as Container | null)?.getCurrentRoute?.()?.name;
  return typeof name === 'string' ? name : null;
};

/** `onStateChange` of `NavigationContainer`: reads the focused route from `navigationRef`. */
export function onNavigationChange(): void {
  guard(() => recordRoute(routeOf()), undefined);
}

/** Starts reading the route of a container that just attached; the first screen included. */
function attach(value: unknown): void {
  try {
    unsubscribe?.();
  } catch {
    // Already gone.
  }
  unsubscribe = null;
  container = value;
  const ref = value as Container | null;
  if (!ref) return;
  // `onStateChange` only fires on the first change: the screen the app opens on is read here,
  // once the container is ready (or right away when it already is). The container's own methods
  // may throw while it mounts: that is not an error of the SDK, the next state change reads it.
  try {
    // Only React Navigation's container says when it is ready; anything else waits for its events.
    if (typeof ref.isReady !== 'function') return;
    if (ref.isReady()) return recordRoute(routeOf());
    const remove = ref.addListener?.('ready', onNavigationChange);
    if (typeof remove === 'function') unsubscribe = remove as () => void;
  } catch {
    // Nothing to do.
  }
}

/**
 * The `ref` of React Navigation's `NavigationContainer`. An object, so the SDK does not import
 * the library; typed loosely because the container's ref type is stricter than a ref object can
 * promise. When the container attaches, the screen it opens on is recorded with no more code.
 */
export const navigationRef: { current: any } = { // eslint-disable-line @typescript-eslint/no-explicit-any
  get current() {
    return container;
  },
  set current(value: unknown) {
    attach(value);
  },
};

/**
 * Expo Router: pass the path from its hook, `useNabrilaExpoRouter(usePathname())`. The pathname
 * is taken as an argument so the SDK does not depend on `expo-router`.
 */
export function useNabrilaExpoRouter(pathname: string | null | undefined): void {
  useEffect(() => {
    recordRoute(pathname);
  }, [pathname]);
}
