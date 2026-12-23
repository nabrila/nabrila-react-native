package com.nabrila.reactnative

import android.graphics.PointF
import android.view.View
import android.view.ViewGroup
import android.widget.HorizontalScrollView
import android.widget.ScrollView
import com.nabrila.core.MotionLog
import java.lang.ref.WeakReference
import java.util.WeakHashMap
import kotlin.math.roundToInt

/** What has not moved for this long stopped, and the screen it leaves is worth a picture. */
internal const val STILL_MS = 100L

/**
 * The path of a list ends after this: one that goes by jumps, or that waits for a moment, is one
 * movement. It is also the least a path lasts when the list changes size as it moves.
 */
private const val PAUSE_MS = 250L

/** Lists smaller than this on either side say nothing. */
private const val SMALLEST_LIST_DP = 24

/**
 * How far the lists scroll, frame by frame. Any view that scrolls its content counts (`ScrollView`,
 * `HorizontalScrollView`, those React Native makes of them); [found] says which ones are on screen.
 * What is inside something hidden is not followed (a wheel spells what it picks), nor what is below
 * another page.
 */
internal class ScrollWatch(
  private val log: MotionLog,
  /** The part of a view that shows, in window pixels. */
  private val boxOf: (View) -> IntArray?,
  /** Whether the view, or one it is inside of, is hidden in the pictures. */
  private val hidden: (View) -> Boolean,
) {
  private class Followed(view: ViewGroup, val id: Int) {
    val view = WeakReference(view)

    /** Where its content is on screen: its offset, but for what [mark] noticed. */
    var x = view.scrollX
    var y = view.scrollY
    val mark = ListMark(view)

    /** Whether it is on the move, and when it last moved. */
    var moving = false
    var movedAtMs = 0L

    /** Its path while it has one, its size as that began, and what a pixel of its content is worth on the screen. */
    var track: MotionLog.Scroll? = null
    var width = 0
    var height = 0
    var perX = 0.0
    var perY = 0.0

    /** Offset at the last picture. */
    var pictured = 0

    fun offset() = (x * perX + y * perY).roundToInt()

    /** How far it scrolled after [sinceMs], in its own pixels, as its path has it; null when it did not. */
    fun wentSince(sinceMs: Long): PointF? {
      val path = track?.offset ?: return null
      val far = path.last(0) - path.at(sinceMs, 0)
      return when {
        far == 0.0 -> null
        Math.abs(perX) > Math.abs(perY) -> PointF((far / perX).toFloat(), 0f)
        else -> PointF(0f, (far / perY).toFloat())
      }
    }

    val dueMs get() = if (moving) movedAtMs + STILL_MS else if (track != null) movedAtMs + PAUSE_MS + 1 else null
  }

  /** The same list keeps its number from one gesture to the next, also when it went away meanwhile. */
  private val known = WeakHashMap<View, Followed>()
  private var nextId = 1
  private var onScreen: List<Followed> = emptyList()
  private var screenWidth = 0
  private var screenHeight = 0

  /** Whether any list is on the move, and whether one was in the last frame. */
  val moving get() = onScreen.any { it.moving }
  var movedNow = false
    private set

  /** When [settle] has something to say; null while every list rests. */
  val dueMs get() = onScreen.mapNotNull { it.dueMs }.minOrNull()

  /**
   * How much of its own box the most scrolled list moved since the last picture: past one, content
   * went by that no picture has. Null when none moves.
   */
  val travelled: Double?
    get() {
      var most: Double? = null
      for (list in onScreen) {
        val track = list.track?.takeIf { list.moving } ?: continue
        val extent = if (track.vertical) track.box[3] else track.box[2]
        most = maxOf(most ?: 0.0, Math.abs(track.offset.last(0) - list.pictured).toDouble() / extent)
      }
      return most
    }

  /** The lists that are on screen now. One that comes back somewhere else jumped there meanwhile. */
  fun found(lists: List<ViewGroup>) {
    val now = lists.map { view ->
      val list = follow(view)
      if (list.track != null) {
        // Hidden since it began to move: what it moved is private too.
        if (hidden(view)) list.track = null
        // Another page came over it: from here on nobody sees where it goes.
        else if (boxOf(view)?.let { isCovered(view, it) } == true) close(list)
      }
      list
    }
    for (list in onScreen) if (list !in now) finish(list)
    onScreen = now
  }

  private fun follow(view: ViewGroup) = known.getOrPut(view) { Followed(view, nextId++) }

  /** The lists that take [view] along when they scroll, closest first: also one that has no more to show yet. */
  private fun around(view: View): List<Followed> = generateSequence(view.parent) { it.parent }
    .filterIsInstance<ViewGroup>()
    .filter { it is ScrollView || it is HorizontalScrollView || it.scrolls() }
    .mapTo(ArrayList(), ::follow)

  /** Reads where each list is, right after a frame: the outer ones first, as [found] was given them. */
  fun onFrame(atMs: Long, decor: View) {
    movedNow = false
    // The phone turned: what is measured on one screen says nothing on the other.
    if (decor.width != screenWidth || decor.height != screenHeight) rest()
    screenWidth = decor.width
    screenHeight = decor.height
    for (list in onScreen) {
      val view = list.view.get() ?: continue
      if (list.mark.isAt(view)) continue
      // Nobody could say that it had stopped: the app was stuck, or the phone put it to sleep.
      if (atMs - list.movedAtMs !in 0..PAUSE_MS) finish(list)
      val (dx, dy) = list.mark.went(view, exact = list.track == null)
      if (dx == 0 && dy == 0) continue
      if (!list.moving && list.track == null) {
        // Where it was until this frame.
        list.track = begin(list, view, decor, dx, dy, atMs - 1)
        list.pictured = list.offset()
        list.track?.offset?.add(atMs - 1, list.pictured)
      }
      list.x += dx
      list.y += dy
      list.moving = true
      list.movedAtMs = atMs
      movedNow = true
      val offset = list.track?.offset ?: continue
      offset.look(atMs, list.offset())
      // A header that folds as the list scrolls gives it another box.
      val resized = (view.width != list.width || view.height != list.height) && atMs - offset.startMs > PAUSE_MS
      if (!resized && offset.size < MotionLog.MAX_SCROLL_POINTS) continue
      close(list)
      list.track = begin(list, view, decor, dx, dy, atMs)
      list.track?.offset?.add(atMs, list.offset())
    }
  }

  /** Notices the lists that stopped by [nowMs]. True when there was any. */
  fun settle(nowMs: Long): Boolean {
    var stopped = false
    for (list in onScreen) {
      val stillMs = nowMs - list.movedAtMs
      if (list.moving && stillMs !in 0 until STILL_MS) {
        list.moving = false
        stopped = true
      }
      if (stillMs !in 0..PAUSE_MS) close(list)
    }
    return stopped
  }

  /** A picture was just taken: distances count from here. */
  fun pictured() {
    for (list in onScreen) {
      list.track?.let { list.pictured = it.offset.last(0) }
      list.view.get()?.let(list.mark::renew)
    }
  }

  /** Lets go of every list. */
  fun rest() = onScreen.forEach(::finish)

  private fun finish(list: Followed) {
    close(list)
    list.moving = false
  }

  private fun close(list: Followed) {
    list.track?.let(log::add)
    list.track = null
  }

  /**
   * What is needed to follow [view] from [fromMs] on, now that it just scrolled by ([dx], [dy]); null
   * when it is not to be.
   */
  private fun begin(list: Followed, view: ViewGroup, decor: View, dx: Int, dy: Int, fromMs: Long): MotionLog.Scroll? {
    list.width = view.width
    list.height = view.height
    if (hidden(view)) return null
    val smallest = SMALLEST_LIST_DP * decor.resources.displayMetrics.density
    fun seen(box: IntArray?) = box?.takeIf { it[2] - it[0] >= smallest && it[3] - it[1] >= smallest }
    val now = seen(boxOf(view)) ?: return null
    if (isCovered(view, now)) return null
    // The lists around it may have taken it along since that instant, and whoever draws it goes by
    // where they were then.
    val around = around(view)
    val box = if (around.all { it.wentSince(fromMs) == null }) now
      else seen(windowBoxBefore(view) { known[it]?.wentSince(fromMs) }) ?: return null
    // What scrolling one pixel across and one down does on the screen: a list drawn upside down (a
    // chat) or scaled says so by itself, whatever it is called.
    val across = floatArrayOf(1f, 0f, 0f, 1f)
    var at: View = view
    while (at !== decor) {
      at.matrix.mapVectors(across)
      at = at.parent as? View ?: return null
    }
    val (vertical, perX, perY) = shareOf(across, dx, dy, decor.width, decor.height) ?: return null
    list.perX = perX
    list.perY = perY
    val part = boxUnits(box, decor.width, decor.height) ?: return null
    return MotionLog.Scroll(list.id, vertical, part, around = around.map { it.id })
  }
}

