/** The framework-agnostic core of the Nabrila JavaScript SDKs. Only what a platform layer needs. */

export { clip } from './clip.ts';
export { DEFAULT_ENDPOINT, buildShareLink } from './link.ts';
export {
  REDACTED,
  isSensitiveName,
  isTextContentType,
  redactHead,
  redactText,
  sanitizeBody,
  sanitizeHeaders,
  sanitizeUrl,
} from './redaction.ts';
export {
  EventBuffer,
  MAX_EVENTS,
  MAX_LOG_MESSAGE,
  MAX_STACK_TRACE,
  RecordedEvent,
  swipeWay,
  routeName,
  type LogLevel,
} from './events.ts';
export {
  SAVED_EVENTS_MAX_AGE_MS,
  clearSavedEvents,
  restoreEvents,
  saveEvents,
} from './saved-events.ts';
export {
  buildManifest,
  commitOf,
  putContext,
  type AppInfo,
  type DeviceInfo,
  type ManifestInput,
} from './manifest.ts';
export {
  ENVELOPE_SPEC,
  EnvelopeTooLargeError,
  MAX_ENVELOPE_BYTES,
  buildHeader,
  buildPayload,
  createWebCryptoSealer,
  replayBudget,
  sealPayload,
  sealReportBytes,
  sealRequestFor,
  type Sealer,
  type SubtleLike,
} from './envelope.ts';
export { createBytesSealPort } from './seal-port.ts';
export { ReportOutbox } from './outbox.ts';
export { PendingReport } from './pending-report.ts';
export { ReportDelivery, type DeliveryOptions, type DeliveryOutcome } from './delivery.ts';
export {
  UploadException,
  storeKey,
  uploadReport,
  type KeyUpload,
  type SealedReport,
  type UploadConfig,
  type UploadFailure,
  type UploadResult,
} from './uploader.ts';
export { SentList, type SentReport } from './sent-list.ts';
export { RemoteConfig, SDK_ON, matchesDevice, type SdkSwitch } from './remote-config.ts';
export type * from './ports.ts';
