import CryptoKit
import Foundation

/// What a seal produced: the key (base64url, no padding), the size of the file written and its `id`.
struct SealOutcome {
  let key: String
  let envelopeBytes: Int
  let reportId: String
}

/// The `id` the server gives a report: the first 16 bytes of the SHA-256 of its envelope, in
/// base64url (architecture.md, section 3.3). The same as `reportIdOf` in `early_link.dart`.
func reportIdOf(_ envelope: Data) -> String {
  Base64Url.encode(Data(SHA256.hash(data: envelope).prefix(16)))
}

/// Reads the screenshot and the replay behind their refs, seals them with the manifest (the shared
/// `ReportSealer`) and writes `<name>.nbr` in the outbox. Nothing big goes through JavaScript.
func sealToOutbox(
  attachments: Attachments, outbox: OutboxFiles, name: String, manifestJson: String,
  pngRef: String, replayRef: String,
  random: ((Int) throws -> Data)? = nil
) throws -> SealOutcome {
  let png = pngRef.isEmpty ? nil : try attachments.readShot(pngRef)
  let replay = replayRef.isEmpty ? nil : try attachments.read(replayRef)
  let sealed =
    try random.map {
      try ReportSealer.seal(manifestJson: manifestJson, png: png, replay: replay, random: $0)
    } ?? ReportSealer.seal(manifestJson: manifestJson, png: png, replay: replay)
  try outbox.write("\(name).nbr", sealed.envelope)
  return SealOutcome(
    key: Base64Url.encode(sealed.key), envelopeBytes: sealed.envelope.count,
    reportId: reportIdOf(sealed.envelope))
}
