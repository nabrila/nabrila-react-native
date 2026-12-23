package com.nabrila.reactnative

import com.nabrila.core.PaceLog
import com.nabrila.core.PaceStore
import com.nabrila.core.PhoneClass
import com.nabrila.core.ReplayGovernor
import com.nabrila.core.ReplayMode
import com.nabrila.core.Signals

/**
 * Joins the shared [ReplayGovernor] with the phone's [Signals] for the recorder (T-52). Captures
 * are timed by the caller and fed through [captured]; the signals are read at most once per
 * [everyMs] by [refreshIfDue]. It also keeps what the governor learns about the phone for the next
 * run ([begin], [save]) and when something held the replay back, for the report ([held]).
 *
 * [refreshIfDue], [begin] and [save] read the system or the disk: they belong to a worker thread,
 * never to the main one. [mode] only answers what was already decided.
 */
internal class ReplayAdaptation(
  baseIntervalMs: Long,
  private val read: () -> Signals,
  private val clock: () -> Long = System::currentTimeMillis,
  private val everyMs: Long = SIGNALS_EVERY_MS,
  private val phone: () -> PhoneClass = { PhoneClass.NORMAL },
  /** Where what it learns about the phone is kept, if anywhere. */
  private val paces: PaceStore? = null,
) {
  private val governor = ReplayGovernor(baseIntervalMs)
  private val log = PaceLog()
  private var signals = Signals()
  private var readAt = Long.MIN_VALUE
  private var mode = governor.mode(signals)

  /**
   * Tells the governor where a phone like this one begins. It does not hold up the first pictures:
   * they count more than what is remembered.
   */
  fun begin() {
    val kind = phone()
    val last = paces?.load()
    synchronized(this) {
      governor.begin(kind, last)
      decide()
    }
  }

  /** Keeps what the phone kept up with, once there is something to keep. */
  fun save() {
    val learned = synchronized(this) { governor.pace } ?: return
    paces?.save(learned)
  }

  @Synchronized
  fun captured(ms: Double) {
    governor.captured(ms, signals)
    decide()
  }

  @Synchronized
  fun mode(): ReplayMode = mode

  /**
   * Every stretch since [sinceMs] in which something held the replay back, timed from [originMs], as
   * JSON; null when nothing did.
   */
  @Synchronized
  fun held(originMs: Long, sinceMs: Long): String? = log.json(originMs, sinceMs, clock())

  private fun decide() {
    mode = governor.mode(signals)
    log.note(clock(), mode)
  }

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
    synchronized(this) {
      signals = fresh
      decide()
    }
    return true
  }

  companion object {
    const val SIGNALS_EVERY_MS = 10_000L
  }
}
