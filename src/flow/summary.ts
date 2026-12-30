import type { EventBuffer } from '../core/index.ts';
import type { FlowStrings as Strings } from './strings-type.ts';

/** What a report carries besides the screenshot, counted when the flow opens. */
export type ReportSummary = {
  taps: number;
  screens: number;
  requests: number;
  logs: number;
  /** Some request kept its (redacted) headers or body. */
  bodies: boolean;
  /** Length of the recording of the last moments, or `null` without one. */
  replaySeconds: number | null;
  contextKeys: string[];
};

/** Seconds a recording covers, given the time from its first picture to its last. */
export const replaySeconds = (spanMs: number | null | undefined): number | null =>
  spanMs == null ? null : Math.max(1, Math.round(spanMs / 1000));

export const EMPTY_SUMMARY: ReportSummary = {
  taps: 0,
  screens: 0,
  requests: 0,
  logs: 0,
  bodies: false,
  replaySeconds: null,
  contextKeys: [],
};

const BODY_FIELDS = ['reqHeaders', 'resHeaders', 'reqBodyPreview', 'resBodyPreview'];

export function summarize(
  events: EventBuffer,
  replaySeconds: number | null,
  contextKeys: Iterable<string>
): ReportSummary {
  const summary: ReportSummary = {
    ...EMPTY_SUMMARY,
    replaySeconds,
    contextKeys: [...contextKeys],
  };
  for (const event of events.toJson()) {
    switch (event.kind) {
      case 'tap':
        summary.taps++;
        break;
      case 'navigation':
        summary.screens++;
        break;
      case 'http':
        summary.requests++;
        summary.bodies ||= BODY_FIELDS.some((field) => event[field] != null);
        break;
      case 'log':
        summary.logs++;
        break;
    }
  }
  return summary;
}

const fill = (text: string, values: Record<string, string | number>): string =>
  text.replace(/\{(\w+)\}/g, (whole, name: string) =>
    name in values ? String(values[name]) : whole
  );

/** "1 tap" or "3 taps": the text for the count, in the language's singular or plural. */
function count(s: Strings, n: number, one: keyof Strings, many: keyof Strings): string {
  return n === 1 ? s[one] : fill(s[many], { n });
}

/** What is sent at a glance, one short line each, shown above Send. Keys of icons are glyphs. */
export function glance(s: Strings, summary: ReportSummary): Array<{ glyph: string; text: string }> {
  return [
    { glyph: '▣', text: s.sendsScreenshot },
    ...(summary.replaySeconds === null
      ? []
      : [{ glyph: '▶', text: fill(s.sendsReplay, { n: summary.replaySeconds }) }]),
    {
      glyph: '☝',
      text: fill(s.listThree, {
        a: count(s, summary.taps, 'tapOne', 'tapMany'),
        b: count(s, summary.screens, 'screenOne', 'screenMany'),
        c: count(s, summary.requests, 'callOne', 'callMany'),
      }),
    },
    { glyph: '⚙', text: s.sendsDevice },
  ];
}

/** One line per thing sent, in the tester's language. */
export function lines(s: Strings, summary: ReportSummary): string[] {
  return [
    s.includedScreenshot,
    ...(summary.replaySeconds === null
      ? []
      : [fill(s.includedReplay, { n: summary.replaySeconds })]),
    fill(s.listFour, {
      a: count(s, summary.taps, 'tapOne', 'tapMany'),
      b: count(s, summary.screens, 'changeOne', 'changeMany'),
      c: count(s, summary.requests, 'requestOne', 'requestMany'),
      d: count(s, summary.logs, 'logOne', 'logMany'),
    }) + '.',
    ...(summary.requests > 0 ? [summary.bodies ? s.includedBodies : s.includedNoBodies] : []),
    ...(summary.contextKeys.length > 0
      ? [fill(s.includedContext, { keys: summary.contextKeys.join(', ') })]
      : []),
    s.includedDevice,
    s.nativeWarning,
    s.includedEncrypted,
  ];
}
