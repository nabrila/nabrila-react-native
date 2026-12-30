import { guardAsync } from '../guard.ts';
import {
  freezeEvents,
  freezeForReport,
  releaseCaptured,
  sendReport,
  type Frozen,
} from '../report.ts';
import { NabrilaRuntime } from '../runtime.ts';
import type { OpenResult } from '../types.ts';
import { flowHost } from './host.ts';
import { Shipment } from './shipment.ts';
import { replaySeconds, summarize } from './summary.ts';

/** Time for the SDK's own button to leave the screen before the picture is taken. */
const BUTTON_LEAVES_MS = 48;

/**
 * Opens the report flow: takes the screen and freezes the last moments first, so the pictures are of
 * the app and not of the flow, then shows the screens and waits for the person to finish. The video
 * is made meanwhile, and only Send waits for it. Without a
 * `NabrilaScope` mounted there is nowhere to show them: the report is sent as `Nabrila.send` does.
 * Never rejects.
 */
export async function openFlow(runtime: NabrilaRuntime): Promise<OpenResult> {
  if (!flowHost.isMounted()) return sendReport(runtime);
  let captured: Frozen | null = null;
  const gone = () => !flowHost.isMounted() || NabrilaRuntime.current !== runtime;
  function cancel(): OpenResult {
    if (captured) {
      releaseCaptured(runtime, captured);
      runtime.paused = false;
    }
    flowHost.close();
    return { kind: 'cancelled' };
  }

  try {
    flowHost.setCapturing(true);
    await new Promise<void>((resolve) => setTimeout(() => resolve(), BUTTON_LEAVES_MS));
    if (gone()) return cancel();
    // The report is about what happened up to now: freeze it, and stop recording what the person
    // does inside the flow (the taps on Next or Send, the logs the flow makes).
    const snapshot = freezeEvents(runtime);
    runtime.paused = true;
    captured = await freezeForReport(runtime);
    if (gone()) return cancel();
    const { png, replay } = captured;
    const imageUri = png
      ? await runtime.deps.flow?.attachmentUri?.(png.ref).catch(() => null)
      : null;
    if (gone()) return cancel();
    const seconds = replaySeconds(replay?.spanMs);
    const summary = summarize(snapshot.events, seconds, snapshot.context.keys());
    const shipment = new Shipment(runtime, png, replay, snapshot);
    let over = false;
    return await new Promise<OpenResult>((resolve) => {
      flowHost.present({
        runtime,
        png,
        replay,
        imageUri: imageUri ?? null,
        summary,
        snapshot,
        shipment,
        finish: (result) => {
          if (over) return;
          over = true;
          shipment.dispose();
          runtime.paused = false;
          flowHost.close();
          // The report may still be going out: another one can be opened meanwhile.
          runtime.inFlight = null;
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

/** One flow at a time: a second request (a tap, a shake) shares the one that is running. */
export function requestOpen(runtime: NabrilaRuntime): Promise<OpenResult> {
  if (runtime.inFlight === null) {
    const opened = guardAsync<OpenResult>(() => openFlow(runtime), INTERNAL).finally(() => {
      if (runtime.inFlight === opened) runtime.inFlight = null;
    });
    runtime.inFlight = opened;
  }
  return runtime.inFlight as Promise<OpenResult>;
}

/** What the caller gets when the SDK itself failed while opening: never a rejection. */
export const INTERNAL: OpenResult = {
  kind: 'unavailable',
  reason: 'internal',
  message: 'Nabrila hit an internal error; the app is not affected.',
};
