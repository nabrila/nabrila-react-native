import {
  EventBuffer,
  RecordedEvent,
  RemoteConfig,
  ReportDelivery,
  ReportOutbox,
  SentList,
  clearSavedEvents,
  isTextContentType,
  restoreEvents,
  saveEvents,
  putContext,
  redactHead,
  routeName,
  sanitizeBody,
  sanitizeHeaders,
  sanitizeUrl,
  MAX_LOG_MESSAGE,
  MAX_STACK_TRACE,
  type LogLevel,
  type PlatformPorts,
  type Scheduler,
  type Sleep,
  type UploadResult,
} from './core/index.ts';
import { SerialQueue } from './core/serial.ts';
import { CallsOnTheWay } from './hooks/waiting.ts';
import type { HttpCall } from './hooks/xhr.ts';
import type { PerformanceMeter } from './performance/meter.ts';
import type { NabrilaReplayOptions } from './types.ts';
import { session } from './session.ts';
import { SDK_VERSION } from './version.ts';

export type RuntimeDeps = {
  appKey: string;
  /** Without a trailing slash. */
  endpoint: string;
  ports: PlatformPorts;
  /** The app's own name, version and build; rejects when the native side cannot say. */
  appInfo: () => Promise<{ appName: string; appVersion: string; buildNumber: string }>;
  platform: string;
  commit?: string;
  shake: boolean;
  /** `null` when the replay is off. */
  replay: NabrilaReplayOptions | null;
  keepKeyOnDevice: boolean;
  captureBodies: boolean;
  /**
   * Time of events, on the clock the pictures of the replay are timed with. Never a steady one
   * (`performance.now`): on Android it stops while the phone sleeps, and every tap after that would
   * be told before its picture.
   */
  now: () => number;
  scheduler: Scheduler;
  sleep: Sleep;
  log: (message: string) => void;
  /** Turns the native recorder on and off; the remote switch can stop it for a phone model. */
  replayControl?: { start: () => void; stop: () => void; answered?: () => void };
  /** Measures how the app runs; missing when it is off. */
  performance?: PerformanceMeter;
  /** What the report screens need from the phone beyond the core's ports; each may be missing. */
  flow?: FlowCapabilities;
};

/** Optional native help for the report screens. Without it the flow still works, with less. */
export type FlowCapabilities = {
  /** A `file://` address the screenshot behind `ref` can be shown from. Drawing needs it. */
  attachmentUri?: (ref: string) => Promise<string>;
  /** Copies `text` as a secret (hidden from clipboard previews); resolves `false` when it could not. */
  copySecret?: (text: string) => Promise<boolean>;
};

type Listener = () => void;

/** A change of screen this soon after the phone's back button is its doing. */
const BACK_LASTS_MS = 500;
/** And one this soon before it: the app's listener ran first. */
const JUST_BEFORE_MS = 50;

/**
 * Live state of an enabled SDK: credentials, ring buffer, context and the delivery of reports.
 * It exists only after `Nabrila.start` with `enabled: true`; everything it needs from the
 * platform enters through `deps`.
 */
export class NabrilaRuntime {
  // The runtime and its listeners live in `session()`, so a module evaluated again finds them.

  /** The enabled runtime, or `null` while the SDK is off. */
  static get current(): NabrilaRuntime | null {
    return session().runtime;
  }

  static set(runtime: NabrilaRuntime | null): void {
    const state = session();
    state.runtime = runtime;
    // A snapshot: a listener may subscribe or leave while this loop runs.
    for (const listener of Array.from(state.listeners)) listener();
  }

  /** For `useSyncExternalStore`. */
  static subscribe(listener: Listener): () => void {
    const { listeners } = session();
    listeners.add(listener);
    return () => void listeners.delete(listener);
  }

  readonly buffer = new EventBuffer();
  /** The app's requests that have no answer yet. */
  readonly onTheWay = new CallsOnTheWay();
  /** Pairs added with `Nabrila.setContext`, sent with every report. */
  readonly context = new Map<string, string>();
  readonly outbox: ReportOutbox;
  readonly sent: SentList;
  readonly delivery: ReportDelivery;
  readonly config: RemoteConfig;
  /** Bumped by {@link clearSession}: a call that began in an earlier session is dropped. */
  session = 0;
  private readonly eventsQueue = new SerialQueue();
  private replayStarted = false;
  private replayNeedsRestart = false;
  private disposed = false;
  private _paused = false;
  activeRoute: string | null = null;
  shake: boolean;
  /** Turned off by the remote switch for a phone model whose encoder is known to crash. */
  replayOn: boolean;
  /**
   * True while the report screens are open: what the person does in them (taps, logs, the
   * requests the flow makes) is not what the report is about, so nothing is recorded.
   */
  get paused(): boolean {
    return this._paused;
  }
  set paused(value: boolean) {
    const wasPaused = this._paused;
    this._paused = value;
    this.deps.performance?.setPaused(value);
    if (
      wasPaused &&
      !value &&
      this.replayNeedsRestart &&
      !this.disposed &&
      this.replayOn &&
      this.deps.replayControl
    ) {
      this.replayNeedsRestart = false;
      this.replayStarted = true;
      this.deps.replayControl.start();
    }
  }
  /** The flow that is running now, so a second `open()` shares it. */
  inFlight: Promise<unknown> | null = null;
  /** Links of reports that went out after the flow closed and nobody has seen yet. */
  undelivered: readonly UploadResult[] = [];
  private readonly deliveredListeners = new Set<Listener>();

