package com.nabrila.reactnative

import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewTreeObserver
import java.lang.ref.WeakReference

/**
 * Says when the app has drawn a frame, once what it shows is final, and never while the app is
 * still. The draw listener alone is too early: a list thrown by a finger moves on while the frame is
 * being recorded, after the listeners ran. So the word is given by a message at the front of the
 * queue: right behind the frame, and ahead of anything that could change the screen again. Main
 * thread.
 *
 * [onFrame] gets the root of the window and the time of the frame (`uptimeMillis`), the one the
 * app's own animations used for it.
 */
internal class FrameWatch(private val onFrame: (decor: View, frameMs: Long) -> Unit) {
  private val main = Handler(Looper.getMainLooper())
  private var watched: WeakReference<View>? = null
  private var said = true

  /** Frames drawn so far: tells whether the screen may have changed. Read from any thread. */
  @Volatile var draws = 0
    private set

  private val after = Runnable {
    said = true
    val decor = watched?.get() ?: return@Runnable
    try {
      onFrame(decor, decor.drawingTime)
    } catch (_: Throwable) {
      // Looking at the app never breaks it.
    }
  }

  private val onDraw = ViewTreeObserver.OnDrawListener {
    draws++
    if (said) {
      said = false
      main.postAtFrontOfQueue(after)
    }
  }

  /** Safe to repeat. False when [decor] cannot be watched yet. */
  fun watch(decor: View): Boolean {
    if (watched?.get() === decor) return true
    unwatch()
    val observer = decor.viewTreeObserver
    if (!observer.isAlive) return false
    observer.addOnDrawListener(onDraw)
    watched = WeakReference(decor)
    return true
  }

  fun unwatch() {
    watched?.get()?.viewTreeObserver?.let { if (it.isAlive) it.removeOnDrawListener(onDraw) }
    watched = null
  }
}
