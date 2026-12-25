import { toBase64url } from '../engine/base64url.ts';
import {
  ENVELOPE_SPEC,
  FLAG_GZIP_JSON,
  sealPayload,
  buildPayload,
  type Sealer,
} from './envelope.ts';
import { envelopeFile } from './pending-report.ts';
import { utf8 } from './utf8.ts';
import type { Gzip, OutboxBytes, RandomBytes, SealPort } from './ports.ts';

/**
 * A {@link SealPort} that does the work in JavaScript, for platforms where the bytes may pass
 * through it (Capacitor, web) and for tests. `read` turns an attachment reference into its bytes.
 */
export function createBytesSealPort(args: {
  files: OutboxBytes;
  read: (ref: string) => Promise<Uint8Array>;
  gzip: Gzip;
  sealer: Sealer;
  random: RandomBytes;
}): SealPort {
  return {
    async sealToOutbox(request) {
      // Only the JSON is gzipped. The PNG and video are already compressed.
      const json = await args.gzip(utf8(request.manifestJson));
      const png = request.png ? await args.read(request.png.ref) : null;
      const blobs = request.replay ? [await args.read(request.replay.ref)] : [];
      const key = args.random(ENVELOPE_SPEC.keyBytes);
      const iv = args.random(ENVELOPE_SPEC.ivBytes);
      const envelope = await sealPayload({
        plain: buildPayload(json, png, blobs),
        key,
        iv,
        flags: FLAG_GZIP_JSON,
        sealer: args.sealer,
      });
      await args.files.writeBytes(envelopeFile(request.name), envelope);
      return { key: toBase64url(key), envelopeBytes: envelope.length };
    },
  };
}
