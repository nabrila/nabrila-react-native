package com.nabrila.reactnative

import android.content.Context
import android.graphics.drawable.Drawable
import android.graphics.drawable.LayerDrawable
import android.graphics.drawable.RippleDrawable
import android.os.SystemClock
import android.view.InputDevice
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.accessibility.AccessibilityManager
import kotlin.math.ceil
import kotlin.math.hypot

/**
 * Tells [MaskTouches] about the touches of a window. [spots] says where the masks are, or null when
 * nobody can tell. Main thread.
 */
internal class LitMasks(private val spots: (decor: View) -> List<IntArray>?) {
  private val touches = MaskTouches()

  /** Whether what presses is a mouse, which lights what it is over before it touches it. */
  private var mouse = false

  val presses get() = touches.presses
  val leftAtMs get() = touches.leftAtMs
  val waitMs get() = touches.waitMs(SystemClock.uptimeMillis())

  /** Whether a picture taken now of the window of [decor] has to cover every mask whole. */
  fun whole(decor: View): Boolean = touches.isLit(SystemClock.uptimeMillis()) || pressedUnseen(decor)

  /**
   * Whether something that is not a finger may be pressing: a mouse, a keyboard or a screen reader. A key
   * lights up for them too, and nobody says when.
   */
  private fun pressedUnseen(decor: View): Boolean = mouse || !decor.isInTouchMode ||
    (decor.context.getSystemService(Context.ACCESSIBILITY_SERVICE) as? AccessibilityManager)?.isTouchExplorationEnabled == true

  /** [event], on the window whose root is [decor]. */
  fun onTouch(decor: View, event: MotionEvent) {
    val now = SystemClock.uptimeMillis()
    val action = event.actionMasked
    val panned = pannedBy(decor)
    mouse = event.isFromSource(InputDevice.SOURCE_MOUSE)
    if (action == MotionEvent.ACTION_DOWN) touches.rest(now)
    if (action == MotionEvent.ACTION_DOWN || action == MotionEvent.ACTION_POINTER_DOWN) {
      val i = event.actionIndex
      touches.began(event.getPointerId(i), event.getX(i), event.getY(i) + panned)
    }
    val slop = ViewConfiguration.get(decor.context).scaledTouchSlop.toFloat()
    val masks by lazy(LazyThreadSafetyMode.NONE) { masksIn(decor) }
    for (i in 0 until event.pointerCount) {
      val x = event.getX(i)
      val y = event.getY(i) + panned
      touches.at(event.getPointerId(i), x, y, slop, now) {
        masks?.any { x >= it[0] && y >= it[1] && x <= it[2] && y <= it[3] } != false
      }
    }
    if (action == MotionEvent.ACTION_POINTER_UP) touches.ended(event.getPointerId(event.actionIndex), now)
    if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) touches.rest(now)
  }

  private fun masksIn(decor: View): List<IntArray>? = try {
    spots(decor)
  } catch (_: Throwable) {
    null
  }

  /** The list that shows in [box] moved. */
  fun scrolled(box: IntArray) = touches.scrolled(box)

  /** Another window is in front: the fingers that were down stayed on the one before. */
  fun rest() = touches.rest(SystemClock.uptimeMillis())
}

/**
 * Where the ripple of [view] reaches when it is pressed, in window pixels, if it has one with no edges
 * of its own (`android_ripple` with `borderless`, or
 * `TouchableNativeFeedback.SelectableBackgroundBorderless()`): that one is drawn out of its view.
 */
internal fun rippleBoxOf(view: View): IntArray? {
  val ripple = looseIn(view.background) ?: looseIn(view.foreground) ?: return null
  val at = IntArray(2).also(view::getLocationInWindow)
  return rippleBox(at[0], at[1], view.width, view.height, ripple.radius)
}

/** The one in [drawable], as React Native puts it among the layers of a background. */
private fun looseIn(drawable: Drawable?): RippleDrawable? = when (drawable) {
  // Any layer, a mask too, is what gives it edges.
  is RippleDrawable -> drawable.takeIf { it.numberOfLayers == 0 }
  is LayerDrawable -> (0 until drawable.numberOfLayers).firstNotNullOfOrNull { looseIn(drawable.getDrawable(it)) }
  else -> null
}

/**
 * The box of the ripple of a view of [width] by [height] that is at ([left], [top]): a circle around
 * its middle that reaches its corners or, when it has one, as far as its [radius].
 */
internal fun rippleBox(left: Int, top: Int, width: Int, height: Int, radius: Int): IntArray {
  val far = if (radius >= 0) radius else ceil(hypot(width / 2.0, height / 2.0)).toInt()
  val x = left + width / 2
  val y = top + height / 2
  return intArrayOf(x - far - 1, y - far - 1, x + far + 1, y + far + 1)
}
