package com.nabrila.reactnative

import android.app.Activity
import android.graphics.Bitmap
import android.view.*

internal class ScreenCapture {
  var watched = MaskOptions()
  var onFrame: ((View, Long) -> Unit)? = null
  var onLists: ((List<ViewGroup>) -> Unit)? = null
  var onTouch: ((Window, MotionEvent) -> Unit)? = null
  var onFocus: (() -> Unit)? = null
  val pressedAtMs: Long? = null
  val pressing = false
  val darkInMs = 0L
  val coveredThePast = false
  val moving = false
  var fail = false
  /** Whether the screens of the report are still in the window. */
  var report = false
  fun showsReport(view: View) = report
  var attempts = 0
  /** Holds back the end of a copy, which is then [late]. */
  var slow = false
  var late: (() -> Unit)? = null
  fun watch(activity: Activity?) = Unit
  fun hides(view: View, options: MaskOptions) = false
  fun hiddenSpots(view: View, options: MaskOptions): HiddenSpots = error("No masks")
  fun start(activity: Activity, side: Int, masks: MaskOptions, reuse: (Int, Int) -> Bitmap?,
            evenIfAnimating: Boolean, onRecheck: (Long) -> Unit, done: (Bitmap?, Throwable?) -> Unit): Long {
    attempts++
    if (slow) late = { done(Bitmap(), null) }
    else if (fail) done(null, RuntimeException("Copy timeout")) else done(Bitmap(), null)
    return 1
  }
}

fun windowBox(view: View) = intArrayOf(0, 0, view.width, view.height)
fun isCovered(view: View, box: IntArray) = false

// A tap is delivered to the recorder without walking an Android view tree.
internal class TouchWatch(log: com.nabrila.core.MotionLog, wallOf: (Long) -> Long, hidden: (View) -> HiddenSpots) {
  fun onTouch(decor: View, event: MotionEvent) = Unit
  fun rest() = Unit
}
