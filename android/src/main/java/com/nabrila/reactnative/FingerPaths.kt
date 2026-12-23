package com.nabrila.reactnative

import com.nabrila.core.MotionLog

/** Fingers followed at once: a hand. */
private const val MOST_FINGERS = 5

/** How far a path may be from where the finger went once it is thinned out, in parts of the screen. */
private const val WIDER_X = 15
private const val WIDER_Y = 8

/**
 * What is hidden in the pictures, for the paths of the fingers: [boxes] are `[left, top, right,
 * bottom]` in parts of the screen, null when nobody can tell where it is. [version] changes when
 * something hidden shows up that was not there before.
 */
internal class HiddenSpots(val boxes: List<IntArray>?, val version: Int)

/** A box in window pixels (left, top, right, bottom) as one of [HiddenSpots]: never smaller than it is. */
internal fun spotOf(box: IntArray, width: Int, height: Int): IntArray = intArrayOf(
  Math.floor(box[0].toDouble() / width * SCREEN_UNITS).toInt() - WIDER_X,
  Math.floor(box[1].toDouble() / height * SCREEN_UNITS).toInt() - WIDER_Y,
  Math.ceil(box[2].toDouble() / width * SCREEN_UNITS).toInt() + WIDER_X,
  Math.ceil(box[3].toDouble() / height * SCREEN_UNITS).toInt() + WIDER_Y,
)

/**
 * The paths of the fingers that are down. One that touches something hidden, even once, leaves
 * nothing until it is lifted: neither where it goes nor where it came from. The spots on a PIN pad
 * spell the PIN, and a pattern can begin outside of its box.
 */
internal class FingerPaths(private val log: MotionLog) {
  private class Finger {
    val path = MotionLog.finger()
    var x = 0
    var y = 0
    var version = 0
  }

  private val down = HashMap<Int, Finger>()

  val none get() = down.isEmpty()

  fun began(id: Int) {
    if (down.size < MOST_FINGERS) down[id] = Finger()
  }

  /** Finger [id] is at ([x], [y]), parts of the screen, at [atMs]. A null is not a place: nobody can tell what is there. */
  fun at(id: Int, atMs: Long, x: Int?, y: Int?, hidden: HiddenSpots) {
    val finger = down[id] ?: return
    val boxes = hidden.boxes
    if (x == null || y == null || boxes == null || touches(finger, x, y, boxes, hidden.version)) {
      down.remove(id)
      return
    }
    finger.x = x
    finger.y = y
    finger.version = hidden.version
    if (finger.path.size < MotionLog.MAX_TOUCH_POINTS) finger.path.look(atMs, x, y)
  }

  fun ended(id: Int) {
    down.remove(id)?.let { log.add(it.path) }
  }

  /** Lets go of the fingers that are down; their paths stay. */
  fun rest() {
    for (finger in down.values) log.add(finger.path)
    down.clear()
  }

  /** Whether [finger] goes over any of [boxes] on its way to ([x], [y]), or went, when there are new ones. */
  private fun touches(finger: Finger, x: Int, y: Int, boxes: List<IntArray>, version: Int): Boolean {
    if (finger.path.isEmpty) return boxes.any { crosses(it, x, y, x, y) }
    if (boxes.any { crosses(it, finger.x, finger.y, x, y) }) return true
    if (version == finger.version) return false
    val path = finger.path.numbers(0)
    var fromX = path[1].toInt()
    var fromY = path[2].toInt()
    for (at in 3 until path.size step 3) {
      val toX = fromX + path[at + 1].toInt()
      val toY = fromY + path[at + 2].toInt()
      if (boxes.any { crosses(it, fromX, fromY, toX, toY) }) return true
      fromX = toX
      fromY = toY
    }
    return boxes.any { crosses(it, fromX, fromY, finger.x, finger.y) }
  }
}

/** Whether the straight way from one spot to another goes over [box], its edges included. */
internal fun crosses(box: IntArray, fromX: Int, fromY: Int, toX: Int, toY: Int): Boolean {
  // The part of the way, 0 to 1, that is inside the box.
  var from = 0.0
  var to = 1.0
  fun inside(start: Int, end: Int, low: Int, high: Int): Boolean {
    if (start == end) return start in low..high
    val step = (end - start).toDouble()
    val one = (low - start) / step
    val other = (high - start) / step
    from = maxOf(from, minOf(one, other))
    to = minOf(to, maxOf(one, other))
    return from <= to
  }
  return inside(fromX, toX, box[0], box[2]) && inside(fromY, toY, box[1], box[3])
}
