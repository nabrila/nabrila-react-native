import { clip } from './core/index.ts';

/** The part of a React fiber the resolver reads. It is internal to React, so every read is defensive. */
export type FiberLike = {
  tag?: number;
  type?: unknown;
  elementType?: unknown;
  memoizedProps?: unknown;
  stateNode?: unknown;
  return?: FiberLike | null;
  child?: FiberLike | null;
  sibling?: FiberLike | null;
};

const isFiber = (value: unknown): value is FiberLike =>
  typeof value === 'object' && value !== null && 'memoizedProps' in value;

/**
 * The fiber a touch landed on. React hands it over as `_targetInst` on the synthetic event; when
 * a React Native build does not (the field is internal), the public instance of the touched node
 * (`event.target`) carries it as `__internalInstanceHandle`.
 */
export function fiberOfEvent(event: unknown): FiberLike | null {
  const { _targetInst: inst, target } = (event ?? {}) as {
    _targetInst?: unknown;
    target?: { __internalInstanceHandle?: unknown; _internalInstanceHandle?: unknown } | null;
  };
  for (const candidate of [
    inst,
    target?.__internalInstanceHandle,
    target?._internalInstanceHandle,
  ]) {
    if (isFiber(candidate)) return candidate;
  }
  return null;
}

/** True when `start` or any ancestor carries one of the `nativeID`s: a touch on the SDK's own screens. */
export function isInsideNativeId(
  start: FiberLike | null | undefined,
  ids: readonly string[]
): boolean {
  let steps = 0;
  for (let f = start; f && steps < MAX_ANCESTORS; f = f.return, steps++) {
    const id = (f.memoizedProps as { nativeID?: unknown } | null | undefined)?.nativeID;
    if (typeof id === 'string' && ids.includes(id)) return true;
  }
  return false;
}

/** What a tap touched: a short text, and whether it landed inside a `NabrilaMask`. */
export type TapTarget = { hint: string | null; masked: boolean };

/** `nativeID` and `accessibilityLabel` that mark a mask; the native side looks for the same. */
export const MASK_ID = 'nabrila-mask';

const MAX_HINT = 80;
const HOST_TEXT = 6;
const MAX_ANCESTORS = 80;
const MAX_MASK_SEARCH = 300;
/** A `Button` is a dozen components deep before its text (Animated wrappers, `View`, `Text`). */
const MAX_TEXT_DEPTH = 40;
const MAX_TEXT_NODES = 600;

type Props = Record<string, unknown>;
const propsOf = (fiber: FiberLike): Props => {
  const props = fiber.memoizedProps;
  return typeof props === 'object' && props !== null ? (props as Props) : {};
};
const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : null;

/** The name of the component a fiber runs, or `null` for a host node (`RCTText`, `RCTView`). */
function componentName(fiber: FiberLike): string | null {
  const type = fiber.type as unknown;
  if (typeof type === 'string' || type === null || type === undefined) return null;
  const read = (t: unknown): string | null => {
    const named = t as { displayName?: unknown; name?: unknown };
    return text(named.displayName) ?? text(named.name);
  };
  if (typeof type === 'function') return read(type);
  const wrapped = type as { render?: unknown; type?: unknown };
  return (
    read(type) ??
    (wrapped.render ? read(wrapped.render) : null) ??
    (wrapped.type ? read(wrapped.type) : null)
  );
}

const hostName = (fiber: FiberLike): string => (typeof fiber.type === 'string' ? fiber.type : '');

const isMask = (fiber: FiberLike): boolean => {
  const props = propsOf(fiber);
  return props.nativeID === MASK_ID || props.accessibilityLabel === MASK_ID;
};

const isTextInput = (fiber: FiberLike): boolean => {
  const props = propsOf(fiber);
  return (
    componentName(fiber) === 'TextInput' ||
    /TextInput/.test(hostName(fiber)) ||
    typeof props.onChangeText === 'function' ||
    props.secureTextEntry !== undefined
  );
};

const isProtected = (fiber: FiberLike): boolean => isMask(fiber) || isTextInput(fiber);

