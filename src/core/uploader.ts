/**
 * `POST {endpoint}/api/v1/reports`, then `PUT …/{id}/key` if the server asks for custody and does
 * not have the key yet (architecture.md, sections 3.3 and 3.6). A port of `uploader.dart`. The
 * server answers a repeat of the same envelope with the report it already made (200 instead of
 * 201), so sending again after a cut never makes a second report.
 */

import { buildShareLink } from './link.ts';
import type { Clock, Transport, UploadBody, UploadRequest, UploadResponse } from './ports.ts';
import { failureOf, UploadException } from './upload-failure.ts';

export { UploadException, type UploadFailure } from './upload-failure.ts';

/** Header that proves a key upload belongs to the report it names. */
export const KEY_TOKEN_HEADER = 'X-Nabrila-Key-Token';

const KEY_TIMEOUT_MS = 30_000;
const JSON_TIMEOUT_MS = 20_000;
/** Longest silence allowed while sending or receiving. */
export const IDLE_TIMEOUT_MS = 30_000;
const CEILING_MS = 15 * 60_000;

/**
 * Time allowed to send `bytes`: 30 seconds plus one per 16 KB, so a 2 MB report still goes out over
 * a weak 2G link instead of being cut and sent again from the start.
 */
export const uploadTimeoutMs = (bytes: number): number =>
  KEY_TIMEOUT_MS + Math.floor((bytes * 1000) / 16_384);

/** A report ready to send: the envelope (a file in the outbox) and the key that opens it. */
export type SealedReport = { body: UploadBody; key: Uint8Array };

export type UploadResult = {
  id: string;
  /** `https://nabrila.com/r/<id>#k=<key>`. The key never reaches the server on the free plan. */
  link: string;
  expiresAt: string | null;
  /** The plan keeps the key and it was stored. */
  keyStoredOnServer: boolean;
  /** The plan keeps the key but the second step failed. The link still opens the report. */
  keyCustodyFailed: boolean;
  /** The one-time permission to store the key, kept for a later retry. */
  keyToken: string | null;
  /**
   * Spike protection kept the report until the team releases it: its link opens after that.
   * Missing on servers before this field, and on a report sent again from the outbox.
   */
  held?: boolean;
};

/** What every request needs; the platform enters through `transport`. */
export type UploadConfig = {
  transport: Transport;
  endpoint: string;
  appKey: string;
  /** `X-Nabrila-Client`: which SDK and platform is calling, nothing about the device or person (D31). */
  client: string;
  /** The key never leaves the phone, even if the plan keeps keys. */
  keepKeyOnDevice?: boolean;
  clock: Clock;
  log?: (message: string) => void;
};

/** What became of a key upload. */
export type KeyUpload = 'stored' | 'refused' | 'failed';

const byteLength = (body: UploadBody | null): number =>
  body === null ? 0 : body.bytes instanceof Uint8Array ? body.bytes.length : body.bytes;

async function send(
  config: UploadConfig,
  request: Omit<UploadRequest, 'idleTimeoutMs' | 'ceilingMs' | 'headers'> & {
    headers?: Record<string, string>;
    appKey?: string | null;
  }
): Promise<UploadResponse> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/octet-stream',
    'X-Nabrila-Client': config.client,
    ...request.headers,
  };
  if (request.appKey !== null) headers.Authorization = `Bearer ${request.appKey ?? config.appKey}`;
  try {
    const response = await config.transport.upload({
      method: request.method,
      url: request.url,
      body: request.body,
      totalTimeoutMs: request.totalTimeoutMs,
      headers,
      idleTimeoutMs: IDLE_TIMEOUT_MS,
      ceilingMs: CEILING_MS,
    });
    const lower: Record<string, string> = {};
    for (const [name, value] of Object.entries(response.headers)) lower[name.toLowerCase()] = value;
    return { ...response, headers: lower };
  } catch {
    throw new UploadException('network');
  }
}

/** A JSON GET or request with the app key, as the remote config uses. Throws on a network failure. */
export function sendJson(
  config: UploadConfig,
  method: 'GET' | 'POST',
  url: string
): Promise<UploadResponse> {
  return send(config, {
    method,
    url,
    body: null,
    totalTimeoutMs: JSON_TIMEOUT_MS,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** `PUT …/{id}/key`: gives the key to the plans that keep it, with the token the upload got. */
export async function storeKey(
  config: UploadConfig,
  args: { id: string; key: Uint8Array; keyToken: string }
): Promise<KeyUpload> {
  try {
    const response = await send(config, {
      method: 'PUT',
      url: `${config.endpoint}/api/v1/reports/${encodeURIComponent(args.id)}/key`,
      body: { kind: 'bytes', bytes: args.key },
      totalTimeoutMs: KEY_TIMEOUT_MS,
      headers: { [KEY_TOKEN_HEADER]: args.keyToken },
    });
    if (response.status === 204) return 'stored';
    return [403, 404, 400].includes(response.status) ? 'refused' : 'failed';
  } catch (error) {
    if (error instanceof UploadException) return 'failed';
    throw error;
  }
}

function parseCreated(response: UploadResponse): Record<string, unknown> & { id: string } {
  // A 2xx that is not our JSON (a captive portal's login page, a proxy) means the report never
  // reached Nabrila: it is retried.
  try {
    const json: unknown = JSON.parse(response.body);
    if (typeof json === 'object' && json !== null && !Array.isArray(json)) {
      const { id } = json as { id?: unknown };
      if (typeof id === 'string' && id !== '')
        return json as Record<string, unknown> & { id: string };
    }
  } catch {
    // Falls through.
  }
  throw new UploadException('server', response.status);
}

export async function uploadReport(
  config: UploadConfig,
  sealed: SealedReport
): Promise<UploadResult> {
  const response = await send(config, {
    method: 'POST',
    url: `${config.endpoint}/api/v1/reports`,
    body: sealed.body,
    totalTimeoutMs: uploadTimeoutMs(byteLength(sealed.body)),
  });
  if (response.status !== 201 && response.status !== 200) {
    throw failureOf(response, new Date(config.clock()));
  }
  const json = parseCreated(response);
  const { id } = json;
  const serverKeeps = json.keyCustody === 'server' && !config.keepKeyOnDevice;
  const keyToken = typeof json.keyToken === 'string' && json.keyToken !== '' ? json.keyToken : null;
  let stored = false;
  let failed = false;
  let refused = false;
  if (serverKeeps && json.keyStored === true) {
    stored = true;
  } else if (serverKeeps && keyToken === null) {
    config.log?.(
      `the server asked for the key of ${id} without a keyToken; the key stays on the phone.`
    );
    failed = true;
  } else if (serverKeeps && keyToken !== null) {
    const outcome = await storeKey(config, { id, key: sealed.key, keyToken });
    stored = outcome === 'stored';
    failed = !stored;
    // A refusal is final: the token is dropped so nobody retries it.
    refused = outcome === 'refused';
  }
  return {
    id,
    link: buildShareLink({ id, key: sealed.key, origin: config.endpoint }),
    expiresAt: typeof json.expiresAt === 'string' ? json.expiresAt : null,
    keyStoredOnServer: stored,
    keyCustodyFailed: failed,
    keyToken: failed && !refused ? keyToken : null,
    held: json.held === true,
  };
}
