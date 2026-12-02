package com.nabrila.reactnative

import com.nabrila.core.EnvelopeTooLargeException
import java.io.File
import java.io.IOException
import java.net.SocketTimeoutException
import java.nio.file.Files
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test

class HelpersTest {
  private lateinit var root: File

  @Before
  fun setUp() {
    root = Files.createTempDirectory("nabrila-rn").toFile()
  }

  @After
  fun tearDown() {
    root.deleteRecursively()
  }

  @Test
  fun base64UrlHasNoPaddingAndTheUrlAlphabet() {
    assertEquals("", Base64Url.encode(ByteArray(0)))
    assertEquals("-_8", Base64Url.encode(byteArrayOf(0xfb.toByte(), 0xff.toByte())))
    assertEquals("AQID", Base64Url.encode(byteArrayOf(1, 2, 3)))
    assertEquals("AQ", Base64Url.encode(byteArrayOf(1)))
    val all = ByteArray(256) { it.toByte() }
    assertEquals(java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(all), Base64Url.encode(all))
  }

  @Test
  fun base64DecodesStandardAndUrlSafeWithOrWithoutPadding() {
    val bytes = ByteArray(77) { (it * 7).toByte() }
    for (text in listOf(
      java.util.Base64.getEncoder().encodeToString(bytes),
      java.util.Base64.getUrlEncoder().encodeToString(bytes),
      java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(bytes),
    )) assertArrayEquals(bytes, Base64Url.decode(text))
    try {
      Base64Url.decode("a$%")
      fail("expected IllegalArgumentException")
    } catch (e: IllegalArgumentException) {
      assertTrue(e.message.orEmpty().isNotEmpty())
    }
  }

  @Test
  fun failuresCarryAStableCode() {
    assertEquals("too_large", EnvelopeTooLargeException(9).toFailure("io").code)
    assertEquals("timeout", SocketTimeoutException("x").toFailure("network").code)
    assertEquals("io", IOException("disk").toFailure("capture_failed").code)
    assertEquals("network", IOException("down").toFailure("network").code)
    assertEquals("io", IllegalArgumentException("bad name").toFailure("network").code)
    assertEquals("capture_failed", OutOfMemoryError().toFailure("capture_failed").code)
    assertEquals("capture_failed", IllegalStateException("x").toFailure("capture_failed").code)
    val own = NativeFailure("unsupported", "no")
    assertTrue(own === own.toFailure("io"))
  }

  @Test
  fun attachmentRefsAreOnlyPlainNamesInsideTheirFolder() {
    val attachments = Attachments(File(root, "att"))
    val (ref, file) = attachments.create("shot", "png")
    file.writeBytes(byteArrayOf(1, 2, 3))
    assertTrue(ref.startsWith("shot-") && ref.endsWith(".png"))
    assertArrayEquals(byteArrayOf(1, 2, 3), attachments.read(ref))
    attachments.release(ref)
    attachments.release(ref) // already gone: fine
    try {
      attachments.read(ref)
      fail("expected NativeFailure")
    } catch (e: NativeFailure) {
      assertEquals("io", e.code)
    }
    for (bad in listOf("", "../x", "a/b", "..", ".", "a\\b")) {
      try {
        attachments.fileOf(bad)
        fail("expected IllegalArgumentException for '$bad'")
      } catch (e: IllegalArgumentException) {
        assertTrue(e.message.orEmpty().isNotEmpty())
      }
    }
    val second = attachments.create("shot", "png").second.also { it.writeBytes(byteArrayOf(1)) }
    attachments.deleteAll()
    assertFalse(second.exists())
  }

  @Test
  fun captureSizeKeepsTheAspectAndNeverEnlarges() {
    assertEquals(1080 to 2400, scaledSize(1080, 2400, 4000))
    assertEquals(540 to 1200, scaledSize(1080, 2400, 1200))
    assertEquals(1200 to 540, scaledSize(2400, 1080, 1200))
    assertEquals(1080 to 2400, scaledSize(1080, 2400, 0))
    assertEquals(1 to 1200, scaledSize(1, 2400, 1200).let { (w, h) -> w to h })
  }

  @Test
  fun aMaskBoxIsScaledAndCutToThePicture() {
    assertEquals(PixelRect(10, 20, 60, 70), maskRect(20, 40, 120, 140, 0.5f, 0.5f, 540 to 1200))
    assertEquals(PixelRect(0, 0, 50, 50), maskRect(-100, -100, 100, 100, 0.5f, 0.5f, 540 to 1200))
    assertEquals(PixelRect(500, 1100, 540, 1200), maskRect(1000, 2200, 2000, 3000, 0.5f, 0.5f, 540 to 1200))
    assertNull(maskRect(2000, 0, 2100, 50, 0.5f, 0.5f, 540 to 1200))
    assertNull(maskRect(5, 5, 5, 50, 1f, 1f, 540 to 1200))
  }

  @Test
  fun lightAreasGetTheLightPlaceholder() {
    assertEquals(MaskTokens.LIGHT_PLACEHOLDER, placeholderFor(240.0))
    assertEquals(MaskTokens.DARK_PLACEHOLDER, placeholderFor(20.0))
    assertEquals(MaskTokens.LIGHT_PLACEHOLDER, placeholderFor(128.0))
  }

  @Test
  fun osVersionReadsLikeTheViewerShowsIt() {
    assertEquals("Android 14 (API 34)", osVersionOf("14", 34))
    assertEquals("Android ? (API 24)", osVersionOf(null, 24))
  }

  @Test
  fun deadlineCutsAQuietLinkOrAnEndlessOneButNotASlowMovingOne() {
    val deadline = UploadDeadline(idleMs = 30_000, totalMs = 60_000, ceilingMs = 900_000)
    assertFalse(deadline.shouldCut(lifeMs = 300_000, quietMs = 100)) // slow but moving
    assertTrue(deadline.shouldCut(lifeMs = 31_000, quietMs = 30_000)) // silent
    assertTrue(deadline.shouldCut(lifeMs = 900_000, quietMs = 0)) // the ceiling
    assertFalse(deadline.shouldCut(lifeMs = 59_000, quietMs = 29_999))
  }
}
