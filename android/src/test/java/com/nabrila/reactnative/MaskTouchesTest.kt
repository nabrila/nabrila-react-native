package com.nabrila.reactnative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The same answers as `MaskTouches` in the Flutter SDK (`replay_lit_mask_test.dart`). */
class MaskTouchesTest {
  private val touches = MaskTouches()
  private val list = intArrayOf(0, 0, 400, 800)

  /** Finger [id] at ([x], [y]), on a mask or not. */
  private fun at(id: Int, x: Float, y: Float, nowMs: Long, masked: Boolean) = touches.at(id, x, y, 8f, nowMs) { masked }

  /** A finger that lands at 1000. */
  private fun press(masked: Boolean = true, id: Int = 0, nowMs: Long = 1000) {
    touches.began(id, 100f, 100f)
    at(id, 100f, 100f, nowMs, masked)
  }

  @Test
  fun aKeyIsLitWhileAFingerIsOnItAndAWhileAfter() {
    assertFalse(touches.isLit(1000))
    press()
    assertTrue(touches.presses && touches.isLit(1000))
    assertEquals("nobody knows when it leaves", LONGEST_GLOW_MS, touches.waitMs(1000))
    touches.ended(0, 1200)
    assertFalse(touches.presses)
    assertEquals(1200L, touches.leftAtMs)
    assertEquals(GLOW_MS, touches.waitMs(1200))
    assertTrue(touches.isLit(1200 + GLOW_MS - 1))
    assertFalse(touches.isLit(1200 + GLOW_MS))
    assertEquals(0L, touches.waitMs(1200 + GLOW_MS))
  }

  @Test
  fun whatIsOutOfTheMasksLightsNothingInThem() {
    press(masked = false)
    assertFalse(touches.isLit(1000))
    touches.ended(0, 1200)
    assertNull(touches.leftAtMs)
  }

  @Test
  fun aFingerThatGetsToOneMovingCountsFromThere() {
    press(masked = false)
    at(0, 100f, 200f, 1500, masked = true)
    assertEquals(LONGEST_GLOW_MS, touches.waitMs(1500))
    // And goes on counting when it leaves it: the key may keep its glow.
    at(0, 100f, 300f, 1600, masked = false)
    assertTrue(touches.presses)
  }

  @Test
  fun theMasksAreLookedForOnlyWhileItMatters() {
    var asked = 0
    touches.began(0, 100f, 100f)
    repeat(5) { touches.at(0, 100f, 100f, 8f, 1000) { ++asked == 2 } }
    assertEquals(2, asked)
    touches.at(9, 100f, 100f, 8f, 1000) { ++asked > 0 }
    assertEquals("a finger that nobody heard of", 2, asked)
  }

  @Test
  fun aListThatFollowsTheFingerLetsGoOfTheKey() {
    press()
    touches.scrolled(list)
    assertTrue("another finger, or its own speed, moved it", touches.presses)
    at(0, 100f, 150f, 1100, masked = true)
    touches.scrolled(intArrayOf(0, 500, 400, 800))
    assertTrue("another list", touches.presses)
    touches.scrolled(list)
    assertFalse(touches.presses)
    at(0, 100f, 160f, 1200, masked = true)
    touches.ended(0, 1300)
    assertFalse("a key let go of types nothing", touches.isLit(1300))
    assertNull(touches.leftAtMs)
  }

  @Test
  fun aFingerThatRestsOnOneDoesNotStopThePicturesForGood() {
    press()
    assertEquals(1L, touches.waitMs(1000 + LONGEST_GLOW_MS - 1))
    assertEquals(0L, touches.waitMs(1000 + LONGEST_GLOW_MS))
    assertTrue("it is still lit, and covered whole", touches.isLit(1000 + LONGEST_GLOW_MS))
  }

  @Test
  fun keyAfterKeyIsOneWaitAndOneThatComesLaterIsAnother() {
    var now = 1000L
    // A key every 400 ms: never dark in between.
    while (now < 1000 + LONGEST_GLOW_MS) {
      press(nowMs = now)
      touches.ended(0, now + 100)
      now += 400
    }
    assertEquals(0L, touches.waitMs(now))
    val later = now + GLOW_MS
    assertFalse(touches.isLit(later))
    press(nowMs = later)
    assertEquals(LONGEST_GLOW_MS, touches.waitMs(later))
  }

  @Test
  fun noFingerIsLeftOnAWindowThatWent() {
    press()
    press(id = 3)
    touches.rest(1500)
    assertFalse(touches.presses)
    assertEquals(1500L, touches.leftAtMs)
  }
}
