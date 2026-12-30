/**
 * Everything the core needs from the platform, as interfaces. The core decides WHAT to do and
 * WHEN; a platform layer (React Native, Capacitor, a test) only moves bytes. Heavy bytes (the
 * screenshot, the replay video, the sealed envelope) stay on the native side: JavaScript holds
 * opaque references and small JSON.
 */

import type { ReplayMeta } from '../engine/report-schema.ts';
import type { DeviceInfo } from './manifest.ts';

/** Epoch milliseconds. */
export type Clock = () => number;
export type Sleep = (ms: number) => Promise<void>;
export type RandomUnit = () => number;
export type RandomBytes = (length: number) => Uint8Array;
export type Gzip = (bytes: Uint8Array) => Promise<Uint8Array>;

export type TimerHandle = unknown;
export interface Scheduler {
  set(run: () => void, ms: number): TimerHandle;
  clear(handle: TimerHandle): void;
}

/** A small text store for JSON state (`loop/sent.json`, `loop/config.json`). Writes are atomic. */
export interface TextStore {
  /** `null` when the entry does not exist. */
  read(name: string): Promise<string | null>;
  write(name: string, text: string): Promise<void>;
  remove(name: string): Promise<void>;
}

/**
 * The outbox folder: private, never purged, never backed up. `<name>.nbr` is the envelope and
 * `<name>.json` its state. Only the state passes through JavaScript.
 */
export interface OutboxFiles {
  /** Every file name in the folder, temporary ones included. */
  list(): Promise<string[]>;
  /** `null` when missing. Throws when it cannot be read now (locked, busy): not the same as missing. */
  readText(file: string): Promise<string | null>;
  /** Through a temporary file and a rename, so a crash never leaves a half-written file. */
  writeText(file: string, text: string): Promise<void>;
  exists(file: string): Promise<boolean>;
  /** Never throws for a file that is already gone. */
  remove(file: string): Promise<void>;
}

/** An outbox that also holds envelope bytes in JavaScript: Capacitor, web and tests. */
export interface OutboxBytes extends OutboxFiles {
  writeBytes(file: string, bytes: Uint8Array): Promise<void>;
  readBytes(file: string): Promise<Uint8Array>;
}

/** A big binary the native side holds: a screenshot or a replay video. */
export type Attachment = {
  /** Opaque to JavaScript. */
  ref: string;
  bytes: number;
};

export type Screenshot = Attachment & { width: number; height: number };

/** The replay as the native side packed it to fit the envelope, with the manifest's `replay`. */
export type ReplayTake = Attachment & {
  meta: ReplayMeta;
  /** The instant its `tMs` count from, when the recording says it: the events then do too. */
  originMs?: number;
};

export interface CapturePort {
  /** Takes the screen with the masks applied. Rejects when it cannot. */
  captureScreen(options: { maxSide: number }): Promise<Screenshot>;
  /** Drops what was captured and is no longer needed. */
  release(ref: string): Promise<void>;
}

/** The last moments, already frozen: what happens from here on is not in them. */
export type FrozenReplay = {
  /** Opaque to JavaScript. Releasing it lets go of the frames, stops the packing and records again. */
  ref: string;
  /** From the first picture to the last, or `null` without any. */
  spanMs: number | null;
  /** The same moments packed, `null` when they could not be. Never rejects. */
  taken: Promise<ReplayTake | null>;
};

export interface ReplayPort {
  /**
   * Freezes the last moments and starts packing them to at most `budgetBytes`, without waiting for
   * it, or `null` when there is nothing to send.
   */
  freeze(budgetBytes: number): Promise<FrozenReplay | null>;
  /** The last moments packed to at most `budgetBytes`, or `null` when there is nothing to send. */
  take(budgetBytes: number): Promise<ReplayTake | null>;
}

/** What a seal writes into the outbox. */
export type SealRequest = {
  /** The outbox name; the envelope goes to `<name>.nbr`. */
  name: string;
  /** The manifest as JSON text; the native side gzips it. */
  manifestJson: string;
  png: Attachment | null;
  replay: Attachment | null;
};

export type SealResult = {
  /** The new 32-byte key in base64url: it never leaves the phone with the envelope. */
  key: string;
  /** Size of the envelope written. */
  envelopeBytes: number;
  /**
   * The `id` the server gives these bytes: the first 16 bytes of their SHA-256, in base64url
   * (architecture.md, section 3.3). Without it (an older native build, a browser) the link comes
   * with the answer of the upload.
   */
  reportId?: string;
};

/**
 * Builds the payload from the references, gzips the JSON, seals with a fresh key and IV and
 * writes `<name>.nbr`. Rejects with an error whose `code` is `too_large` when the envelope would
 * pass `MAX_ENVELOPE_BYTES`.
 */
export interface SealPort {
  sealToOutbox(request: SealRequest): Promise<SealResult>;
}

export type UploadBody =
  { kind: 'file'; name: string; bytes: number } | { kind: 'bytes'; bytes: Uint8Array };

export type UploadRequest = {
  method: 'GET' | 'POST' | 'PUT';
  url: string;
  headers: Record<string, string>;
  /** `null` for a request without body. */
  body: UploadBody | null;
  /** Cut the request after this long without a byte going out or coming in. */
  idleTimeoutMs: number;
  /** Cut a quiet link after this long; a link that keeps moving is never cut for being slow. */
  totalTimeoutMs: number;
  /** Cut whatever is still going after this long. */
  ceilingMs: number;
  /**
   * Told when the open connection takes a piece of a file body, `last` with the last one; not
   * for every piece. A platform that cannot tell never calls it.
   */
  onTook?: (last: boolean) => void;
};

export type UploadResponse = {
  status: number;
  /** Lowercase names. */
  headers: Record<string, string>;
  /** The body as text; the API only answers small JSON. */
  body: string;
};

/**
 * Sends one request, streaming a file body without reading it into JavaScript. Rejects on any
 * network failure or timeout; an HTTP error status is a resolved response.
 */
export interface Transport {
  upload(request: UploadRequest): Promise<UploadResponse>;
}

export interface DevicePort {
  /** `"manufacturer model"`, for the remote replay block list; `null` when unknown. */
  model(): Promise<string | null>;
  /** What the manifest says about the screen and the phone. */
  info(): Promise<DeviceInfo>;
}

/** Extra time the system grants to finish an upload in the background (iOS, about 30 s). */
export interface BackgroundPort {
  begin(): Promise<number | null>;
  end(task: number): Promise<void>;
}

/** Everything a platform layer provides, in one place. */
export interface PlatformPorts {
  capture: CapturePort;
  replay: ReplayPort;
  seal: SealPort;
  transport: Transport;
  outbox: OutboxFiles;
  storage: TextStore;
  device: DevicePort;
  background: BackgroundPort;
  clock: Clock;
}
