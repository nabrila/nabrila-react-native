package com.nabrila.reactnative

import android.app.Activity
import android.graphics.Bitmap
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewTreeObserver
import com.nabrila.core.ReplayBuffer
import com.nabrila.core.ReplayFrame
import com.nabrila.core.Signals
import java.io.ByteArrayOutputStream
import java.util.concurrent.Executor

/** How the replay records; the same options and defaults as `NabrilaReplay` in the Flutter SDK. */
internal class ReplayConfig(
  val frameIntervalMs: Long = 1000,
  val maxFrames: Int = 120,
  val maxMemoryBytes: Int = 4_000_000,
  val maxSide: Int = 960,
  val imageQuality: Int = 45,
  val videoQuality: Double = 0.5,
  val maskAllText: Boolean = false,
  val maskAllImages: Boolean = false,
)

/**
 * Keeps the last moments of the app as small masked JPEGs, in memory. It copies the app's own
 * window (`PixelCopy`, through [ScreenCapture]), so the phone asks for no permission and nothing
 * outside the app is seen. A picture is taken at most once per interval and only when something was
 * drawn since the last one, so an idle app costs nothing. Masks are painted on the copy, never on
 * screen. Frames never touch the disk or the network until a report takes them.
 *
 * [start], [stop], [pause] and [resume] run on the main thread; the buffer is read from any thread.
 */
internal class ReplayRecorder(
  private val capture: ScreenCapture,
  private val activity: () -> Activity?,
  private val worker: Executor,
  private val clock: () -> Long = System::currentTimeMillis,
  /** Reads what the phone says (heat, memory, disk); null records at the configured rate and size. */
  private val signals: (() -> Signals)? = null,
) {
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
  @Volatile private var busy = false
  @Volatile private var dirty = true
  private var watched: View? = null
  private val onDraw = ViewTreeObserver.OnDrawListener { dirty = true }
  private val tick = object : Runnable {
    override fun run() {
      val current = config ?: return
      val adapt = adaptation
      handler.postDelayed(this, (adapt?.mode()?.intervalMs ?: current.frameIntervalMs).coerceAtLeast(100L))
      // The system read never runs on the main thread, and at most every few seconds.
      if (adapt != null) {
        try {
          worker.execute { adapt.refreshIfDue() }
        } catch (_: Throwable) {
          // Executor already shut down during invalidate(): never crash the main thread.
        }
      }
      takeFrame(current, adapt)
    }
  }

  val running get() = config != null

  /** Safe to repeat: a second start while running changes nothing. */
  fun start(options: ReplayConfig) {
    if (config != null) return
    config = options
    synchronized(lock) {
      generation++
      buffer = ReplayBuffer(options.maxFrames, options.maxMemoryBytes)
    }
    adaptation = signals?.let { ReplayAdaptation(options.frameIntervalMs, it, clock) }
    paused = false
    dirty = true
    handler.postDelayed(tick, options.frameIntervalMs.coerceAtLeast(100L))
  }

  fun stop() {
    config = null
    adaptation = null
    handler.removeCallbacks(tick)
    unwatch()
    spare.clear()
    synchronized(lock) {
      generation++
      buffer = null
    }
  }

  /** Stops taking frames (while a report is open) and keeps them. */
  fun pause() {
    paused = true
    spare.clear()
  }

  fun resume() {
    paused = false
    dirty = true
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

  private fun takeFrame(options: ReplayConfig, adapt: ReplayAdaptation?) {
    val mode = adapt?.mode()
    if (mode?.paused == true) return
    val act = activity()
    val decor = act?.window?.decorView
    if (paused || busy || act == null || decor == null || !decor.hasWindowFocus()) return
    watch(decor)
    if (!dirty && synchronized(lock) { (buffer?.size ?: 0) > 0 }) return
    // Never above 1x density: the replay needs the layout, not the sharpness.
    val density = act.resources.displayMetrics.density.coerceAtLeast(1f)
    val base = minOf(options.maxSide.toDouble(), maxOf(decor.width, decor.height) / density.toDouble())
    val side = (base * (mode?.scale ?: 1.0)).toInt().coerceAtLeast(MIN_SIDE)
    dirty = false
    busy = true
    val gen = synchronized(lock) { generation }
    val epoch = spare.epoch()
    val cost = MainCost { ms -> adapt?.captured(ms) }
    val mainNs = capture.start(act, side, MaskOptions(options.maskAllText, options.maskAllImages), reuse = { w, h -> spare.take(w, h) }) { bitmap, _ ->
      if (bitmap == null) {
        busy = false
      } else {
        // What the app felt: only the main thread's share (reading the views and asking for the
        // copy), not the wait for the copy nor the painting, which run on the capture thread.
        cost.succeeded()
        try {
          worker.execute {
            try {
              store(bitmap, options, gen)
            } finally {
              // Back to the spare only after its JPEG is written; stop/pause since then frees it.
              spare.give(bitmap, epoch)
              busy = false
            }
          }
        } catch (_: Throwable) {
          bitmap.recycle()
          busy = false
        }
      }
    }
    cost.measured(mainNs / 1_000_000)
  }

  private fun store(bitmap: Bitmap, options: ReplayConfig, expectedGeneration: Long) {
    try {
      val out = ByteArrayOutputStream(32 * 1024)
      if (!bitmap.compress(Bitmap.CompressFormat.JPEG, options.imageQuality, out)) return
      val frame = ReplayFrame(clock(), out.toByteArray(), bitmap.width, bitmap.height)
      synchronized(lock) {
        if (generation == expectedGeneration) buffer?.add(frame)
      }
    } catch (_: Throwable) {
      // A frame that fails is a frame missing, never a crash.
    }
  }

  private fun watch(decor: View) {
    if (watched === decor) return
    unwatch()
    if (decor.viewTreeObserver.isAlive) {
      decor.viewTreeObserver.addOnDrawListener(onDraw)
      watched = decor
    }
  }

  private fun unwatch() {
    watched?.let { if (it.viewTreeObserver.isAlive) it.viewTreeObserver.removeOnDrawListener(onDraw) }
    watched = null
  }

  private companion object {
    const val MIN_SIDE = 120
  }
}
