import { Component } from 'react';
import { guard } from './guard.ts';
import { watchAppTree } from './navigation.ts';
import { currentRootOf } from './navigation-discovery.ts';
import type { FiberLike } from './tap-resolver.ts';

/**
 * Renders nothing. Placed by `NabrilaScope` beside the app, it gives the SDK a way into the tree
 * the app lives in, so the screens are named with no code from the app. A class, because React
 * keeps a class's fiber on the instance (`_reactInternals`; `_reactInternalFiber` before React 17).
 */
export class NavigationProbe extends Component {
  private stopWatching: (() => void) | null = null;

  override componentDidMount(): void {
    this.stopWatching = guard(() => watchAppTree(() => this.root()), null);
  }

  override componentWillUnmount(): void {
    guard(() => this.stopWatching?.(), undefined);
    this.stopWatching = null;
  }

  /** The top of the tree on screen, which holds the app and this probe. */
  private root(): FiberLike | null {
    const self = this as unknown as {
      _reactInternals?: FiberLike;
      _reactInternalFiber?: FiberLike;
    };
    return currentRootOf(self._reactInternals ?? self._reactInternalFiber);
  }

  override render(): null {
    return null;
  }
}
