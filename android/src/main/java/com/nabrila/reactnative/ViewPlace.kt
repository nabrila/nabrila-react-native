package com.nabrila.reactnative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.os.Build
import android.view.View
import android.view.ViewGroup
import android.widget.ImageView
import android.widget.TextView

/** A box where the app left it, at its size and fully opaque. */
internal val AT_REST = Place(0f, 0f, 1f, 1f)

/** This place, given inside [parent], as one of the window. */
internal fun Place.within(parent: Place) =
  Place(parent.x + x * parent.scale, parent.y + y * parent.scale, parent.scale * scale, parent.alpha * alpha)

internal fun opacityOf(view: View): Float =
  if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) view.alpha * view.transitionAlpha else view.alpha

internal fun isPlain(view: View) = view.scaleX == 1f && view.scaleY == 1f && view.rotation == 0f

/** Whether [view] is still drawn right here inside its parent: the quick answer for the many that do nothing. */
internal fun Place.isStillOf(view: View): Boolean = view.animation == null && scale == 1f && isPlain(view) &&
  x == view.left + view.translationX && y == view.top + view.translationY && alpha == opacityOf(view)

/** Reads where a view is drawn inside its parent. It reuses its numbers: one thread at a time. */
internal class PlaceReader {
  private val matrix = Matrix()
  private val points = FloatArray(4)

  /** With what [animation] did to it in the frame made for [frameMs], if it has one. */
  fun of(view: View, animation: QuietAnimation?, frameMs: Long): Place {
    if (animation == null && isPlain(view)) {
      return Place(view.left + view.translationX, view.top + view.translationY, 1f, opacityOf(view))
    }
    // The top edge tells the corner and the scale.
    points.fill(0f)
    points[2] = view.width.toFloat()
    view.matrix.mapPoints(points)
    var alpha = opacityOf(view)
    if (animation != null) {
      alpha *= animation.at(frameMs, view, matrix)
      matrix.mapPoints(points)
    }
    val across = Math.hypot((points[2] - points[0]).toDouble(), (points[3] - points[1]).toDouble())
    val scale = if (view.width == 0) 1f else (across / view.width).toFloat()
    return Place(view.left + points[0], view.top + points[1], scale, alpha)
  }
}

internal fun isInside(view: View, page: View): Boolean {
  var at = view.parent
  while (at is View) {
    if (at === page) return true
    at = at.parent
  }
  return false
}

/** Whether [test] is true of something inside [view], down to a few levels. */
internal fun anyInside(view: View, levels: Int = 7, test: (View) -> Boolean): Boolean {
  if (view !is ViewGroup || levels == 0) return false
  return (0 until view.childCount).any { i -> view.getChildAt(i).let { test(it) || anyInside(it, levels - 1, test) } }
}

/** Whether [view] itself was taken out of its parent, not one it is inside of. */
internal fun leftTheTree(view: View): Boolean = (view.parent as? ViewGroup)?.let { it.indexOfChild(view) < 0 } ?: true

/**
 * Whether something opaque is drawn over the whole of [box], the part of [view] that shows: another
 * page, most often. What moves down there is not what is on the screen.
 */
internal fun isCovered(view: View, box: IntArray): Boolean {
  var at = view
  while (true) {
    val group = at.parent as? ViewGroup ?: return false
    val index = group.indexOfChild(at)
    // One on its way out is no longer among the others, and is drawn after them all.
    if (index >= 0) for (i in 0 until group.childCount) {
      val other = group.getChildAt(i)
      // The order Android draws them in.
      val above = if (i > index) other.z >= at.z else other.z > at.z
      if (above && paintsOver(other, box)) return true
    }
    at = group
  }
}

/** Whether nothing shows through [view] in the whole of [box]. One that is being animated is not there yet. */
private fun paintsOver(view: View, box: IntArray): Boolean {
  if (view.visibility != View.VISIBLE || view.animation?.hasEnded() == false || opacityOf(view) < 1f) return false
  if (windowBox(view)?.let { holds(it, box) } != true) return false
  if (Color.alpha(colorOf(view)) == 255) return true
  return view is ViewGroup && (0 until view.childCount).any { paintsOver(view.getChildAt(it), box) }
}

/**
 * The background of [view] in the middle of it. React Native paints it with drawables of its own: one
 * pixel tells what they are.
 */
private fun colorOf(view: View): Int {
  val background = view.background ?: return Color.TRANSPARENT
  val pixel = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)
  val canvas = Canvas(pixel)
  canvas.translate(-view.width / 2f, -view.height / 2f)
  background.draw(canvas)
  return pixel.getPixel(0, 0).also { pixel.recycle() }
}

/** Darker than this on every channel it darkens what is below; anything else is a page of its own. */
private const val DARK = 64

/** How dark [view] paints, 0 to 1, when there is nothing in it but a dark color; else null. */
internal fun shadeOf(view: View): Float? {
  var at = view
  var dark = 0f
  while (true) {
    if (at is TextView || at is ImageView) return null
    if (at.background != null) dark = maxOf(dark, darknessOf(at) ?: return null)
    val group = at as? ViewGroup
    if (group == null || group.childCount == 0) return dark.takeIf { it > 0f }
    if (group.childCount > 1) return null
    at = group.getChildAt(0)
  }
}

/** Opacity of a dark background, 0 to 1; null when it is of any other color. */
private fun darknessOf(view: View): Float? {
  val color = colorOf(view)
  if (Color.alpha(color) == 0) return 0f
  return (Color.alpha(color) / 255f).takeIf { maxOf(Color.red(color), Color.green(color), Color.blue(color)) < DARK }
}
