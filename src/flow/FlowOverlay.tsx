import { useSyncExternalStore } from 'react';
import { flowHost } from './host.ts';
import { ReportFlow } from './ReportFlow.tsx';

/** Shows the report flow over the app while there is one. It never unmounts the app. */
export function FlowOverlay() {
  const { session } = useSyncExternalStore(
    flowHost.subscribe,
    flowHost.getState,
    flowHost.getState
  );
  return session ? <ReportFlow session={session} /> : null;
}
