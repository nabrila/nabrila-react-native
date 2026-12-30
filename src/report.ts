import { Dimensions, PixelRatio, Platform } from 'react-native';
import {
  EnvelopeTooLargeError,
  EventBuffer,
  buildManifest,
  replayBudget,
  sealRequestFor,
  type AppInfo,
  type DeviceInfo,
  type FrozenReplay,
  type ManifestInput,
  type ReplayTake,
  type PendingReport,
  type Screenshot,
} from './core/index.ts';
import { NativeError } from './native-ports.ts';
import type { Reading } from './performance/meter.ts';
import type { NabrilaRuntime } from './runtime.ts';
import type { OpenResult } from './types.ts';
import { SDK_VERSION } from './version.ts';

/** Longest side of the screenshot, as in the Flutter SDK. */
export const MAX_IMAGE_SIDE = 1440;

/** What the person adds to a report. Nothing is guessed: the kind and the note are theirs. */
export type ReportInput = {
  note?: string;
  kind?: string | null;
  element?: Record<string, unknown> | null;
};

/** `0.88.1`, or `0.88.0-rc.1` for a release candidate. */
export function reactNativeVersion(): string | null {
  const v = Platform.constants?.reactNativeVersion;
  if (!v) return null;
  return `${v.major}.${v.minor}.${v.patch}${v.prerelease ? `-${v.prerelease}` : ''}`;
}

/** What the phone says about itself when the native side cannot. */
export function fallbackDevice(): DeviceInfo {
  const { width, height } = Dimensions.get('window');
  return {
    platform: Platform.OS,
    osVersion: String(Platform.Version),
    logicalWidth: width,
    logicalHeight: height,
    pixelRatio: PixelRatio.get(),
    textScaleFactor: PixelRatio.getFontScale(),
    locale: null,
  };
}

async function appInfo(runtime: NabrilaRuntime): Promise<AppInfo> {
  let info: { appName: string; appVersion: string; buildNumber: string } | null = null;
  try {
    info = await runtime.deps.appInfo();
  } catch {
    // The report goes out without the app's own name.
  }
  return {
    appName: info?.appName || 'Unknown app',
    appVersion: info?.appVersion ?? '',
    buildNumber: info?.buildNumber ?? '',
    commit: runtime.deps.commit,
    sdkVersion: SDK_VERSION,
    framework: 'react-native',
    frameworkVersion: reactNativeVersion(),
  };
}

/** Plan B for a step that fails: the report still goes out without it. */
async function orNull<T>(work: () => Promise<T>): Promise<T | null> {
  try {
    return await work();
  } catch {
    return null;
  }
}

/**
 * What the report says happened, frozen at the moment of the capture: what the person does inside
 * the SDK's own screens (taps, logs) is never part of it.
 */
export type EventsSnapshot = {
  events: EventBuffer;
  capturedAt: number;
  activeRoute: string | null;
  context: ReadonlyMap<string, string>;
  /** How the app ran; never rejects. */
  performance?: Promise<Reading | null>;
};

/** Copies what the runtime recorded up to now. */
export function freezeEvents(runtime: NabrilaRuntime): EventsSnapshot {
  const events = new EventBuffer(runtime.buffer.capacity);
  for (const event of runtime.buffer.snapshot()) events.add(event);
  for (const event of runtime.unanswered(runtime.now())) events.add(event);
  return {
    events,
    capturedAt: runtime.deps.ports.clock(),
    activeRoute: runtime.activeRoute,
    context: new Map(runtime.context),
    performance: orNull(
      async () => (await runtime.deps.performance?.read(runtime.onTheWay.starts())) ?? null
    ),
  };
}

/** What was taken of the phone before the report: the screenshot and the last moments' video. */
export type Captured = { png: Screenshot | null; replay: ReplayTake | null };

/** The same for the report screens, which do not wait for the video. */
export type Frozen = { png: Screenshot | null; replay: FrozenReplay | null };

/** Takes the screen, then what `last` gives. A step that fails is left out: the report still goes. */
async function capture<T>(runtime: NabrilaRuntime, last: (budgetBytes: number) => Promise<T>) {
  const { capture: screen } = runtime.deps.ports;
  const png = await orNull(() => screen.captureScreen({ maxSide: MAX_IMAGE_SIDE }));
  const replay = runtime.replayOn ? await orNull(() => last(replayBudget(png?.bytes ?? 0))) : null;
  if (!replay && runtime.paused) runtime.resetReplay();
  return { png, replay };
}

