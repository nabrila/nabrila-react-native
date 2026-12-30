package com.nabrila.reactnative

import com.nabrila.core.EnvelopeSealer
import com.nabrila.core.EnvelopeTooLargeException
import com.nabrila.core.OutboxFiles
import java.io.ByteArrayInputStream
import java.io.File
import java.nio.ByteBuffer
import java.nio.file.Files
import java.util.zip.GZIPInputStream
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test

class SealingTest {
  private lateinit var root: File
  private lateinit var attachments: Attachments
  private lateinit var outbox: OutboxFiles

  @Before
  fun setUp() {
    root = Files.createTempDirectory("nabrila-seal").toFile()
    attachments = Attachments(File(root, "att"))
    outbox = OutboxFiles(File(root, "outbox"))
  }

  @After
  fun tearDown() {
    root.deleteRecursively()
  }

  private fun attach(kind: String, ext: String, bytes: ByteArray) =
    attachments.create(kind, ext).also { it.second.writeBytes(bytes) }.first

  /** Opens an envelope with plain javax.crypto, the way a viewer does. */
  private fun open(envelope: ByteArray, keyText: String): ByteArray {
    val key = java.util.Base64.getUrlDecoder().decode(keyText)
    assertEquals(32, key.size)
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, envelope.copyOfRange(6, 18)))
    cipher.updateAAD(envelope, 0, 6)
    return cipher.doFinal(envelope, 18, envelope.size - 18)
  }

  /** The same vector as the server, the Flutter SDK and the TypeScript tests. */
  @Test
  fun theIdIsTheOneTheServerWorksOutFromTheSameBytes() {
    assertEquals("QK_y6dLYki5Hr9RkjmlnSQ", reportIdOf(ByteArray(256) { it.toByte() }))
  }

  @Test
  fun sealsTheScreenshotAndTheReplayFromTheirRefsIntoTheOutbox() {
    val png = byteArrayOf(0x89.toByte(), 0x50, 0x4e, 0x47, 5, 6)
    val mp4 = ByteArray(40) { (it + 3).toByte() }
    val manifest = """{"schemaVersion":1,"note":"ñ","screenshotBytes":6}"""
    val result = sealToOutbox(attachments, outbox, "r1", manifest, attach("shot", "png", png), attach("replay", "mp4", mp4))

    assertEquals(listOf("r1.nbr"), outbox.list())
    val envelope = outbox.read("r1.nbr")!!
    assertEquals(envelope.size, result.envelopeBytes)
    assertFalse(result.key.contains('=') || result.key.contains('+') || result.key.contains('/'))
    assertArrayEquals(byteArrayOf(0x4e, 0x42, 0x52, 0x31, 1, 1), envelope.copyOfRange(0, 6))

    val plain = open(envelope, result.key)
    val jsonLength = ByteBuffer.wrap(plain).int
    val json = GZIPInputStream(ByteArrayInputStream(plain.copyOfRange(4, 4 + jsonLength))).readBytes()
    assertEquals(manifest, String(json, Charsets.UTF_8))
    assertArrayEquals(png, plain.copyOfRange(4 + jsonLength, 4 + jsonLength + png.size))
    assertArrayEquals(mp4, plain.copyOfRange(4 + jsonLength + png.size, plain.size))
  }

  @Test
  fun aLighterJpegTravelsInsteadOfThePngUntilItIsReleased() {
    val ref = attach("shot", "png", byteArrayOf(1, 2, 3))
    attachments.send(byteArrayOf(9), insteadOf = ref)
    val result = sealToOutbox(attachments, outbox, "a", "{}", ref, "")
    val plain = open(outbox.read("a.nbr")!!, result.key)
    assertArrayEquals(byteArrayOf(9), plain.copyOfRange(4 + ByteBuffer.wrap(plain).int, plain.size))
    // What the person sees and draws on.
    assertArrayEquals(byteArrayOf(1, 2, 3), attachments.read(ref))
    attachments.release(ref)
    try {
      attachments.readShot(ref)
      fail("expected NativeFailure")
    } catch (e: NativeFailure) {
      assertEquals("io", e.code)
    }
  }

  @Test
  fun whatIsDrawnOnAPngStaysAPng() {
    val bare = attach("shot", "png", byteArrayOf(1))
    assertEquals(false, attachments.holdsPng())
    attachments.send(byteArrayOf(9), insteadOf = bare)
    assertEquals(false, attachments.holdsPng())
    attachments.release(bare)
    val text = attach("shot", "png", byteArrayOf(2))
    attachments.send(null, insteadOf = text)
    assertEquals(true, attachments.holdsPng())
    assertArrayEquals(byteArrayOf(2), attachments.readShot(text))
    attachments.release(text)
    assertEquals(false, attachments.holdsPng())
  }

  @Test
  fun aReportWithoutAttachmentsIsJustTheJson() {
    val result = sealToOutbox(attachments, outbox, "r2", "{}", "", "")
    val plain = open(outbox.read("r2.nbr")!!, result.key)
    assertEquals(4 + ByteBuffer.wrap(plain).int, plain.size)
  }

  @Test
  fun aKeyIsNeverReused() {
    val a = sealToOutbox(attachments, outbox, "a", "{}", "", "")
    val b = sealToOutbox(attachments, outbox, "b", "{}", "", "")
    assertTrue(a.key != b.key)
  }

  @Test
  fun anEnvelopeOverTheCapIsRejectedAndNothingIsWritten() {
    val big = ByteArray(EnvelopeSealer.MAX_ENVELOPE_BYTES).also { java.util.Random(7).nextBytes(it) }
    try {
      sealToOutbox(attachments, outbox, "big", "{}", attach("shot", "png", big), "")
      fail("expected EnvelopeTooLargeException")
    } catch (e: EnvelopeTooLargeException) {
      assertEquals("too_large", e.toFailure("io").code)
    }
    assertTrue(outbox.list().isEmpty())
  }

  @Test
  fun aMissingAttachmentIsAnIoFailure() {
    try {
      sealToOutbox(attachments, outbox, "x", "{}", "shot-gone.png", "")
      fail("expected NativeFailure")
    } catch (e: NativeFailure) {
      assertEquals("io", e.code)
    }
  }

  @Test
  fun aBadReportNameIsRejected() {
    try {
      sealToOutbox(attachments, outbox, "../evil", "{}", "", "")
      fail("expected IllegalArgumentException")
    } catch (e: IllegalArgumentException) {
      assertEquals("io", e.toFailure("network").code)
    }
  }
}