  constructor(readonly deps: RuntimeDeps) {
    const { ports } = deps;
    this.shake = deps.shake;
    this.replayOn = deps.replay !== null;
    this.outbox = new ReportOutbox(ports.outbox, ports.clock);
    this.sent = new SentList(ports.storage, ports.clock);
    const upload = {
      transport: ports.transport,
      endpoint: deps.endpoint,
      appKey: deps.appKey,
      client: `nabrila-react-native/${SDK_VERSION} (${deps.platform})`,
      keepKeyOnDevice: deps.keepKeyOnDevice,
      clock: ports.clock,
      log: deps.log,
    };
    this.delivery = new ReportDelivery({
      upload,
      outbox: this.outbox,
      background: ports.background,
      sleep: deps.sleep,
      scheduler: deps.scheduler,
      onDelivered: (results) => this.setUndelivered(results),
      linkAtSend: () => this.config.linkAtSend(),
      onSent: (result, key, endpoint, appKey) => {
        void this.sent
          .remember({ id: result.id, key, endpoint, appKey, expiresAt: result.expiresAt })
          .catch(() => undefined);
      },
    });
    this.config = new RemoteConfig({
      upload,
      storage: ports.storage,
      device: ports.device,
      clock: ports.clock,
    });
  }

  setUndelivered(results: readonly UploadResult[]): void {
    this.undelivered = results;
    for (const listener of Array.from(this.deliveredListeners)) listener();
  }

  /** For `useSyncExternalStore`: tells when {@link undelivered} changes. */
  subscribeDelivered = (listener: Listener): (() => void) => {
    this.deliveredListeners.add(listener);
    return () => void this.deliveredListeners.delete(listener);
  };

  now(): number {
    return this.deps.now();
  }

  /**
   * Starts the background work: sends what an earlier run left, gives back the events the app was
   * switched away with, and asks the remote switch.
   */
  start(): void {
    this.deps.performance?.start();
    this.delivery.start({ wake: true });
    void this.restoreSavedEvents();
    this.startReplay();
    void this.config
      .apply(
        () => {
          this.replayOn = false;
          this.replayStarted = false;
          this.replayNeedsRestart = false;
          this.deps.replayControl?.stop();
        },
        () => {
          if (this.disposed) return;
          this.replayOn = this.deps.replay !== null;
          this.startReplay();
        }
      )
      .catch(() => undefined);
  }

  /** Records from now on, or from when the report closes if there is one open. */
  private startReplay(): void {
    if (!this.replayOn || !this.deps.replayControl) return;
    if (this._paused) {
      this.replayNeedsRestart = true;
    } else {
      this.replayStarted = true;
      this.deps.replayControl.start();
    }
  }

  dispose(): void {
    this.disposed = true;
    this.replayStarted = false;
    this.replayNeedsRestart = false;
    this.deps.performance?.dispose();
    this.delivery.dispose();
  }

  /** The events saved when the app last went to the background come first in the next report. */
  async restoreSavedEvents(): Promise<void> {
    const session = this.session;
    const { ports } = this.deps;
    const older = await this.eventsQueue.run(() => restoreEvents(ports.storage, ports.clock));
    // A session cleared meanwhile is a person who left: their events are not for the next one.
    if (session === this.session && older.length > 0) this.buffer.prepend(older);
  }

  /** Keeps the last events on the phone; called when the app goes to the background. */
  async saveEvents(): Promise<void> {
    const session = this.session;
    const { ports } = this.deps;
    // iOS grants a few seconds to finish a write once the app is in the background.
    const task = await ports.background.begin().catch(() => null);
    try {
      await this.eventsQueue.run(async () => {
        if (session !== this.session) return;
        await saveEvents(ports.storage, this.buffer, ports.clock);
      });
    } finally {
      if (task !== null) void ports.background.end(task).catch(() => undefined);
    }
  }

  setContext(key: string, value: unknown): void {
    putContext(this.context, key, value);
  }

