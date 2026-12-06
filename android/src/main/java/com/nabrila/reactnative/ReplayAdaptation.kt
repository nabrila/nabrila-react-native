package com.nabrila.reactnative

import com.nabrila.core.ReplayGovernor
import com.nabrila.core.ReplayMode
import com.nabrila.core.Signals

/**
 * Joins the shared [ReplayGovernor] with the phone's [Signals] for the recorder (T-52). Captures
 * are timed by the caller and fed through [captured]; the signals are read at most once per
 * [everyMs] by [refreshIfDue], which belongs to a worker thread (a system read never runs on the
 * main thread). [mode] only combines what was already read.
 */
internal class ReplayAdaptation(
  baseIntervalMs: Long,
  private val read: () -> Signals,
  private val clock: () -> Long = System::currentTimeMillis,
  private val everyMs: Long = SIGNALS_EVERY_MS,
) {
  private val governor = ReplayGovernor(baseIntervalMs)
  private var signals = Signals()
  private var readAt = Long.MIN_VALUE

  @Synchronized
  fun captured(ms: Long) = governor.captured(ms)

  @Synchronized
  fun mode(): ReplayMode = governor.mode(signals)

  /** Reads the phone's signals when the last read is older than the rate (or `force`); true when it read. */
  fun refreshIfDue(force: Boolean = false): Boolean {
    val now = clock()
    synchronized(this) {
      if (!force && readAt != Long.MIN_VALUE && now >= readAt && now - readAt < everyMs) return false
      readAt = now
    }
    val fresh = try {
      read()
    } catch (_: Throwable) {
      Signals()
    }
    synchronized(this) { signals = fresh }
    return true
  }

  companion object {
    const val SIGNALS_EVERY_MS = 10_000L
  }
}
