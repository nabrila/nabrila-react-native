import { useEffect, useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Dimensions, View, type GestureResponderEvent } from 'react-native';
import { swipeWay, type RecordedEvent } from './core/index.ts';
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

/** A finger that goes this far, in dp, is dragging something and not tapping it. */
const DRAG = 10;
/** One that a list took from the app says so earlier. */
const TAKEN = 4;

/** The fingers that are down, with the tap each one was noted as. */
const pressing = new Map<string, { x: number; y: number; tap: RecordedEvent }>();

/** Records the tap that is about to reach the app. Never throws, never stops the touch. */
export function recordTouch(event: GestureResponderEvent, runtime: NabrilaRuntime): void {
  guard(() => {
    const fiber = fiberOfEvent(event);
    runtime.deps.performance?.touched(event.nativeEvent.timestamp);
    // Touches on the SDK's own button and banner are not the app's.
    if (isInsideNativeId(fiber, [FLOATING_BUTTON_ID, BANNER_ID])) return;
    const { hint, masked } = resolveTap(fiber);
    const { identifier, pageX, pageY } = event.nativeEvent;
    const { width, height } = Dimensions.get('window');
    const tap = runtime.recordTap({
      xNorm: masked || !width ? null : pageX / width,
      yNorm: masked || !height ? null : pageY / height,
      targetHint: masked ? null : hint,
    });
    if (tap) pressing.set(String(identifier), { x: pageX, y: pageY, tap });
  }, undefined);
  // A tap may come after a login that mounted the app's navigation: look for it again.
  refreshNavigation();
}

/** The finger left, or a list `took` it: one that went some way was not tapping. */
export function settleTouch(
  event: GestureResponderEvent,
  took: boolean,
  runtime?: NabrilaRuntime
): void {
  guard(() => {
    const { identifier, pageX, pageY } = event.nativeEvent;
    const press = pressing.get(String(identifier));
    pressing.delete(String(identifier));
    if (!press) return;
    const [dx, dy] = [pageX - press.x, pageY - press.y];
    if (Math.hypot(dx, dy) >= (took ? TAKEN : DRAG)) press.tap.swiped(swipeWay(dx, dy));
    else if (!took) runtime?.deps.performance?.tapped(event.nativeEvent.timestamp);
  }, undefined);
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
  // The app's first picture comes right after this.
  useLayoutEffect(() => runtime?.deps.performance?.appMounted(), [runtime]);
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
        onTouchEndCapture={runtime ? (event) => settleTouch(event, false, runtime) : undefined}
        onTouchCancelCapture={runtime ? (event) => settleTouch(event, true) : undefined}
      >
        {children}
        {runtime === null || host.session || host.capturing ? null : (
          <SdkBoundary>
            <FloatingButton onOpen={() => void requestOpen(runtime)} />
          </SdkBoundary>
        )}
        {runtime === null || host.session || host.capturing ? null : (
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
