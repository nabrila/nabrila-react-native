import { toBase64url } from './engine/base64url.ts';
import type {
  DeviceInfo,
  PlatformPorts,
  ReplayTake,
  UploadBody,
  UploadRequest,
} from './core/index.ts';
import { guarded } from './guard.ts';
import type { NativeReplayTake, Spec } from './NativeNabrila';

/** A native rejection with the `code` the native side gave it (`too_large`, `unsupported`…). */
export class NativeError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'NativeError';
  }
}

const asNativeError = (error: unknown): NativeError => {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
  return new NativeError(
    typeof code === 'string' && code !== '' ? code : 'native',
    typeof message === 'string' ? message : String(error)
  );
};

/** Runs `work`; any rejection leaves as a {@link NativeError}. */
async function mapped<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw asNativeError(error);
  }
}

/** Standard base64 of `bytes`, for the small bodies (a 32-byte key) the upload takes inline. */
function toBase64(bytes: Uint8Array): string {
  const url = toBase64url(bytes);
  const std = url.replace(/-/g, '+').replace(/_/g, '/');
  return std + '='.repeat((4 - (std.length % 4)) % 4);
}

const bodyFields = (body: UploadBody | null) =>
  body === null
    ? { bodyFile: '', bodyBase64: '' }
    : body.kind === 'file'
      ? { bodyFile: body.name, bodyBase64: '' }
      : { bodyFile: '', bodyBase64: toBase64(body.bytes) };

/** Runs `work` while `onTook` hears how `body`, an outbox file, goes out. */
async function hearing<T>(
  native: Spec,
  { body, onTook }: Pick<UploadRequest, 'body' | 'onTook'>,
  work: () => Promise<T>
): Promise<T> {
  // An older native build (new JavaScript sent over the air) does not tell.
  if (!onTook || body?.kind !== 'file' || typeof native.onUploadProgress !== 'function')
    return work();
  const { name } = body;
  const subscription = native.onUploadProgress(
    guarded(({ file, last }) => {
      if (file === name) onTook(last);
    })
  );
  try {
    return await work();
  } finally {
    subscription.remove();
  }
}

/** What the native side packed; `null` for an empty ref. */
const takeOf = (taken: NativeReplayTake): ReplayTake | null =>
  taken.ref === ''
    ? null
    : {
        ref: taken.ref,
        bytes: taken.bytes,
        meta: JSON.parse(taken.metaJson),
        ...(taken.originMs ? { originMs: taken.originMs } : {}),
      };

/** From the first picture to the last, or `null` without any. */
export function replaySpan({ frames }: ReplayTake['meta']): number | null {
  const [first, last] = [frames[0], frames[frames.length - 1]];
  return first && last ? last.tMs - first.tMs : null;
}

/**
 * The core's {@link PlatformPorts} on top of the native module. Only small text, references and
 * sizes pass through: the screenshot, the replay and the sealed envelope stay on the native side.
 * The core decides what a failure means (an upload that rejects is a network failure), so only
 * the ones that carry a code of their own are mapped.
 */
export function createNativePorts(
  native: Spec,
  clock: () => number = Date.now,
  /** When the oldest event happened, so the replay's frames share its clock; `null` if none. */
  replayOrigin: () => number | null = () => null
): PlatformPorts {
  const take = async (budgetBytes: number) =>
    takeOf(await mapped(() => native.takeReplay(budgetBytes, replayOrigin() ?? 0)));
  return {
    capture: {
      captureScreen: (options) => mapped(() => native.captureScreen(options)),
      release: (ref) => mapped(() => native.releaseAttachment(ref)),
    },
    replay: {
      take,
      async freeze(budgetBytes) {
        // An older native build (new JavaScript sent over the air) only takes it whole.
        if (typeof native.freezeReplay !== 'function') {
          const taken = await take(budgetBytes);
          return (
            taken && {
              ref: taken.ref,
              spanMs: replaySpan(taken.meta),
              taken: Promise.resolve(taken),
            }
          );
        }
        const { ref, spanMs } = await mapped(() => native.freezeReplay(replayOrigin() ?? 0));
        if (ref === '') return null;
        const taken = mapped(() => native.packReplay(ref, budgetBytes)).then(takeOf);
        return { ref, spanMs, taken: taken.catch(() => null) };
      },
    },
    seal: {
      sealToOutbox: (request) =>
        mapped(() =>
          native.sealToOutbox({
            name: request.name,
            manifestJson: request.manifestJson,
            pngRef: request.png?.ref ?? '',
            replayRef: request.replay?.ref ?? '',
          })
        ),
    },
    transport: {
      async upload(request) {
        const response = await hearing(native, request, () =>
          mapped(() =>
            native.upload({
              method: request.method,
              url: request.url,
              headers: Object.entries(request.headers).map(([name, value]) => ({ name, value })),
              ...bodyFields(request.body),
              idleTimeoutMs: request.idleTimeoutMs,
              totalTimeoutMs: request.totalTimeoutMs,
              ceilingMs: request.ceilingMs,
            })
          )
        );
        const headers: Record<string, string> = {};
        for (const { name, value } of response.headers) headers[name.toLowerCase()] = value;
        return { status: response.status, headers, body: response.body };
      },
    },
    outbox: {
      list: () => mapped(() => native.listOutbox()),
      readText: (file) => mapped(() => native.readOutboxText(file)),
      writeText: (file, text) => mapped(() => native.writeOutboxText(file, text)),
      exists: (file) => mapped(() => native.outboxFileExists(file)),
      remove: (file) => mapped(() => native.removeOutboxFile(file)),
    },
    storage: {
      read: (name) => mapped(() => native.readStorage(name)),
      write: (name, text) => mapped(() => native.writeStorage(name, text)),
      remove: (name) => mapped(() => native.removeStorage(name)),
    },
    device: {
      async model() {
        const model = (await mapped(() => native.deviceModel())).trim();
        return model === '' ? null : model;
      },
      async info(): Promise<DeviceInfo> {
        const info = await mapped(() => native.deviceInfo());
        return { ...info, locale: info.locale === '' ? null : info.locale };
      },
    },
    background: {
      async begin() {
        const task = await mapped(() => native.beginBackground());
        return task < 0 ? null : task;
      },
      end: (task) => mapped(() => native.endBackground(task)),
    },
    clock,
  };
}
