import { Component, type ReactNode } from 'react';
import { isOff, reportInternalError } from './guard.ts';

type State = { failed: boolean };

/**
 * Wraps the SDK's own screens (the button, the banner, the report flow), never the app. A screen
 * that throws while rendering is counted as an internal error and disappears; the app around it
 * does not notice. Class component because React offers error boundaries only that way.
 */
export class SdkBoundary extends Component<{ children?: ReactNode }, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: unknown): void {
    reportInternalError(error);
  }

  render(): ReactNode {
    return this.state.failed || isOff() ? null : this.props.children;
  }
}
