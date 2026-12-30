import { TurboModuleRegistry, type CodegenTypes, type TurboModule } from 'react-native';

/**
 * What the native side does for `@nabrila/core`. Codegen types only: the heavy bytes (screenshot,
 * replay video, sealed envelope) never cross to JavaScript, only opaque references and small text.
 * `src/core/ports.ts` is the contract these methods serve; `src/native-ports.ts` adapts them.
 */

export type NativeScreenshot = {
  ref: string;
  bytes: number;
  width: number;
  height: number;
};

export type NativeCaptureOptions = {
  maxSide: number;
};

/** `ref` is empty when there is nothing to send; `metaJson` is the manifest's `replay`. */
export type NativeReplayTake = {
  ref: string;
  bytes: number;
  metaJson: string;
  /** The epoch time `tMs` counts from. An older native build does not say it. */
  originMs?: number;
};

/** `ref` is empty when there is nothing to send. */
export type NativeFrozenReplay = {
  ref: string;
  /** From the first picture to the last. */
  spanMs: number;
};

/** How the replay records; the defaults are those of `NabrilaReplay` in the Flutter SDK. */
export type NativeReplayOptions = {
  frameIntervalMs: number;
  maxFrames: number;
  maxMemoryBytes: number;
  maxSide: number;
  imageQuality: number;
  videoQuality: number;
  maskAllText: boolean;
  maskAllImages: boolean;
};

export type NativeSealRequest = {
  name: string;
  manifestJson: string;
  /** Empty when the report has no screenshot or no replay. */
  pngRef: string;
  replayRef: string;
};

export type NativeSealResult = {
  /** The new key in base64url. */
  key: string;
  envelopeBytes: number;
  /** The `id` the server gives this envelope (`reportIdOf`). An older native build does not say it. */
  reportId?: string;
};

/** The open connection took a piece of `file`, an outbox file; `last` with the last one. */
export type NativeUploadProgress = {
  file: string;
  last: boolean;
};

export type NativeHeader = {
  name: string;
  value: string;
};

export type NativeUploadRequest = {
  method: string;
  url: string;
  headers: Array<NativeHeader>;
  /** An outbox file to stream; empty when `bodyBase64` or no body is sent. */
  bodyFile: string;
  bodyBase64: string;
  idleTimeoutMs: number;
  totalTimeoutMs: number;
  ceilingMs: number;
};

export type NativeUploadResponse = {
  status: number;
  headers: Array<NativeHeader>;
  body: string;
};

export type NativeDeviceInfo = {
  platform: string;
  osVersion: string;
  logicalWidth: number;
  logicalHeight: number;
  pixelRatio: number;
  textScaleFactor: number;
  /** Empty when unknown. */
  locale: string;
};

/** What the manifest says about the host app; empty strings when unknown. */
export type NativeAppInfo = {
  appName: string;
  appVersion: string;
  buildNumber: string;
};

export interface Spec extends TurboModule {
  /** Proves the bridge: the language the native module is written in, such as `ios-swift`. */
  nativeProbe(): Promise<string>;

  deviceModel(): Promise<string>;
  deviceInfo(): Promise<NativeDeviceInfo>;
  /** The app's display name, version name and build number. */
  appInfo(): Promise<NativeAppInfo>;

  captureScreen(options: NativeCaptureOptions): Promise<NativeScreenshot>;
  /**
   * Freezes the last moments and packs them (an MP4, or single JPEGs when the encoder fails) to at
   * most `budgetBytes`. `originMs` is the epoch time of the oldest event, or `0` without any: `tMs`
   * counts from it or from the first frame, whichever came first, and the answer says from which.
   * Recording stays paused until the replay is released.
   */
  takeReplay(budgetBytes: number, originMs: number): Promise<NativeReplayTake>;
  /**
   * The first half of `takeReplay`, which does not wait for the video: stops recording and freezes
   * the last moments, so the screens of the report can open. Recording stays paused until `ref` is
   * released, whatever becomes of the packing. An older native build lacks it and `packReplay`.
   */
  freezeReplay(originMs: number): Promise<NativeFrozenReplay>;
  /**
   * The other half: packs what `ref` froze to at most `budgetBytes`. The answer has the same `ref`,
   * or an empty one when there is nothing to send or it was released meanwhile.
   */
  packReplay(ref: string, budgetBytes: number): Promise<NativeReplayTake>;
  /** Starts keeping the last moments in memory. Safe to repeat. */
  startReplay(options: NativeReplayOptions): void;
  /** Stops recording and forgets the frames. Safe to repeat. */
  stopReplay(): void;
  /**
   * The network just answered the app: what it shows next is worth a picture. An older native build
   * may lack it.
   */
  replayAnswered(): void;
  /**
   * Measures how the app draws and how the phone is doing, until `stopPerformance`, which forgets
   * it. An older native build may lack these five.
   */
  startPerformance(): void;
  stopPerformance(): void;
  /** While the report is open nothing on the screen is the app's. */
  pausePerformance(): void;
  resumePerformance(): void;
  /** `NativeReading` of `src/performance/log.ts`, as JSON; empty while off. */
  readPerformance(): Promise<string>;
  /**
   * How the screenshot and the replay mark maps, web views and video players: a veil, a dashed
   * edge and a short label. Colors are 0xAARRGGBB. Without it nothing is marked.
   */
  setNativeViewMark(
    veil: number,
    edge: number,
    label: number,
    labelBackground: number,
    text: string
  ): void;
  releaseAttachment(ref: string): Promise<void>;
  /** A `file://` URI the screen can show for the screenshot behind `ref`; rejects `io` when gone. */
  attachmentUri(ref: string): Promise<string>;
  /** Copies a link with a report key where the system keeps it private. False when refused. */
  copySensitive(text: string): Promise<boolean>;

  sealToOutbox(request: NativeSealRequest): Promise<NativeSealResult>;
  listOutbox(): Promise<Array<string>>;
  readOutboxText(file: string): Promise<string | null>;
  writeOutboxText(file: string, text: string): Promise<void>;
  outboxFileExists(file: string): Promise<boolean>;
  removeOutboxFile(file: string): Promise<void>;

  upload(request: NativeUploadRequest): Promise<NativeUploadResponse>;
  /**
   * Fires as an outbox file goes out: with its first piece, a few times a second while it moves
   * and with its last one. Never before the connection is open. An older native build lacks it.
   */
  readonly onUploadProgress: CodegenTypes.EventEmitter<NativeUploadProgress>;

  /** `-1` when the system grants no extra time. */
  beginBackground(): Promise<number>;
  endBackground(task: number): Promise<void>;

  readStorage(name: string): Promise<string | null>;
  writeStorage(name: string, text: string): Promise<void>;
  removeStorage(name: string): Promise<void>;

  /** Fires on every shake of the phone, while the sensor runs (`startShake` to `stopShake`). */
  readonly onShake: CodegenTypes.EventEmitter<void>;
  /** Starts listening to the accelerometer (Android) or the shake gesture (iOS). Safe to repeat. */
  startShake(): void;
  /** Stops it; no sensor runs afterwards. Safe to repeat. */
  stopShake(): void;
}

export default TurboModuleRegistry.getEnforcing<Spec>('Nabrila');
