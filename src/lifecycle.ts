import { AppState, DeviceEventEmitter, NativeModules, Platform } from 'react-native';
import { devScriptUrl, isIgnoredUrl } from './hooks/ignored-urls.ts';
import { DEFAULT_ENDPOINT, clearSavedEvents, commitOf, type PlatformPorts } from './core/index.ts';
import { parseUrl } from './core/url.ts';
import { installConsoleHook } from './hooks/console.ts';
import { installErrorHook } from './hooks/errors.ts';
import { installExpoFetchHook } from './hooks/expo-fetch.ts';
import { installXhrHook, type XhrHookOptions } from './hooks/xhr.ts';
import { refreshNavigation, resetNavigation } from './navigation.ts';
import { afterFirstFrame } from './defer.ts';
import { flowHost } from './flow/host.ts';
import {
  guard,
  guardAsync,
  guarded,
  isOff,
  reportInternalError,
  resetGuard,
  turnOff,
} from './guard.ts';
import { session } from './session.ts';
import { requestOpen } from './flow/open-flow.ts';
import { subscribeShake } from './shake.ts';
import { loadNative } from './native.ts';
import { createNativePorts } from './native-ports.ts';
import type { Spec } from './NativeNabrila.ts';
import { NO_MARK, nativeViewMark } from './native-view-mark.ts';
import { nativeReplayOptions } from './replay-options.ts';
import { PerformanceMeter, type NativeMeter } from './performance/meter.ts';
import { NabrilaRuntime } from './runtime.ts';
import type { NabrilaOptions } from './types.ts';

declare const __DEV__: boolean;

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '10.0.2.2']);

/** Reports go only over `https://`, except a server on this machine in development. */
export function isAllowedEndpoint(endpoint: string, dev: boolean = __DEV__): boolean {
  const url = parseUrl(endpoint);
  if (!url) return false;
  return url.scheme === 'https' || (dev && url.scheme === 'http' && LOCAL_HOSTS.has(url.host));
}

/** Calls into the native module and lets a missing or failing method pass: never breaks the app. */
function tryNative(call: () => void): void {
  try {
    call();
  } catch {
    // Best effort.
  }
}

/** Puts the error handler back in front when the app replaced it without chaining. */
export function ensureHooks(): void {
  session().errorHook?.ensure();
  // Before a report: the screen it names is the one on screen now.
  refreshNavigation();
}

/** What the start-up does after the first frame; a test replaces it to run it by hand. */
let deferral: (work: () => void) => (() => void) | void = afterFirstFrame;
export function setStartDeferral(next: ((work: () => void) => (() => void) | void) | null): void {
  deferral = next ?? afterFirstFrame;
}

/**
 * Deletes every report an earlier build left on the phone, unsent, and the list of sent ones: a
 * build with the SDK off never keeps a tester's report or its key. Never throws.
 */
export async function discardSaved(ports: PlatformPorts): Promise<void> {
  try {
    for (const file of await ports.outbox.list())
      await ports.outbox.remove(file).catch(() => undefined);
    await ports.storage.remove('loop/sent.json');
    // The last events the app was switched away with are the tester's too.
    await clearSavedEvents(ports.storage);
  } catch {
    // Nothing saved, or the native side cannot say.
  }
}

export async function discardSavedReports(): Promise<void> {
  try {
    const runtime = NabrilaRuntime.current;
    if (runtime) {
      await runtime.delivery.discardAll();
      await runtime.sent.delete();
      return;
    }
    const native = loadNative();
    if (native) await discardSaved(createNativePorts(native));
  } catch {
    // Never break the app.
  }
}

/** An older native build may lack these methods: the report then goes without how the app ran. */
function nativeMeter(native: Spec): NativeMeter {
  return {
    start: () => tryNative(() => native.startPerformance()),
    stop: () => tryNative(() => native.stopPerformance()),
    pause: () => tryNative(() => native.pausePerformance()),
    resume: () => tryNative(() => native.resumePerformance()),
    read: () => native.readPerformance(),
  };
}

const OFF_NOTICE =
  'Nabrila is off (enabled: false). See https://nabrila.com/en/docs/react-native-sdk#test-builds-only';
let offNoticeShown = false;

export function start(options: NabrilaOptions): void {
  guard(() => startSdk(options), undefined);
}

