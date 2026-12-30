package com.nabrila.reactnative

import android.app.Activity
import android.graphics.Bitmap
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.Choreographer
import android.view.MotionEvent
import android.view.View
import android.view.ViewTreeObserver
import android.view.Window
import com.nabrila.core.PaceStore
import com.nabrila.core.PhoneClass
import com.nabrila.core.ReplayBuffer
import com.nabrila.core.ReplayFrame
import com.nabrila.core.Signals
import java.io.ByteArrayOutputStream
import java.lang.ref.WeakReference
import java.util.concurrent.Executor

/** How the replay records; the same options and defaults as `NabrilaReplay` in the Flutter SDK. */
internal class ReplayConfig(
  val frameIntervalMs: Long = 1000,
  val maxFrames: Int = 120,
  val maxMemoryBytes: Int = 6_000_000,
  val maxSide: Int = 1440,
  val imageQuality: Int = 45,
  val maskAllText: Boolean = false,
  val maskAllImages: Boolean = false,
)

/** Pictures are never above this density: past it they weigh more and show nothing else. */
internal const val MOST_DENSITY = 1.5

/**
 * Longest side of a picture, in pixels, of a window whose own is [longestPx] on a screen of
 * [density]. [scale] is the share of that size the governor chose. Same as in the Flutter SDK.
 */
internal fun pictureSide(longestPx: Int, density: Double, maxSide: Int, scale: Double): Int {
  val real = density.coerceAtLeast(1.0)
  return (minOf(longestPx / real * minOf(real, MOST_DENSITY), maxSide.toDouble()) * scale).toInt()
}

/**
 * Keeps the last moments of the app as small masked JPEGs, in memory. It copies the app's own
 * window (`PixelCopy`, through [ScreenCapture]), so the phone asks for no permission and nothing
 * outside the app is seen. Masks are painted on the copy, never on screen. Frames never touch the
 * disk or the network until a report takes them.
 *
 * The pictures show the screens at rest and [ReplayMotion] measures what happens between them. A
 * picture is taken only when something was drawn since the last one, at the pace [ReplayPace] says:
 * more often after a tap, and by the distance it covers for a list on the move. While a screen is
 * moving none is taken, and one is as soon as it stops. Nothing runs while the app is still: it is
 * what the app draws, and the finger, that wake this up.
 *
 * [start], [stop], [attach] and [detach] run on the main thread; the rest, on any.
 */
