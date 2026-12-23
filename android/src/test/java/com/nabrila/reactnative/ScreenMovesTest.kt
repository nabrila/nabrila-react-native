package com.nabrila.reactnative

import com.nabrila.core.MotionLog
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** What the big views that moved together mean, for the ways apps change screens. */
class ScreenMovesTest {
  private val width = 1000
  private val height = 2000

  /** A view that goes from one place to another in 400 ms, a frame every 16. */
  private fun path(
    from: Place, to: Place, before: Boolean, after: Boolean, known: Boolean = before,
    size: Pair<Float, Float> = 1000f to 2000f, shade: Float? = null, ms: Int = 400, home: Place? = null,
  ) = ScreenPath(size.first, size.second, before, known, shade, home).apply {
    for (t in 0..ms step 16) {
      val part = t.toFloat() / (ms / 16 * 16)
      add(
        1000L + t,
        Place(
          from.x + (to.x - from.x) * part, from.y + (to.y - from.y) * part,
          from.scale + (to.scale - from.scale) * part, from.alpha + (to.alpha - from.alpha) * part,
        ),
      )
    }
    // Still for a while, as when the last frames change nothing.
    add(1000L + ms + 60, places.last())
    shownAfter = after
  }

  private fun at(x: Float = 0f, y: Float = 0f, scale: Float = 1f, alpha: Float = 1f) = Place(x, y, scale, alpha)

  private fun judge(vararg paths: ScreenPath) = screenMove(paths.toList(), width, height)

  /** The values of a series at its first and last point. */
  private fun ends(series: com.nabrila.core.MotionSeries): Pair<List<Long>, List<Long>> {
    series.close()
    val numbers = series.numbers(0).toList().chunked(5)
    return numbers.first().drop(1) to numbers.reduce { a, b -> a.zip(b) { x, y -> x + y } }.drop(1)
  }

  private fun assertGoes(move: MotionLog.Move?, entering: Boolean, from: List<Long>, to: List<Long>) {
    assertNotNull(move)
    assertEquals(entering, move!!.entering)
    assertEquals(from to to, ends(move.top))
  }

  @Test
  fun aPageThatSlidesInOverAnother() {
    val move = judge(
      path(at(), at(x = -300f), before = true, after = false),
      path(at(x = 1000f), at(), before = false, after = true),
    )
    assertGoes(move, true, listOf(10_000, 0, 1000, 1000), listOf(0, 0, 1000, 1000))
    assertArrayEquals(intArrayOf(0, 0, 10_000, 10_000), move!!.box)
    assertEquals(listOf(0L, 0, 1000, 1000) to listOf(-3000L, 0, 1000, 1000), ends(move.under))
    assertTrue(move.dim.isEmpty)
    // It ends when the last thing moved, not when somebody noticed.
    assertEquals(1400L, move.top.endMs)
  }

  @Test
  fun goingBackShowsThePageThatWasBelow() {
    val move = judge(
      path(at(), at(x = 1000f), before = true, after = false),
      path(at(x = -300f), at(), before = false, after = true, known = true),
    )
    assertGoes(move, false, listOf(0, 0, 1000, 1000), listOf(10_000, 0, 1000, 1000))
    assertEquals(listOf(-3000L, 0, 1000, 1000) to listOf(0L, 0, 1000, 1000), ends(move!!.under))
  }

  /** The default of Android 13 and later: both slide a tenth, the one on top fades. */
  @Test
  fun theOneThatFadesIsOnTop() {
    val push = judge(
      path(at(), at(x = -100f), before = true, after = false),
      path(at(x = 100f, alpha = 0f), at(), before = false, after = true),
    )
    assertGoes(push, true, listOf(1000, 0, 1000, 0), listOf(0, 0, 1000, 1000))
    val pop = judge(
      path(at(), at(x = 100f, alpha = 0f), before = true, after = false),
      path(at(x = -100f), at(), before = false, after = true, known = true),
    )
    assertGoes(pop, false, listOf(0, 0, 1000, 1000), listOf(1000, 0, 1000, 0))
  }

  @Test
  fun sideBySideGoingBackIsToldByTheScreenSeenBefore() {
    fun change(known: Boolean) = judge(
      path(at(), at(x = -1000f), before = true, after = false),
      path(at(x = 1000f), at(), before = false, after = true, known = known),
    )
    assertTrue(change(known = false)!!.entering)
    assertFalse(change(known = true)!!.entering)
  }

