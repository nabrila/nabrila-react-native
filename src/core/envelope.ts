/**
 * The `NBR1` envelope (architecture.md, section 3.4) as the SDK builds it. A port of the Flutter
 * SDK's `envelope.dart`.
 *
 * In React Native the native side builds the payload and seals; this module is the exact spec it
 * mirrors ({@link ENVELOPE_SPEC}) and the JavaScript implementation Capacitor, web and the tests
 * use. `test/fixtures/vectors.json` pins both byte for byte.
 */

import { ENVELOPE_HEADER_BYTES, MAX_ENVELOPE_BYTES } from '../engine/envelope.ts';
import type { ReplayMeta } from '../engine/report-schema.ts';
import { utf8 } from './utf8.ts';
import type { Attachment, Gzip, RandomBytes, SealRequest } from './ports.ts';

export { ENVELOPE_HEADER_BYTES, MAX_ENVELOPE_BYTES };

/** Bit 0 of the flags byte: the JSON segment is gzip-compressed. */
export const FLAG_GZIP_JSON = 1;

/** Room kept for the gzip'd manifest, the header and the GCM tag when a replay is fitted. */
export const REPLAY_RESERVE_BYTES = 96 * 1024;

/** The whole format as data, so a native implementation can be checked against it. */
export const ENVELOPE_SPEC = {
  magic: [0x4e, 0x42, 0x52, 0x31],
  version: 1,
  flags: { gzipJson: FLAG_GZIP_JSON },
  headerBytes: ENVELOPE_HEADER_BYTES,
  /** Bytes 0..5 (magic, version, flags) are the GCM additional authenticated data. */
  aadBytes: 6,
  ivBytes: 12,
  keyBytes: 32,
  tagBytes: 16,
  cipher: 'AES-256-GCM',
  maxEnvelopeBytes: MAX_ENVELOPE_BYTES,
  replayReserveBytes: REPLAY_RESERVE_BYTES,
  /** `[uint32_be json_length][json segment][png][replay…]`; the PNG and the replay are optional. */
  payload: { lengthPrefixBytes: 4, lengthPrefixEndian: 'big', order: ['json', 'png', 'replay'] },
  /** Only the JSON is gzipped; the PNG and the video are already compressed. */
  gzipScope: 'json',
} as const;

/** The envelope would be larger than {@link MAX_ENVELOPE_BYTES}. */
export class EnvelopeTooLargeError extends Error {
  readonly code = 'too_large';
  constructor(readonly bytes: number) {
    super(`EnvelopeTooLargeError: ${bytes} bytes`);
  }
}

/** Seals `plain` with AES-256-GCM, with `aad`, and returns ciphertext followed by the 16-byte tag. */
export type Sealer = (args: {
  key: Uint8Array;
  iv: Uint8Array;
  aad: Uint8Array;
  plain: Uint8Array;
}) => Promise<Uint8Array>;

/** The part of `SubtleCrypto` the sealer uses, so it fits Node, browsers and webviews. */
export interface SubtleLike {
  importKey(
    format: 'raw',
    keyData: Uint8Array<ArrayBuffer>,
    algorithm: 'AES-GCM',
    extractable: boolean,
    usages: ['encrypt']
  ): Promise<unknown>;
  encrypt(
    algorithm: {
      name: 'AES-GCM';
      iv: Uint8Array<ArrayBuffer>;
      additionalData: Uint8Array<ArrayBuffer>;
      tagLength: 128;
    },
    key: never,
    data: Uint8Array<ArrayBuffer>
  ): Promise<ArrayBuffer>;
}

function asBufferView(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  return bytes.buffer instanceof ArrayBuffer
    ? (bytes as Uint8Array<ArrayBuffer>)
    : new Uint8Array(bytes);
}

export function createWebCryptoSealer(subtle: SubtleLike): Sealer {
  return async ({ key, iv, aad, plain }) => {
    const aes = await subtle.importKey('raw', asBufferView(key), 'AES-GCM', false, ['encrypt']);
    const sealed = await subtle.encrypt(
      {
        name: 'AES-GCM',
        iv: asBufferView(iv),
        additionalData: asBufferView(aad),
        tagLength: 128,
      },
      aes as never,
      asBufferView(plain)
    );
    return new Uint8Array(sealed);
  };
}

/** `[uint32_be json_length][json segment][png][replay…]`. */
export function buildPayload(
  jsonSegment: Uint8Array,
  png: Uint8Array | null,
  blobs: readonly Uint8Array[] = []
): Uint8Array {
  let total = 4 + jsonSegment.length + (png ? png.length : 0);
  for (const blob of blobs) total += blob.length;
  const out = new Uint8Array(total);
  new DataView(out.buffer).setUint32(0, jsonSegment.length, false);
  out.set(jsonSegment, 4);
  let at = 4 + jsonSegment.length;
  if (png) {
    out.set(png, at);
    at += png.length;
  }
  for (const blob of blobs) {
    out.set(blob, at);
    at += blob.length;
  }
  return out;
}

