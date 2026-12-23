package com.nabrila.reactnative

import com.nabrila.core.MotionLog
import com.nabrila.core.MotionSeries
import kotlin.math.roundToInt

/** Lengths of the movement go as parts of the screen, so a tablet and a phone read the same. */
internal const val SCREEN_UNITS = 10_000

/** Scale, opacity and shade: this is the real size, or fully opaque. */
internal const val PART_UNITS = 1000

/**
 * A length in parts of a [side] of the screen. An app can hand over anything: what is not a number
 * gives null, and what it belongs to is not kept.
 */
internal fun unitsOf(length: Double, side: Int): Int? =
  (length / side * SCREEN_UNITS).takeIf { it.isFinite() }?.roundToInt()

/** A box in window pixels (left, top, right, bottom) as `[x, y, width, height]`; null without a window. */
internal fun boxUnits(box: IntArray, width: Int, height: Int): IntArray? {
  val sides = listOfNotNull(
    unitsOf(box[0].toDouble(), width), unitsOf(box[1].toDouble(), height),
    unitsOf((box[2] - box[0]).toDouble(), width), unitsOf((box[3] - box[1]).toDouble(), height),
  )
  return if (sides.size == 4) sides.toIntArray() else null
}

/** Where a big view is drawn: the corner of its box (window pixels), its scale and its opacity. */
internal data class Place(val x: Float, val y: Float, val scale: Float, val alpha: Float) {
  val isFinite get() = x.isFinite() && y.isFinite() && scale.isFinite() && alpha.isFinite()

  /** Whether a person would notice the difference; [size] is the longest side of the box. */
  fun differs(other: Place, size: Float): Boolean =
    Math.abs(x - other.x) >= 1 || Math.abs(y - other.y) >= 1 ||
      Math.abs(scale - other.scale) * size >= 1 || Math.abs(alpha - other.alpha) >= 0.004f

  /** How much of a box of [width] by [height] shows in the window, 0 to 1. */
  fun shows(width: Float, height: Float, screenWidth: Int, screenHeight: Int): Float {
    val w = width * scale
    val h = height * scale
    if (w <= 0 || h <= 0) return 0f
    val across = (minOf(x + w, screenWidth.toFloat()) - maxOf(x, 0f)).coerceAtLeast(0f) / w
    val down = (minOf(y + h, screenHeight.toFloat()) - maxOf(y, 0f)).coerceAtLeast(0f) / h
    return across * down * alpha
  }
}

/** One big view frame by frame while it moves. Only numbers, no view. */
internal class ScreenPath(
  /** Its size at scale 1, in window pixels. */
  val width: Float,
  val height: Float,
  /** Whether it was on view before it began to move, and whether it had been some other time. */
  val shownBefore: Boolean,
  val known: Boolean,
  /** How dark it paints, 0 to 1, when it is only a shade over what is below; else null. */
  val shade: Float? = null,
  /** Where it rests, when it was not there any more as it began to move; else null. */
  val home: Place? = null,
) {
  val times = ArrayList<Long>()
  val places = ArrayList<Place>()

  /** When it last changed, and to what: a slow end adds up to something that shows. */
  var movedAtMs = 0L
    private set
  private var noticed: Place? = null

  /** Whether it is on view once it is over. */
  var shownAfter = false

  /** Whether it went away half way: it was coming in and is no longer on view, or was taken away while still in sight. */
  var vanished = false
    private set
  private var appeared = false

  /** One more frame of the window, with it or without it. */
  fun seen(drawn: Boolean, screenWidth: Int, screenHeight: Int) {
    val shows = places.lastOrNull()?.shows(width, height, screenWidth, screenHeight) ?: 0f
    appeared = appeared || (drawn && shows > 0)
    vanished = if (shownBefore) !drawn && shows >= IN_SIGHT else !drawn || (appeared && shows <= 0)
  }

  fun add(atMs: Long, place: Place) {
    if (!place.isFinite) return
    if (noticed?.differs(place, maxOf(width, height)) != false) {
      movedAtMs = atMs
      noticed = place
    }
    times.add(atMs)
    places.add(place)
  }

  val area get() = width * height

  /** Where it rested before it moved. Only for one that was seen. */
  val restedAt get() = home ?: places.first()

  /** Whether it is somewhere else, or of another size, than when it began. */
  val displaced: Boolean
    get() {
      val from = places.firstOrNull() ?: return false
      val to = places.last()
      return Math.abs(to.x - from.x) > width * 0.03f || Math.abs(to.y - from.y) > height * 0.03f ||
        Math.abs(to.scale - from.scale) > 0.03f
    }

  /** How far its corner went, in parts of the screen. */
  fun travel(screenWidth: Int, screenHeight: Int): Float = maxOf(
    (places.maxOf { it.x } - places.minOf { it.x }) / screenWidth,
    (places.maxOf { it.y } - places.minOf { it.y }) / screenHeight,
  )

  val fade get() = places.maxOf { it.alpha } - places.minOf { it.alpha }
  val growth get() = places.maxOf { it.scale } - places.minOf { it.scale }
}

