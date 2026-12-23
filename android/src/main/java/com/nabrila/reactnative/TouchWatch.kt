package com.nabrila.reactnative

import android.view.KeyboardShortcutGroup
import android.view.Menu
import android.view.MotionEvent
import android.view.View
import android.view.Window
import com.nabrila.core.MotionLog
import java.lang.ref.WeakReference

/** Hands the touches of a window over to [FingerPaths], each one with what is [hidden] at that moment. */
internal class TouchWatch(
  log: MotionLog,
  /** From the clock that stamps the touches to the one of the pictures. */
  private val wallOf: (Long) -> Long,
  private val hidden: (decor: View) -> HiddenSpots,
) {
  private val fingers = FingerPaths(log)

  /** Since when there has been a finger on the screen, followed or not; null without one. */
  var heldSinceMs: Long? = null
    private set

  /** When the last one left. */
  var leftAtMs = 0L
    private set

  /** [event] on the window whose root is [decor]. */
  fun onTouch(decor: View, event: MotionEvent) {
    val action = event.actionMasked
    if (action == MotionEvent.ACTION_DOWN) {
      rest()
      heldSinceMs = wallOf(event.eventTime)
    }
    if (action == MotionEvent.ACTION_DOWN || action == MotionEvent.ACTION_POINTER_DOWN) {
      fingers.began(event.getPointerId(event.actionIndex))
    }
    follow(decor, event)
    if (action == MotionEvent.ACTION_POINTER_UP) fingers.ended(event.getPointerId(event.actionIndex))
    if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) {
      rest()
      leftAtMs = wallOf(event.eventTime)
    }
  }

  /** Lets go of the fingers that are down; their paths stay. */
  fun rest() {
    fingers.rest()
    heldSinceMs = null
  }

  private fun follow(decor: View, event: MotionEvent) {
    if (fingers.none) return
    val spots = try {
      hidden(decor)
    } catch (_: Throwable) {
      HiddenSpots(null, 0)
    }
    val panned = pannedBy(decor)
    for (i in 0 until event.pointerCount) {
      val id = event.getPointerId(i)
      fun at(timeMs: Long, x: Float, y: Float) = fingers.at(
        id, wallOf(timeMs), unitsOf(x.toDouble(), decor.width), unitsOf(y.toDouble() + panned, decor.height), spots,
      )
      // The phone hands over in one go all the places a finger went through since the last frame.
      for (h in 0 until event.historySize) {
        at(event.getHistoricalEventTime(h), event.getHistoricalX(i, h), event.getHistoricalY(i, h))
      }
      at(event.eventTime, event.getX(i), event.getY(i))
    }
  }
}

/**
 * Looks at what a window gets before the app does, and takes nothing from it. Android has no other
 * way to see the touches of a whole window: its callback is replaced by one that passes everything on
 * to the app's own.
 */
internal class WindowWatch(private val onTouch: (Window, MotionEvent) -> Unit, private val onFocus: () -> Unit) {
  private var watched: WeakReference<Window>? = null

  /** Weak, as it knows the app's own callback, which is the activity: the window keeps it alive. */
  private var ours: WeakReference<Listening>? = null

  /** Safe to repeat. True when [window] was not the one that was watched. */
  fun watch(window: Window): Boolean {
    if (ours?.get() != null && watched?.get() === window) return false
    unwatch()
    val own = window.callback ?: return true
    val at = WeakReference(window)
    val listening = Listening(own, { event -> at.get()?.let { onTouch(it, event) } }, onFocus)
    window.callback = listening
    watched = at
    ours = WeakReference(listening)
    return true
  }

  fun unwatch() {
    val listening = ours?.get() ?: return
    listening.onTouch = null
    listening.onFocus = null
    // Someone may have wrapped ours since. Then it stays, and only passes things on.
    watched?.get()?.let { if (it.callback === listening) it.callback = listening.own }
    ours = null
    watched = null
  }

  private class Listening(
    val own: Window.Callback,
    var onTouch: ((MotionEvent) -> Unit)?,
    var onFocus: (() -> Unit)?,
  ) : Window.Callback by own {
    override fun dispatchTouchEvent(event: MotionEvent?): Boolean {
      try {
        if (event != null) onTouch?.invoke(event)
      } catch (_: Throwable) {
        // A touch always reaches the app.
      }
      return own.dispatchTouchEvent(event)
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
      own.onWindowFocusChanged(hasFocus)
      try {
        if (hasFocus) onFocus?.invoke()
      } catch (_: Throwable) {
      }
    }

    // `by` passes on what an interface asks for, not what it already answers by itself.
    override fun onProvideKeyboardShortcuts(data: MutableList<KeyboardShortcutGroup>?, menu: Menu?, deviceId: Int) =
      own.onProvideKeyboardShortcuts(data, menu, deviceId)

    override fun onPointerCaptureChanged(hasCapture: Boolean) = own.onPointerCaptureChanged(hasCapture)
  }
}
