package com.nabrila.reactnative

import com.nabrila.core.OutboxFiles
import com.nabrila.core.ReportSealer
import java.security.MessageDigest

/** What a seal produced: the key (base64url, no padding), the size of the file written and its `id`. */
internal class SealOutcome(val key: String, val envelopeBytes: Int, val reportId: String)

/**
 * The `id` the server gives a report: the first 16 bytes of the SHA-256 of its envelope, in
 * base64url (architecture.md, section 3.3). The same as `reportIdOf` in `early_link.dart`.
 */
internal fun reportIdOf(envelope: ByteArray): String =
  Base64Url.encode(MessageDigest.getInstance("SHA-256").digest(envelope).copyOf(16))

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
): SealOutcome {
  val png = pngRef.takeIf { it.isNotEmpty() }?.let(attachments::readShot)
  val replay = replayRef.takeIf { it.isNotEmpty() }?.let(attachments::read)
  val sealed = ReportSealer.seal(manifestJson, png, replay)
  outbox.write("$name.nbr", sealed.envelope)
  return SealOutcome(Base64Url.encode(sealed.key), sealed.envelope.size, reportIdOf(sealed.envelope))
}
