package com.nabrila.reactnative

import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Test

private const val PERIOD = 20_000L
private const val T0 = 1_000_000L

class FrameLogTest {
  private val log = FrameLog()

  private fun draw(atMs: Long, tookMs: Long = 8, scrolling: Boolean = false, buildMs: Long = tookMs, rasterMs: Long = 0, busyMs: Long = 0) =
    log.add(DrawnFrame(T0 + atMs * 1000, tookMs * 1000, busyMs * 1000, buildMs * 1000, rasterMs * 1000, scrolling), PERIOD)

  private fun rows(name: String) = items(log.json()[name]).map(::numbers)

  private fun numbers(row: Any?) = items(row).map { (it as Number).toLong() }

  private fun items(array: Any?) = (array as JSONArray).let { list -> List(list.length()) { list.get(it) } }

  @Test fun `pictures on time are one stretch with nothing lost`() {
    for (i in 0L until 10) draw(i * 20)
    assertEquals(listOf(listOf(1000L, 1200, 10, 0, 0, 0, 0, 0, 0)), rows("runs"))
    assertEquals(0, rows("late").size)
  }

  @Test fun `a slow one counts once and the ones behind it do not`() {
    draw(0); draw(20)
    draw(40, tookMs = 170, buildMs = 20, rasterMs = 150)
    draw(60, tookMs = 160, busyMs = 150, buildMs = 10)
    draw(220)
    // It was due at 80 and was seen at 220.
    assertEquals(listOf(listOf(1040L, 160)), rows("late"))
    assertEquals(listOf(listOf(1040L, 1220, 160, 0, 1, 20, 150, 0)), rows("stalls"))
  }

  @Test fun `one that nothing was waiting for may take two refreshes`() {
    draw(0, tookMs = 30)
    draw(5000, tookMs = 30)
    assertEquals(0, rows("late").size)
    assertEquals(2, rows("runs").size)
  }

  @Test fun `a list on the move is a stretch of its own`() {
    draw(0); draw(20)
    draw(40, scrolling = true); draw(60, scrolling = true)
    assertEquals(listOf(0L, 1L), rows("runs").map { it[4] })
  }

  @Test fun `what the replay took is not the app's`() {
    draw(0); draw(20)
    log.ownWork(T0 + 40_000, T0 + 100_000)
    draw(40, tookMs = 70, busyMs = 60, buildMs = 10)
    assertEquals(0, rows("late").size)
    assertEquals(listOf(60L, 60L), numbers(log.json()["own"]))
  }

  @Test fun `after a rest the next picture follows nothing, and only the newest are kept`() {
    draw(0); log.rest(); draw(20)
    assertEquals(0, rows("late").size)
    for (i in 1L..2000) draw(i * 1000)
    assertEquals(1200, rows("runs").size)
    log.clear()
    assertEquals(0, rows("runs").size)
  }
}