  /** A stack written in JavaScript keeps the page below in the tree, a little to the side. */
  @Test
  fun aPageThatStaysBelowIsTheOneUnder() {
    val move = judge(
      path(at(), at(x = -300f), before = true, after = true),
      path(at(x = 1000f), at(), before = false, after = true),
      path(at(alpha = 0f), at(alpha = 0.25f), before = false, after = true, shade = 1f),
    )
    assertGoes(move, true, listOf(10_000, 0, 1000, 1000), listOf(0, 0, 1000, 1000))
    assertEquals(-3000L, ends(move!!.under).second[0])
    move.dim.close()
    assertEquals(listOf(0L, 400L, 250L), move.dim.numbers(1000).toList().let { listOf(it[1], it[2], it[3]) })
  }

  @Test
  fun aSheetComesOverADarkenedPage() {
    val move = judge(
      path(at(alpha = 0f), at(), before = false, after = true, shade = 0.5f),
      // Taller than the room it has: the part below the screen does not count.
      path(at(y = 2000f), at(y = 1200f), before = false, after = true, size = 1000f to 1600f),
    )
    assertGoes(move, true, listOf(0, 10_000, 1000, 1000), listOf(0, 6000, 1000, 1000))
    assertArrayEquals(intArrayOf(0, 6000, 10_000, 4000), move!!.box)
    assertTrue(move.under.isEmpty)
    assertEquals(500, move.dim.last(0))
  }

  @Test
  fun aDialogThatGrowsKeepsItsCorner() {
    // From nine tenths of its size, around its middle.
    val move = judge(path(at(x = 140f, y = 740f, scale = 0.9f, alpha = 0f), at(x = 100f, y = 700f), before = false, after = true, size = 800f to 800f))
    assertGoes(move, true, listOf(1400, 3700, 900, 0), listOf(1000, 3500, 1000, 1000))
    assertArrayEquals(intArrayOf(1000, 3500, 8000, 4000), move!!.box)
  }

  /** A page that rests to the left of the screen is measured from the part of it that shows. */
  @Test
  fun theCornerThatIsMeasuredIsTheOneOfTheBox() {
    val move = judge(path(at(x = -1100f, scale = 0.5f), at(x = -100f), before = false, after = true, size = 1100f to 2000f))
    // The box starts 100 px into the view: at half its size, 50 px from its corner.
    assertGoes(move, true, listOf(-10_500, 0, 500, 1000), listOf(0, 0, 1000, 1000))
    assertArrayEquals(intArrayOf(0, 0, 10_000, 10_000), move!!.box)
  }

  /** A back gesture that was held half way: what is measured from there on still left from where it rests. */
  @Test
  fun whatLeavesLeftFromWhereItRests() {
    val page = path(at(x = 400f), at(x = 1000f), before = true, after = false, home = at())
    val move = judge(page, path(at(x = -180f), at(), before = false, after = true, known = true))
    assertGoes(move, false, listOf(4000, 0, 1000, 1000), listOf(10_000, 0, 1000, 1000))
    assertArrayEquals(intArrayOf(0, 0, 10_000, 10_000), move!!.box)
    val sheet = judge(path(at(y = 1500f), at(y = 2000f), before = true, after = false, size = 1000f to 800f, home = at(y = 1200f)))
    assertGoes(sheet, false, listOf(0, 7500, 1000, 1000), listOf(0, 10_000, 1000, 1000))
    assertArrayEquals(intArrayOf(0, 6000, 10_000, 4000), sheet!!.box)
  }

  /** Nothing is drawn while a finger holds it: it did not drift from one place to the other. */
  @Test
  fun aPageHeldHalfWayIsSeenToWait() {
    val page = ScreenPath(1000f, 2000f, shownBefore = true, known = true, home = at()).apply {
      add(999, at())
      for (t in 0..160 step 16) add(1000L + t, at(x = t * 2.5f))
      for (t in 16..160 step 16) add(2000L + t, at(x = 400f + t * 3.75f))
    }
    val points = judge(page)!!.top.apply { close() }.numbers(0).toList().chunked(5)
      .scan(0L to 0L) { (at, x), point -> at + point[0] to x + point[1] }
    assertEquals(listOf(1160L to 4000L, 2015L to 4000L), points.filter { it.second == 4000L })
    assertEquals(2160L to 10_000L, points.last())
  }

