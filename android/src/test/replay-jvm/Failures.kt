package com.nabrila.reactnative

import android.app.Activity
import android.os.Handler
import android.os.SystemClock
import android.view.ViewGroup
import java.util.concurrent.RejectedExecutionException

private fun motionFailure() {
  var disabled = false
  val clock = FrameClock({ check(!disabled) { "Disabled motion read the clock" }; 0L }, { 0L })
  val motion = ReplayMotion(ScreenCapture(), clock) {}
  val list = ViewGroup()
  motion.onLists(listOf(list))
  list.scrollY = 70
  motion.back(list, 10)
  check(motion.moving && motion.travelled == 0.7)
  list.broken = true
  motion.back(list, 20)
  disabled = true
  motion.pictured()
  motion.rest()
  val pace = ReplayPace(1000)
  pace.asked(20)
  val wait = pace.dueIn(20, 1000, motion.travelled)
  check(!motion.moving && motion.travelled == null && motion.screenMovingMs == null && wait == 1000L) {
    "moving=${motion.moving}, travelled=${motion.travelled}, wait=$wait"
  }
}

private fun drain() {
  repeat(10) {
    if (Handler.queue.isEmpty()) return
    Handler.next()
  }
  error("Still retrying without a draw")
}

private fun copyFailure(rejected: Boolean, persistent: Boolean = false) {
  val activity = Activity()
  val capture = ScreenCapture()
  capture.fail = !rejected
  val recorder = ReplayRecorder(capture, { activity }, {
    if (rejected && capture.attempts == 1) throw RejectedExecutionException()
    it.run()
  }, SystemClock::uptimeMillis)
  recorder.start(ReplayConfig())
  while (capture.attempts == 0) Handler.next()
  check(capture.attempts == 1 && recorder.snapshot().isEmpty())
  capture.fail = persistent
  drain()
  check(capture.attempts == 2) { "Expected one retry, got ${capture.attempts - 1}" }
  if (persistent) check(recorder.snapshot().isEmpty())
  else check(recorder.snapshot().single().atMs == 2000L)
}

private fun tapFailure() {
  val activity = Activity()
  val capture = ScreenCapture()
  val recorder = ReplayRecorder(capture, { activity }, { it.run() }, SystemClock::uptimeMillis)
  recorder.start(ReplayConfig())
  drain()
  capture.fail = true
  capture.onTouch!!(activity.window, android.view.MotionEvent())
  Handler.next()
  check(capture.attempts == 2)
  capture.fail = false
  drain()
  // The two pictures have identical bytes. Only a tap keeps the second one.
  check(recorder.snapshot().map { it.atMs } == listOf(1000L, 1200L))
}

fun main() {
  var failures = 0
  val tests = listOf(
    ::motionFailure,
    { copyFailure(rejected = false) },
    { copyFailure(rejected = true) },
    { copyFailure(rejected = false, persistent = true) },
    ::tapFailure,
  ) + takeTests
  for (test in tests) {
    Handler.queue.clear()
    SystemClock.now = 0
    runCatching(test).onFailure { failures++; it.printStackTrace() }
  }
  check(failures == 0)
  println("${tests.size} replay tests passed")
}