/** Takes the screen and the recording, whole. */
export const captureForReport = (runtime: NabrilaRuntime): Promise<Captured> =>
  capture(runtime, (budgetBytes) => runtime.deps.ports.replay.take(budgetBytes));

/** Takes the screen and freezes the recording: its video is made while the report is written. */
export const freezeForReport = (runtime: NabrilaRuntime): Promise<Frozen> =>
  capture(runtime, (budgetBytes) => runtime.deps.ports.replay.freeze(budgetBytes));

/** Lets go of what was captured. Never throws. */
export function releaseCaptured(runtime: NabrilaRuntime, captured: Captured | Frozen): void {
  for (const attachment of [captured.png, captured.replay]) {
    if (attachment) void runtime.deps.ports.capture.release(attachment.ref).catch(() => undefined);
  }
}

/** Builds the manifest and seals the report into the outbox. Throws when it cannot. */
export async function sealCaptured(
  runtime: NabrilaRuntime,
  input: ReportInput,
  captured: Captured,
  snapshot?: EventsSnapshot
): Promise<PendingReport> {
  const { ports } = runtime.deps;
  const device = (await orNull(() => ports.device.info())) ?? fallbackDevice();
  const parts = manifestInput(runtime, input, await appInfo(runtime), device, snapshot);
  const origin = Math.min(
    parts.events.origin ?? parts.capturedAt,
    captured.replay?.originMs ?? Infinity
  );
  const reading = await snapshot?.performance;
  const manifest = buildManifest({
    ...parts,
    origin,
    performance: await orNull(async () => reading?.(origin) ?? null),
  });
  return runtime.delivery.keep(async (name) => {
    const seal = (replay: ReplayTake | null) =>
      ports.seal.sealToOutbox(sealRequestFor({ name, manifest, png: captured.png, replay }));
    try {
      return await seal(captured.replay);
    } catch (error) {
      if (
        !captured.replay ||
        !(error instanceof NativeError || error instanceof EnvelopeTooLargeError) ||
        error.code !== 'too_large'
      )
        throw error;
      return seal(null);
    }
  });
}

/**
 * Captures the screen, builds the manifest, seals it into the outbox and sends it, with no screen
 * of the SDK in between (`Nabrila.send`). It is the order of the flow in the architecture (section
 * 3.17, rule 7): a screen only asks for it. Never rejects. Big bytes stay on the native side; only
 * references pass here.
 */
export async function sendReport(
  runtime: NabrilaRuntime,
  input: ReportInput = {}
): Promise<OpenResult> {
  let captured: Captured = { png: null, replay: null };
  let pending: PendingReport | null = null;
  try {
    // What happened up to now, with the requests that nobody has answered yet.
    const snapshot = freezeEvents(runtime);
    captured = await captureForReport(runtime);
    pending = await sealCaptured(runtime, input, captured, snapshot);
    // It is all in the envelope now, and a replay stays paused while its take is held.
    releaseCaptured(runtime, captured);
    captured = { png: null, replay: null };
    return await runtime.delivery.deliver(pending);
  } catch (error) {
    return failureOf(error);
  } finally {
    runtime.delivery.release(pending);
    releaseCaptured(runtime, captured);
  }
}

function manifestInput(
  runtime: NabrilaRuntime,
  input: ReportInput,
  app: AppInfo,
  device: DeviceInfo,
  snapshot?: EventsSnapshot
): ManifestInput {
  return {
    capturedAt: snapshot?.capturedAt ?? runtime.deps.ports.clock(),
    note: input.note ?? '',
    app,
    activeRoute: snapshot ? snapshot.activeRoute : runtime.activeRoute,
    device,
    events: snapshot?.events ?? runtime.buffer,
    kind: input.kind ?? null,
    element: input.element ?? null,
    context: snapshot?.context ?? runtime.context,
  };
}

export function failureOf(error: unknown): OpenResult {
  const code =
    error instanceof NativeError || error instanceof EnvelopeTooLargeError ? error.code : null;
  if (code === 'too_large') return { kind: 'failed', failure: 'tooLarge', saved: false };
  return {
    kind: 'unavailable',
    reason: 'native',
    message: error instanceof Error ? error.message : String(error),
  };
}
