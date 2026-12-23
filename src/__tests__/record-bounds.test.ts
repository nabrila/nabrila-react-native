import { describe, expect, it } from '@jest/globals';

import { boundedJson } from '../hooks/bounded-json.ts';
import { formatArgs } from '../hooks/console.ts';
import { utf8Length } from '../hooks/xhr.ts';

const small: unknown[] = [
  null,
  true,
  -0,
  Number.NaN,
  'é"\n\ud800',
  [],
  {},
  [1, undefined, () => 1, Symbol('s'), [null]],
  { a: undefined, b: () => 1, c: { d: [1, 'two'] }, 2: 'x', 1: 'y' },
  new Date(0),
  { toJSON: (key: string) => ({ key, inner: { toJSON: (k: string) => k } }) },
  [{ toJSON: () => undefined }],
  [new Number(3), new String('s'), new Boolean(false)],
  new Uint8Array([1, 2, 3]),
  new Map([[1, 2]]),
];

describe('boundedJson', () => {
  it.each(small.map((value) => [value]))('writes %p as JSON.stringify does', (value) => {
    expect(boundedJson(value, 16_000)).toBe(JSON.stringify(value));
  });

  it('never writes what a sensitive name holds, and says that it was there', () => {
    const value = { password: 'hunter2', user: { tokens: ['a', 'b'], id: 7 }, token: undefined };
    const out = '{"password":"[REDACTED]","user":{"tokens":"[REDACTED]","id":7}}';
    expect(boundedJson(value, 16_000)).toBe(out);
  });

  it('gives nothing where JSON.stringify gives nothing', () => {
    expect(boundedJson(undefined, 100)).toBeUndefined();
    expect(boundedJson(() => 1, 100)).toBeUndefined();
  });

  it('throws on a cycle and on a BigInt, but not on a repeated object', () => {
    const cycle: Record<string, unknown> = {};
    cycle.self = [cycle];
    expect(() => boundedJson(cycle, 100)).toThrow(TypeError);
    expect(() => boundedJson({ n: 1n }, 100)).toThrow(TypeError);
    const twice = { a: 1 };
    expect(boundedJson([twice, twice], 100)).toBe('[{"a":1},{"a":1}]');
    expect(formatArgs([cycle, 1n]).message).toBe('[object Object] 1');
  });

  it('stops reading getters past the budget and marks the cut', () => {
    let reads = 0;
    const value: Record<string, string> = {};
    for (let i = 0; i < 1000; i++) {
      Object.defineProperty(value, `k${i}`, {
        enumerable: true,
        get: () => {
          reads++;
          return 'v'.repeat(10);
        },
      });
    }
    const out = boundedJson(value, 200) ?? '';
    expect(out.endsWith('…')).toBe(true);
    expect(out.length).toBeLessThan(260);
    expect(JSON.stringify(value).startsWith(out.slice(0, 200))).toBe(true);
    reads = 0;
    boundedJson(value, 200);
    expect(reads).toBeLessThan(20);
  });

  it('bounds a huge string, depth and entries that write nothing', () => {
    expect((boundedJson({ s: 'x'.repeat(1_000_000) }, 100) ?? '').length).toBeLessThan(120);
    let deep: unknown = 1;
    for (let i = 0; i < 5000; i++) deep = [deep];
    expect(boundedJson(deep, 16_000)).toContain('…');
    expect(
      boundedJson(
        Array.from({ length: 100_000 }, () => undefined),
        1_000_000
      )?.endsWith('…')
    ).toBe(true);
  });

  it('keeps one long line of many arguments bounded', () => {
    const big = { rows: Array.from({ length: 20_000 }, (_, i) => ({ i })) };
    const { message } = formatArgs([big, big, 'x'.repeat(100_000)]);
    expect(message.length).toBeLessThan(17_000);
    expect(message.startsWith('{"rows":[{"i":0},{"i":1}')).toBe(true);
  });
});

describe('utf8Length', () => {
  it('is exact for ASCII of any size and for short text', () => {
    expect(utf8Length('a'.repeat(2_000_000))).toBe(2_000_000);
    expect(utf8Length('aé€😀\ud800')).toBe(1 + 2 + 3 + 4 + 3);
  });

  it('estimates a long text from its start, the same way every time', () => {
    expect(utf8Length('é'.repeat(200_000))).toBe(400_000);
    const text = 'aé😀'.repeat(50_000);
    expect(utf8Length(text)).toBe(utf8Length(text));
    expect(Math.abs(utf8Length(text) - 350_000)).toBeLessThan(10);
  });
});
