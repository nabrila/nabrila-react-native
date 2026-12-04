import { useEffect } from 'react';

/** Runs `effect` when the component mounts and its cleanup when it unmounts. */
export function useEffectOnce(effect: () => void | (() => void)): void {
  // Runs once by design: the caller reads what changes through refs.
  // oxlint-disable-next-line react/exhaustive-deps
  useEffect(effect, []);
}