/** The 18 header bytes: magic, version, flags and the IV. */
export function buildHeader(flags: number, iv: Uint8Array): Uint8Array {
  if (iv.length !== ENVELOPE_SPEC.ivBytes) throw new RangeError('iv must be 12 bytes');
  if (!Number.isInteger(flags) || flags < 0 || flags > 255) {
    throw new RangeError('flags must fit one byte');
  }
  const header = new Uint8Array(ENVELOPE_HEADER_BYTES);
  header.set(ENVELOPE_SPEC.magic, 0);
  header[4] = ENVELOPE_SPEC.version;
  header[5] = flags;
  header.set(iv, 6);
  return header;
}

/**
 * Encrypts an already-built payload. Pure and deterministic for a given key, IV and flags, which
 * is what the shared test vectors check.
 */
export async function sealPayload(args: {
  plain: Uint8Array;
  key: Uint8Array;
  iv: Uint8Array;
  flags: number;
  sealer: Sealer;
}): Promise<Uint8Array> {
  if (args.key.length !== ENVELOPE_SPEC.keyBytes) throw new RangeError('key must be 32 bytes');
  const header = buildHeader(args.flags, args.iv);
  const total = ENVELOPE_HEADER_BYTES + args.plain.length + ENVELOPE_SPEC.tagBytes;
  if (total > MAX_ENVELOPE_BYTES) throw new EnvelopeTooLargeError(total);
  const sealed = await args.sealer({
    key: args.key,
    iv: args.iv,
    aad: header.subarray(0, ENVELOPE_SPEC.aadBytes),
    plain: args.plain,
  });
  const envelope = new Uint8Array(ENVELOPE_HEADER_BYTES + sealed.length);
  envelope.set(header, 0);
  envelope.set(sealed, ENVELOPE_HEADER_BYTES);
  if (envelope.length > MAX_ENVELOPE_BYTES) throw new EnvelopeTooLargeError(envelope.length);
  return envelope;
}

/** What is left of the envelope's size for the replay after the screenshot. */
export const replayBudget = (pngBytes: number): number =>
  MAX_ENVELOPE_BYTES - REPLAY_RESERVE_BYTES - pngBytes;

/**
 * The manifest as it travels: with a replay, the screenshot's length and the replay's metadata
 * join it, because the replay follows the screenshot in the payload.
 */
export function withAttachments(
  manifest: Record<string, unknown>,
  png: { bytes: number } | null,
  replay: { meta: ReplayMeta } | null
): Record<string, unknown> {
  return replay ? { ...manifest, screenshotBytes: png?.bytes ?? 0, replay: replay.meta } : manifest;
}

export type SealedBytes = { envelope: Uint8Array; key: Uint8Array };

/**
 * Gzips only the JSON, builds the payload and encrypts it with a fresh 32-byte key and a fresh
 * 12-byte IV. The replay, already fitted by the caller, follows the screenshot.
 */
export async function sealReportBytes(args: {
  manifest: Record<string, unknown>;
  png: Uint8Array | null;
  replay?: { meta: ReplayMeta; blobs: readonly Uint8Array[] } | null;
  gzip: Gzip;
  sealer: Sealer;
  random: RandomBytes;
}): Promise<SealedBytes> {
  const replay = args.replay ?? null;
  const manifest = withAttachments(args.manifest, { bytes: args.png?.length ?? 0 }, replay);
  const json = await args.gzip(utf8(JSON.stringify(manifest)));
  const plain = buildPayload(json, args.png, replay?.blobs ?? []);
  const key = args.random(ENVELOPE_SPEC.keyBytes);
  const iv = args.random(ENVELOPE_SPEC.ivBytes);
  const envelope = await sealPayload({
    plain,
    key,
    iv,
    flags: FLAG_GZIP_JSON,
    sealer: args.sealer,
  });
  return { envelope, key };
}

/** What the native side is asked to seal: the manifest with the attachments' sizes already in it. */
export function sealRequestFor(args: {
  name: string;
  manifest: Record<string, unknown>;
  png: Attachment | null;
  replay: (Attachment & { meta: ReplayMeta }) | null;
}): SealRequest {
  return {
    name: args.name,
    manifestJson: JSON.stringify(withAttachments(args.manifest, args.png, args.replay)),
    png: args.png,
    replay: args.replay,
  };
}
