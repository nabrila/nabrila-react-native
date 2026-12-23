package com.nabrila.reactnative

import android.graphics.PointF
import android.graphics.Rect
import android.graphics.RectF
import android.view.View
import android.view.ViewGroup
import com.facebook.react.touch.ReactHitSlopView
import com.facebook.react.uimanager.ReactOverflowView
import kotlin.math.ceil
import kotlin.math.floor

/**
 * Where [view] shows in a picture of its window, in window pixels (left, top, right, bottom): with
 * the scale and rotation of everything on its way, and cut to what it is inside of. Null when none of
 * it shows, so one that was scrolled away never covers something else.
 */
internal fun windowBox(view: View): IntArray? {
  val box = boundsOf(view) ?: return null
  var at = view.parent
  while (at is View) {
    if (cutsItsContent(at)) {
      val edge = boundsOf(at) ?: return null
      if (!box.intersect(edge)) return null
    }
    at = at.parent
  }
  box.offset(0, pannedBy(view.rootView))
  return intArrayOf(box.left, box.top, box.right, box.bottom)
}

/**
 * [windowBox] a moment ago, when only the lists around [view] were elsewhere: [went] says how far
 * each one scrolled since, in its own pixels. Android only tells where things are now, so this walks
 * up by hand, with the same cuts: the edge of a list stays where it is while it scrolls.
 */
internal fun windowBoxBefore(view: View, went: (View) -> PointF?): IntArray? = climb(view, pressed = true, went)

/**
 * Where [view] shows when nothing presses it. A key that grows or sinks under a finger does it by moving
 * the marked view itself, or one that holds nothing else: those moves are left out.
 */
internal fun restingBox(view: View): IntArray? = climb(view, pressed = false) { null }

private fun climb(view: View, pressed: Boolean, went: (View) -> PointF?): IntArray? {
  val box = RectF(0f, 0f, view.width.toFloat(), view.height.toFloat())
  var at = view
  var moves = pressed
  while (true) {
    val parent = at.parent as? ViewGroup ?: break
    if (moves) at.matrix.mapRect(box)
    box.offset((at.left - parent.scrollX).toFloat(), (at.top - parent.scrollY).toFloat())
    went(parent)?.let { box.offset(it.x, it.y) }
    val cuts = cutsItsContent(parent) || (parent.parent as? ViewGroup)?.clipChildren != false
    if (cuts && !box.intersect(0f, 0f, parent.width.toFloat(), parent.height.toFloat())) return null
    moves = moves || parent.childCount > 1
    at = parent
  }
  box.offset(0f, pannedBy(at).toFloat())
  return intArrayOf(floor(box.left).toInt(), floor(box.top).toInt(), ceil(box.right).toInt(), ceil(box.bottom).toInt())
}

/** What Android says is visible of [view], before the cuts and the moves it does not count. */
private fun boundsOf(view: View): Rect? = Rect().takeIf { view.getGlobalVisibleRect(it) && !it.isEmpty }

/**
 * How far down the whole window whose root is [decor] is drawn: negative when it was pushed up for
 * the keyboard not to cover the field somebody writes in (`adjustPan`). Neither the visible box of a
 * view nor a touch counts it, and a picture shows it.
 */
internal fun pannedBy(decor: View): Int = IntArray(2).also(decor::getLocationInWindow)[1]

/**
 * Whether nothing that is in [view] is drawn outside of it. React Native makes that cut by hand while
 * it draws, for its lists and for `overflow: 'hidden'`, and the visible box of a view does not know.
 */
private fun cutsItsContent(view: View): Boolean =
  view is ReactOverflowView && view.overflow.let { it == "hidden" || it == "scroll" }

/**
 * The boxes that hide [view] and all that is in it: its own, and those of what sticks out of it, as
 * a badge on its corner. React Native lets a view without any size hold others too.
 */
internal fun boxesOf(view: View): List<IntArray> {
  val boxes = ArrayList<IntArray>(1)
  windowBox(view)?.let(boxes::add)
  if (view is ViewGroup && !holdsAll(view)) addWhatSticksOut(view, boxes)
  return boxes
}

/** All that [view] may light up, whichever part of it is pressed. */
internal fun litReachOf(view: View): MaskReach = MaskReach(restingBox(view), boxesOf(view) + ripplesIn(view))

private fun ripplesIn(view: View): List<IntArray> = ArrayList<IntArray>(0).also { addRipples(view, it) }

private fun addRipples(view: View, into: MutableList<IntArray>) {
  if (view.visibility != View.VISIBLE) return
  rippleBoxOf(view)?.let(into::add)
  if (view is ViewGroup) for (i in 0 until view.childCount) addRipples(view.getChildAt(i), into)
}

/**
 * From where a finger presses something in [view] without being on any of its boxes: what takes
 * touches from further away (`hitSlop`), as a key on the edge of a PIN pad.
 */
internal fun reachOf(view: View): List<IntArray> = ArrayList<IntArray>(0).also { addReach(view, it) }

private fun addReach(view: View, into: MutableList<IntArray>) {
  if (view.visibility != View.VISIBLE) return
  val slop = (view as? ReactHitSlopView)?.hitSlopRect
  if (slop != null) {
    windowBox(view)?.let { into += intArrayOf(it[0] - slop.left, it[1] - slop.top, it[2] + slop.right, it[3] + slop.bottom) }
  }
  if (view is ViewGroup) for (i in 0 until view.childCount) addReach(view.getChildAt(i), into)
}

private fun addWhatSticksOut(group: ViewGroup, into: MutableList<IntArray>) {
  for (i in 0 until group.childCount) {
    val child = group.getChildAt(i)
    if (child.visibility != View.VISIBLE) continue
    val box = windowBox(child)
    if (box != null && into.none { holds(it, box) }) into.add(box)
    if (child is ViewGroup && !holdsAll(child)) addWhatSticksOut(child, into)
  }
}

/** Whether nothing in [group] can be drawn outside of it. */
private fun holdsAll(group: ViewGroup): Boolean = cutsItsContent(group) || (0 until group.childCount).all { i ->
  val child = group.getChildAt(i)
  child.left >= 0 && child.top >= 0 && child.right <= group.width && child.bottom <= group.height &&
    child.matrix.isIdentity && (child !is ViewGroup || holdsAll(child))
}
