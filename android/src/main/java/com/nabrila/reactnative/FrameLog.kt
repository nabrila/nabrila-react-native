package com.nabrila.reactnative

import org.json.JSONArray
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min

/** One picture the app drew, in microseconds. [asked] is the refresh it was meant for. */
internal class DrawnFrame(
  val asked: Long,
  /** From [asked] until it was handed to the screen. */
  val total: Long,
  /** The app's thread was busy with something else and the picture waited. */
  val busy: Long,
  /** Input, animations, layout and recording of the views. */
  val build: Long,
  /** Turning it into pixels. */
  val raster: Long,
  val scrolling: Boolean,
)

/**
 * How late each picture reached the screen, the way a person sees it, and only the newest of it
 * (architecture.md, 3.19; the same rules as `frame_judge.dart` in the Flutter SDK). While something
 * moves, every refresh without a new picture is time lost; nothing is while the app rests.
 *
 * It keeps stretches of up to a second and not every picture: numbers, never what is on them.
 * Pure. The times are microseconds of the epoch; not thread safe.
 */
internal class FrameLog {
  private class Run(val from: Long, var to: Long, val scrolling: Boolean) {
    var frames = 0
    var late = 0
    var worst = 0L
    /** What was lost, by what took the longest: build, raster, busy. */
    val lost = LongArray(3)
  }

  private class Stall(val from: Long, val to: Long, val lost: Long, val frame: DrawnFrame, val part: Int)

  private val runs = ArrayDeque<Run>()
  private val late = ArrayDeque<LongArray>()
  private val stalls = ArrayDeque<Stall>()
  private val own = ArrayDeque<LongArray>()
  private var ownTotal = 0L
  private var ownLost = 0L
  private var shown = 0L
  private var asked = 0L

  /** The next picture follows nothing: the app left the screen or came back. */
  fun rest() {
    shown = 0
  }

  fun clear() {
    rest()
    runs.clear()
    late.clear()
    stalls.clear()
    own.clear()
    ownTotal = 0
    ownLost = 0
  }

  /** The SDK held the app's thread to copy the screen. */
  fun ownWork(from: Long, to: Long) {
    if (to <= from) return
    ownTotal += to - from
    own.keep(longArrayOf(from, to), 12)
  }

  fun add(frame: DrawnFrame, period: Long) {
    // The next one was asked for while this one was made: something moves.
    val follows = shown > 0 && frame.asked > asked && frame.asked - asked <= period * 3 / 2
    // Ready just past a refresh: a tick of noise is not a refresh lost.
    val refreshes = max(1, ceil(frame.total.toDouble() / period - 0.05).toInt())
    val alone = frame.asked + refreshes * period
    val before = shown
    // In order, and never more than two pictures waiting for their turn.
    val now = if (follows) min(max(alone, before + period), alone + 2 * period) else alone
    val due = if (follows) before + period else frame.asked + 2 * period
    var lost = max(0L, now - due)
    if (lost < period / 2) lost = 0
    val end = frame.asked + frame.total
    val ours = min(lost, own.sumOf { max(0L, min(it[1], end) - max(it[0], frame.asked)) })
    var theirs = lost - ours
    if (theirs < period / 2) theirs = 0
    ownLost += lost - theirs
    val from = if (follows) before else frame.asked
    shown = now
    asked = frame.asked

    val last = runs.lastOrNull()
    val run =
      if (last != null && last.scrolling == frame.scrolling && from - last.to in 0..period && now - last.from <= LONGEST_RUN) last
      else Run(if (follows) from else now - period - theirs, now, frame.scrolling).also { runs.keep(it, 1200) }
    run.to = now
    run.frames++
    if (theirs == 0L) return
    val part = when {
      frame.busy > frame.build && frame.busy > frame.raster -> 2
      frame.raster > frame.build -> 1
      else -> 0
    }
    run.late++
    run.lost[part] += theirs
    run.worst = max(run.worst, theirs)
    late.keep(longArrayOf(from, theirs), 300)
    if (theirs >= STALL) stalls.keep(Stall(from, now, theirs, frame, part), 40)
  }

  /** The app's memory of itself, for `performance/log.ts` to put next to its screens. In milliseconds. */
  fun json(): Map<String, Any> = mapOf(
    "runs" to rows(runs) {
      listOf(it.from.ms, it.to.ms, it.frames, it.late, it.scrolling.bit, it.lost[0].ms, it.lost[1].ms, it.lost[2].ms, it.worst.ms)
    },
    "late" to rows(late) { listOf(it[0].ms, it[1].ms) },
    "stalls" to rows(stalls) {
      listOf(it.from.ms, it.to.ms, it.lost.ms, it.frame.scrolling.bit, it.part, it.frame.build.ms, it.frame.raster.ms, it.frame.busy.ms)
    },
    "own" to JSONArray(listOf(ownTotal.ms, ownLost.ms)),
  )

  private fun <T> rows(items: Collection<T>, row: (T) -> List<Any>) = JSONArray(items.map { JSONArray(row(it)) })

  private val Long.ms get() = Math.round(this / 1000.0)
  private val Boolean.bit get() = if (this) 1 else 0

  private fun <T> ArrayDeque<T>.keep(item: T, most: Int) {
    addLast(item)
    while (size > most) removeFirst()
  }

  private companion object {
    const val LONGEST_RUN = 1_000_000L
    /** From here on it is a freeze: `stallMs` of `performance-rules.ts`. */
    const val STALL = 100_000L
  }
}
