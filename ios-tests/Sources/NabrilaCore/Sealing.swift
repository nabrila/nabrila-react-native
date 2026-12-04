import Foundation

/// What a seal produced: the key (base64url, no padding) and the size of the file written.
struct SealOutcome {
  let key: String
  let envelopeBytes: Int
}

/// Reads the screenshot and the replay behind their refs, seals them with the manifest (the shared
/// `ReportSealer`) and writes `<name>.nbr` in the outbox. Nothing big goes through JavaScript.
func sealToOutbox(
  attachments: Attachments, outbox: OutboxFiles, name: String, manifestJson: String,
  pngRef: String, replayRef: String,
  random: ((Int) throws -> Data)? = nil
) throws -> SealOutcome {
  let png = pngRef.isEmpty ? nil : try attachments.read(pngRef)
  let replay = replayRef.isEmpty ? nil : try attachments.read(replayRef)
  let sealed =
    try random.map {
      try ReportSealer.seal(manifestJson: manifestJson, png: png, replay: replay, random: $0)
    } ?? ReportSealer.seal(manifestJson: manifestJson, png: png, replay: replay)
  try outbox.write("\(name).nbr", sealed.envelope)
  return SealOutcome(key: Base64Url.encode(sealed.key), envelopeBytes: sealed.envelope.count)
}
