package com.nabrila.reactnative

import com.nabrila.core.OutboxFiles
import com.nabrila.core.ReportSealer

/** What a seal produced: the key (base64url, no padding) and the size of the file written. */
internal class SealOutcome(val key: String, val envelopeBytes: Int)

/**
 * Reads the screenshot and the replay behind their refs, seals them with the manifest (the shared
 * [ReportSealer]) and writes `<name>.nbr` in the outbox. Nothing big goes through JavaScript.
 */
internal fun sealToOutbox(
  attachments: Attachments,
  outbox: OutboxFiles,
  name: String,
  manifestJson: String,
  pngRef: String,
  replayRef: String,
  random: ((Int) -> ByteArray)? = null,
): SealOutcome {
  val png = pngRef.takeIf { it.isNotEmpty() }?.let(attachments::read)
  val replay = replayRef.takeIf { it.isNotEmpty() }?.let(attachments::read)
  val sealed = if (random == null) {
    ReportSealer.seal(manifestJson, png, replay)
  } else {
    ReportSealer.seal(manifestJson, png, replay, random)
  }
  outbox.write("$name.nbr", sealed.envelope)
  return SealOutcome(Base64Url.encode(sealed.key), sealed.envelope.size)
}
