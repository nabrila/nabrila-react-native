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
import org.junit.Assert.assertThrows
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
  fun aViewThatMovedDuringTheCopyIsCoveredInBothPlaces() {
    assertArrayEquals(intArrayOf(0, 0, 130, 50), covering(intArrayOf(0, 0, 100, 40), intArrayOf(30, 10, 130, 50)))
    assertArrayEquals(intArrayOf(1, 2, 3, 4), covering(intArrayOf(1, 2, 3, 4), null))
    assertArrayEquals(intArrayOf(1, 2, 3, 4), covering(null, intArrayOf(1, 2, 3, 4)))
    assertNull(covering(null as IntArray?, null))
  }

  /** The view itself and the badge that hangs out of its corner. */
  @Test
  fun eachBoxOfAViewThatMovedIsCoveredOnItsOwn() {
    val before = listOf(intArrayOf(0, 100, 50, 150), intArrayOf(40, 90, 60, 110))
    val after = listOf(intArrayOf(0, 120, 50, 170), intArrayOf(40, 110, 60, 130))
    val covered = covering(before, after)
    assertEquals(2, covered.size)
    assertArrayEquals(intArrayOf(0, 100, 50, 170), covered[0])
    assertArrayEquals(intArrayOf(40, 90, 60, 130), covered[1])
  }

  @Test
  fun whenABoxCameOrWentInBetweenOneCoversThemAll() {
    val card = intArrayOf(0, 100, 50, 150)
    val badge = intArrayOf(40, 90, 60, 110)
    for ((before, after) in listOf(listOf(card, badge) to listOf(card), listOf(card) to listOf(badge, card))) {
      val covered = covering(before, after)
      assertEquals(1, covered.size)
      assertArrayEquals(intArrayOf(0, 90, 60, 150), covered[0])
    }
    assertEquals(0, covering(emptyList(), emptyList()).size)
    assertArrayEquals(card, covering(emptyList(), listOf(card)).single())
  }

  @Test
  fun aBoxHoldsAnotherOnlyWhenAllOfItIsInside() {
    assertTrue(PixelRect(0, 0, 10, 10).holds(PixelRect(0, 0, 10, 10)))
    assertFalse(PixelRect(0, 0, 10, 10).holds(PixelRect(0, 0, 10, 11)))
    val outer = intArrayOf(10, 10, 100, 100)
    assertTrue(holds(outer, outer))
    assertTrue(holds(outer, intArrayOf(20, 20, 30, 30)))
    assertFalse(holds(outer, intArrayOf(9, 20, 30, 30)))
    assertFalse(holds(outer, intArrayOf(20, 20, 30, 101)))
  }

  @Test
  fun aMaskCoveredWholeSaysNothingOfTheKeyThatIsLit() {
    val keys = (0..2).map { intArrayOf(it * 100, 0, it * 100 + 90, 80) }
    fun grown(box: IntArray, by: Int) = intArrayOf(box[0] - by, box[1] - by, box[2] + by, box[3] + by)
    fun covers(lit: Int, by: Int) =
      wholeBoxes(keys.mapIndexed { i, key -> MaskReach(key, listOf(if (i == lit) grown(key, by) else key)) }, step = 24)
    for (lit in -1..2) for ((i, box) in covers(lit, by = 24).withIndex()) assertArrayEquals(grown(keys[i], 24), box)
    // One that grows more takes all of them along, by the next step.
    for (lit in 0..2) for ((i, box) in covers(lit, by = 25).withIndex()) assertArrayEquals(grown(keys[i], 48), box)
  }

  @Test
  fun aMaskThatShowsNothingAtRestIsCoveredWhereItsContentIs() {
    val (loose, gone) = wholeBoxes(
      listOf(MaskReach(null, listOf(intArrayOf(10, 10, 20, 20), intArrayOf(40, 0, 50, 30))), MaskReach(null, emptyList())),
      step = 24,
    )
    assertArrayEquals(intArrayOf(10 - 24, 0 - 24, 50 + 24, 30 + 24), loose)
    assertNull(gone)
  }

  @Test
  fun theToneOfABoxComesFromTheLineAroundIt() {
    val picture = 100 to 200
    assertEquals(
      listOf(PixelRect(10, 18, 30, 19), PixelRect(10, 41, 30, 42), PixelRect(8, 20, 9, 40), PixelRect(31, 20, 32, 40)),
      linesAround(PixelRect(10, 20, 30, 40), picture),
    )
    assertEquals(
      "in a corner, only what is there",
      listOf(PixelRect(0, 41, 30, 42), PixelRect(31, 0, 32, 40)), linesAround(PixelRect(0, 0, 30, 40), picture),
    )
    assertEquals(emptyList<PixelRect>(), linesAround(PixelRect(0, 0, 100, 200), picture))
  }

  @Test
  fun whatHidesSomethingDoesNotCountAsBrightness() {
    val white = 0xffffffff.toInt()
    val black = 0xff000000.toInt()
    val brightness = Brightness()
    assertNull(brightness.mean)
    brightness.add(intArrayOf(0, 0, 0), 3)
    assertNull("all of it is hidden", brightness.mean)
    brightness.add(intArrayOf(white, 0, black, white), 3)
    assertEquals(127.5, brightness.mean!!, 0.01)
  }

  @Test
  fun untilAndroid13TheCopyIsAskedForOffTheMainThread() {
    assertTrue(copyBlocks(26))
    assertTrue(copyBlocks(33))
    assertFalse(copyBlocks(34))
  }

  @Test
  fun aHeldCaptureTriesAgainUntilTheLimit() {
    val hold = TransitionHold(stepMs = 100, limitMs = 250)
    assertEquals(100L, hold.retryIn(1000))
    assertFalse(hold.expired(1249))
    assertEquals(100L, hold.retryIn(1249))
    assertNull(hold.retryIn(1250))
    assertTrue(hold.expired(1250))
    hold.clear()
    assertFalse(hold.expired(5000))
    assertEquals(100L, hold.retryIn(5000))
    // Held back first by a screen on the move, and then by the capture itself: it is one wait.
    hold.clear()
    hold.begin(6000)
    hold.begin(6200)
    assertEquals(100L, hold.retryIn(6249))
    assertNull(hold.retryIn(6250))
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
    val (secondRef, second) = attachments.create("shot", "png").also { it.second.writeBytes(byteArrayOf(1)) }
    attachments.send(byteArrayOf(2), insteadOf = secondRef)
    attachments.deleteAll()
    assertFalse(second.exists())
    assertThrows(NativeFailure::class.java) { attachments.readShot(secondRef) }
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
  fun aPictureIsNeverAboveOneAndAHalfDensity() {
    // 1080 x 2340 at 3x: 780 points tall.
    assertEquals(1170, pictureSide(2340, 3.0, 1440, 1.0))
    assertEquals(780, pictureSide(2340, 3.0, 1440, 2.0 / 3))
    // A screen with less density than that is copied as it is.
    assertEquals(1280, pictureSide(1280, 1.0, 1440, 1.0))
    assertEquals(1280, pictureSide(1280, 0.75, 1440, 1.0))
    // A tablet stops at the longest side asked for.
    assertEquals(1440, pictureSide(2560, 2.0, 1440, 1.0))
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
  fun deadlineCutsAQuietLinkOrAnEndlessOneButNotASlowMovingOne() {
    val deadline = UploadDeadline(idleMs = 30_000, totalMs = 60_000, ceilingMs = 900_000)
    assertFalse(deadline.shouldCut(lifeMs = 300_000, quietMs = 100)) // slow but moving
    assertTrue(deadline.shouldCut(lifeMs = 31_000, quietMs = 30_000)) // silent
    assertTrue(deadline.shouldCut(lifeMs = 900_000, quietMs = 0)) // the ceiling
    assertFalse(deadline.shouldCut(lifeMs = 59_000, quietMs = 29_999))
  }
}
