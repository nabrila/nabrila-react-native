package com.nabrila.reactnative

import android.graphics.Rect
import android.view.View
import android.view.ViewGroup
import java.lang.ref.WeakReference
import kotlin.math.hypot

/** How far a list goes on its own within the frame in which its content is put somewhere else. */
private const val FARTHEST_DP = 40

/** Where in what a list shows the views it goes by are looked for, in parts of its box. */
private val SPOTS = floatArrayOf(0.5f, 0.25f, 0.75f)

/** How deep they are looked for. */
private const val DEEPEST = 8

/** A distance inside a list, in its own pixels. */
internal data class Way(val x: Int, val y: Int) {
  val far get() = hypot(x.toDouble(), y.toDouble())

  operator fun minus(other: Way) = Way(x - other.x, y - other.y)

  companion object {
    val NONE = Way(0, 0)
  }
}

/**
 * How far a list goes on screen: what its offset changes by, but for when the app puts its content
 * somewhere else at the same time, and then nothing moves. A chat that adds older messages above and
 * stays where it was does that; told as a scroll, the viewer would draw the next picture away. It
 * goes by a few views of the content. The same as `ListMark` on iOS.
 */
internal class ListMark(list: ViewGroup) {
  /** A view of the content, and where in it the view was. */
  private class Mark(view: View, var at: Way) {
    val view = WeakReference(view)
  }

  /** The offset it was last read at. */
  private var read = offsetOf(list)

  /** What it goes by, and whether the list moved since that was taken. */
  private var marks = emptyList<Mark>()
  private var old = false

  fun isAt(list: ViewGroup) = list.scrollX == read.x && list.scrollY == read.y

  /** A picture was just taken: from here on it goes by what shows in it. */
  fun renew(list: ViewGroup) {
    if (!old && marks.any { it.view.get() != null }) return
    old = false
    marks = SPOTS.map { closest(list, it) }.distinct().mapNotNull { view -> view?.let { placeOf(it, list) }?.let { Mark(view, it) } }
  }

  /**
   * How far the content went on screen since the last time. [exact] when the list was at rest: its
   * content may have changed meanwhile, and then only the same distance counts.
   */
  fun went(list: ViewGroup, exact: Boolean): Way {
    val now = offsetOf(list)
    val by = now - read
    read = now
    old = true
    val ways = marks.mapNotNull { mark ->
      val at = mark.view.get()?.let { placeOf(it, list) } ?: return@mapNotNull null
      (at - mark.at).also { mark.at = at }
    }
    return by - putInPlace(by, ways, exact, list.resources.displayMetrics.density)
  }

  /** What is closest to a [part] of what the list shows and not longer than the list: a row, a page. */
  private fun closest(list: ViewGroup, part: Float): View? {
    var x = list.scrollX + list.width * part
    var y = list.scrollY + list.height * part
    var node = list
    var found: View? = null
    for (level in 0 until DEEPEST) {
      found = closest(node, x, y) ?: break
      if (found.width <= list.width && found.height <= list.height) break
      node = found as? ViewGroup ?: break
      x += node.scrollX - node.left - node.translationX
      y += node.scrollY - node.top - node.translationY
    }
    return found
  }

  /** The one on top of those that hold the point, or else the one next to it. */
  private fun closest(group: ViewGroup, x: Float, y: Float): View? {
    var found: View? = null
    var least = Double.MAX_VALUE
    val box = Rect()
    for (i in 0 until group.childCount) {
      val child = group.getChildAt(i)
      if (child.visibility != View.VISIBLE || child.width == 0 || child.height == 0) continue
      child.getHitRect(box)
      val away = hypot(maxOf(box.left - x, 0f, x - box.right).toDouble(), maxOf(box.top - y, 0f, y - box.bottom).toDouble())
      if (away > least) continue
      least = away
      found = child
    }
    return found
  }

  /** Where [view] is in the content of [list]; null when it is not in it any more. */
  private fun placeOf(view: View, list: ViewGroup): Way? {
    var x = 0f
    var y = 0f
    var node = view
    while (true) {
      x += node.left + node.translationX
      y += node.top + node.translationY
      node = node.parent as? View ?: return null
      if (node === list) return Way(Math.round(x), Math.round(y))
      x -= node.scrollX
      y -= node.scrollY
    }
  }

  private fun offsetOf(list: ViewGroup) = Way(list.scrollX, list.scrollY)
}

/**
 * How much of [by], what the offset of a list changed by, is its content put somewhere else with it,
 * when some views of that content went [ways] in it. Most of them have to have gone along: one alone
 * is a header that stays at the top of the list, which does it all the time. [dp] is one of them in
 * pixels.
 */
internal fun putInPlace(by: Way, ways: List<Way>, exact: Boolean, dp: Float): Way {
  val along = ways.mapNotNull { went ->
    val apart = (by - went).far
    when {
      went.far <= dp || by.far < went.far / 2 || apart >= dp * (if (exact) 1 else FARTHEST_DP) -> null
      // So close is only how each one was rounded.
      apart < dp -> by
      else -> went
    }
  }
  return if (along.size * 2 > ways.size) along.first() else Way.NONE
}