function startSdk(options: NabrilaOptions): void {
  const warn = console.warn.bind(console);
  const dev = (message: string) => {
    if (__DEV__) warn(`nabrila: ${message}`);
  };
  try {
    if (typeof options !== 'object' || options === null) return;
    if (options.enabled !== true) {
      // A build that was never meant to report is silent in release; in development the
      // developer who forgot to switch it on gets one line, once, saying why nothing shows.
      if (__DEV__ && !offNoticeShown) {
        offNoticeShown = true;
        warn(OFF_NOTICE);
      }
      void discardSavedReports();
      return;
    }
    // Idempotent: a second call (Fast Refresh runs the app's module again) changes nothing. After
    // the SDK turned itself off it stays off until the app starts again.
    if (NabrilaRuntime.current || isOff()) return;
    if (typeof options.appKey !== 'string' || !options.appKey.startsWith('nbr_')) {
      dev('the appKey must start with nbr_; the SDK stays off.');
      return;
    }
    const endpoint = (options.endpoint ?? DEFAULT_ENDPOINT).replace(/\/+$/, '');
    if (!isAllowedEndpoint(endpoint)) {
      dev(`the endpoint must use https:// (${endpoint}); the SDK stays off.`);
      return;
    }
    const native = loadNative();
    if (!native) {
      dev('the native module is missing; the SDK stays off.');
      return;
    }
    if (
      typeof options.commit === 'string' &&
      options.commit !== '' &&
      commitOf(options.commit) === null
    )
      dev('the commit must be 7 to 40 hex characters (0-9, a-f); it is left out of the reports.');
    const network = options.network ?? true;
    const replayOptions = options.replay?.enabled === false ? null : (options.replay ?? {});
    const replay = replayOptions ? nativeReplayOptions(replayOptions) : null;
    const runtime = new NabrilaRuntime({
      appKey: options.appKey,
      endpoint,
      ports: createNativePorts(
        native,
        Date.now,
        () => NabrilaRuntime.current?.buffer.origin ?? null
      ),
      appInfo: () => native.appInfo(),
      platform: Platform.OS === 'ios' || Platform.OS === 'android' ? Platform.OS : 'other',
      commit: options.commit,
      shake: options.shake ?? true,
      replay: replayOptions,
      keepKeyOnDevice: options.keepKeyOnDevice ?? false,
      captureBodies: typeof network === 'object' && network.captureBodies === true,
      now: Date.now,
      scheduler: {
        set: (run, ms) => setTimeout(guarded(run), ms),
        clear: (h) => clearTimeout(h as number),
      },
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      log: dev,
      flow: {
        attachmentUri: (ref) => native.attachmentUri(ref),
        copySecret: (text) => native.copySensitive(text),
      },
      performance:
        options.performance === false
          ? undefined
          : new PerformanceMeter({
              native: nativeMeter(native),
              now: Date.now,
              debug: __DEV__,
              set: (run, ms) => setTimeout(guarded(run), ms),
              clear: (handle) => clearTimeout(handle as number),
            }),
      replayControl: replay
        ? {
            // An older native build may lack them: the SDK then records no replay.
            start: () => tryNative(() => native.startReplay(replay)),
            stop: () => tryNative(() => native.stopReplay()),
            // An older native build may lack it: what the network answered is then seen a bit later.
            answered: () => tryNative(() => native.replayAnswered?.()),
          }
        : undefined,
    });
    for (const [key, value] of Object.entries(options.context ?? {}))
      runtime.setContext(key, value);
    NabrilaRuntime.set(runtime);
    session().onTrip = shutdown;
    const unhookNetwork = hook(runtime, network !== false);
    session().teardown.push(() => tryNative(() => native.stopReplay()));
    begin(runtime, native, unhookNetwork);
  } catch (error) {
    dev(`could not start: ${String(error)}`);
    reportInternalError(error);
    shutdown();
  }
}

/**
 * Applies the server's switch kept from the last answer (even offline), then starts the work that
 * can wait for the app's first frame. `enabled: false` there behaves like `enabled: false` for
 * this run, without deleting the reports waiting on the phone; `network: false` takes the
 * `XMLHttpRequest` patch off.
 */
function begin(runtime: NabrilaRuntime, native: Spec, unhookNetwork: () => void): void {
  void guardAsync(async () => {
    const sdk = await runtime.config.saved();
    if (NabrilaRuntime.current !== runtime) return;
    if (!sdk.enabled) {
      // Off for this run: no button, hooks or recording. The config is still asked for, after the
      // first frame, so a later `enabled: true` from the server turns the SDK back on at the next
      // start; otherwise a remote shutdown would be permanent.
      const config = runtime.config;
      turnOff();
      const cancelRefresh = deferral(
        () => void guardAsync(() => config.apply(() => undefined), undefined, true)
      );
      if (cancelRefresh) session().teardown.push(cancelRefresh);
      return;
    }
    if (!sdk.network) unhookNetwork();
    // From here on the native side follows what has to be hidden, and until it is told that there is
    // no mark. An older native build may lack it: maps, web views and video are then not marked.
    tryNative(() => native.setNativeViewMark(...nativeViewMark()));
    session().teardown.push(() => tryNative(() => native.setNativeViewMark(...NO_MARK)));
    const cancel = deferral(() => {
      if (NabrilaRuntime.current === runtime) guard(() => runtime.start(), undefined);
    });
    if (cancel) session().teardown.push(cancel);
  }, undefined);
}

