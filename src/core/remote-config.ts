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
  refreshAfterSeconds: number;
  fetchedAt?: string;
};

/** Whether `model` (`"manufacturer model"`, lowercase) matches `pattern`, a lowercase glob where `*` is anything. */
export function matchesDevice(pattern: string, model: string): boolean {
  const parts = pattern
    .toLowerCase()
    .split('*')
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`^${parts.join('.*')}$`).test(model);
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
    try {
      const kept = await this.read();
      return kept !== null && kept.appKey === this.options.upload.appKey ? kept.sdk : SDK_ON;
    } catch {
      return SDK_ON;
    }
  }

  /**
   * Calls `disableReplay` when this phone's model is blocked: first from the answer kept on disk,
   * then from a fresh one when it is a day old. Never throws.
   */
  async apply(disableReplay: () => void, enableReplay?: () => void): Promise<void> {
    const { upload, storage, clock } = this.options;
    try {
      const model = (await this.options.device.model())?.toLowerCase().trim();
      if (!model) return;
      const kept = await this.read();
      // The saved block applies at once, but the daily refresh still runs so a model that is no
      // longer blocked can get its replay back.
      const wasBlocked = this.blocked(kept, model);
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
      if (this.blocked(fresh, model)) {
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
    const response = await sendJson(upload, 'GET', `${upload.endpoint}/api/v1/config`);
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
      refreshAfterSeconds:
        typeof refreshAfterSeconds === 'number'
          ? Math.trunc(Math.min(Math.max(refreshAfterSeconds, 300), 7 * 86_400))
          : DEFAULT_REFRESH_S,
    };
  }

  private async read(): Promise<Kept | null> {
    try {
      const text = await this.options.storage.read(FILE);
      if (text === null) return null;
      const json = JSON.parse(text) as Partial<Kept> | null;
      if (typeof json !== 'object' || json === null) return null;
      return {
        appKey: String(json.appKey),
        sdk: parseSdk(json.sdk),
        blockedDevices: Array.isArray(json.blockedDevices)
          ? json.blockedDevices.filter((p) => typeof p === 'string')
          : [],
        refreshAfterSeconds:
          typeof json.refreshAfterSeconds === 'number' ? json.refreshAfterSeconds : 0,
        fetchedAt: typeof json.fetchedAt === 'string' ? json.fetchedAt : undefined,
      };
    } catch {
      return null;
    }
  }
}
