package com.nabrila.reactnative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** A list is measured on the screen, however it is drawn: `across` is where a pixel of its content goes. */
class ScrollShareTest {
  private fun share(vararg across: Float, dx: Int = 0, dy: Int = 0) = shareOf(across, dx, dy, 1000, 2000)

  @Test
  fun aListAsItIs() {
    assertEquals(ScrollShare(true, 0.0, 5.0), share(1f, 0f, 0f, 1f, dy = 40))
    assertEquals(ScrollShare(false, 10.0, 0.0), share(1f, 0f, 0f, 1f, dx = 40))
  }

  /** A chat drawn upside down: its content goes down as its offset grows. */
  @Test
  fun aListUpsideDown() {
    assertEquals(ScrollShare(true, 0.0, -5.0), share(1f, 0f, 0f, -1f, dy = 40))
  }

  @Test
  fun aListAtHalfItsSizeGoesHalfAsFar() {
    assertEquals(ScrollShare(true, 0.0, 2.5), share(0.5f, 0f, 0f, 0.5f, dy = 40))
  }

  /** On its side, a list that says it scrolls down is seen going across. */
  @Test
  fun aListOnItsSideGoesTheOtherWay() {
    assertEquals(ScrollShare(false, 0.0, -10.0), share(0f, 1f, -1f, 0f, dy = 40))
    assertEquals(ScrollShare(true, 5.0, 0.0), share(0f, 1f, -1f, 0f, dx = 40))
  }

  /** One distance cannot tell a way that goes down and across. */
  @Test
  fun aListAtASlantIsNotMeasured() {
    val half = Math.sqrt(0.5).toFloat()
    assertNull(share(half, half, -half, half, dy = 40))
    assertNull(share(1f, 0f, 0f, 1f, dx = 30, dy = 40))
    // A card that leans a little is still seen going down.
    assertEquals(true, share(0.9992f, 0.04f, -0.04f, 0.9992f, dy = 40)?.vertical)
  }

  @Test
  fun aListDrawnNowhereIsNotMeasured() {
    assertNull(share(1f, 0f, 0f, Float.NaN, dy = 40))
    assertNull(share(1f, 0f, 0f, Float.POSITIVE_INFINITY, dy = 40))
  }
}
