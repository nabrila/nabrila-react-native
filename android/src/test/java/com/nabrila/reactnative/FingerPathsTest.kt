package com.nabrila.reactnative

import com.nabrila.core.MotionLog
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The spots on a PIN pad spell the PIN: a finger that touches one hidden box leaves nothing at all. */
class FingerPathsTest {
  private val log = MotionLog()
  private val fingers = FingerPaths(log)
  private val pad = intArrayOf(2000, 5000, 8000, 9000)
  private val nothing = HiddenSpots(emptyList(), 0)
  private val hidden = HiddenSpots(listOf(pad), 1)

  private fun paths(): List<List<Int>> {
    val touches = log.json(0, 0)?.let { JSONObject(it).getJSONArray("touches") } ?: JSONArray()
    return List(touches.length()) { i -> touches.getJSONArray(i).let { path -> List(path.length()) { path.getInt(it) } } }
  }

  /** A finger that goes through [spots], one every 10 ms, and leaves. */
  private fun drag(vararg spots: Pair<Int, Int>, seen: HiddenSpots = hidden, id: Int = 0) {
    fingers.began(id)
    spots.forEachIndexed { i, (x, y) -> fingers.at(id, 100L + i * 10, x, y, seen) }
    fingers.ended(id)
  }

  @Test
  fun whatGoesOverNothingHiddenStays() {
    drag(5000 to 1000, 5000 to 4000)
    assertEquals(listOf(listOf(100, 5000, 1000, 10, 0, 3000)), paths())
    assertTrue(fingers.none)
  }

  @Test
  fun aFingerThatWaitsHalfWayIsSeenToWait() {
    fingers.began(0)
    for ((at, y) in listOf(100L to 1000, 116L to 1500, 132L to 2000, 900L to 2500, 916L to 3000)) fingers.at(0, at, 5000, y, nothing)
    fingers.ended(0)
    assertEquals(listOf(listOf(100, 5000, 1000, 32, 0, 1000, 767, 0, 0, 1, 0, 500, 16, 0, 500)), paths())
  }

  @Test
  fun aFingerThatComesDownOnItLeavesNothing() {
    drag(3000 to 6000, 3000 to 1000)
    // Between two keys: the box is what counts, not what gets the touch.
    drag(5000 to 7000)
    // Right on its edge.
    drag(2000 to 5000)
    assertEquals(emptyList<Any>(), paths())
  }

  @Test
  fun aFingerThatGoesIntoItLosesItsWholePath() {
    drag(1000 to 1000, 1500 to 3000, 3000 to 6000, 5000 to 1000, 5000 to 500)
    assertEquals(emptyList<Any>(), paths())
    // Lifted, the next one is another finger.
    drag(1000 to 1000)
    assertEquals(1, paths().size)
  }

  @Test
  fun aFingerThatIsNotFollowedAnyMoreStaysSoUntilItIsLifted() {
    fingers.began(0)
    fingers.at(0, 100, 3000, 6000, hidden)
    assertTrue(fingers.none)
    fingers.at(0, 110, 1000, 1000, nothing)
    fingers.rest()
    assertEquals(emptyList<Any>(), paths())
  }

  /** A quick finger is seen only before and after it. */
  @Test
  fun aFingerThatJumpsOverItWentThroughIt() {
    drag(1000 to 7000, 9000 to 7000)
    assertEquals(emptyList<Any>(), paths())
    drag(1000 to 1000, 9000 to 1000)
    assertEquals(1, paths().size)
  }

  @Test
  fun aMaskThatShowsUpUnderTheFinger() {
    fingers.began(0)
    fingers.at(0, 100, 3000, 6000, nothing)
    // It has not moved: it is lifted right there.
    fingers.at(0, 200, 3000, 6000, hidden)
    fingers.rest()
    assertEquals(emptyList<Any>(), paths())
  }