internal class ReplayRecorder(
  private val capture: ScreenCapture,
  private val activity: () -> Activity?,
  private val worker: Executor,
  private val clock: () -> Long = System::currentTimeMillis,
  /** Reads what the phone says (heat, memory, disk); null records at the configured rate and size. */
  private val signals: (() -> Signals)? = null,
  private val phone: () -> PhoneClass = { PhoneClass.NORMAL },
  /** Where what the governor learns about the phone is kept, if anywhere. */
  private val paces: PaceStore? = null,
) {
  /** Told how long, in ns, a picture has just held the main thread. */
  var onOwnWork: ((Long) -> Unit)? = null
  private val handler = Handler(Looper.getMainLooper())
  /** The one spare picture between frames; freed by stop and pause. */
  private val spare = ReusePool<Bitmap>(
    { if (it.isRecycled) -1 to -1 else it.width to it.height },
    { it.recycle() },
  )
  private val lock = Any()
  private var config: ReplayConfig? = null
  private var buffer: ReplayBuffer? = null
  /** Incremented on start/stop so an in-flight JPEG encode from an earlier session is dropped. */
  private var generation = 0L
  @Volatile private var adaptation: ReplayAdaptation? = null
  @Volatile private var paused = false
  /** Counts what stopped the pictures, so that a [resume] asked for before it does nothing. */
  private var pauses = 0
  @Volatile private var busy = false
  @Volatile private var dirty = true
  /** One more attempt for a failed copy, even if the app draws nothing else. Main thread. */
  private var retryCopy = false
  private val hold = TransitionHold(stepMs = 50, limitMs = LONGEST_HOLD_MS)
  /** Times a frame was due and none was taken because a screen was moving. */
  @Volatile var skippedFrozen = 0
    private set
  private val frameClock = FrameClock(clock, SystemClock::uptimeMillis)
  /** When the frame on screen was made, on the clock of the pictures. */
  private var frameAtMs = 0L
  private val motion = ReplayMotion(capture, frameClock, ::stopped)
  private var pace = ReplayPace(MIN_INTERVAL_MS)
  private val retry = Runnable {
    if (capture.darkInMs > 0) {
      // It is a finger that lit something, not a screen on the move: it is known when that goes out.
      hold.clear()
      wake()
    } else {
      config?.let { takeFrame(it, adaptation) }
    }
  }
  private val check = Runnable {
    checkAtMs = Long.MAX_VALUE
    wake(here = true)
  }
  /** When [check] is due, so that a frame drawn before then has nothing to do. */
  private var checkAtMs = Long.MAX_VALUE

  /** Safe to repeat: a second start while running changes nothing. */
  fun start(options: ReplayConfig) {
    if (config != null) return
    config = options
    synchronized(lock) {
      generation++
      buffer = ReplayBuffer(options.maxFrames, options.maxMemoryBytes)
    }
    adaptation = signals?.let { ReplayAdaptation(options.frameIntervalMs, it, clock, phone = phone, paces = paces) }
    adaptation?.let { inBackground { it.begin() } }
    dirty = true
    retryCopy = false
    hold.clear()
    capture.watched = MaskOptions(options.maskAllText, options.maskAllImages)
    capture.onFrame = ::drawn
    capture.onLists = motion::onLists
    capture.onTouch = ::touched
    capture.onFocus = ::focusChanged
    pace = ReplayPace(options.frameIntervalMs.coerceAtLeast(MIN_INTERVAL_MS))
    // The first picture comes after a whole interval: the app is still opening.
    pace.asked(clock())
    look()
    hush()
    resume()
  }

  /** An activity came to the front, and it may not be the one that was there. */
  fun attach() {
    if (config == null) return
    look()
    backInFront()
  }

  /** The app is no longer in front: what was moving ends here, not when somebody comes back. */
  fun detach() {
    stopWatchingDialog()
    motion.rest()
    remember()
  }

  /** What the phone kept up with, for the next run. */
  private fun remember() {
    adaptation?.let { inBackground { it.save() } }
  }

  /** The system and the disk are never read on the main thread. */
  private fun inBackground(work: () -> Unit) {
    try {
      worker.execute(work)
    } catch (_: Throwable) {
      // Executor already shut down during invalidate(): never crash the main thread.
    }
  }

  private fun look() = capture.watch(activity())

  fun stop() {
    hush()
    remember()
    config = null
    adaptation = null
    handler.removeCallbacks(check)
    handler.removeCallbacks(retry)
    checkAtMs = Long.MAX_VALUE
    capture.onFrame = null
    capture.onLists = null
    capture.onTouch = null
    capture.onFocus = null
    stopWatchingDialog()
    capture.watched = MaskOptions()
    motion.clear()
    spare.clear()
    synchronized(lock) {
      generation++
      buffer = null
    }
  }

  /** Stops taking frames (while a report is open) and keeps them. */
  fun pause() {
    hush()
    handler.removeCallbacks(retry)
    spare.clear()
    motion.rest()
    remember()
  }

  private fun hush() = synchronized(lock) {
    pauses++
    paused = true
  }

  /** Takes frames again, once the screens of the report are gone. */
  fun resume() {
    val asked = synchronized(lock) { pauses }
    handler.post { resumeWithoutReport(asked, clean = 0) }
  }

  /**
   * The report is let go of before React Native takes its screens away, and a copy shows the last
   * frame drawn: it takes a whole one without them, which is over when the second begins. Main thread.
   */
  private fun resumeWithoutReport(asked: Int, clean: Int) {
    if (synchronized(lock) { asked != pauses }) return
    val decor = activity()?.window?.decorView
    if (clean < CLEAN_FRAMES) {
      val next = if (decor != null && capture.showsReport(decor)) 0 else clean + 1
      return Choreographer.getInstance().postFrameCallback { resumeWithoutReport(asked, next) }
    }
    synchronized(lock) { if (asked == pauses) paused = false else return }
    dirty = true
    hold.clear()
    frameAtMs = clock()
    decor?.let { motion.back(it, frameAtMs) }
    wake()
  }

  /**
   * Whether a video may be written now: with little free disk the report goes without one. Reads
   * the disk afresh; call it off the main thread.
   */
  fun videoAllowed(): Boolean {
    val adapt = adaptation ?: return true
    adapt.refreshIfDue(force = true)
    return adapt.mode().videoAllowed
  }

  /** The frames kept right now, oldest first; empty when not recording. */
  fun snapshot(): List<ReplayFrame> = synchronized(lock) { buffer?.snapshot() ?: emptyList() }

  /** How the app moved since [sinceMs], timed from [originMs], as JSON; null when nothing did. */
  fun motionSince(originMs: Long, sinceMs: Long): String? = motion.json(originMs, sinceMs)

  /** When something held the replay back since [sinceMs], timed from [originMs], as JSON; null when nothing did. */
  fun heldSince(originMs: Long, sinceMs: Long): String? = adaptation?.held(originMs, sinceMs)

  /** The app drew a frame. A picture that is due is taken right here, while that frame is the last one. */
  private fun drawn(decor: View, frameMs: Long) {
    if (paused) return
    dirty = true
    frameAtMs = frameClock.wallOf(frameMs)
    if (phoneNeedsRest()) motion.rest() else motion.onFrame(decor, frameMs, frameAtMs)
    pace.painted(frameAtMs)
    wake(here = true)
  }

  private fun phoneNeedsRest() = adaptation?.mode()?.paused == true

  private fun touched(window: Window, event: MotionEvent) {
    if (paused) return
    if (phoneNeedsRest()) return motion.rest()
    motion.onTouch(window.decorView, event)
    if (event.actionMasked == MotionEvent.ACTION_MOVE) return
    // One on a mask asks for no picture: it would show what it lit.
    val came = event.actionMasked == MotionEvent.ACTION_DOWN || event.actionMasked == MotionEvent.ACTION_POINTER_DOWN
    if (came) pace.interaction(clock(), tap = !capture.pressing)
    // Once it leaves, it is known when what it lit goes out.
    wake()
  }

  /** The network just answered the app: what it draws next is worth a picture. Main thread. */
  fun answered() {
    if (config == null || paused) return
    pace.answered(clock())
    wake()
  }

  /** What was moving has stopped; [screen], when it was a screen that came or left. */
  private fun stopped(screen: Boolean) {
    if (screen) pace.interaction(clock(), tap = false)
    pace.settled()
    wake()
  }

  private val dialogFrames = FrameWatch { _, _ ->
    dirty = true
    pace.painted(clock())
    wake()
  }
  private var dialogRoot = WeakReference<View>(null)
  private val dialogFocus = ViewTreeObserver.OnWindowFocusChangeListener { focusChanged() }
  private val checkFocus = Runnable {
    val act = activity() ?: return@Runnable
    if (config != null && inFront(act)) backInFront()
  }

  private fun stopWatchingDialog() {
    dialogRoot.get()?.viewTreeObserver?.let { if (it.isAlive) it.removeOnWindowFocusChangeListener(dialogFocus) }
    dialogRoot.clear()
    dialogFrames.unwatch()
    handler.removeCallbacks(checkFocus)
  }

  private fun focusChanged() {
    // The old window can lose focus before the new one receives it.
    handler.removeCallbacks(checkFocus)
    handler.post(checkFocus)
  }

  private fun inFront(activity: Activity): Boolean {
    val focused = activity.window.decorView.hasWindowFocus()
    val roots = if (focused) emptyList() else dialogsOf(activity)
    val dialog = roots.lastOrNull { it.hasWindowFocus() } ?: roots.lastOrNull()
    if (dialogRoot.get() !== dialog) {
      stopWatchingDialog()
      if (dialog != null) {
        dialogRoot = WeakReference(dialog)
        dialog.viewTreeObserver.addOnWindowFocusChangeListener(dialogFocus)
        dialogFrames.watch(dialog)
      }
    }
    return focused || dialog?.hasWindowFocus() == true
  }

  /** A window gained focus: it may show a different screen. */
  private fun backInFront() {
    dirty = true
    hold.clear()
    pace.interaction(clock(), tap = false)
    wake()
  }

  private fun dueIn() = pace.dueIn(clock(), intervalMs(), motion.travelled)

  private fun intervalMs() =
    (adaptation?.mode()?.intervalMs ?: config?.frameIntervalMs ?: 0L).coerceAtLeast(MIN_INTERVAL_MS)

  /**
   * When there is something to take a picture of, sees that it is taken when it is due and nothing is
   * lit in a mask: right now, if so and nobody waits for this call ([here]). Main thread.
   */
  private fun wake(here: Boolean = false) {
    val options = config ?: return
    if (paused || busy || !(dirty || pace.anchor || retryCopy)) return
    val waitMs = maxOf(dueIn(), capture.darkInMs)
    if (here && waitMs == 0L) return take(options)
    val at = SystemClock.uptimeMillis() + waitMs
    // One is coming before, and it looks again.
    if (at >= checkAtMs) return
    handler.removeCallbacks(check)
    checkAtMs = at
    handler.postAtTime(check, at)
  }

  private fun take(options: ReplayConfig) {
    // Half way between two screens there is nothing worth keeping: it is taken once they stop.
    motion.screenMovingMs?.let { ms ->
      // The capture goes on with the same wait should an animation still hold it back afterwards.
      hold.begin(SystemClock.uptimeMillis() - ms)
      skippedFrozen++
      return
    }
    val adapt = adaptation
    // At most every few seconds. A phone that is better by now has a picture pending.
    if (adapt != null) inBackground { if (adapt.refreshIfDue()) handler.post { wake() } }
    takeFrame(options, adapt)
  }

  private fun takeFrame(options: ReplayConfig, adapt: ReplayAdaptation?) {
    if (paused || busy) return
    val mode = adapt?.mode()
    // The one of this session: another start brings another.
    val pace = pace
    // A tap marks its moment: its picture stays even when it looks like the last one.
    val keep = pace.anchor
    pace.asked(clock(), intervalMs(), motion.travelled)
    val act = activity()
    val decor = act?.window?.decorView
    if (mode?.paused == true || act == null || decor == null || !inFront(act)) return
    val density = act.resources.displayMetrics.density.toDouble()
    val side = pictureSide(maxOf(decor.width, decor.height), density, options.maxSide, mode?.scale ?: 1.0).coerceAtLeast(MIN_SIDE)
    val canRetry = dirty || !retryCopy
    retryCopy = false
    dirty = false
    busy = true
    val gen = synchronized(lock) { generation }
    val epoch = spare.epoch()
    val cost = MainCost { ms -> adapt?.captured(ms) }
    // What is on the move is where the last frame left it, not where it is by now.
    val atMs = if (motion.moving) frameAtMs else clock()
    val changedAtMs = pace.changedBy(atMs, synchronized(lock) { buffer?.lastAtMs }, capture.pressedAtMs?.let(frameClock::wallOf))
    fun failed() {
      handler.post {
        busy = false
        if (this.pace === pace && config != null && !paused && canRetry) {
          retryCopy = true
          if (keep) pace.again()
        }
        wake()
      }
    }
    val mainNs = capture.start(
      act, side, capture.watched,
      reuse = { w, h -> spare.take(w, h) },
      // A screen that never stops animating must not stop the replay when it takes nothing hidden with it.
      evenIfAnimating = hold.expired(SystemClock.uptimeMillis()),
      onRecheck = { ns ->
        cost.add(ns / 1e6)
        onOwnWork?.invoke(ns)
      },
    ) { bitmap, error ->
      if (bitmap == null) {
        if (error is ScreenMoving) {
          busy = false
          handler.post { retryWhenStill(keep) }
        } else {
          failed()
        }
      } else {
        // What the app felt: only the main thread's share (reading the views and asking for the
        // copy), not the wait for the copy nor the painting, which run on the capture thread.
        cost.succeeded()
        // Boxes of a screen that is already gone: take another once it has passed.
        if (capture.coveredThePast) dirty = true
        try {
          worker.execute {
            try {
              store(bitmap, options, gen, atMs, changedAtMs, keep)
            } finally {
              // Back to the spare only after its JPEG is written; stop/pause since then frees it.
              spare.give(bitmap, epoch)
              busy = false
              // Something may have been drawn meanwhile.
              handler.post { wake() }
            }
          }
        } catch (_: Throwable) {
          bitmap.recycle()
          failed()
        }
      }
    }
    motion.pictured()
    cost.measured(mainNs / 1e6)
    onOwnWork?.invoke(mainNs)
    if (!capture.moving) hold.clear()
  }

  /** The next frame as soon as the screen is still, not a whole interval later. Main thread. */
  private fun retryWhenStill(keep: Boolean) {
    if (config == null || paused) return
    dirty = true
    skippedFrozen++
    if (keep) pace.again()
    val delay = hold.retryIn(SystemClock.uptimeMillis()) ?: return wake()
    handler.removeCallbacks(retry)
    handler.postDelayed(retry, delay)
  }

  private fun store(bitmap: Bitmap, options: ReplayConfig, expectedGeneration: Long, atMs: Long, changedAtMs: Long?, keep: Boolean) {
    try {
      val out = ByteArrayOutputStream(32 * 1024)
      if (!bitmap.compress(Bitmap.CompressFormat.JPEG, options.imageQuality, out)) return
      val frame = ReplayFrame(atMs, out.toByteArray(), bitmap.width, bitmap.height, changedAtMs = changedAtMs)
      synchronized(lock) {
        if (generation == expectedGeneration) buffer?.add(frame, keep)
      }
    } catch (_: Throwable) {
      // A frame that fails is a frame missing, never a crash.
    }
  }

  private companion object {
    const val MIN_SIDE = 120
    /** Looks at the screen, a frame apart, that have to find no report. */
    const val CLEAN_FRAMES = 2
    const val MIN_INTERVAL_MS = 100L
  }
}
