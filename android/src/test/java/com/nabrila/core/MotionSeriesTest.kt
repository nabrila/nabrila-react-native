package com.nabrila.core

import java.io.File
import java.util.Random
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The rule that thins out what the phone measures. `motion.json` was worked out by another
 * implementation, and the Flutter SDK and the iOS side answer the same cases.
 */
class MotionSeriesTest {
  private fun numbers(array: JSONArray) = List(array.length()) { array.getLong(it) }

  @Test
  fun answersEverySharedCaseNumberForNumber() {
    val fixture = File(System.getProperty("nabrila.motion") ?: error("nabrila.motion is not set"))
    val cases = JSONObject(fixture.readText()).getJSONArray("cases")
    assertTrue(cases.length() >= 12)
    for (i in 0 until cases.length()) {
      val one = cases.getJSONObject(i)
      val series = MotionSeries(*numbers(one.getJSONArray("tolerance")).map { it.toInt() }.toIntArray())
      val points = one.getJSONArray("add")
      for (p in 0 until points.length()) {
        val point = numbers(points.getJSONArray(p))
        series.add(point[0], *point.drop(1).map { it.toInt() }.toIntArray())
      }
      series.close()
      assertEquals(one.getString("name"), numbers(one.getJSONArray("json")), series.numbers(one.getLong("origin")).toList())
    }
  }

  /** The value at [t] on the straight lines between the points of a series of one value. */
  private fun valueAt(numbers: LongArray, t: Long): Double {
    var time = numbers[0]
    var value = numbers[1].toDouble()
    if (t <= time) return value
    for (i in 2 until numbers.size step 2) {
      if (t <= time + numbers[i]) return value + numbers[i + 1].toDouble() * (t - time) / numbers[i]
      time += numbers[i]
      value += numbers[i + 1]
    }
    return value
  }

  @Test
  fun whateverMovesIsDrawnBackWithinTheTolerance() {
    val random = Random(7)
    val tolerance = 6
    repeat(200) {
      val series = MotionSeries(tolerance)
      val seen = LinkedHashMap<Long, Int>()
      // Epoch times, as on a phone.
      var t = 1_790_000_000_000L + random.nextInt(1000)
      var at = random.nextInt(10_000).toDouble()
      var speed = 0.0
      repeat(120) {
        speed = speed * 0.9 + (random.nextDouble() - 0.5) * 40
        at += speed
        t += 1 + random.nextInt(30)
        seen[t] = Math.round(at).toInt()
        series.add(t, Math.round(at).toInt())
      }
      series.close()
      val numbers = series.numbers(0)
      assertTrue(numbers.size <= seen.size * 2)
      for ((time, value) in seen) assertEquals(value.toDouble(), valueAt(numbers, time), tolerance + 1e-6)
    }
  }

  /** The same numbers as in `MotionSeriesTests.swift`. */
  @Test
  fun theValueAtAnInstantIsTheOneThatIsDrawn() {
    val series = MotionSeries(4)
    series.add(1000, 50)
    assertEquals(listOf(50.0, 50.0, 50.0), listOf(900L, 1000L, 2000L).map { series.at(it, 0) })
    // The newest point counts before it is kept, and nothing changes when it is.
    for ((t, value) in listOf(1016 to 210, 1032 to 90, 1048 to 90)) series.add(t.toLong(), value)
    assertEquals(90.0, series.at(1040, 0), 0.0)
    series.close()
    val asked = listOf(990L, 1000L, 1004L, 1016L, 1024L, 1040L, 1048L, 5000L)
    assertEquals(listOf(50.0, 50.0, 90.0, 210.0, 150.0, 90.0, 90.0, 90.0), asked.map { series.at(it, 0) })
    for (t in 990L..1060L) assertEquals(valueAt(series.numbers(0), t), series.at(t, 0), 1e-9)
    val both = MotionSeries(4, 4).apply { add(0, 0, 100); add(10, 100, 0) }
    assertEquals(listOf(50.0, 80.0), listOf(both.at(5, 0), both.at(2, 1)))
  }

  /** The same numbers as in `MotionSeriesTests.swift`. */
  @Test
  fun whatWaitsHalfWayIsSeenToWait() {
    val series = MotionSeries(4)
    for ((t, value) in listOf(1000 to 0, 1016 to 100, 1032 to 200, 1500 to 260, 1516 to 360)) series.look(t.toLong(), value)
    series.close()
    assertEquals(listOf(0L, 0, 32, 200, 467, 0, 1, 60, 16, 100), series.numbers(1000).toList())
    assertFalse(series.still)
    // Two frames that never came are not a wait.
    val quick = MotionSeries(4)
    for ((t, value) in listOf(0 to 0, 40 to 100, 80 to 200)) quick.look(t.toLong(), value)
    quick.close()
    assertEquals(listOf(0L, 0, 80, 200), quick.numbers(0).toList())
  }

  @Test
  fun stillIsWithTheSameValuesAllAlong() {
    val series = MotionSeries(4, 4)
    assertTrue(series.still)
    series.add(10, 5, 7)
    series.add(20, 5, 7)
    series.close()
    assertTrue(series.still)
    series.add(30, 5, 8)
    series.close()
    assertFalse(series.still)
  }

  @Test
  fun theNewestPointCountsBeforeItIsKept() {
    val series = MotionSeries(4)
    assertTrue(series.isEmpty)
    series.add(10, 100)
    series.add(20, 101)
    series.add(20, 900)
    assertEquals(1, series.size)
    assertEquals(10L, series.startMs)
    assertEquals(20L, series.endMs)
    assertEquals(101, series.last(0))
    series.close()
    assertEquals(2, series.size)
    assertEquals(101, series.last(0))
  }

  @Test
  fun oneGoesOnWhereAnotherEnded() {
    val first = MotionSeries(4).apply { add(1000, 0); add(1100, 500); close() }
    val next = MotionSeries(4).apply { add(5000, 500); add(5017, 0); close() }
    val both = first.followedBy(next)!!
    assertEquals(listOf(0L, 0, 100, 500, 3900, 0, 17, -500), both.numbers(1000).toList())
    assertEquals(5017L, both.endMs)
    assertEquals(0, both.last(0))
    // The two stay as they were, and what is joined goes on being joined.
    assertEquals(listOf(0L, 0, 100, 500), first.numbers(1000).toList())
    assertEquals(6, both.followedBy(MotionSeries(4).apply { add(9000, 0); add(9017, 80); close() })!!.size)
    assertNull(both.followedBy(next))
    assertNull(first.followedBy(MotionSeries(4)))
  }

  @Test
  fun aWildValueNeitherThrowsNorWraps() {
    val series = MotionSeries(4)
    series.add(0, Int.MIN_VALUE)
    series.add(10, Int.MAX_VALUE)
    series.add(20, Int.MIN_VALUE)
    series.close()
    assertEquals(listOf(0L, -2_147_483_648L, 10L, 4_294_967_295L, 10L, -4_294_967_295L), series.numbers(0).toList())
  }
}
