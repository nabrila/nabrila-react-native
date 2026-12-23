import { REDACTED, isSensitiveName } from '../core/index.ts';

/**
 * `JSON.stringify` with a budget. A `console.log` of the whole app store must not stop the app:
 * past the budget the text is cut and marked. Within it, the text is the same except for what a
 * sensitive name holds, which is never written, and no getter is read that `JSON.stringify` would
 * not read.
 */

const MARK = '…';
const MAX_DEPTH = 100;
/** Also counts entries that write nothing, such as `undefined` values. */
const MAX_ENTRIES = 10_000;

type Json = { toJSON?: unknown };

/** Strings with none of these are written between quotes as they are. */
const NEEDS_ESCAPE = /["\\\p{Cc}\p{Cs}]/u;

/** What `JSON.stringify` would write for this entry: `toJSON` applied, boxes opened. */
function prepare(key: string | number, value: unknown): unknown {
  if (typeof value !== 'bigint' && (typeof value !== 'object' || value === null)) return value;
  const toJSON = (value as Json).toJSON;
  const out = typeof toJSON === 'function' ? (toJSON.call(value, `${key}`) as unknown) : value;
  if (typeof out !== 'object' || out === null || Array.isArray(out)) return out;
  if (out instanceof Number) return Number(out);
  if (out instanceof String) return String(out);
  if (out instanceof Boolean) return out.valueOf();
  return out;
}

const omitted = (value: unknown): boolean =>
  value === undefined || typeof value === 'function' || typeof value === 'symbol';

const quote = (text: string): string =>
  NEEDS_ESCAPE.test(text) ? JSON.stringify(text) : `"${text}"`;

/** One serialization. A class so that a small `console.log` creates no closures. */
class Writer {
  out = '';
  cut = false;
  private entries = 0;
  private readonly ancestors: object[] = [];

  constructor(private readonly budget: number) {}

  private full(): boolean {
    if (this.out.length > this.budget || ++this.entries > MAX_ENTRIES) this.cut = true;
    return this.cut;
  }

  private string(text: string): void {
    const room = Math.max(0, this.budget - this.out.length) + 1;
    if (text.length > room) this.cut = true;
    this.out += quote(text.length > room ? text.slice(0, room) : text);
  }

  write(node: unknown): void {
    if (typeof node === 'string') this.string(node);
    else if (typeof node === 'number') this.out += Number.isFinite(node) ? `${node}` : 'null';
    // A `BigInt` throws here, as it does in `JSON.stringify`.
    else if (typeof node !== 'object' || node === null) this.out += JSON.stringify(node);
    else {
      if (this.ancestors.includes(node)) throw new TypeError('cyclic value');
      if (this.ancestors.length >= MAX_DEPTH) {
        this.out += MARK;
        return;
      }
      this.ancestors.push(node);
      if (Array.isArray(node)) this.array(node);
      else this.object(node as Record<string, unknown>);
      this.ancestors.pop();
    }
  }

  private array(node: unknown[]): void {
    this.out += '[';
    for (let i = 0; i < node.length && !this.cut; i++) {
      if (i > 0) this.out += ',';
      if (this.full()) return;
      const item = prepare(i, node[i]);
      if (omitted(item)) this.out += 'null';
      else this.write(item);
    }
    if (!this.cut) this.out += ']';
  }

  private object(node: Record<string, unknown>): void {
    this.out += '{';
    // A typed array's keys are its indexes: listing millions of them is the cost to avoid.
    const length = ArrayBuffer.isView(node) ? (node as { length?: number }).length : undefined;
    const keys = length === undefined ? Object.keys(node) : null;
    const count = keys ? keys.length : (length as number);
    let comma = '';
    for (let i = 0; i < count && !this.cut; i++) {
      if (this.full()) return;
      const key = keys ? (keys[i] as string) : `${i}`;
      const child = prepare(key, node[key]);
      if (omitted(child)) continue;
      this.out += comma;
      comma = ',';
      this.string(key);
      this.out += ':';
      if (!this.cut) this.write(isSensitiveName(key) ? REDACTED : child);
    }
    if (!this.cut) this.out += '}';
  }
}

/** `undefined` and errors as in `JSON.stringify`: a cycle or a `BigInt` throws. */
export function boundedJson(value: unknown, budget: number): string | undefined {
  const root = prepare('', value);
  if (omitted(root)) return undefined;
  const writer = new Writer(budget);
  writer.write(root);
  return writer.cut || writer.out.length > budget ? writer.out + MARK : writer.out;
}
