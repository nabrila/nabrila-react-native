package com.nabrila.reactnative

import android.app.Activity
import android.os.Handler
import android.os.SystemClock
import android.view.MotionEvent
import com.nabrila.core.VideoEncoder
import java.nio.file.Files

/** A recorder with two pictures, at 1000 and 1100 ms, and what takes them for a report. */
private class Phone {
  val activity = Activity()
  val capture = ScreenCapture()
  val recorder = ReplayRecorder(capture, { activity }, { it.run() }, SystemClock::uptimeMillis)
  val encoder = VideoEncoder()
  val attachments = Attachments(Files.createTempDirectory("nabrila-take").toFile())
  val taker = ReplayTaker(recorder, attachments, encoder) { 0.5 }
  val files get() = attachments.dir.list()!!.toList()

  fun tap() {
    capture.onTouch!!(activity.window, MotionEvent())
    while (Handler.queue.isNotEmpty()) Handler.next()
  }

  init {
    Handler.queue.clear()
    SystemClock.now = 0
    recorder.start(ReplayConfig())
    while (Handler.queue.isNotEmpty()) Handler.next()
    tap()
    recorder.snapshot().map { it.atMs }.let { check(it == listOf(1000L, 1100L)) { "$it" } }
  }
}

private const val BUDGET = 1000

/** Neither what is drawn or touched after the freeze nor a copy that ends after it is in the video. */
private fun frozenStays() = with(Phone()) {
  capture.slow = true
  capture.onTouch!!(activity.window, MotionEvent())
  Handler.next()
  val before = capture.attempts
  val frozen = taker.freeze(0)!!
  capture.late!!()
  capture.slow = false
  tap()
  capture.onFrame!!(activity.window.decorView, SystemClock.now)
  while (Handler.queue.isNotEmpty()) Handler.next()
  check(capture.attempts == before) { "It went on taking pictures" }
  val taken = taker.pack(frozen.ref, BUDGET)!!
  check(frozen.spanMs == 100L && encoder.shown.size == 2) { "shown ${encoder.shown.size}" }
  check(Regex("\"tMs\":(\\d+)").findAll(taken.metaJson).map { it.groupValues[1] }.toList() == listOf("0", "100")) { taken.metaJson }
  check(taken.ref == frozen.ref && files == listOf(taken.ref) && taken.originMs == 1000L)
  // The video is made and the report still open.
  tap()
  check(capture.attempts == before)
  taker.release(taken.ref)
  while (Handler.queue.isNotEmpty()) Handler.next()
  check(files.isEmpty() && capture.attempts > before) { "It does not record again" }
}

private fun releasedMeanwhile() = with(Phone()) {
  val frozen = taker.freeze(0)!!
  encoder.onFrame = { if (it == 0) taker.release(frozen.ref) }
  val before = capture.attempts
  check(taker.pack(frozen.ref, BUDGET) == null)
  check(encoder.shown.size == 1) { "The encoder went on: ${encoder.shown.size}" }
  check(files.isEmpty()) { "Left behind: $files" }
  while (Handler.queue.isNotEmpty()) Handler.next()
  check(capture.attempts > before) { "It does not record again" }
  check(taker.pack(frozen.ref, BUDGET) == null)
}

/** Without a video the pictures go alone, and without anything the recording still waits for the release. */
private fun brokenEncoder() = with(Phone()) {
  encoder.broken = true
  val taken = taker.pack(taker.freeze(0)!!.ref, BUDGET)!!
  check("\"format\":\"images\"" in taken.metaJson)
  taker.release(taken.ref)
  val nothing = taker.freeze(0)!!
  val before = capture.attempts
  check(taker.pack(nothing.ref, 0) == null)
  tap()
  check(capture.attempts == before) { "It records the report" }
  taker.release(nothing.ref)
  while (Handler.queue.isNotEmpty()) Handler.next()
  check(capture.attempts > before)
}

/** What a report froze outlives the end of the session and of the SDK; the module's end drops it. */
private fun stoppedMeanwhile() = with(Phone()) {
  val frozen = taker.freeze(0)!!
  recorder.stop()
  check(taker.pack(frozen.ref, BUDGET) != null && encoder.shown.size == 2)
  taker.release(frozen.ref)
  check(files.isEmpty() && taker.freeze(0) == null)
  with(Phone()) {
    val last = taker.freeze(0)!!
    encoder.onFrame = { taker.shutdown() }
    check(taker.pack(last.ref, BUDGET) == null && files.isEmpty())
  }
}

private fun twoAtOnce() = with(Phone()) {
  val first = taker.freeze(0)!!
  val second = taker.freeze(0)!!
  val before = capture.attempts
  check(taker.pack(first.ref, BUDGET) == null)
  taker.release(first.ref)
  tap()
  check(capture.attempts == before) { "The other report is still open" }
  check(taker.pack(second.ref, BUDGET)!!.ref == second.ref)
  taker.release(second.ref)
  while (Handler.queue.isNotEmpty()) Handler.next()
  check(capture.attempts > before && files.isEmpty())
}

/** With no screens nobody holds a take that gave nothing. */
private fun wholeTake() = with(Phone()) {
  val before = capture.attempts
  check(taker.take(0, 0) == null)
  while (Handler.queue.isNotEmpty()) Handler.next()
  check(capture.attempts > before) { "It does not record again" }
  val taken = taker.take(BUDGET, 400)!!
  check(files == listOf(taken.ref) && taken.originMs == 400L)
}

internal val takeTests = listOf(::frozenStays, ::releasedMeanwhile, ::brokenEncoder, ::stoppedMeanwhile, ::twoAtOnce, ::wholeTake)
