package com.nabrila.reactnative

import android.app.Activity
import android.graphics.Bitmap
import android.os.Handler
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.view.animation.Animation
import android.view.animation.AnimationUtils
import android.view.animation.Transformation
import java.lang.ref.WeakReference
import java.util.WeakHashMap

/** A picture was not taken because a screen is moving: the masks could miss what is shown. */
internal class ScreenMoving : RuntimeException("a screen is moving")

/**
 * How long the screen can still show a frame from before an animation ended or a view left: the
 * last frames are put on screen after the model already says it is over.
 */
private const val SETTLE_MS = 150L

/** Whether [animation] ended so recently that its last frames may not be on screen yet. */
internal fun justEnded(animation: Animation): Boolean =
  AnimationUtils.currentAnimationTimeMillis() - (animation.startTime + animation.computeDurationHint()) < SETTLE_MS

/**
 * Whether [animation] has its view drawn away from where the model has it: while it goes on and, when it
 * was told to stay as it ended (`fillAfter`), from then on.
 */
internal fun movesItsView(animation: Animation): Boolean {
  if (!animation.hasEnded()) return true
  if (!animation.fillAfter) return false
  val end = Transformation()
  animation.getTransformation(AnimationUtils.currentAnimationTimeMillis(), end)
  return !end.matrix.isIdentity
}

/** Whether something is so, or was until a moment ago ([SETTLE_MS]). */
internal class Lately {
  private var atMs: Long? = null

  fun of(now: Boolean): Boolean {
    val ms = SystemClock.uptimeMillis()
    if (now) atMs = ms
    return atMs?.let { ms - it < SETTLE_MS } == true
  }
}

/** Where the covered views were in one drawn frame, which stays on screen until the next one. */
private class Drawn(val boxes: List<Pair<WeakReference<View>, List<IntArray>>>) {
  var replacedAtMs: Long? = null
}

/**
 * What tells that the model of the view tree is not what is on screen. A view animation moves a
 * view without moving it in the model; and a covered view that left the tree can still be drawn
 * while its parent animates it out. To notice that second case, the covered views seen are kept
 * (weakly): the tree no longer lists them.
 */
internal class ScreenTransition {
  private val seen = WeakHashMap<View, Unit>()

  /** How many covered views have been seen: it changes when one shows up that was not there before. */
  var seenSoFar = 0
    private set
  private var watched: WeakReference<View>? = null
  private var onLayout: ViewTreeObserver.OnGlobalLayoutListener? = null
  private val frames = ArrayDeque<Drawn>()

  /** Whether a screen moves, and whether something hidden is not where its view is. */
  val moving = Lately()
  val astray = Lately()

  /**
   * The boxes, among the views [wanted], of the frames that were on screen a moment ago: the copy
   * can show one of them although the views have since moved or gone.
   */
  fun recentBoxes(wanted: (View) -> Boolean): List<IntArray> {
    drop(SystemClock.uptimeMillis())
    return frames.flatMap { boxesIn(it, wanted) }
  }

  /** Whether a frame was drawn since the window is watched: what an earlier one showed nobody noted. */
  val sawFrame get() = frames.isNotEmpty()

  /** The same, of the last frame: the views may have moved since, and that is not on screen yet. */
  fun shownBoxes(wanted: (View) -> Boolean): List<IntArray> = frames.lastOrNull()?.let { boxesIn(it, wanted) }.orEmpty()

  // One nobody holds any more was covered then, and it is all that can be said.
  private fun boxesIn(frame: Drawn, wanted: (View) -> Boolean) =
    frame.boxes.filter { it.first.get()?.let(wanted) != false }.flatMap { it.second }

  /** Whether one of the views [wanted] is in the window. */
  fun shows(wanted: (View) -> Boolean): Boolean = seen.keys.any { wanted(it) && it.isShown }

  /**
   * Where the views [wanted] are in the window of [decor], were a moment ago or are pressed from, for
   * who must keep away from them; null when one is not drawn where it is in the model, because it, or something it
   * is in, is being animated or has left.
   */
  fun spots(decor: View, wanted: (View) -> Boolean): List<IntArray>? {
    if (leaving(decor)) return null
    val boxes = recentBoxes(wanted).toMutableList()
    for (view in seen.keys) {
      if (!wanted(view) || !view.isShown) continue
      if (isAnimated(view)) return null
      boxes += boxesOf(view)
      boxes += reachOf(view)
    }
    return boxes
  }

