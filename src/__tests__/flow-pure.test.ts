import { describe, expect, it } from '@jest/globals';
import { EventBuffer, RecordedEvent } from '../core/index.ts';
import {
  IDENTITY_VIEW,
  blockRect,
  clampView,
  isTinyBlock,
  isWorthAdding,
  pinchTo,
  strokeSegments,
  strokeWidths,
  toPicture,
} from '../flow/annotations.ts';
import { locate } from '../flow/locate.ts';
import { canEditAgain, canRetry, failureText, maskedLink } from '../flow/outcome.ts';
import { glance, lines, summarize } from '../flow/summary.ts';
import { flowStrings } from '../flow-strings.ts';

const size = { width: 200, height: 400 };

describe('annotations', () => {
  it('turns a stroke into rotated pieces and a lone point into a dot', () => {
    const [a] = strokeSegments(
      [
        { x: 0, y: 0 },
        { x: 0.5, y: 0 },
      ],
      size
    );
    expect(a).toEqual({ cx: 50, cy: 0, length: 100, angle: 0 });
    expect(strokeSegments([{ x: 0.5, y: 0.5 }], size)).toEqual([
      { cx: 100, cy: 200, length: 0, angle: 0 },
    ]);
    expect(strokeSegments([], size)).toEqual([]);
    const [down] = strokeSegments(
      [
        { x: 0, y: 0 },
        { x: 0, y: 0.5 },
      ],
      size
    );
    expect(down?.angle).toBeCloseTo(90);
  });

  it('normalizes blocks and drops the ones too small to hide anything', () => {
    const rect = blockRect({ x: 0.8, y: 0.9 }, { x: 0.2, y: 0.1 });
    expect(rect).toEqual({ left: 0.2, top: 0.1, right: 0.8, bottom: 0.9 });
    expect(isTinyBlock(rect)).toBe(false);
    expect(isTinyBlock(blockRect({ x: 0, y: 0 }, { x: 0.005, y: 0.5 }))).toBe(true);
  });

  it('draws the stroke at a share of the picture width, with a wider white halo', () => {
    const { line, halo } = strokeWidths(400);
    expect(line).toBeCloseTo(4.4);
    expect(halo).toBeGreaterThan(line);
  });

  it('reads a touch on the zoomed picture back as a spot of the picture', () => {
    expect(toPicture({ x: 100, y: 200 }, IDENTITY_VIEW, size)).toEqual({ x: 0.5, y: 0.5 });
    // Zoomed 2x and moved so the picture's center sits at the box's top left.
    const view = { scale: 2, pan: { x: -200, y: -400 } };
    expect(toPicture({ x: 0, y: 0 }, view, size)).toEqual({ x: 0.5, y: 0.5 });
    expect(toPicture({ x: -50, y: 900 }, IDENTITY_VIEW, size)).toEqual({ x: 0, y: 1 });
  });

  it('zooms with two fingers, keeps the spot under them and never leaves the picture', () => {
    const start = {
      base: IDENTITY_VIEW,
      focal: { x: 100, y: 200 },
      distance: 100,
    };
    const spread = [
      { x: 50, y: 200 },
      { x: 150, y: 200 },
    ];
    const wide = [
      { x: 0, y: 200 },
      { x: 200, y: 200 },
    ];
    expect(pinchTo(start, spread, size)).toEqual(IDENTITY_VIEW);
    const zoomed = pinchTo(start, wide, size);
    expect(zoomed.scale).toBe(2);
    expect(toPicture({ x: 100, y: 200 }, zoomed, size)).toEqual({ x: 0.5, y: 0.5 });
    const absurd = pinchTo(
      start,
      [
        { x: 0, y: 0 },
        { x: 2000, y: 0 },
      ],
      size
    );
    expect(absurd.scale).toBe(5);
    expect(clampView({ scale: 2, pan: { x: 50, y: -9999 } }, size).pan).toEqual({ x: 0, y: -400 });
  });

  it('skips points closer than a pixel and a half', () => {
    expect(isWorthAdding(null, { x: 0, y: 0 })).toBe(true);
    expect(isWorthAdding({ x: 0, y: 0 }, { x: 1, y: 0 })).toBe(false);
    expect(isWorthAdding({ x: 0, y: 0 }, { x: 2, y: 0 })).toBe(true);
  });
});

describe('what is sent', () => {
  const buffer = new EventBuffer();
  buffer.add(RecordedEvent.tap({ at: 1, xNorm: 0.5, yNorm: 0.5, targetHint: 'Pay' }));
  buffer.add(RecordedEvent.log({ at: 2, level: 'info', message: 'hi', stackTrace: null }));

  it('counts what the report carries', () => {
    const summary = summarize(buffer, 5, ['plan']);
    expect(summary).toMatchObject({
      taps: 1,
      logs: 1,
      requests: 0,
      replaySeconds: 5,
      contextKeys: ['plan'],
    });
    const s = flowStrings('en');
    expect(glance(s, summary).map((l) => l.text)).toContain(
      'Video of the last 5 s, with text covered'
    );
    expect(lines(s, summary).join('\n')).toContain('Data from the app: plan.');
    expect(glance(s, summarize(buffer, null, [])).length).toBe(3);
  });

  it('names the element from the newest tap near the spot, and only the position otherwise', () => {
    expect(locate({ x: 0.52, y: 0.5 }, buffer)).toEqual({ xNorm: 0.52, yNorm: 0.5, label: 'Pay' });
    expect(locate({ x: 0.9, y: 0.1 }, buffer)).toEqual({ xNorm: 0.9, yNorm: 0.1 });
  });
});

describe('outcomes', () => {
  const s = flowStrings('en');

  it('says when a held report is saved, and offers only what can help', () => {
    expect(failureText(s, 'quota', true)).toBe(s.errQuotaSaved);
    expect(failureText(s, 'quota', false)).toBe(s.errQuota);
    expect(failureText(s, 'network', false)).toBe(s.errNetwork);
    expect(canRetry('network', false)).toBe(true);
    expect(canRetry('quota', false)).toBe(false);
    expect(canRetry('tooLarge', false)).toBe(false);
    expect(canRetry('network', true)).toBe(false);
    expect(canEditAgain('tooLarge', false)).toBe(true);
    expect(canEditAgain('network', true)).toBe(true);
    expect(canEditAgain('network', false)).toBe(false);
  });

  it('cuts the key of the link for the screen', () => {
    expect(maskedLink('https://nabrila.com/r/rep_1#k=abcdefgh')).toBe(
      'https://nabrila.com/r/rep_1#k=abcd…'
    );
    expect(maskedLink('https://nabrila.com/r/rep_1')).toBe('https://nabrila.com/r/rep_1');
  });
});
