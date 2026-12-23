package com.nabrila.core

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MotionLogTest {
  private fun MotionSeries.with(vararg points: IntArray) = apply {
    for (point in points) add(point[0].toLong(), *point.copyOfRange(1, point.size))
  }

  private fun at(vararg numbers: Int) = numbers

  /** A path that needs every one of its points. */
  private fun zigzag(count: Int, from: Int = 0) =
    MotionLog.finger().with(*Array(count) { at(from + it * 10, it % 2 * 1000, 0) })

  private fun scroll(
    id: Int, vararg points: IntArray, vertical: Boolean = true, box: IntArray = at(0, 0, 1, 1), around: List<Int> = emptyList(),
  ) = MotionLog.Scroll(id, vertical, box, around = around).also { it.offset.with(*points) }

  private fun MotionLog.read(sinceMs: Long = 0) = JSONObject(json(0, sinceMs)!!)

  private fun JSONArray.starts() = List(length()) { getJSONArray(it).getInt(0) }

  @Test
  fun nothingThatMovedIsNull() {
    val log = MotionLog()
    assertNull(log.json(0, 0))
    log.add(MotionLog.finger())
    log.add(scroll(1))
    log.add(MotionLog.Move(true, at(0, 0, 10_000, 10_000)))
    assertNull(log.json(0, 0))
  }

  /** The same movements and the same text as in `MotionLogTests.swift`. */
  @Test
  fun writesWhatTheViewerReads() {
    val log = MotionLog()
    log.add(MotionLog.finger().with(at(1100, 5000, 7000), at(1200, 5000, 3000)))
    log.add(scroll(3, at(1150, 0), at(1200, 420), box = at(0, 1000, 10_000, 9000)))
    log.add(
      MotionLog.Move(true, at(0, 0, 10_000, 10_000)).apply {
        top.with(at(1500, 10_000, 0, 1000, 1000), at(1900, 0, 0, 1000, 1000))
        under.with(at(1500, 0, 0, 1000, 1000), at(1900, -3000, 0, 1000, 1000))
        dim.with(at(1500, 0), at(1900, 100))
      }
    )
    log.add(
      MotionLog.Move(false, at(0, 5000, 10_000, 5000)).apply {
        top.with(at(2500, 0, 5000, 1000, 1000), at(2900, 0, 10_000, 1000, 1000))
      }
    )
    assertEquals(
      """{"touches":[[100,5000,7000,100,0,-4000]],""" +
        """"scrolls":[{"id":3,"axis":"y","box":[0,1000,10000,9000],"points":[150,0,50,420]}],""" +
        """"moves":[{"way":"in","box":[0,0,10000,10000],"top":[500,10000,0,1000,1000,400,-10000,0,0,0],""" +
        """"under":[500,0,0,1000,1000,400,-3000,0,0,0],"dim":[500,0,400,100]},""" +
        """{"way":"out","box":[0,5000,10000,5000],"top":[1500,0,5000,1000,1000,400,0,5000,0,0]}]}""",
      log.json(1000, 1000),
    )
  }

  /** Some transitions draw a picture of the screen at another size and leave the screen where it was. */
  @Test
  fun nothingIsSaidOfWhatWasNotSeenToMove() {
    val log = MotionLog()
    log.add(scroll(1, at(10, 5), vertical = false))
    log.add(scroll(2, at(10, 5), at(300, 5)))
    log.add(MotionLog.finger().with(at(10, 1, 1)))
    fun screen(shade: Int) = MotionLog.Move(true, at(0, 0, 10_000, 10_000)).apply {
      top.with(at(10, 0, 0, 1000, 1000), at(400, 0, 0, 1000, 1000))
      dim.with(at(10, 0), at(400, shade))
    }
    log.add(screen(shade = 0))
    assertEquals(setOf("touches"), log.read().keys().asSequence().toSet())
    log.add(screen(shade = 300))
    assertEquals(1, log.read().getJSONArray("moves").length())
  }

  @Test
  fun oldMovementsStayOutAndTheRestGoInTheOrderTheyBegan() {
    val log = MotionLog()
    log.add(zigzag(3, from = 100))
    // A long one that began before the short one, and ended after it.
    log.add(zigzag(3, from = 1000))
    log.add(zigzag(20, from = 900))
    assertEquals(listOf(900, 1000), log.read(sinceMs = 500).getJSONArray("touches").starts())
  }

  @Test
  fun theOldestGoFirstWhenThereAreTooMany() {
    val log = MotionLog()
    for (i in 0 until MotionLog.MAX_TOUCHES + 5) log.add(MotionLog.finger().with(at(i, 0, 0)))
    for (i in 0 until MotionLog.MAX_SCROLLS + 5) log.add(scroll(i, at(i, 0), at(i + 1, 9)))
    for (i in 0 until MotionLog.MAX_MOVES + 5) {
      log.add(MotionLog.Move(true, at(0, 0, 1, 1)).apply { top.with(at(i, 0, 0, 0, 0), at(i + 1, 900, 0, 0, 0)) })
    }
    val json = log.read()
    assertEquals(MotionLog.MAX_TOUCHES, json.getJSONArray("touches").length())
    assertEquals(5, json.getJSONArray("touches").starts().first())
    assertEquals(MotionLog.MAX_SCROLLS, json.getJSONArray("scrolls").length())
    assertEquals(5, json.getJSONArray("scrolls").getJSONObject(0).getInt("id"))
    assertEquals(MotionLog.MAX_MOVES, json.getJSONArray("moves").length())
    log.clear()
    assertNull(log.json(0, 0))
  }

  @Test
  fun aReportCarriesNoMoreNumbersThanItsLimit() {
    val log = MotionLog()
    // 1800 numbers each, and a screen of 19: six fingers fit, the oldest two do not.
    for (i in 0 until 8) log.add(zigzag(600, from = i * 10_000))
    log.add(
      MotionLog.Move(true, at(0, 0, 1, 1)).apply {
        top.with(at(0, 0, 0, 0, 0), at(9, 900, 0, 0, 0))
        under.with(at(0, 0, 0, 0, 0))
      }
    )
    val json = log.read()
    val touches = json.getJSONArray("touches")
    assertEquals(List(6) { 1800 }, List(touches.length()) { touches.getJSONArray(it).length() })
    assertEquals(20_000, touches.starts().first())
    assertEquals(1, json.getJSONArray("moves").length())
  }

  @Test
  fun aCopyStaysAsItWas() {
    val log = MotionLog()
    log.add(zigzag(3, from = 100))
    val copy = log.copy()
    log.add(zigzag(3, from = 900))
    assertEquals(listOf(100), copy.read().getJSONArray("touches").starts())
    log.clear()
    assertEquals(listOf(100), copy.read().getJSONArray("touches").starts())
  }

  private fun JSONObject.points() = getJSONArray("points").let { all -> List(all.length()) { all.getLong(it) } }

  private fun JSONObject.scrolls() = getJSONArray("scrolls").let { all -> List(all.length()) { all.getJSONObject(it) } }

  /** A list sent somewhere without a movement: it was in one place, and in the next frame in another. */
  private fun jump(id: Int, at: Int, from: Int, to: Int, box: IntArray = at(0, 0, 1, 1)) =
    scroll(id, at(at, from), at(at + 17, to), box = box)

  @Test
  fun aJumpGoesOnInTheLastPathOfItsList() {
    val log = MotionLog()
    log.add(scroll(1, at(100, 0), at(200, 900)))
    log.add(scroll(2, at(300, 0), at(400, 50)))
    val before = log.copy()
    log.add(jump(1, 5000, 900, 0))
    val scrolls = log.read().scrolls()
    assertEquals(listOf(1, 2), scrolls.map { it.getInt("id") })
    assertEquals(listOf(100L, 0, 100, 900, 4800, 0, 17, -900), scrolls[0].points())
    // A report being written meanwhile does not notice.
    assertEquals(listOf(100L, 0, 100, 900), before.read().scrolls()[0].points())
  }

  @Test
  fun aJumpWithNothingToGoOnFromIsNotLost() {
    val log = MotionLog()
    log.add(jump(1, 100, 0, 700))
    // The same list drawn somewhere else, and another list.
    log.add(jump(1, 1000, 700, 0, box = at(0, 0, 1, 2)))
    log.add(jump(2, 2000, 0, 300))
    log.add(scroll(2, at(3000, 300), at(3017, 0), around = listOf(1)))
    assertEquals(listOf(1, 1, 2, 2), log.read().scrolls().map { it.getInt("id") })
  }

  private fun MotionLog.carriers(sinceMs: Long = 0) =
    read(sinceMs).scrolls().associate { it.getInt("id") to (if (it.has("in")) it.getInt("in") else null) }

  /** The same movements and the same text as in `MotionLogTests.swift`. */
  @Test
  fun aListSaysWhichOneTakesItAlong() {
    val log = MotionLog()
    log.add(scroll(2, at(100, 0), at(200, 900)))
    log.add(scroll(1, at(300, 0), at(400, 500), vertical = false, box = at(0, 1000, 10_000, 700), around = listOf(2)))
    assertEquals(
      """{"scrolls":[{"id":2,"axis":"y","box":[0,0,1,1],"points":[100,0,100,900]},""" +
        """{"id":1,"in":2,"axis":"x","box":[0,1000,10000,700],"points":[300,0,100,500]}]}""",
      log.json(0, 0),
    )
  }

  /** The closest of the ones the report tells about: one that never moved takes nothing along. */
  @Test
  fun aListThatNeverMovedTakesNothingAlong() {
    val log = MotionLog()
    log.add(scroll(1, at(300, 0), at(400, 500), around = listOf(5, 2, 9)))
    assertEquals(mapOf(1 to null), log.carriers())
    log.add(scroll(5, at(500, 7), at(600, 7)))
    log.add(scroll(9, at(100, 0), at(200, 900)))
    assertEquals(mapOf(9 to null, 1 to 9), log.carriers())
    log.add(scroll(2, at(700, 0), at(800, 900)))
    assertEquals(mapOf(9 to null, 1 to 2, 2 to null), log.carriers())
    // It moved long before what this report tells.
    assertEquals(mapOf(1 to 2, 2 to null), log.carriers(sinceMs = 300))
  }

  /** The viewer would look for it in the visit the path began in. */
  @Test
  fun aJumpAfterAnotherScreenCameIsAPathOfItsOwn() {
    val log = MotionLog()
    log.add(scroll(1, at(100, 0), at(200, 900)))
    log.add(MotionLog.Move(true, at(0, 0, 1, 1)).apply { top.with(at(1000, 0, 0, 0, 0), at(1300, 900, 0, 0, 0)) })
    log.add(jump(1, 5000, 900, 0))
    assertEquals(listOf(listOf(100L, 0, 100, 900), listOf(5000L, 900, 17, -900)), log.read().scrolls().map { it.points() })
  }

  /** A carousel that jumps every second does not push out what a person did. */
  @Test
  fun jumpsTakeNoRoomFromTheRest() {
    val log = MotionLog()
    log.add(jump(9, 0, 0, 1000))
    for (i in 0 until MotionLog.MAX_SCROLLS - 1) log.add(scroll(i, at(i * 1000 + 100, 0), at(i * 1000 + 300, 9), box = at(0, 0, 5, 5)))
    for (i in 1..250) log.add(jump(9, i * 1000, i % 2 * 1000, (i + 1) % 2 * 1000))
    val scrolls = log.read().scrolls()
    assertEquals(MotionLog.MAX_SCROLLS, scrolls.size)
    // It began first, but it is not the oldest: what is let go of is what ended first.
    log.add(scroll(7, at(900_000, 0), at(900_100, 9), box = at(0, 0, 5, 5)))
    val after = log.read().scrolls()
    assertEquals(MotionLog.MAX_SCROLLS, after.size)
    assertEquals(9, after.first().getInt("id"))
    assertEquals(2 * 502, after.first().points().size)
    // And it is there for a report that begins after it did.
    assertEquals(listOf(9, 7), log.read(sinceMs = 249_500).scrolls().map { it.getInt("id") })
  }

  @Test
  fun aListThatNeverStopsJumpingGoesOnInAnotherPath() {
    val log = MotionLog()
    for (i in 0..400) log.add(jump(1, i * 1000, i % 2 * 1000, (i + 1) % 2 * 1000))
    val sizes = log.read().scrolls().map { it.points().size / 2 }
    assertEquals(listOf(MotionLog.MAX_SCROLL_POINTS, 2 * 401 - MotionLog.MAX_SCROLL_POINTS), sizes)
  }

  /** As in `replay_motion_test.dart`. */
  @Test
  fun aLongSessionKeepsTheNewestMovements() {
    val log = MotionLog()
    for (i in 0 until 400) log.add(zigzag(60, from = i * 1000))
    val touches = log.read().getJSONArray("touches")
    val numbers = (0 until touches.length()).sumOf { touches.getJSONArray(it).length() }
    assertTrue("$numbers", numbers in 11_801..MotionLog.MAX_NUMBERS)
    assertTrue(touches.starts().last() > 395_000)
  }
}
