package com.nabrila.core

import java.nio.ByteBuffer
import java.security.SecureRandom

/** The sealed `NBR1` file and the key that opens it (32 bytes; it never travels with the file). */
internal class SealedReport(val envelope: ByteArray, val key: ByteArray)

/**
 * Lays out the plaintext of an envelope: `[uint32_be json_length][json][png][replay]`, where the
 * PNG and the replay are optional (the same as `buildPayload` in `envelope.ts` and `envelope.dart`).
 */
internal object PayloadBuilder {
  fun build(jsonSegment: ByteArray, png: ByteArray?, replay: ByteArray?): ByteArray {
    val out = ByteBuffer.allocate(4 + jsonSegment.size + (png?.size ?: 0) + (replay?.size ?: 0))
    out.putInt(jsonSegment.size) // big endian, the ByteBuffer default
    out.put(jsonSegment)
    png?.let { out.put(it) }
    replay?.let { out.put(it) }
    return out.array()
  }
}

/** Gzips the manifest, builds the payload and seals it with a fresh key and IV. */
internal object ReportSealer {
  /** Bit 0 of the flags byte: the JSON segment is gzip-compressed. */
  const val FLAG_GZIP_JSON = 1

  private val secure = SecureRandom()
  private val systemRandom: (Int) -> ByteArray = { n -> ByteArray(n).also(secure::nextBytes) }

  /**
   * @param random gives [n] random bytes; a CSPRNG unless a test passes its own.
   * @throws EnvelopeTooLargeException when the file would pass [EnvelopeSealer.MAX_ENVELOPE_BYTES].
   */
  fun seal(
    manifestJson: String,
    png: ByteArray?,
    replay: ByteArray?,
    random: (Int) -> ByteArray = systemRandom,
  ): SealedReport {
    val json = Gzip.compress(manifestJson.toByteArray(Charsets.UTF_8))
    val key = random(32)
    val iv = random(12)
    val envelope = EnvelopeSealer.seal(PayloadBuilder.build(json, png, replay), key, iv, FLAG_GZIP_JSON)
    return SealedReport(envelope, key)
  }
}
