package com.nabrila.reactnative

import android.app.Activity
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.view.FrameMetrics
import android.view.ViewTreeObserver
import android.view.Window
import com.nabrila.core.PhoneClass
import com.nabrila.core.ProcessUsage
import com.nabrila.core.Signals
import java.lang.ref.WeakReference
import java.util.concurrent.atomic.AtomicLongArray
import org.json.JSONArray
import org.json.JSONObject

/**
 * Measures how the app draws on this phone, for the report (architecture.md, 3.19). Android already
 * times every picture of a window and hands the times over on a thread of the SDK
 * (`OnFrameMetricsAvailableListener`), so the app's own threads do nothing for it, and with the
 * screen still nothing runs at all. What the JavaScript thread does is measured there
 * (`src/performance`), which asks for this with [read].
 *
 * [start], [stop], [attach], [detach], [pause] and [resume] run on the main thread.
 */
internal class PerformanceMeter(
  private val activity: () -> Activity?,
  private val signals: () -> Signals,
  private val phone: () -> PhoneClass,
) {
  private val log = FrameLog()
  private val samples = ArrayDeque<JSONArray>()
  private var thread: HandlerThread? = null
  private var window = WeakReference<Window>(null)
  private var on = false
  private var paused = false
  /** When a list last moved, newest over oldest: the times of a picture come some pictures later. */
  private val scrolls = AtomicLongArray(64)
  private var scrolled = 0
  @Volatile private var periodUs = 16_667L
  private var sampledNs = 0L

  private val onScroll = ViewTreeObserver.OnScrollChangedListener { scrolls.set(scrolled++ and 63, System.nanoTime()) }
  private val onFrame = Window.OnFrameMetricsAvailableListener { _, metrics, _ ->
    try {
      drawn(metrics)
    } catch (_: Throwable) {
      // Measuring the app never breaks it.
    }
  }

  /** Safe to repeat. */
  fun start() {
    on = true
    attach()
  }

  fun stop() {
    on = false
    detach()
    synchronized(log) {
      log.clear()
      samples.clear()
    }
    thread?.quitSafely()
    thread = null
  }

  /** While the report is open nothing on the screen is the app's. */
  fun pause() {
    paused = true
    detach()
  }

  fun resume() {
    paused = false
    attach()
  }

  fun attach() {
    if (!on || paused) return
    val front = activity()?.window ?: return
    if (window.get() === front) return
    detach()
    try {
      val decor = front.peekDecorView() ?: return
      @Suppress("DEPRECATION")
      val hz = front.windowManager.defaultDisplay.refreshRate
      if (hz in 20f..500f) periodUs = (1_000_000 / hz).toLong()
      val worker = thread ?: HandlerThread("nabrila-frames").also { it.start(); thread = it }
      front.addOnFrameMetricsAvailableListener(onFrame, Handler(worker.looper))
      decor.viewTreeObserver.takeIf { it.isAlive }?.addOnScrollChangedListener(onScroll)
      window = WeakReference(front)
    } catch (_: Throwable) {
      // A window without hardware drawing gives no times.
    }
  }

  fun detach() {
    val watched = window.get()
    window.clear()
    synchronized(log) { log.rest() }
    if (watched == null) return
    try {
      watched.removeOnFrameMetricsAvailableListener(onFrame)
    } catch (_: Throwable) {
      // It was already gone.
    }
    watched.peekDecorView()?.viewTreeObserver?.takeIf { it.isAlive }?.removeOnScrollChangedListener(onScroll)
  }

  /** The replay held the main thread for [ns], until now. */
  fun ownWork(ns: Long) {
    if (!on) return
    val end = System.currentTimeMillis() * 1000
    synchronized(log) { log.ownWork(end - ns / 1000, end) }
  }

  private fun drawn(metrics: FrameMetrics) {
    fun us(metric: Int) = (metrics.getMetric(metric) / 1000).coerceAtLeast(0)
    val now = System.nanoTime()
    val total = us(FrameMetrics.TOTAL_DURATION)
    // The start of the window is the start of the app, which the report tells apart.
    if (total == 0L || metrics.getMetric(FrameMetrics.FIRST_DRAW_FRAME) == 1L) return
    // Before Android 8 it is not said when a picture was asked for: it was handed over just now.
    val askedNs =
      if (Build.VERSION.SDK_INT >= 26) metrics.getMetric(FrameMetrics.INTENDED_VSYNC_TIMESTAMP) else now - total * 1000
    val frame = DrawnFrame(
      // The clock of the pictures stops while the phone sleeps: it is put on the report's right away.
      asked = System.currentTimeMillis() * 1000 - (now - askedNs) / 1000,
      total = total,
      busy = us(FrameMetrics.UNKNOWN_DELAY_DURATION),
      build = us(FrameMetrics.INPUT_HANDLING_DURATION) + us(FrameMetrics.ANIMATION_DURATION) +
        us(FrameMetrics.LAYOUT_MEASURE_DURATION) + us(FrameMetrics.DRAW_DURATION),
      raster = us(FrameMetrics.SYNC_DURATION) + us(FrameMetrics.COMMAND_ISSUE_DURATION) + us(FrameMetrics.SWAP_BUFFERS_DURATION),
      scrolling = (0 until 64).any { scrolls.get(it) in askedNs..askedNs + total * 1000 },
    )
    synchronized(log) { log.add(frame, periodUs) }
    if (now - sampledNs >= SAMPLE_GAP_NS) sample(now)
  }

  /** How the phone is doing. Off the main thread. */
  private fun sample(now: Long) {
    sampledNs = now
    val use = ProcessUsage.read()
    val said = signals()
    val row = JSONArray()
      .put(System.currentTimeMillis()).put(use.cpuMicros ?: -1L).put(use.memoryBytes ?: -1L)
      .put(said.thermal).put(if (said.powerSave) 1 else 0).put(if (said.lowMemory) 1 else 0)
    synchronized(log) {
      samples.addLast(row)
      while (samples.size > 40) samples.removeFirst()
    }
  }

  /** What was measured, as JSON; empty while off. Off the main thread. */
  fun read(): String {
    if (!on) return ""
    val now = System.nanoTime()
    if (now - sampledNs >= 1_000_000_000L) sample(now)
    val out = JSONObject()
      .put("pictures", true)
      .put("hz", Math.round(1_000_000.0 / periodUs))
      .put("phoneClass", phone().name.lowercase())
    ProcessUsage.read().ageMicros?.let { out.put("startedAt", System.currentTimeMillis() - it / 1000) }
    synchronized(log) {
      log.json().forEach { (name, value) -> out.put(name, value) }
      out.put("phone", JSONArray(samples.toList()))
    }
    return out.toString()
  }

  private companion object {
    const val SAMPLE_GAP_NS = 10_000_000_000L
  }
}
