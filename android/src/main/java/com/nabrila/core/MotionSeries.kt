package com.nabrila.core

/**
 * Values over time, kept with as few points as they need: a point goes away while the straight line
 * between its neighbours passes within [tolerance] of it. A finger held still costs two points and a
 * fling about twenty, and whoever draws straight lines between the points gets the movement back.
 *
 * The same rule as `motion_series.dart` (Flutter) and `MotionSeries.swift` (iOS): the cases of
 * `motion.json` are the ones the three must answer alike, number for number. Not thread-safe.
 */
internal class MotionSeries(private vararg val tolerance: Int) {
  private val width = tolerance.size + 1

  /** Time of the first point, in ms. Only for a series that is not empty, like [endMs] and [last]. */
  var startMs = 0L
    private set

  /** `[t, v0, v1, …]` of each point kept, one after the other; `t` counts from [startMs]. */
  private var points = IntArray(8 * width)
  private var used = 0

  /**
   * The slopes, per value, of the lines that start at the last point kept and pass close enough to
   * every point seen after it.
   */
  private val low = DoubleArray(tolerance.size) { Double.NEGATIVE_INFINITY }
  private val high = DoubleArray(tolerance.size) { Double.POSITIVE_INFINITY }

  /** The newest point, not kept yet. */
  private val newest = IntArray(width)
  private var pending = false

  val isEmpty get() = used == 0

  /** Points kept so far. */
  val size get() = used / width

  /** Whether every point kept has the values of the first one. */
  val still get() = (width until used).all { it % width == 0 || points[it] == points[it - width] }

  /** Time of the newest point, in ms. */
  val endMs get() = startMs + if (pending) newest[0] else points[used - width]

  /** The newest value number [i]. */
  fun last(i: Int): Int = if (pending) newest[i + 1] else points[used - width + i + 1]

  /**
   * Value number [i] at [t] ms on the straight lines between the points, as whoever draws them has
   * it: still before the first one and after the newest.
   */
  fun at(t: Long, i: Int): Double {
    var later = endMs
    var to = last(i)
    if (t >= later) return to.toDouble()
    for (point in used - width downTo 0 step width) {
      val time = startMs + points[point]
      val value = points[point + i + 1]
      if (t >= time) return value + (to.toDouble() - value) * (t - time) / (later - time)
      later = time
      to = value
    }
    return to.toDouble()
  }

  /** Adds the [values] at [t] ms. A point that is not newer than the last one is ignored: time never goes back. */
  fun add(t: Long, vararg values: Int) {
    if (values.size != tolerance.size) return
    if (used == 0) {
      startMs = t
      values.copyInto(newest, 1)
      return keepNewest()
    }
    if (t <= endMs || t - startMs > Int.MAX_VALUE) return
    val at = (t - startMs).toInt()
    if (pending && !fits(at, values)) keepNewest()
    val from = used - width
    val since = (at - points[from]).toDouble()
    for (i in tolerance.indices) {
      val step = values[i].toDouble() - points[from + i + 1]
      low[i] = maxOf(low[i], (step - tolerance[i]) / since)
      high[i] = minOf(high[i], (step + tolerance[i]) / since)
      newest[i + 1] = values[i]
    }
    newest[0] = at
    pending = true
  }

  /**
   * [add], for what is read as it is shown. With more than [LOOK_MS] since the last time nothing new
   * was shown, so it stood still until now: a finger that waits half way, or an app that freezes, is
   * seen as it was and not as a slow drift.
   */
  fun look(t: Long, vararg values: Int) {
    if (!isEmpty && t - endMs > LOOK_MS) add(t - 1, *IntArray(tolerance.size, ::last))
    add(t, *values)
  }

  /** Keeps the newest point: nothing else is coming. */
  fun close() {
    if (pending) keepNewest()
  }

  /**
   * A new series with the points of this one and then those of [next], both closed; null when [next]
   * did not begin after this one ended. Neither of the two changes: a report may be reading them.
   */
  fun followedBy(next: MotionSeries): MotionSeries? {
    if (isEmpty || next.isEmpty || next.startMs <= endMs || next.endMs - startMs > Int.MAX_VALUE) return null
    val both = MotionSeries(*tolerance)
    both.startMs = startMs
    both.points = points.copyOf(used + next.used)
    next.points.copyInto(both.points, used, 0, next.used)
    both.used = used + next.used
    val later = (next.startMs - startMs).toInt()
    for (at in used until both.used step width) both.points[at] += later
    return both
  }

  /**
   * `[t, v0, …, Δt, Δv0, …]`: the first point, with its time counted from [originMs], and then what
   * each one adds to the one before.
   */
  fun numbers(originMs: Long): LongArray = LongArray(used) { at ->
    when {
      at >= width -> points[at].toLong() - points[at - width]
      at == 0 -> startMs - originMs
      else -> points[at].toLong()
    }
  }

  private fun fits(at: Int, values: IntArray): Boolean {
    val from = used - width
    val since = (at - points[from]).toDouble()
    for (i in tolerance.indices) {
      val slope = (values[i].toDouble() - points[from + i + 1]) / since
      if (slope < low[i] || slope > high[i]) return false
    }
    return true
  }

  private fun keepNewest() {
    if (used == points.size) points = points.copyOf(points.size * 2)
    newest.copyInto(points, used)
    used += width
    pending = false
    low.fill(Double.NEGATIVE_INFINITY)
    high.fill(Double.POSITIVE_INFINITY)
  }

  private companion object {
    /** Longest wait between two looks at something that is on the move: a few frames. */
    const val LOOK_MS = 40L
  }
}
