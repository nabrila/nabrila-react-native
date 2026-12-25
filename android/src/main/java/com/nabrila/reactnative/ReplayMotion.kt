package com.nabrila.reactnative

import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import com.nabrila.core.MotionLog

/**
 * Measures how the app moves between two pictures of the replay: where the finger goes, how far each
 * list scrolls and how screens, sheets and dialogs come and go. The viewer moves the real pictures
 * along those measures, so the replay flows at the speed of the screen while the phone takes one or
 * two pictures a second. The same as `ReplayMotion` in the Flutter SDK.
 *
 * It only does something right after a frame the app drew anyway, and once more when what moved has
 * stopped. It keeps positions, never content, and nothing at all of what is hidden in the pictures.
 * Should it ever fail, it is off from then on: the replay goes without movement, and the app and the
 * pictures go on as if it had never been there.
 *
 * Main thread, but [rest], [clear] and [json]: a report asks for them from any.
 */
internal class ReplayMotion(
  private val capture: ScreenCapture,
  private val clock: FrameClock,
  /** Something stopped; true when a screen changed. */
  private val onStill: (Boolean) -> Unit,
) {
  private val main = Handler(Looper.getMainLooper())
  private val log = MotionLog()
  private val lists = ScrollWatch(log, ::windowBox) { capture.hides(it, capture.watched) }
  private val touches = TouchWatch(log, clock::wallOf) { capture.hiddenSpots(it, capture.watched) }
  private val screens = ScreenWatch(log, touches)
  private var off = false

  /** When the message that looks whether everything stopped is due; null when none waits. */
  private var stillAtMs: Long? = null

  /** Whether that message is the second one, as the first came too late to be sure. */
  private var lookingAgain = false

  /** Whether something is on the move: a picture taken now is of the last frame, not of this instant. */
  val moving: Boolean @Synchronized get() = !off && (lists.moving || screens.active)

  /** How much of itself the most scrolled list moved since the last picture; null when none moves. */
  val travelled: Double? @Synchronized get() = if (off) null else lists.travelled

  /** For how long a screen has been coming or going; null when a picture taken now would not show two of them half way. */
  val screenMovingMs: Long? @Synchronized get() = if (off) null else screens.holdsFor(now())

  /** Right after a frame made for [frameMs] on the app's clock and [atMs] on the one of the pictures. */
  fun onFrame(decor: View, frameMs: Long, atMs: Long) = guarded {
    if (decor.width <= 0 || decor.height <= 0) return@guarded
    lists.onFrame(atMs, decor)
    screens.onFrame(decor, frameMs, atMs, lists.movedNow)
    awaitStillness()
  }

  /**
   * Somebody looks again, at [atMs]: the lists that are not where they were jumped there meanwhile,
   * and the next picture shows them so.
   */
  fun back(decor: View, atMs: Long) = guarded {
    if (decor.width <= 0 || decor.height <= 0) return@guarded
    lists.onFrame(atMs, decor)
    awaitStillness()
  }

  fun onLists(found: List<ViewGroup>) = guarded { lists.found(found) }

  /** [event] on a window whose root is [decor]. */
  fun onTouch(decor: View, event: MotionEvent) = guarded {
    touches.onTouch(decor, event)
    // The finger that held a screen half way may have let it go.
    awaitStillness()
  }

  /** A picture was just taken: distances count from here. */
  fun pictured() = guarded { lists.pictured() }

  /** The movements since [sinceMs], timed from [originMs], as the report carries them; null without any. */
  fun json(originMs: Long, sinceMs: Long): String? = try {
    // Written from a copy: the app never waits for it.
    synchronized(this) { if (off) null else log.copy() }?.json(originMs, sinceMs)
  } catch (_: Throwable) {
    null
  }

  /** Lets go of whatever is moving; what was measured stays. */
  fun rest() = guarded {
    touches.rest()
    lists.rest()
    screens.rest()
  }

  fun clear() {
    rest()
    guarded { log.clear() }
  }

  private val still = Runnable {
    var stopped = false
    var changed = false
    guarded {
      val lateMs = SystemClock.uptimeMillis() - (stillAtMs ?: 0L)
      stillAtMs = null
      // The app was busy: the frame it owes may be right behind this message. An app that always is
      // gets no third one: what moves has to end some time.
      lookingAgain = lateMs > LATE_MS && !lookingAgain
      if (lookingAgain) return@guarded lookAt(SystemClock.uptimeMillis() + STILL_MS / 2)
      val now = now()
      stopped = lists.settle(now)
      if (screens.active) {
        changed = screens.settle(now)
        stopped = stopped || !screens.active
      }
      awaitStillness()
    }
    if (stopped) onStill(changed)
  }

  /** One message waits for the end while something moves, or may go on; none once everything rests. */
  private fun awaitStillness() {
    val due = listOfNotNull(lists.dueMs, screens.dueMs).minOrNull() ?: return
    val at = SystemClock.uptimeMillis() + (due - now()).coerceIn(1, LONGEST_MOVE_MS)
    // The one that waits comes first, and it looks again.
    if (stillAtMs?.let { it <= at } != true) lookAt(at)
  }

  private fun lookAt(uptimeMs: Long) {
    main.removeCallbacks(still)
    stillAtMs = uptimeMs
    main.postAtTime(still, uptimeMs)
  }

  private fun now() = clock.wallOf(SystemClock.uptimeMillis())

  @Synchronized
  private fun guarded(block: () -> Unit) {
    if (off) return
    try {
      block()
    } catch (_: Throwable) {
      off = true
    }
  }

  private companion object {
    /** Two frames. */
    const val LATE_MS = 33L
  }
}
