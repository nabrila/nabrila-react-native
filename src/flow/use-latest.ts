import { useLayoutEffect, useRef } from 'react';

/**
 * A ref that holds the value of the last committed render, for what runs after it: handlers,
 * timers, cleanups. It is written after the commit, never during render, so a render React throws
 * away never leaks into it.
 */
export function useLatest<T>(value: T): { readonly current: T } {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}