  /** Forgets what was recorded so far, for when the signed-in person changes. */
  clearSession(): void {
    this.session++;
    this.buffer.clear();
    this.onTheWay.clear();
    this.deps.performance?.clear();
    this.activeRoute = null;
    this.resetReplay();
    void this.eventsQueue.run(() => clearSavedEvents(this.deps.ports.storage));
  }

  /** An empty native take resumes immediately. Keep the report form out of the next replay. */
  resetReplay(): void {
    if (this.replayStarted && this.replayOn && this.deps.replayControl) {
      // Clear native replay frames so the previous user's screens never enter the next session.
      // Never restart recording while the report flow itself is open (`paused`); defer until close.
      this.deps.replayControl.stop();
      if (!this._paused) {
        this.deps.replayControl.start();
      } else {
        this.replayStarted = false;
        this.replayNeedsRestart = true;
      }
    }
  }

  /** `null` coordinates for a tap inside a `NabrilaMask`. */
  /** Gives the event, for whoever follows the finger to say it was a swipe; null while paused. */
  recordTap(args: {
    xNorm: number | null;
    yNorm: number | null;
    targetHint: string | null;
  }): RecordedEvent | null {
    if (this.paused) return null;
    const tap = RecordedEvent.tap({ at: this.now(), ...args });
    this.buffer.add(tap);
    return tap;
  }

  /** When the phone's back button was last pressed and no screen has changed since. */
  private backAt: number | null = null;

  /**
   * The phone's back button or gesture. The screen it leads to is named right after, or was just
   * before when the app heard the button first.
   */
  backPressed(): void {
    if (this.paused) return;
    const at = this.now();
    const { last } = this.buffer;
    if (last?.kind === 'navigation' && at - last.at <= JUST_BEFORE_MS) last.byPhone();
    else this.backAt = at;
  }

  recordNavigation(args: { action: string; fromRoute: string | null; toRoute: string }): void {
    const to = routeName(args.toRoute);
    this.activeRoute = to;
    if (this.paused) return;
    this.deps.performance?.screen(to);
    this.buffer.add(
      RecordedEvent.navigation({
        at: this.now(),
        action: args.action,
        fromRoute: args.fromRoute === null ? null : routeName(args.fromRoute),
        toRoute: to,
        system: this.backAt !== null && this.now() - this.backAt <= BACK_LASTS_MS,
      })
    );
    this.backAt = null;
  }

  /** Keeps a log line with what looks like a secret redacted. */
  recordLog(level: LogLevel, message: string, stackTrace?: string): void {
    if (this.paused) return;
    this.buffer.add(
      RecordedEvent.log({
        at: this.now(),
        level,
        message: redactHead(message, MAX_LOG_MESSAGE),
        stackTrace: stackTrace === undefined ? null : redactHead(stackTrace, MAX_STACK_TRACE),
      })
    );
  }

  /**
   * Method, sanitized URL, status, duration and sizes. Headers and body previews only with
   * `captureBodies`, and always redacted first. Never throws.
   */
  recordHttp(call: HttpCall): void {
    if (this.paused || call.session !== this.session) return;
    try {
      this.deps.performance?.answered(call.durationMs);
      const bodies = this.deps.captureBodies;
      const text = bodies && isTextContentType(call.resHeaders['content-type']);
      const event = RecordedEvent.http({
        at: this.now(),
        method: call.method,
        sanitizedUrl: sanitizeUrl(call.url),
        statusCode: call.statusCode,
        durationMs: call.durationMs,
        reqBytes: call.reqBytes,
        resBytes: call.resBytes,
        reqHeaders: bodies ? sanitizeHeaders(call.reqHeaders) : null,
        resHeaders: bodies ? sanitizeHeaders(call.resHeaders) : null,
        reqBodyPreview: bodies ? sanitizeBody(call.reqBody) : null,
        resBodyPreview: text ? sanitizeBody(call.resBody) : null,
      });
      this.buffer.add(event);
      if (text) call.readBody?.((body) => event.answeredWith(sanitizeBody(body)));
      this.deps.replayControl?.answered?.();
    } catch (error) {
      this.deps.log(`could not record an HTTP call: ${String(error)}`);
    }
  }

  /** The requests that somebody is still waiting for `now`, for a report to tell them. */
  unanswered(now: number): RecordedEvent[] {
    try {
      return this.onTheWay.waiting(now).map(({ call, status }) =>
        RecordedEvent.http({
          at: now,
          method: call.method,
          sanitizedUrl: sanitizeUrl(call.url),
          statusCode: status,
          durationMs: now - call.at,
          pending: true,
        })
      );
    } catch (error) {
      this.deps.log(`could not tell the calls on their way: ${String(error)}`);
      return [];
    }
  }
}