/** The part of its way that a list may also go across: past this it goes at a slant. */
private const val SLANT = 0.05

/** Along which side of the screen a list goes, and what a pixel of its content across and down is worth on it. */
internal data class ScrollShare(val vertical: Boolean, val perX: Double, val perY: Double)

/**
 * The share of a list that scrolled by ([dx], [dy]), when a pixel of its content across and one down
 * are [across] (x, y, x, y) on the screen: the side is the one it is seen going along, whichever way
 * the list says it scrolls. Null when it is not drawn anywhere, and when it goes at a slant: one
 * distance cannot tell that.
 */
internal fun shareOf(across: FloatArray, dx: Int, dy: Int, width: Int, height: Int): ScrollShare? {
  if (width <= 0 || height <= 0 || !across.all { it.isFinite() }) return null
  val wentX = Math.abs(across[0] * dx + across[2] * dy)
  val wentY = Math.abs(across[1] * dx + across[3] * dy)
  if (minOf(wentX, wentY) > maxOf(wentX, wentY) * SLANT) return null
  val vertical = wentY >= wentX
  val at = if (vertical) 1 else 0
  val side = (if (vertical) height else width).toDouble()
  return ScrollShare(vertical, across[at] / side * SCREEN_UNITS, across[at + 2] / side * SCREEN_UNITS)
}
