package com.nabrila.core

import java.io.ByteArrayInputStream
import java.nio.ByteBuffer
import java.util.zip.GZIPInputStream
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class PayloadBuilderTest {
  private val png = byteArrayOf(0x89.toByte(), 0x50, 0x4e, 0x47, 1, 2, 3)
  private val replay = byteArrayOf(0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 9)

  private fun gunzip(bytes: ByteArray) = GZIPInputStream(ByteArrayInputStream(bytes)).use { it.readBytes() }

  /** Opens an envelope with plain javax.crypto, the way a viewer does. */
  private fun open(envelope: ByteArray, key: ByteArray): ByteArray {
    val iv = envelope.copyOfRange(6, 18)
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, iv))
    cipher.updateAAD(envelope, 0, 6)
    return cipher.doFinal(envelope, 18, envelope.size - 18)
  }

  @Test
  fun payloadIsLengthPrefixJsonPngThenReplay() {
    val payload = PayloadBuilder.build(byteArrayOf(7, 8, 9), png, replay)
    assertEquals(3, ByteBuffer.wrap(payload).int)
    assertArrayEquals(byteArrayOf(0, 0, 0, 3, 7, 8, 9), payload.copyOfRange(0, 7))
    assertArrayEquals(png, payload.copyOfRange(7, 7 + png.size))
    assertArrayEquals(replay, payload.copyOfRange(7 + png.size, payload.size))
  }

  @Test
  fun payloadWithoutAttachmentsIsJustThePrefixAndTheJson() {
    assertArrayEquals(byteArrayOf(0, 0, 0, 2, 1, 2), PayloadBuilder.build(byteArrayOf(1, 2), null, null))
    assertEquals(4 + 1 + replay.size, PayloadBuilder.build(byteArrayOf(1), null, replay).size)
  }

  @Test
  fun gzipIsAStandardStreamThatRoundTrips() {
    val text = """{"schemaVersion":1,"note":"ñandú ${"x".repeat(500)}"}""".toByteArray()
    val zipped = Gzip.compress(text)
    assertEquals(0x1f.toByte(), zipped[0])
    assertEquals(0x8b.toByte(), zipped[1])
    assertEquals(8.toByte(), zipped[2]) // deflate
    assertTrue(zipped.size < text.size)
    assertArrayEquals(text, gunzip(zipped))
    assertArrayEquals(ByteArray(0), gunzip(Gzip.compress(ByteArray(0))))
  }

  @Test
  fun sealedReportOpensWithPlainCryptoAndHasTheSpecLayout() {
    val manifest = """{"schemaVersion":1,"note":"hola","screenshotBytes":${png.size}}"""
    val sealed = ReportSealer.seal(manifest, png, replay)
    assertEquals(32, sealed.key.size)
    assertArrayEquals(byteArrayOf(0x4e, 0x42, 0x52, 0x31, 1, 1), sealed.envelope.copyOfRange(0, 6))

    val plain = open(sealed.envelope, sealed.key)
    val jsonLength = ByteBuffer.wrap(plain).int
    val json = plain.copyOfRange(4, 4 + jsonLength)
    assertEquals(manifest, String(gunzip(json), Charsets.UTF_8))
    assertArrayEquals(png, plain.copyOfRange(4 + jsonLength, 4 + jsonLength + png.size))
    assertArrayEquals(replay, plain.copyOfRange(4 + jsonLength + png.size, plain.size))
  }

  @Test
  fun everyReportGetsAFreshKeyAndIv() {
    val a = ReportSealer.seal("{}", null, null)
    val b = ReportSealer.seal("{}", null, null)
    assertTrue(!a.key.contentEquals(b.key))
    assertTrue(!a.envelope.copyOfRange(6, 18).contentEquals(b.envelope.copyOfRange(6, 18)))
  }

  @Test
  fun aFixedRandomGivesTheSameEnvelope() {
    val random: (Int) -> ByteArray = { n -> ByteArray(n) { (it + 1).toByte() } }
    val a = ReportSealer.seal("{}", png, null, random)
    val b = ReportSealer.seal("{}", png, null, random)
    assertArrayEquals(a.envelope, b.envelope)
    assertArrayEquals(ByteArray(32) { (it + 1).toByte() }, a.key)
  }

  @Test
  fun anEnvelopeOverTheCapIsRejected() {
    // Random bytes do not compress, so the payload is as big as the attachment.
    val big = ByteArray(EnvelopeSealer.MAX_ENVELOPE_BYTES).also { java.util.Random(1).nextBytes(it) }
    try {
      ReportSealer.seal("{}", big, null)
      fail("expected EnvelopeTooLargeException")
    } catch (e: EnvelopeTooLargeException) {
      assertTrue(e.bytes > EnvelopeSealer.MAX_ENVELOPE_BYTES)
    }
  }
}
