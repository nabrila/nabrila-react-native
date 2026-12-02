import { parseUrl } from '../core/url.ts';

/** What the bundler's server answers to besides the bundle: nothing the app did. */
const BUNDLER_PATHS =
  /^\/(symbolicate|logs|message|status|inspector|open-url|open-stack-frame|hot|debugger-frontend|json)(\/|$)|\.(bundle|map|delta|assets)$/;

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '10.0.2.2', '10.0.3.2']);

export type IgnoreOptions = {
  /** The SDK's own server (`https://nabrila.com`): its calls are never part of a report. */
  endpoint: string;
  /** In development, the address the bundle came from (`http://10.0.2.2:8081/index.bundle?...`); else `null`. */
  scriptUrl: string | null;
};

/**
 * True for a request the report must not list: the SDK's own, and, with a development bundler
 * (`scriptUrl`), the calls the bundler's tooling makes (`/symbolicate`, `/logs`, `index.bundle`…).
 */
export function isIgnoredUrl(url: string, options: IgnoreOptions): boolean {
  const target = parseUrl(url);
  if (!target) return false;
  const own = parseUrl(options.endpoint);
  if (own && own.host === target.host && own.port === target.port) return true;
  const dev = options.scriptUrl ? parseUrl(options.scriptUrl) : null;
  if (!dev) return false;
  // The emulator reaches the same Metro as `10.0.2.2`, `localhost` or the machine's address.
  const sameServer =
    target.port === dev.port &&
    (target.host === dev.host || (LOOPBACK.has(target.host) && LOOPBACK.has(dev.host)));
  return sameServer && BUNDLER_PATHS.test(target.path);
}

/** The address the running bundle was loaded from, or `null` (a release build, or no native module). */
export function devScriptUrl(
  modules:
    | { SourceCode?: { scriptURL?: unknown; getConstants?: () => { scriptURL?: unknown } } }
    | undefined,
  dev: boolean
): string | null {
  if (!dev) return null;
  try {
    const source = modules?.SourceCode;
    const url = source?.getConstants?.().scriptURL ?? source?.scriptURL;
    return typeof url === 'string' && /^https?:\/\//.test(url) ? url : null;
  } catch {
    return null;
  }
}
