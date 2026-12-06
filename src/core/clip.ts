/**
 * `value` cut to at most `max` UTF-16 units, never in the middle of a character: half an emoji is
 * not valid Unicode and breaks the viewer.
 */
export function clip(value: string, max: number): string {
  if (max <= 0) return '';
  if (value.length <= max) return value;
  let end = max;
  if (end > 0) {
    const unit = value.charCodeAt(end - 1);
    if (unit >= 0xd800 && unit <= 0xdbff) end--;
  }
  return value.slice(0, end);
}