const isActionable = (fiber: FiberLike): boolean => {
  const props = propsOf(fiber);
  const role = props.accessibilityRole ?? props.role;
  return (
    typeof props.onPress === 'function' ||
    typeof props.onPressIn === 'function' ||
    typeof props.onLongPress === 'function' ||
    typeof props.onClick === 'function' ||
    role === 'button' ||
    role === 'link' ||
    role === 'tab'
  );
};

/** Icon fonts draw their glyphs from the Private Use Area: an icon's "text" is a character nobody can read. */
const withoutPrivateUse = (value: string): string | null => text(value.replace(/[-]/g, ''));

const directLabel = (fiber: FiberLike): string | null => {
  const props = propsOf(fiber);
  const label = text(props['aria-label']) ?? text(props.accessibilityLabel);
  return label === MASK_ID ? null : label;
};

/** The first visible text under `fiber`, never inside a mask or a text input. */
function firstText(fiber: FiberLike, budget = { nodes: 0 }, depth = 0): string | null {
  if (depth > MAX_TEXT_DEPTH || budget.nodes++ > MAX_TEXT_NODES) return null;
  if (isProtected(fiber)) return null;
  if (fiber.tag === HOST_TEXT && typeof fiber.memoizedProps === 'string') {
    return withoutPrivateUse(fiber.memoizedProps);
  }
  if (hostName(fiber).endsWith('Text')) {
    const children = propsOf(fiber).children;
    const own = typeof children === 'number' ? String(children) : children;
    if (typeof own === 'string') return withoutPrivateUse(own);
  }
  for (let child = fiber.child; child; child = child.sibling) {
    const found = firstText(child, budget, depth + 1);
    if (found !== null) return found;
  }
  return null;
}

/** Components every button is built from: their names tell nothing. */
const PLUMBING = new Set([
  'View',
  'Text',
  'Pressable',
  'TouchableOpacity',
  'TouchableHighlight',
  'TouchableWithoutFeedback',
  'TouchableNativeFeedback',
  'ScrollView',
  'FlatList',
  'VirtualizedList',
  'SafeAreaView',
  'Animated',
  'AnimatedComponent',
  'NabrilaScope',
  'ForwardRef',
  'Component',
  'Fragment',
]);

/**
 * Works out what a tap touched, as a short text: `accessibilityLabel`, the visible text of the
 * button, `testID`, or the name of the component. Always `null` inside a `NabrilaMask`, and a
 * text field is named by its label or placeholder, never by what was typed.
 */
export function resolveTap(start: FiberLike | null | undefined): TapTarget {
  if (!start) return { hint: null, masked: false };
  try {
    let field: FiberLike | null = null;
    let steps = 0;
    for (
      let f: FiberLike | null | undefined = start;
      f && steps < MAX_MASK_SEARCH;
      f = f.return, steps++
    ) {
      if (isMask(f)) return { hint: null, masked: true };
      if (field === null && isTextInput(f)) field = f;
    }
    if (field) {
      const props = propsOf(field);
      const label = directLabel(field) ?? text(props.placeholder) ?? 'TextInput';
      return { hint: clip(label, MAX_HINT), masked: false };
    }
    return { hint: hintFor(start), masked: false };
  } catch {
    return { hint: null, masked: false };
  }
}

function hintFor(start: FiberLike): string | null {
  const chain: FiberLike[] = [];
  for (let f: FiberLike | null | undefined = start; f && chain.length < MAX_ANCESTORS; f = f.return)
    chain.push(f);
  for (const [index, fiber] of chain.entries()) {
    const label =
      directLabel(fiber) ??
      (isActionable(fiber) || (index === 0 && hostName(fiber).endsWith('Text'))
        ? firstText(fiber)
        : null);
    if (label !== null) return clip(label, MAX_HINT);
  }
  for (const fiber of chain) {
    const id = text(propsOf(fiber).testID) ?? text(propsOf(fiber).nativeID);
    if (id !== null && id !== MASK_ID) return clip(id, MAX_HINT);
  }
  for (const fiber of chain) {
    const name = componentName(fiber);
    if (name !== null && !PLUMBING.has(name)) return clip(name, MAX_HINT);
  }
  return null;
}