/** Installs the hooks; returns the function that takes the network one off. */
function hook(runtime: NabrilaRuntime, watchNetwork: boolean): () => void {
  const { teardown } = session();
  let unhookNetwork = () => {};
  teardown.push(
    installConsoleHook((level, message, stack) => runtime.recordLog(level, message, stack))
  );
  session().errorHook = installErrorHook((level, message, stack) =>
    runtime.recordLog(level, message, stack)
  );
  teardown.push(() => session().errorHook?.uninstall());
  // Only listened to, beside `BackHandler`: what the button does is still up to the app.
  const back = DeviceEventEmitter.addListener('hardwareBackPress', () =>
    guard(() => runtime.backPressed(), undefined)
  );
  teardown.push(() => back.remove());
  if (watchNetwork) {
    const network: XhrHookOptions = {
      now: () => runtime.now(),
      session: () => runtime.session,
      onTheWay: runtime.onTheWay,
      captureBodies: runtime.deps.captureBodies,
      ignore: (url) =>
        isIgnoredUrl(url, {
          endpoint: runtime.deps.endpoint,
          scriptUrl: devScriptUrl(NativeModules, __DEV__),
        }),
      record: (call) => runtime.recordHttp(call),
    };
    // Each transport is watched where every request passes, never at the `fetch` the app holds:
    // React Native's `fetch`, axios and the like go through `XMLHttpRequest`; `expo/fetch` (the
    // global `fetch` of recent Expo apps) through its native module. A call takes one of the two,
    // so none is counted twice.
    const undo = [installXhrHook(network), installExpoFetchHook(network)];
    unhookNetwork = () => {
      for (const off of undo.splice(0)) off();
    };
    teardown.push(() => unhookNetwork());
  }
  let unsubShake: (() => void) | null = null;
  const startShake = () => {
    if (!runtime.shake || unsubShake) return;
    // A shake opens the report, unless the flow is already open.
    try {
      unsubShake = subscribeShake(() => {
        if (runtime.inFlight === null) {
          ensureHooks();
          void requestOpen(runtime);
        }
      });
    } catch {
      // An older native build without the sensor: the button still works.
    }
  };
  const stopShake = () => {
    if (!unsubShake) return;
    const stopCurrent = unsubShake;
    unsubShake = null;
    try {
      stopCurrent();
    } catch {
      // Best effort.
    }
  };
  startShake();
  teardown.push(stopShake);
  const subscription = AppState.addEventListener(
    'change',
    guarded((state) => {
      // iOS says `inactive` with the app still in sight, under an alert or the notifications.
      runtime.deps.performance?.setAway(state === 'background');
      if (state === 'background' || state === 'inactive') {
        // Stop the accelerometer while away so it never drains battery or fires in background.
        stopShake();
      }
      if (state === 'background') {
        // The system may end the app from here: keep the last events for the next start.
        void guardAsync(() => runtime.saveEvents(), undefined);
      }
      if (state !== 'active') return;
      startShake();
      ensureHooks();
      void guardAsync(() => runtime.delivery.drain(), undefined);
    })
  );
  teardown.push(() => subscription.remove());
  return unhookNetwork;
}

/**
 * Undoes everything `start` did and leaves the reports saved on the phone alone. It is what the
 * SDK does to itself after too many internal errors or when the server turns it off.
 */
export function shutdown(): void {
  // A flow still open is closed: nothing was sent.
  flowHost.getState().session?.finish({ kind: 'cancelled' });
  const state = session();
  for (const undo of state.teardown.reverse()) {
    try {
      undo();
    } catch {
      // Undoing is best effort.
    }
  }
  state.teardown = [];
  state.errorHook = null;
  NabrilaRuntime.current?.dispose();
  NabrilaRuntime.set(null);
}

/** `shutdown` and a fresh start of the error count. Not public: the tests and a hot reload use it. */
export function stop(): void {
  offNoticeShown = false;
  shutdown();
  resetNavigation();
  resetGuard();
}
