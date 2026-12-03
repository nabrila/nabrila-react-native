import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Dimensions, View, type GestureResponderEvent } from 'react-native';
import { FLOATING_BUTTON_ID, FloatingButton } from './FloatingButton.tsx';
import { BANNER_ID, DeliveredBanner } from './flow/DeliveredBanner.tsx';
import { FlowOverlay } from './flow/FlowOverlay.tsx';
import { flowHost } from './flow/host.ts';
import { guard } from './guard.ts';
import { SdkBoundary } from './SdkBoundary.tsx';
import { requestOpen } from './flow/open-flow.ts';
import { refreshNavigation } from './navigation.ts';
import { NavigationProbe } from './NavigationProbe.tsx';
import { NabrilaRuntime } from './runtime.ts';
import { fiberOfEvent, isInsideNativeId, resolveTap } from './tap-resolver.ts';

const current = () => NabrilaRuntime.current;

/** Records the tap that is about to reach the app. Never throws, never stops the touch. */
export function recordTouch(event: GestureResponderEvent, runtime: NabrilaRuntime): void {
  guard(() => {
    const fiber = fiberOfEvent(event);
    // Touches on the SDK's own button and banner are not the app's.
    if (isInsideNativeId(fiber, [FLOATING_BUTTON_ID, BANNER_ID])) return;
    const { hint, masked } = resolveTap(fiber);
    const { pageX, pageY } = event.nativeEvent;
    const { width, height } = Dimensions.get('window');
    runtime.recordTap({
      xNorm: masked || !width ? null : pageX / width,
      yNorm: masked || !height ? null : pageY / height,
      targetHint: masked ? null : hint,
    });
  }, undefined);
  // A tap may come after a login that mounted the app's navigation: look for it again.
  refreshNavigation();
}

/**
 * Wraps the app. It listens to touches at the root (in the capture phase, so the app's own
 * handlers are untouched), mounts the report button and shows the report flow when it opens. With the SDK off it renders only its
 * children: nothing else is mounted.
 */
export function NabrilaScope({ children }: { children?: ReactNode }) {
  const runtime = useSyncExternalStore(NabrilaRuntime.subscribe, current, current);
  const host = useSyncExternalStore(flowHost.subscribe, flowHost.getState, flowHost.getState);
  const on = runtime !== null;
  // While on, the flow has a place to show: `Nabrila.open()` looks for it.
  useEffect(() => (on ? flowHost.mount() : undefined), [on]);
  // Once the wrapper exists it stays, even if the SDK turns itself off later: taking it away
  // would remount the app's own tree and lose its state.
  const [wrapped, setWrapped] = useState(on);
  if (on && !wrapped) setWrapped(true);
  if (!wrapped) return <>{children}</>;
  return (
    <View style={{ flex: 1 }} collapsable={false}>
      {/* Only the app's own touches are recorded: the flow sits beside this view, not inside. */}
      <View
        style={{ flex: 1 }}
        collapsable={false}
        onTouchStartCapture={runtime ? (event) => recordTouch(event, runtime) : undefined}
      >
        {children}
        {runtime === null || host.session || host.capturing ? null : (
          <SdkBoundary>
            <FloatingButton onOpen={() => void requestOpen(runtime)} />
          </SdkBoundary>
        )}
        {runtime === null || host.session ? null : (
          <SdkBoundary>
            <DeliveredBanner runtime={runtime} />
          </SdkBoundary>
        )}
        {/* Finds the app's navigation, so screens are named with no code from the app. */}
        {runtime === null ? null : <NavigationProbe />}
      </View>
      {runtime === null ? null : (
        <SdkBoundary>
          <FlowOverlay />
        </SdkBoundary>
      )}
    </View>
  );
}