  /** Whether one of the views [wanted] is over the whole of [box]. */
  fun covers(box: IntArray, wanted: (View) -> Boolean): Boolean = seen.keys.any { view ->
    wanted(view) && view.isShown && windowBox(view)?.let { holds(it, box) } == true
  }

  private fun isAnimated(view: View): Boolean {
    var at: View? = view
    while (at != null) {
      if (at.animation?.let(::movesItsView) == true) return true
      at = at.parent as? View
    }
    return false
  }

  /** Notes where the covered views are in the frame that was just drawn. */
  fun drawn() {
    val now = SystemClock.uptimeMillis()
    frames.lastOrNull()?.replacedAtMs = now
    drop(now)
    frames.addLast(Drawn(seen.keys.filter { it.isShown }.map { WeakReference(it) to boxesOf(it) }))
  }

  private fun drop(now: Long) {
    while (frames.firstOrNull()?.replacedAtMs?.let { now - it >= SETTLE_MS } == true) frames.removeFirst()
  }

  fun remember(view: View) {
    if (seen.put(view, Unit) == null) seenSoFar++
  }

  /** Whether a covered view seen before is out of the tree of [decor] but still attached, so still drawn. */
  fun leaving(decor: View): Boolean {
    seen.keys.removeAll { !it.isAttachedToWindow }
    return seen.keys.any { isOrphan(it, decor) }
  }

  private fun isOrphan(view: View, decor: View): Boolean {
    var child = view
    while (child !== decor) {
      // No parent while attached: it was removed and is only kept to be animated out.
      val parent = child.parent ?: return true
      // Another window's root: not part of this picture.
      if (parent !is ViewGroup) return false
      if (parent.indexOfChild(child) < 0) return true
      child = parent
    }
    return false
  }

  /**
   * Calls [onNewLayout] after each layout with the root of the window, so views that come and go between
   * captures are seen. The root is not held: it knows the whole activity.
   */
  fun watch(decor: View, onNewLayout: (View) -> Unit) {
    if (watched?.get() === decor) return
    unwatch()
    val observer = decor.viewTreeObserver
    if (!observer.isAlive) return
    val root = WeakReference(decor)
    val layout = ViewTreeObserver.OnGlobalLayoutListener { root.get()?.let(onNewLayout) }
    observer.addOnGlobalLayoutListener(layout)
    onLayout = layout
    watched = root
  }

  fun unwatch() {
    val observer = watched?.get()?.viewTreeObserver
    if (observer?.isAlive == true) onLayout?.let(observer::removeOnGlobalLayoutListener)
    onLayout = null
    watched = null
    seen.clear()
    frames.clear()
  }
}

/**
 * How long a capture holds back while a screen is moving: it tries again every [stepMs] until it
 * has been held for [limitMs].
 */
internal class TransitionHold(private val stepMs: Long, private val limitMs: Long) {
  private var sinceMs = -1L

  /** A picture is held back at [nowMs], for the first time or once more. */
  fun begin(nowMs: Long) {
    if (sinceMs < 0) sinceMs = nowMs
  }

  /** Milliseconds to wait before trying again; null once held for [limitMs]. */
  fun retryIn(nowMs: Long): Long? {
    begin(nowMs)
    return if (expired(nowMs)) null else stepMs
  }

  fun expired(nowMs: Long): Boolean = sinceMs >= 0 && nowMs - sinceMs >= limitMs

  fun clear() {
    sinceMs = -1L
  }
}

/**
 * The report's picture: waits, without blocking the main thread, for a transition to end, a list to be
 * back in its shape and what a finger lit in a mask to go out. After a second the list and the mask are
 * hidden whole, and only something hidden that still moves leaves the report without a picture.
 * [onDone] is called as in [ScreenCapture.start].
 */
internal fun ScreenCapture.startSettled(
  main: Handler,
  activity: () -> Activity?,
  maxSide: Int,
  onDone: (Bitmap?, Throwable?) -> Unit,
) {
  val hold = TransitionHold(stepMs = 50, limitMs = 1000)
  lateinit var attempt: Runnable
  attempt = Runnable {
    val last = hold.expired(SystemClock.uptimeMillis())
    start(activity(), maxSide, evenIfAnimating = last, evenIfStretched = last, evenIfLit = last) { bitmap, error ->
      if (error !is ScreenMoving) return@start onDone(bitmap, error)
      if (last) return@start onDone(null, NativeFailure(NativeFailure.CAPTURE_FAILED, "the screen did not settle"))
      main.postDelayed(attempt, hold.retryIn(SystemClock.uptimeMillis()) ?: 0)
    }
  }
  main.post(attempt)
}