/**
 * Whether the app went somewhere else half way: all that was coming in vanished or, when nothing was,
 * all that moved.
 */
internal fun leftHalfWay(paths: List<ScreenPath>): Boolean {
  val pages = paths.filter { it.shade == null }
  return pages.isNotEmpty() && pages.filter { !it.shownBefore }.ifEmpty { pages }.all { it.vanished }
}

/** A page that shows this much of itself has not left. */
private const val IN_SIGHT = 0.3f

/** Shorter than this it was a jump, not a movement: a new layout, an instant change of tab. */
private const val SHORTEST_MOVE_MS = 80L

/**
 * What the big views that moved together mean: a screen, a sheet or a dialog that came in, or one
 * that left. Null when everything is as it was (a back gesture let go half way, a keyboard that
 * pushed the page up) or when it cannot be told.
 *
 * Any transition is read this way, whoever made it: what was not on view and now is came in; what
 * was and no longer is, left. When one leaves as another comes, the one that is seen moving has to
 * be on top.
 */
internal fun screenMove(paths: List<ScreenPath>, width: Int, height: Int): MotionLog.Move? {
  val pages = paths.filter { it.shade == null && it.places.isNotEmpty() }
  val coming = pages.filter { !it.shownBefore && it.shownAfter }.maxByOrNull { it.area }
  // One that vanishes while still in sight was taken away, it did not leave: it can only be below.
  val going = pages.filter { it.shownBefore && !it.shownAfter }.maxByOrNull { it.area }
  val left = going?.takeIf { it.places.last().shows(it.width, it.height, width, height) < IN_SIGHT }
  val entering = when {
    coming != null && left != null -> comesOver(coming, left, width, height)
    coming != null -> true
    left != null -> false
    else -> return null
  }
  val top = (if (entering) coming else left) ?: return null
  if (top.movedAtMs - top.times.first() < SHORTEST_MOVE_MS) return null
  if (top.travel(width, height) < 0.03f && top.fade < 0.2f && top.growth < 0.03f) return null
  val below = (if (entering) going else coming)
    ?: pages.filter { it !== top && it.shownBefore && it.shownAfter && it.area >= top.area }.maxByOrNull { it.area }

  // Where it rests: at the end when it comes, before it moved when it goes.
  val rest = if (entering) top.places.last() else top.restedAt
  val box = intArrayOf(
    Math.round(rest.x).coerceIn(0, width),
    Math.round(rest.y).coerceIn(0, height),
    Math.round(rest.x + top.width * rest.scale).coerceIn(0, width),
    Math.round(rest.y + top.height * rest.scale).coerceIn(0, height),
  )
  if (box[2] <= box[0] || box[3] <= box[1]) return null
  val move = MotionLog.Move(entering, boxUnits(box, width, height) ?: return null)
  if (!trace(top, rest, box[0], box[1], move.top, width, height)) return null
  // The picture below is moved as a whole, from the corner of the screen.
  if (below != null) {
    trace(below, if (entering) below.restedAt else below.places.last(), 0, 0, move.under, width, height)
  }
  val shade = paths.filter { it.shade != null && it.places.isNotEmpty() }.maxByOrNull { it.fade * (it.shade ?: 0f) }
  shade?.places?.forEachIndexed { i, place ->
    if (shade.times[i] <= shade.movedAtMs) {
      move.dim.look(shade.times[i], Math.round(place.alpha * (shade.shade ?: 0f) * PART_UNITS))
    }
  }
  return move
}

/** Whether [coming] is drawn over [going]: a movement below something that covers it is not seen. */
private fun comesOver(coming: ScreenPath, going: ScreenPath, width: Int, height: Int): Boolean {
  val fades = coming.fade - going.fade
  if (Math.abs(fades) > 0.3f) return fades > 0
  val travels = coming.travel(width, height) - going.travel(width, height)
  if (Math.abs(travels) > 0.05f) return travels > 0
  // Both move alike, side by side: going back shows a screen that was there before.
  return !coming.known
}

/**
 * Writes to [into] where the point ([x], [y]) of the picture taken with [path] at [rest] was in each
 * frame, with its scale and opacity. False when it cannot be told.
 */
private fun trace(path: ScreenPath, rest: Place, x: Int, y: Int, into: MotionSeries, width: Int, height: Int): Boolean {
  if (rest.scale <= 0 || rest.alpha <= 0) return false
  path.places.forEachIndexed { i, place ->
    if (path.times[i] > path.movedAtMs) return@forEachIndexed
    val scale = place.scale.toDouble() / rest.scale
    into.look(
      path.times[i],
      unitsOf(place.x + (x - rest.x) * scale, width) ?: return@forEachIndexed,
      unitsOf(place.y + (y - rest.y) * scale, height) ?: return@forEachIndexed,
      (scale * PART_UNITS).roundToInt(),
      ((place.alpha / rest.alpha).coerceIn(0f, 1f) * PART_UNITS).roundToInt(),
    )
  }
  return !into.isEmpty
}
