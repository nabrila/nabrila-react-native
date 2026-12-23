package com.nabrila.reactnative

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** What a stretched list holds shows away from its views, and nobody says that it is stretched. */
class ListStretchTest {
  private val box = intArrayOf(0, 100, 400, 700)
  private val pull = Pull(slop = 8f)
  private val atItsEnd = ends(up = true)
  private val atItsStart = ends(down = true)

  private fun ends(up: Boolean = false, down: Boolean = false, left: Boolean = false, right: Boolean = false, always: Boolean = false) =
    ListEnds(up, down, left, right, always)

  private fun stretched(ends: ListEnds, nowMs: Long, movedAtMs: Long? = null) = mayStretch(ends, movedAtMs, pull, nowMs) { box }

  /** A finger that lands in the box at 1000 and goes ([dx], [dy]). */
  private fun drag(dx: Float, dy: Float, x: Float = 200f, y: Float = 400f) {
    pull.began(0, x, y, 1000)
    pull.moved(0, x + dx, y + dy)
  }

  @Test
  fun oneThatIsPulledPastItsEndIsUntilItGoesBack() {
    drag(0f, -60f)
    assertTrue(stretched(atItsEnd, 1100))
    assertTrue("for as long as it is held", stretched(atItsEnd, 60_000))
    pull.ended(60_000)
    assertTrue(stretched(atItsEnd, 60_000 + STRETCH_MS - 1))
    assertFalse(stretched(atItsEnd, 60_000 + STRETCH_MS))
  }

  @Test
  fun theFingerHasToPullItAndToBeOnIt() {
    drag(0f, -5f)
    assertFalse("a tap", stretched(atItsEnd, 1100))
    pull.moved(0, 200f, 340f)
    assertFalse("there is more of it on both sides", stretched(ends(up = true, down = true), 1100))
    pull.ended(1100)
    pull.began(0, 200f, 800f, 5000)
    pull.moved(0, 200f, 700f)
    assertFalse("another list is under the finger", stretched(atItsEnd, 5100))
  }

  @Test
  fun oneThatIsDrawnUpsideDownIsPulledTheOtherWay() {
    // React Native turns a list over to begin at its end, as a chat does, and its views do not tell.
    drag(0f, -60f)
    assertTrue(stretched(atItsStart, 1100))
    pull.ended(1100)
    drag(0f, 60f)
    assertTrue(stretched(atItsEnd, 1100))
  }

  @Test
  fun aPageThatScrollsDoesNotStretchTheCardsInIt() {
    drag(4f, -300f)
    assertFalse(stretched(ends(right = true), 1100))
    pull.moved(0, 230f, 100f)
    assertTrue("until the finger pulls them too", stretched(ends(right = true), 1100))
  }

  @Test
  fun oneThatJustGotToItsEndMayHaveGotThereWithSpeed() {
    assertTrue(stretched(atItsEnd, 2100, movedAtMs = 2000))
    assertFalse(stretched(atItsEnd, 2000 + STRETCH_MS, movedAtMs = 2000))
    assertFalse("it is still on its way", stretched(ends(up = true, down = true), 2100, movedAtMs = 2000))
  }

  @Test
  fun aFingerThatCatchesItOnItsWayBackHoldsIt() {
    pull.began(0, 200f, 400f, 2300)
    assertTrue("it got there with speed", stretched(atItsEnd, 9000, movedAtMs = 2000))
    assertFalse("this one was long at rest", stretched(atItsEnd, 9000, movedAtMs = 1500))
    pull.ended(9000)
    assertFalse(stretched(atItsEnd, 9000 + STRETCH_MS, movedAtMs = 2000))
  }

  @Test
  fun aFingerThatComesRightAfterGoesOnWithThePull() {
    drag(0f, -60f)
    pull.ended(1200)
    pull.began(3, 200f, 400f, 1400)
    assertTrue(stretched(atItsEnd, 8000))
    pull.ended(8000)
    pull.began(3, 200f, 400f, 9000)
    assertFalse("one that comes later is another story", stretched(atItsEnd, 9100))
  }

  @Test
  fun whatFitsInItsBoxStretchesOnlyWhenItWasToldTo() {
    drag(0f, 60f)
    assertFalse(stretched(ends(), 1100))
    assertTrue(stretched(ends(always = true), 1100))
  }

  @Test
  fun aRippleWithNoEdgesReachesTheCornersOfItsKey() {
    assertArrayEquals(intArrayOf(0, -10, 120, 110), rippleBox(10, 20, 100, 60, radius = -1))
    assertArrayEquals("or as far as it was told", intArrayOf(35, 25, 85, 75), rippleBox(10, 20, 100, 60, radius = 24))
  }
}