  /** Another tab, or a page closed as it came in: nobody waits for what stays half way. */
  @Test
  fun theAppWentSomewhereElseHalfWay() {
    var ms = 0L
    fun page(before: Boolean, shade: Float? = null) = ScreenPath(1000f, 2000f, before, known = false, shade)
    fun ScreenPath.frame(place: Place?) = apply {
      if (place != null) add(++ms, place)
      seen(drawn = place != null, width.toInt(), height.toInt())
    }
    fun left(vararg paths: ScreenPath) = leftHalfWay(paths.toList())

    val below = page(before = true).frame(at(x = -100f))
    val coming = page(before = false).frame(at(x = 1000f))
    assertFalse("it has yet to come into view", left(below, coming))
    assertFalse(left(below, coming.frame(at(x = 600f))))
    assertTrue("its tab went far away", left(below, coming.frame(at(x = 600f, y = 30_000f))))
    assertTrue("its tab is not drawn", left(below, coming.frame(null)))
    assertTrue("what darkens the page below is no page", left(coming, page(before = false, shade = 1f).frame(at())))
    assertFalse("another one came over it", left(coming, page(before = false).frame(at(x = 900f))))

    val going = page(before = true).frame(at(x = 600f))
    assertFalse(left(going))
    assertTrue("it was taken away in sight", left(going.frame(null)))
    going.frame(at(x = 900f))
    assertFalse("it left", left(going.frame(null)))
    assertFalse(left())
  }

  /** An app can put a view nowhere, a division by zero away: that instant is left out. */
  @Test
  fun aPlaceThatIsNotOneIsLeftOut() {
    val clean = path(at(x = 1000f), at(), before = false, after = true)
    val dirty = ScreenPath(1000f, 2000f, shownBefore = false, known = false).apply {
      clean.places.forEachIndexed { i, place ->
        add(clean.times[i], place)
        add(clean.times[i] + 1, place.copy(x = Float.NaN))
        add(clean.times[i] + 2, place.copy(scale = Float.POSITIVE_INFINITY))
      }
      shownAfter = true
    }
    fun numbers(path: ScreenPath) = judge(path)!!.top.numbers(0).toList()
    assertEquals(numbers(clean), numbers(dirty))
  }

  @Test
  fun nothingChangedWhenEverythingIsOnViewBeforeAndAfter() {
    // A back gesture let go half way.
    val gesture = path(at(), at(x = 300f), before = true, after = true)
    gesture.add(1600, at())
    assertNull(judge(gesture))
    // The keyboard pushed the page up.
    assertNull(judge(path(at(), at(y = -600f), before = true, after = true)))
    assertNull(judge())
  }

  @Test
  fun aJumpIsNotAMovement() {
    assertNull(judge(path(at(y = 60f), at(), before = false, after = true, ms = 16)))
    assertNull(judge(path(at(y = 20f), at(), before = false, after = true)))
  }

  /** A placeholder that pulses and is replaced by the content did not leave: it was taken away. */
  @Test
  fun whatVanishesInSightDidNotLeave() {
    assertNull(judge(path(at(), at(alpha = 0.5f), before = true, after = false)))
  }

  @Test
  fun whatOnlyChangesItsOpacityIsStillInItsPlace() {
    assertFalse(path(at(), at(alpha = 0.5f), before = true, after = true).displaced)
    assertTrue(path(at(), at(x = 300f), before = true, after = true).displaced)
    assertTrue(path(at(), at(scale = 0.9f), before = true, after = true).displaced)
  }

  @Test
  fun aPlaceTellsWhatShowsAndWhatChanged() {
    assertEquals(1f, at().shows(1000f, 2000f, width, height), 0f)
    assertEquals(0.25f, at(x = 500f, alpha = 0.5f).shows(1000f, 2000f, width, height), 1e-6f)
    assertEquals(0f, at(x = 1000f).shows(1000f, 2000f, width, height), 0f)
    assertFalse(at().differs(at(x = 0.6f), 2000f))
    assertTrue(at().differs(at(x = 1f), 2000f))
    assertTrue(at().differs(at(scale = 0.999f), 2000f))
    assertTrue(at().differs(at(alpha = 0.99f), 2000f))
  }
}
