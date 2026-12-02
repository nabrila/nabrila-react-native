import type { Spec } from '../NativeNabrila';
import type { FlowCapabilities } from '../runtime.ts';

/**
 * Methods the native module may offer for the report screens. They are not part of the core's
 * contract, so an older native build can lack them and the flow adapts: no `attachmentUri` means
 * no drawing (the picture cannot be shown), no `copySensitive` means no Copy button.
 */
type FlowNative = {
  attachmentUri?: (ref: string) => Promise<string>;
  copySensitive?: (text: string) => Promise<boolean>;
};

export function flowCapabilities(native: Spec): FlowCapabilities {
  const extra = native as unknown as FlowNative;
  return {
    attachmentUri:
      typeof extra.attachmentUri === 'function' ? (ref) => extra.attachmentUri!(ref) : undefined,
    copySecret:
      typeof extra.copySensitive === 'function' ? (text) => extra.copySensitive!(text) : undefined,
  };
}
