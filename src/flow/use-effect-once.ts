import { useEffect } from 'react';

/** Runs `effect` when the component mounts and its cleanup when it unmounts. */
export function useEffectOnce(effect: () => void | (() => void)): void {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(effect, []);
}
