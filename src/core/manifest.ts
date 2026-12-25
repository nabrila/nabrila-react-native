/** Builds `ReportManifestV1` (architecture.md, section 3.4). A port of `manifest.dart`. */

import type { ReportFramework, ReportKind } from '../engine/report-schema.ts';
import { clip } from './clip.ts';
import type { EventBuffer } from './events.ts';
import { isSensitiveName, REDACTED, redactText } from './redaction.ts';

export const MAX_NOTE_LENGTH = 1000;
/** Most pairs of app context kept in a report. */
export const MAX_CONTEXT_ENTRIES = 30;
const MAX_CONTEXT_KEY = 40;
const MAX_CONTEXT_VALUE = 200;

/** The kinds a person can pick. A person decides it; the SDK never guesses. */
export const REPORT_KIND_LIST: readonly ReportKind[] = ['bug', 'visual', 'data', 'suggestion'];

export type AppInfo = {
  appName: string;
  appVersion: string;
  buildNumber: string;
  /** The git commit the build came from; sent only when it is 7 to 40 hex characters (D33). */
  commit?: string;
  /** The SDK that built the report, sent as `app.sdkVersion`. */
  sdkVersion: string;
  /** Which framework the app runs on; `react-native` for this SDK family. */
  framework: ReportFramework;
  /** The framework's version, for example the React Native `0.88.1`. */
  frameworkVersion: string | null;
};

export type DeviceInfo = {
  platform: string;
  osVersion: string;
  logicalWidth: number;
  logicalHeight: number;
  pixelRatio: number;
  textScaleFactor: number;
  locale: string | null;
};

const COMMIT = /^[0-9a-f]{7,40}$/;

/** `value` as a lowercase git commit id, or `null` when it is not one. */
export function commitOf(value: string): string | null {
  const commit = value.trim().toLowerCase();
  return COMMIT.test(commit) ? commit : null;
}

/**
 * Adds `key` = `value` to `context` the way a report carries it: text, clipped, at most 30 pairs,
 * and the value of a key that sounds secret replaced by `[REDACTED]`. A `null` or `undefined`
 * value removes the key.
 */
export function putContext(context: Map<string, string>, key: string, value: unknown): void {
  const trimmed = key.trim();
  const name = clip(trimmed, MAX_CONTEXT_KEY);
  if (name === '') return;
  if (value === null || value === undefined) {
    context.delete(name);
    return;
  }
  if (!context.has(name) && context.size >= MAX_CONTEXT_ENTRIES) return;
  context.set(
    name,
    isSensitiveName(trimmed) || isSensitiveName(name)
      ? REDACTED
      : clip(redactText(String(value)), MAX_CONTEXT_VALUE)
  );
}

export type ManifestInput = {
  /** Epoch milliseconds. */
  capturedAt: number;
  note: string;
  app: AppInfo;
  activeRoute: string | null;
  device: DeviceInfo;
  events: EventBuffer;
  kind?: string | null;
  /** `{ xNorm, yNorm, widget?, label?, source? }`, the element the person pointed at. */
  element?: Record<string, unknown> | null;
  context?: ReadonlyMap<string, string>;
  /** Where the replay's `tMs` count from: the events count from there too. */
  origin?: number | null;
  /** How the app ran (architecture.md, section 3.19), already in the shape of the report. */
  performance?: Record<string, unknown> | null;
};

export function buildManifest(input: ManifestInput): Record<string, unknown> {
  const { app, device } = input;
  const note = input.note.trim();
  const commit = commitOf(app.commit ?? '');
  const context = input.context && input.context.size > 0 ? input.context : null;
  const kind = REPORT_KIND_LIST.find((k) => k === input.kind);
  return {
    schemaVersion: 1,
    capturedAt: new Date(input.capturedAt).toISOString(),
    ...(note ? { note: clip(note, MAX_NOTE_LENGTH) } : {}),
    ...(kind ? { kind } : {}),
    ...(input.element ? { element: input.element } : {}),
    ...(context ? { context: Object.fromEntries(context) } : {}),
    app: {
      appName: clip(app.appName, 100),
      appVersion: clip(app.appVersion, 40),
      buildNumber: clip(app.buildNumber, 40),
      framework: app.framework,
      ...(app.frameworkVersion === null
        ? {}
        : { frameworkVersion: clip(app.frameworkVersion, 40) }),
      sdkVersion: clip(app.sdkVersion, 40),
      ...(input.activeRoute === null ? {} : { activeRoute: clip(input.activeRoute, 300) }),
      ...(commit ? { commit } : {}),
    },
    device: {
      platform: clip(device.platform, 40),
      osVersion: clip(device.osVersion, 80),
      logicalWidth: device.logicalWidth,
      logicalHeight: device.logicalHeight,
      pixelRatio: device.pixelRatio,
      textScaleFactor: device.textScaleFactor,
      ...(device.locale === null ? {} : { locale: clip(device.locale, 20) }),
    },
    events: input.events.toJson(input.origin),
    ...(input.performance ? { performance: input.performance } : {}),
  };
}
