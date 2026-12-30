/**
 * The remote switch for the replay: Nabrila can turn it off for phone models where the native
 * encoder is known to crash, without a new build of the app. The answer is kept on the phone and
 * asked again once a day, so a phone on a blocked list is protected from its next start on, even
 * offline. A port of `remote_config.dart`.
 */

import type { Clock, DevicePort, TextStore } from './ports.ts';
import { sendJson, type UploadConfig } from './uploader.ts';

const FILE = 'loop/config.json';
const DEFAULT_REFRESH_S = 86_400;

/**
 * The server-side switch for the whole SDK (T-51). `enabled: false` makes the SDK behave as if
 * the app had started it with `enabled: false` (without deleting the saved reports) and
 * `network: false` leaves the network hook off. Absent or malformed means on.
 */
export type SdkSwitch = { enabled: boolean; network: boolean };

export const SDK_ON: SdkSwitch = { enabled: true, network: true };

function parseSdk(value: unknown): SdkSwitch {
  const { enabled, network } = (typeof value === 'object' && value !== null ? value : {}) as {
    enabled?: unknown;
    network?: unknown;
  };
  return { enabled: enabled !== false, network: network !== false };
}

type Kept = {
  appKey: string;
  sdk: SdkSwitch;
  blockedDevices: string[];
  /** The link may be shown while the report is still being sent (D57). */
  linkAtSend: boolean;
  refreshAfterSeconds: number;
  fetchedAt?: string;
};

const DAY_MS = 86_400_000;

/**
 * Whether `model` (`"manufacturer model"`, lowercase) matches `pattern`, a lowercase glob where `*`
 * is anything. Linear-space two-pointer matcher (immune to regex backtracking on repeated `*`).
 */
export function matchesDevice(pattern: string, model: string): boolean {
  const p = pattern.toLowerCase();
  let pi = 0;
  let mi = 0;
  let star = -1;
  let match = 0;
  while (mi < model.length) {
    if (pi < p.length && p.charCodeAt(pi) === model.charCodeAt(mi)) {
      pi++;
      mi++;
    } else if (pi < p.length && p.charCodeAt(pi) === 42 /* '*' */) {
      star = pi++;
      match = mi;
    } else if (star !== -1) {
      pi = star + 1;
      mi = ++match;
    } else {
      return false;
    }
  }
  while (pi < p.length && p.charCodeAt(pi) === 42 /* '*' */) pi++;
  return pi === p.length;
}

export class RemoteConfig {
  constructor(
    private readonly options: {
      upload: UploadConfig;
      storage: TextStore;
      device: DevicePort;
      clock: Clock;
    }
  ) {}

  /**
   * The SDK switch kept from the last answer, for this app key: read from disk only, so it applies
   * at once and even offline. On when nothing is kept. Never throws.
   */
  async saved(): Promise<SdkSwitch> {
    const kept = await this.read();
    return kept !== null && kept.appKey === this.options.upload.appKey ? kept.sdk : SDK_ON;
  }

  /**
   * Whether a report's link may be shown while it is still being sent. Only an explicit yes, for
   * this app key and less than a day old, counts: with anything else the link comes with the
   * answer, as always. It reads the disk only. Never throws.
   */
  async linkAtSend(): Promise<boolean> {
    const kept = await this.read();
    if (kept === null || kept.appKey !== this.options.upload.appKey || !kept.linkAtSend)
      return false;
    const age = Math.abs(this.options.clock() - Date.parse(kept.fetchedAt ?? ''));
    return age < Math.min(kept.refreshAfterSeconds * 1000, DAY_MS);
  }

  /**
   * Calls `disableReplay` when this phone's model is blocked: first from the answer kept on disk,
   * then from a fresh one when it is a day old. Never throws.
   */
  async apply(disableReplay: () => void, enableReplay?: () => void): Promise<void> {
    const { upload, storage, clock } = this.options;
    try {
      const model = (await this.options.device.model())?.toLowerCase().trim() ?? '';
      const kept = await this.read();
      // The saved block applies at once, but the daily refresh still runs so a model that is no
      // longer blocked can get its replay back. Without a model nothing is blocked, yet the SDK's
      // own switches still refresh.
      const wasBlocked = model !== '' && this.blocked(kept, model);
      if (wasBlocked) disableReplay();
      const now = clock();
      const fetchedAt = Date.parse(kept?.fetchedAt ?? '');
      if (
        kept &&
        kept.appKey === upload.appKey &&
        !Number.isNaN(fetchedAt) &&
        Math.abs(now - fetchedAt) < kept.refreshAfterSeconds * 1000
      ) {
        return;
      }
      const fresh = await this.fetch();
      if (fresh === null) return;
      await storage.write(
        FILE,
        JSON.stringify({ ...fresh, fetchedAt: new Date(now).toISOString() })
      );
      const nowBlocked = model !== '' && this.blocked(fresh, model);
      if (nowBlocked) {
        if (!wasBlocked) disableReplay();
      } else if (wasBlocked) {
        enableReplay?.();
      }
    } catch (error) {
      this.options.upload.log?.(`could not read the remote config: ${String(error)}`);
    }
  }

  private blocked(config: Kept | null, model: string): boolean {
    if (config === null || config.appKey !== this.options.upload.appKey) return false;
    return config.blockedDevices.some((pattern) => matchesDevice(pattern, model));
  }

  private async fetch(): Promise<Kept | null> {
    const { upload } = this.options;
    const response = await sendJson(upload, `${upload.endpoint}/api/v1/config`);
    if (response.status !== 200) return null;
    const json: unknown = JSON.parse(response.body);
    if (typeof json !== 'object' || json === null || Array.isArray(json)) return null;
    const { replay, refreshAfterSeconds } = json as {
      replay?: unknown;
      refreshAfterSeconds?: unknown;
    };
    const blocked = (replay as { blockedDevices?: unknown } | null | undefined)?.blockedDevices;
    return {
      appKey: upload.appKey,
      sdk: parseSdk((json as { sdk?: unknown }).sdk),
      blockedDevices: Array.isArray(blocked)
        ? blocked.filter((p): p is string => typeof p === 'string')
        : [],
      linkAtSend: (json as { linkAtSend?: unknown }).linkAtSend === true,
      refreshAfterSeconds:
        typeof refreshAfterSeconds === 'number' && Number.isFinite(refreshAfterSeconds)
          ? Math.trunc(Math.min(Math.max(refreshAfterSeconds, 300), 7 * 86_400))
          : DEFAULT_REFRESH_S,
    };
  }

  private async read(): Promise<Kept | null> {
    try {
      const text = await this.options.storage.read(FILE);
      if (text === null) return null;
      const json = JSON.parse(text) as Partial<Kept> | null;
      if (typeof json !== 'object' || json === null || typeof json.appKey !== 'string') return null;
      return {
        appKey: json.appKey,
        sdk: parseSdk(json.sdk),
        blockedDevices: Array.isArray(json.blockedDevices)
          ? json.blockedDevices.filter((p) => typeof p === 'string')
          : [],
        linkAtSend: json.linkAtSend === true,
        refreshAfterSeconds:
          typeof json.refreshAfterSeconds === 'number' && Number.isFinite(json.refreshAfterSeconds)
            ? Math.trunc(Math.min(Math.max(json.refreshAfterSeconds, 0), 7 * 86_400))
            : 0,
        fetchedAt: typeof json.fetchedAt === 'string' ? json.fetchedAt : undefined,
      };
    } catch {
      return null;
    }
  }
}
