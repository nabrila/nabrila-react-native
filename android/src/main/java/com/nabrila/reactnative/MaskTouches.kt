package com.nabrila.reactnative

import kotlin.math.hypot

/** What the slowest glow lasts once the finger left: a ripple of Android takes up to 825 ms. */
internal const val GLOW_MS = 900L

/**
 * Past this the pictures go on, with every mask covered whole: a finger that rests on one must not
 * leave the report without a replay.
 */
internal const val LONGEST_GLOW_MS = 10_000L

/**
 * The fingers on the app, and whether one of them may have lit something inside a mask. A key that
 * grows, or whose glow goes out of its mask, tells the digit as well as its number would. So nothing
 * is pictured of a mask while it may be lit: the replay waits until the glow is gone, and a picture
 * that cannot wait covers it whole ([wholeBoxes]). The same rule as `MaskTouches` in the Flutter SDK.
 *
 * Places are in window pixels, and times those of `uptimeMillis`.
 */
internal class MaskTouches {
  private class Finger(val x: Float, val y: Float) {
    var masked = false

    /** It moved enough to be dragging. */
    var far = false
    var scrolls = false
    val presses get() = masked && !scrolls
  }

  private val fingers = HashMap<Int, Finger>()
  private var litSinceMs: Long? = null

  /** When the last finger left a mask, if any did. */
  var leftAtMs: Long? = null
    private set

  /** Whether a finger is down on something in a mask. */
  val presses get() = fingers.values.any { it.presses }

  fun began(id: Int, x: Float, y: Float) {
    fingers[id] = Finger(x, y)
  }

  /**
   * Finger [id] is at ([x], [y]), and drags past [slop]. [masked] says whether that is on a mask: it is
   * asked only while it matters.
   */
  fun at(id: Int, x: Float, y: Float, slop: Float, nowMs: Long, masked: () -> Boolean) {
    val finger = fingers[id] ?: return
    if (hypot(x - finger.x, y - finger.y) > slop) finger.far = true
    if (finger.masked || finger.scrolls || !masked()) return
    if (!isLit(nowMs)) litSinceMs = nowMs
    finger.masked = true
  }

  /**
   * The list that shows in [box] followed the finger that drags it: what that finger touched was let go
   * of, and that types nothing.
   */
  fun scrolled(box: IntArray) {
    for (finger in fingers.values) {
      if (finger.far && finger.x >= box[0] && finger.y >= box[1] && finger.x <= box[2] && finger.y <= box[3]) finger.scrolls = true
    }
  }

  fun ended(id: Int, nowMs: Long) {
    if (fingers.remove(id)?.presses == true) leftAtMs = nowMs
  }

  /** No finger is left, whatever was heard of them. */
  fun rest(nowMs: Long) = fingers.keys.toList().forEach { ended(it, nowMs) }

  /** Whether something inside a mask may be lit right now. */
  fun isLit(nowMs: Long): Boolean = presses || leftAtMs?.let { nowMs - it in 0 until GLOW_MS } == true

  /**
   * How long it is worth waiting for it to go out; zero when nothing is lit, or when it has been for too
   * long. While a finger is down nobody knows: then it is the longest it may be.
   */
  fun waitMs(nowMs: Long): Long {
    if (!isLit(nowMs)) return 0
    val longest = (litSinceMs ?: return 0) + LONGEST_GLOW_MS
    val out = if (presses) longest else minOf(longest, (leftAtMs ?: return 0) + GLOW_MS)
    return maxOf(0, out - nowMs)
  }
}
