import type { DeliveryOutcome } from './core/index.ts';

/** How the moments before a report are recorded. Same options as `NabrilaReplay` in Flutter. */
export type NabrilaReplayOptions = {
  /** Default `true`. */
  enabled?: boolean;
  frameIntervalMs?: number;
  maxFrames?: number;
  maxMemoryBytes?: number;
  maxSide?: number;
  imageQuality?: number;
  videoQuality?: number;
  maskAllText?: boolean;
  maskAllImages?: boolean;
};

export type NabrilaNetworkOptions = {
  /** Keep redacted headers and a preview of text bodies. Default `false`. */
  captureBodies?: boolean;
};

export type NabrilaOptions = {
  /** Starts with `nbr_`. */
  appKey: string;
  /** With `false` nothing is created: no hooks, no button, no recording, no uploads. */
  enabled: boolean;
  /** The git commit the build came from (7 to 40 hex characters). */
  commit?: string;
  /** Shaking the phone opens the report too. Default `true`. */
  shake?: boolean;
  replay?: NabrilaReplayOptions;
  /**
   * How the app ran goes with every report: freezes, answers to taps, how smoothly each screen
   * moved, CPU and memory. Default `true`.
   */
  performance?: boolean;
  /** `false` turns the `XMLHttpRequest` patch off. */
  network?: boolean | NabrilaNetworkOptions;
  /** Must be `https://` (a local `http://` server is allowed in development). */
  endpoint?: string;
  /** Pairs every report carries, see `Nabrila.setContext`. */
  context?: Record<string, unknown>;
  /** The report key never leaves the phone, even when the plan keeps keys. */
  keepKeyOnDevice?: boolean;
};

/** What `Nabrila.open()` resolves to. It never rejects. */
export type OpenResult =
  | DeliveryOutcome
  | { kind: 'unavailable'; reason: 'disabled' | 'native' | 'internal'; message: string }
  /** The person closed the flow without sending. Nothing was sent or kept. */
  | { kind: 'cancelled' };
