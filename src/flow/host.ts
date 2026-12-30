import type { EventsSnapshot } from '../report.ts';
import type { FrozenReplay, Screenshot } from '../core/index.ts';
import type { NabrilaRuntime } from '../runtime.ts';
import type { OpenResult } from '../types.ts';
import type { ReportSummary } from './summary.ts';

/** One run of the report flow, from the capture to the close. */
export type FlowSession = {
  runtime: NabrilaRuntime;
  /** What was taken before the screens opened. */
  png: Screenshot | null;
  replay: FrozenReplay | null;
  /** Where the screenshot can be shown, or `null` when the native side cannot say. */
  imageUri: string | null;
  summary: ReportSummary;
  /** What happened up to the capture; the report says this and nothing from the flow itself. */
  snapshot: EventsSnapshot;
  /** Closes the flow and resolves `Nabrila.open()`. */
  finish: (result: OpenResult) => void;
};

export type HostState = {
  /** The screen is being captured: the SDK's own button stays out of the picture. */
  capturing: boolean;
  session: FlowSession | null;
};

type Listener = () => void;

let mounted = 0;
let state: HostState = { capturing: false, session: null };
const listeners = new Set<Listener>();

const set = (next: Partial<HostState>) => {
  state = { ...state, ...next };
  // A snapshot: a listener may subscribe or leave while this loop runs.
  for (const listener of Array.from(listeners)) listener();
};

/**
 * Where the flow shows: the `NabrilaScope` mounts it. `Nabrila.open()` talks to it through here so
 * the capture, the screens and the result share one place.
 */
export const flowHost = {
  /** A scope registers itself; the returned function unregisters it. */
  mount(): () => void {
    mounted++;
    return () => {
      mounted = Math.max(0, mounted - 1);
    };
  },
  isMounted: () => mounted > 0,
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
  getState: (): HostState => state,
  setCapturing: (capturing: boolean) => set({ capturing }),
  present: (session: FlowSession) => set({ session, capturing: false }),
  close: () => set({ session: null, capturing: false }),
};
