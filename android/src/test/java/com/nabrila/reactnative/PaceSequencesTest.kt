package com.nabrila.reactnative

import java.io.File
import kotlin.math.abs
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * When [ReplayPace] takes its pictures, against the sequences that the recorders of Flutter and iOS
 * run too (`pace.json`, T-70). It asks every millisecond, and feeds the pace what [ReplayRecorder]
 * does: a picture as soon as it is due, and the news that a list stopped.
 */
class PaceSequencesTest {
  private val file = JSONObject(File(System.getProperty("nabrila.pace") ?: error("nabrila.pace is not set")).readText())

  private fun JSONArray?.longs() = this?.let { a -> List(a.length()) { a.getLong(it) } } ?: emptyList()

  private fun run(one: JSONObject): List<Long> {
    val modeMs = file.getJSONObject("phones").getLong(one.getString("phone"))
    val pace = ReplayPace(file.getLong("frameIntervalMs"))
    val taps = one.optJSONArray("taps").longs()
    val answers = one.optJSONArray("answers").longs()
    val scrolls = one.optJSONArray("scrolls")?.let { a -> List(a.length()) { a.getJSONObject(it) } } ?: emptyList()
    pace.asked(0, modeMs)
    var last = 0L
    val taken = ArrayList<Long>()
    for (now in 1L..one.getLong("untilMs")) {
      if (now in taps) pace.interaction(now, tap = true)
      if (now in answers) pace.answered(now)
      var travelled: Double? = null
      for (scroll in scrolls) {
        val from = scroll.getLong("fromMs")
        val end = from + scroll.getLong("ms")
        // A list is known to have stopped a moment after its last movement.
        if (now == end + STILL_MS) pace.settled()
        if (now > from && now < end + STILL_MS) {
          travelled = (minOf(now, end) - maxOf(last, from)).coerceAtLeast(0) * scroll.getDouble("boxesPerSecond") / 1000
        }
      }
      if (pace.dueIn(now, modeMs, travelled) > 0) continue
      pace.asked(now, modeMs, travelled)
      last = now
      taken += now
    }
    return taken
  }

  @Test
  fun thePicturesOfEverySharedSequence() {
    val sequences = file.getJSONArray("sequences")
    val wrong = ArrayList<String>()
    for (i in 0 until sequences.length()) {
      val one = sequences.getJSONObject(i)
      val expected = (one.optJSONObject("except")?.optJSONObject("android") ?: one).getJSONArray("pictures").longs()
      val slack = one.optJSONObject("slackMs")?.optLong("android", 0) ?: 0
      val taken = run(one)
      if (taken.size != expected.size || taken.zip(expected).any { (a, b) -> abs(a - b) > slack }) {
        wrong += "${one.getString("name")}: expected $expected, took $taken"
      }
    }
    assertTrue(wrong.joinToString("\n"), sequences.length() > 0 && wrong.isEmpty())
  }
}
