import { guardAsync } from '../guard.ts';
import type { ReplayMeta } from '../engine/report-schema.ts';
import {
  captureForReport,
  freezeEvents,
  releaseCaptured,
  sendReport,
  type Captured,
} from '../report.ts';
import { NabrilaRuntime } from '../runtime.ts';
import type { OpenResult } from '../types.ts';
import { flowHost } from './host.ts';
import { summarize } from './summary.ts';

/** Time for the SDK's own button to leave the screen before the picture is taken. */
const BUTTON_LEAVES_MS = 48;

/**
 * Opens the report flow: takes the screen (and the last moments) first, so the picture is of the
 * app and not of the flow, then shows the screens and waits for the person to finish. Without a
 * `NabrilaScope` mounted there is nowhere to show them: the report is sent as `Nabrila.send` does.
 * Never rejects.
 */
export async function openFlow(runtime: NabrilaRuntime): Promise<OpenResult> {
  if (!flowHost.isMounted()) return sendReport(runtime);
  let captured: Captured | null = null;
  try {
    flowHost.setCapturing(true);
    await new Promise<void>((resolve) => setTimeout(() => resolve(), BUTTON_LEAVES_MS));
    if (!flowHost.isMounted() || NabrilaRuntime.current !== runtime) {
      flowHost.close();
      return { kind: 'cancelled' };
    }
    // The report is about what happened up to now: freeze it, and stop recording what the person
    // does inside the flow (the taps on Next or Send, the logs the flow makes).
    const snapshot = freezeEvents(runtime);
    runtime.paused = true;
    captured = await captureForReport(runtime);
    if (!flowHost.isMounted() || NabrilaRuntime.current !== runtime) {
      releaseCaptured(runtime, captured);
      runtime.paused = false;
      flowHost.close();
      return { kind: 'cancelled' };
    }
    const { png, replay } = captured;
    const imageUri = png
      ? await runtime.deps.flow?.attachmentUri?.(png.ref).catch(() => null)
      : null;
    if (!flowHost.isMounted() || NabrilaRuntime.current !== runtime) {
      releaseCaptured(runtime, captured);
      runtime.paused = false;
      flowHost.close();
      return { kind: 'cancelled' };
    }
    const seconds = replay ? replaySeconds(replay.meta) : null;
    const summary = summarize(snapshot.events, seconds, snapshot.context.keys());
    return await new Promise<OpenResult>((resolve) => {
      flowHost.present({
        runtime,
        png,
        replay,
        imageUri: imageUri ?? null,
        summary,
        snapshot,
        finish: (result) => {
          runtime.paused = false;
          flowHost.close();
          resolve(result);
        },
      });
    });
  } catch (error) {
    // The replay stays paused until its take is let go.
    if (captured) releaseCaptured(runtime, captured);
    runtime.paused = false;
    flowHost.close();
    return {
      kind: 'unavailable',
      reason: 'native',
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

/** Seconds the recording covers, from its frames; `null` when it has none. */
function replaySeconds(meta: ReplayMeta): number | null {
  const frames = meta.frames as ReadonlyArray<{ tMs: number }>;
  const first = frames[0];
  const last = frames[frames.length - 1];
  if (!first || !last) return null;
  return Math.max(1, Math.round((last.tMs - first.tMs) / 1000));
}

/** One flow at a time: a second request (a tap, a shake) shares the one that is running. */
export function requestOpen(runtime: NabrilaRuntime): Promise<OpenResult> {
  runtime.inFlight ??= guardAsync<OpenResult>(() => openFlow(runtime), INTERNAL).finally(() => {
    runtime.inFlight = null;
  });
  return runtime.inFlight as Promise<OpenResult>;
}

/** What the caller gets when the SDK itself failed while opening: never a rejection. */
export const INTERNAL: OpenResult = {
  kind: 'unavailable',
  reason: 'internal',
  message: 'Nabrila hit an internal error; the app is not affected.',
};
