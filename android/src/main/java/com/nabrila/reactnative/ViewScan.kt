package com.nabrila.reactnative

import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import android.widget.ImageView
import android.widget.TextView

/**
 * What else is hidden besides the views named [MASK_NAME]. Text fields are always hidden (what a
 * person types is private); [text] and [images] widen it to every text and every image.
 */
internal class MaskOptions(val text: Boolean = false, val images: Boolean = false)

/** What one walk of a view tree finds. */
internal class Scan {
  val masks = ArrayList<View>()
  val natives = ArrayList<View>()
  val lists = ArrayList<ViewGroup>()

  /** Whether a view is being animated, or was a moment ago. */
  var animating = false
  var justEnded = false

  /** Whether an animation has something hidden drawn away from where its view is. */
  var astray = false
}

/** Finds in the view tree of a window what has to be hidden in its pictures. Main thread. */
internal class ViewScan(private val maskId: Int, private val onMask: (View) -> Unit) {
  fun of(decor: View, options: MaskOptions, wantNative: Boolean): Scan =
    Scan().also { collect(decor, it, options, wantNative, moved = false, hidden = false) }

  /**
   * Every visible view to cover, the lists, and what the animations do. [view] may be in something that
   * one of them [moved], or that is [hidden].
   */
  private fun collect(view: View, into: Scan, options: MaskOptions, wantNative: Boolean, moved: Boolean, hidden: Boolean) {
    var away = moved
    // Before the visibility check: a hidden view with a running animation is still drawn.
    view.animation?.let {
      if (!it.hasEnded()) into.animating = true else if (justEnded(it)) into.justEnded = true
      away = away || movesItsView(it) || justEnded(it)
    }
    if (view.visibility != View.VISIBLE) return
    val native = isNativeView(view)
    if (wantNative && native) into.natives.add(view)
    val mask = isMask(view, options)
    if (mask) {
      into.masks.add(view)
      onMask(view)
    }
    if (away && (mask || hidden)) into.astray = true
    if (view !is ViewGroup) return
    if (!native && view.scrolls()) into.lists.add(view)
    for (i in 0 until view.childCount) collect(view.getChildAt(i), into, options, wantNative, away, hidden || mask)
  }

  fun isMask(view: View, options: MaskOptions): Boolean = isMarked(view) ||
    view is EditText || (options.text && view is TextView) || (options.images && view is ImageView)

  /**
   * What hides each of [masks]. When [whole], those the app marked are one box each, which says nothing of
   * what may be lit in them ([wholeBoxes]).
   */
  fun boxesOf(masks: List<View>, whole: Boolean, step: Int): List<List<IntArray>> {
    if (!whole) return masks.map(::boxesOf)
    val marked = masks.filter(::isMarked)
    val boxes = marked.zip(wholeBoxes(marked.map(::litReachOf), step)).toMap()
    return masks.map { if (it in boxes) listOfNotNull(boxes[it]) else boxesOf(it) }
  }

  /** Whether the app itself marked [view] to be hidden. */
  fun isMarked(view: View): Boolean =
    // React Native keeps `nativeID` as a view tag; `accessibilityLabel` becomes the description.
    (maskId != 0 && view.getTag(maskId) == MASK_NAME) ||
      view.tag == MASK_NAME || view.contentDescription?.toString() == MASK_NAME

  /** Whether [view], or one it is inside of, is hidden. */
  fun hides(view: View, options: MaskOptions): Boolean {
    var at: View? = view
    while (at != null) {
      if (isMask(at, options)) return true
      at = at.parent as? View
    }
    return false
  }
}

/** Whether there is more of [this] than it shows, whatever it is made of. */
internal fun ViewGroup.scrolls(): Boolean =
  canScrollVertically(1) || canScrollVertically(-1) || canScrollHorizontally(1) || canScrollHorizontally(-1)
