package android.view

class Window { val decorView = ViewGroup() }
interface ViewParent { val parent: ViewParent? }
open class View : ViewParent {
  companion object { const val VISIBLE = 0 }
  val resources get() = this
  val displayMetrics get() = this
  val density = 1f
  val width = 100
  val height = 100
  val scrollX = 0
  var scrollY = 0
    get() = if (broken) error("View failed") else field
  var broken = false
  override val parent: ViewParent? = null
  val matrix: android.graphics.Matrix get() = error("No transform")
  val visibility = VISIBLE
  val left = 0
  val top = 0
  val translationX = 0f
  val translationY = 0f
  val viewTreeObserver: ViewTreeObserver get() = error("No dialog")
  fun getHitRect(rect: android.graphics.Rect) = Unit
  fun hasWindowFocus() = true
}
open class ViewGroup : View() {
  val childCount = 0
  fun getChildAt(index: Int): View = error("No children")
}
class MotionEvent {
  companion object {
    const val ACTION_MOVE = 2
    const val ACTION_DOWN = 0
    const val ACTION_POINTER_DOWN = 5
  }
  val actionMasked = ACTION_DOWN
}

/** A frame every 16 ms. */
class Choreographer {
  fun interface FrameCallback { fun doFrame(ns: Long) }
  fun postFrameCallback(callback: FrameCallback) {
    android.os.Handler(android.os.Looper).postDelayed({ callback.doFrame(0) }, 16)
  }
  companion object { @JvmStatic fun getInstance() = Choreographer() }
}