  @Test
  fun aMaskThatShowsUpWhereTheFingerJustWas() {
    fun wentBy(after: HiddenSpots) {
      fingers.began(0)
      for ((i, spot) in listOf(1000 to 1000, 5000 to 6000, 9000 to 3000, 9500 to 500).withIndex()) {
        fingers.at(0, 100L + i * 10, spot.first, spot.second, nothing)
      }
      fingers.at(0, 200, 9500, 400, after)
      fingers.ended(0)
    }
    wentBy(hidden)
    assertEquals(emptyList<Any>(), paths())
    wentBy(nothing)
    assertEquals(1, paths().size)
  }

  @Test
  fun whatCannotBeToldIsPrivate() {
    drag(1000 to 1000, seen = HiddenSpots(null, 0))
    fingers.began(0)
    fingers.at(0, 100, 1000, 1000, nothing)
    fingers.at(0, 110, unitsOf(Double.NaN, 1080), 1000, nothing)
    fingers.at(0, 120, 1000, 1000, nothing)
    fingers.ended(0)
    assertEquals(emptyList<Any>(), paths())
  }

  @Test
  fun theOtherFingersKeepTheirs() {
    fingers.began(0)
    fingers.began(1)
    for (i in 0..3) {
      fingers.at(0, 100L + i * 10, 1000, 1000 + i * 500, hidden)
      fingers.at(1, 100L + i * 10, 9000 - i * 1000, 7000, hidden)
    }
    fingers.rest()
    assertEquals(listOf(listOf(100, 1000, 1000, 30, 0, 1500)), paths())
  }

  /** Its path is full, but it is still looked at. */
  @Test
  fun aLongPathIsStillLost() {
    fingers.began(0)
    for (i in 0..700) fingers.at(0, 100L + i * 10, i % 2 * 1000, 1000, hidden)
    fingers.at(0, 9000, 3000, 6000, hidden)
    fingers.ended(0)
    assertEquals(emptyList<Any>(), paths())
  }

  @Test
  fun aHandIsFiveFingers() {
    for (id in 0..6) fingers.began(id)
    for (id in 0..6) fingers.at(id, 100, id * 100, 100, nothing)
    fingers.rest()
    assertEquals(5, paths().size)
  }

  @Test
  fun theWayFromOneSpotToAnotherOverABox() {
    fun over(fromX: Int, fromY: Int, toX: Int, toY: Int) = crosses(intArrayOf(10, 20, 30, 40), fromX, fromY, toX, toY)
    assertTrue(over(0, 0, 40, 60))
    assertTrue(over(15, 25, 16, 26))
    assertTrue(over(20, 0, 20, 90))
    assertTrue(over(0, 40, 10, 40))
    assertFalse(over(0, 0, 5, 90))
    // Past its corner, inside the box around the two spots.
    assertFalse(over(0, 21, 11, 0))
    assertFalse(over(31, 0, 31, 90))
    assertFalse(over(20, 0, 20, 19))
  }

  @Test
  fun aBoxIsNeverSmallerInPartsOfTheScreen() {
    assertArrayEquals(intArrayOf(-15, -8, 10_015, 10_008), spotOf(intArrayOf(0, 0, 1080, 2400), 1080, 2400))
    // 1 px is 9.26 parts across and 4.17 down.
    assertArrayEquals(intArrayOf(9 - 15, 4 - 8, 19 + 15, 9 + 8), spotOf(intArrayOf(1, 1, 2, 2), 1080, 2400))
  }

  @Test
  fun whatIsNotANumberIsNotALength() {
    assertEquals(5000, unitsOf(540.0, 1080))
    assertNull(unitsOf(Double.NaN, 1080))
    assertNull(unitsOf(Double.POSITIVE_INFINITY, 1080))
    assertNull(unitsOf(10.0, 0))
    assertEquals(Int.MAX_VALUE, unitsOf(1e30, 1080))
    assertNull(boxUnits(intArrayOf(0, 0, 10, 10), 0, 0))
  }
}
