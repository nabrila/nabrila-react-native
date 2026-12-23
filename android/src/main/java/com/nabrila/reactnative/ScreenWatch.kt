package com.nabrila.reactnative

import android.view.View
import android.view.ViewGroup
import com.nabrila.core.MotionLog
import java.lang.ref.WeakReference
import java.util.WeakHashMap

/** Part of the window a view covers to be a screen, a sheet or a dialog, and not a part of one. */
private const val SMALLEST_SCREEN = 0.15f

/**
 * Longest a screen may take to come or go and still hold the pictures back: past it (an endless
 * animation) they are taken again.
 */
internal const val LONGEST_HOLD_MS = 1500L

/** Longer than this it is not a screen changing, and it is left alone until it has been still. */
internal const val LONGEST_MOVE_MS = 4000L
private const val RESTED_MS = 1000L

/** No frame of the window. */
private const val NEVER = -1

/** What moves inside a page that has just come in is part of the page. */
private const val NEW_PAGE_MS = 1000L

/**
 * Follows the big views of a window frame by frame, to tell when a screen, a sheet or a dialog comes
 * in or leaves ([screenMove]). It reads where the app itself puts each view, whoever moves it: its
 * translation, scale and opacity, or its view animation. A screen on its way out is often no longer
 * in the tree although it is still drawn: it is followed until it is really gone.
 *
 * Only big views are looked at, and never inside a list: a few dozen numbers per drawn frame.
 */
internal class ScreenWatch(private val log: MotionLog, private val touches: TouchWatch) {
  /** [firstMs] is when it was first drawn, and [sinceMs] since when it has been without a break. */
  private class Big(view: View, val firstMs: Long) {
    val view = WeakReference(view)
    var sinceMs = firstMs

    /** Where it was drawn in the last frame: inside its parent, its parent in the window, and in the window. */
    var own = AT_REST
    var parent = AT_REST
    var place = AT_REST
    var width = 0f
    var height = 0f
    var frame = NEVER

    /** When it last moved, and whether there was a finger on the screen. */
    var movedAtMs = firstMs
    var pulled = false

    /** Where it rests: a finger may leave it half way for a while before it goes on. */
    var home: Place? = null
    var restless = false
    var animation: QuietAnimation? = null
    var path: ScreenPath? = null
  }

  private val known = WeakHashMap<View, Big>()

  /** The ones drawn in the last frame and in this one. */
  private var before = ArrayList<Big>()
  private var drawn = ArrayList<Big>()

  /** The ones on the move, since when, and whether a list was moving them. */
  private val moving = ArrayList<Big>()
  private var sinceMs = 0L
  private var frames = 0
  private var listFrames = 0

  /** The last page that came in, and when. */
  private var newest: WeakReference<View>? = null
  private var newestMs = 0L

  private var frame = 0
  private var frameMs = 0L
  private var atMs = 0L
  private var screenWidth = 0
  private var screenHeight = 0
  private var smallest = 0f
  private val reader = PlaceReader()

  val active get() = moving.isNotEmpty()

  /** When something last moved. */
  var movedAtMs = 0L
    private set

  /**
   * For how long a screen has been coming or going by [nowMs]; null when a picture taken then would not
   * show two of them half way. One that only gets lighter or darker in its place (a placeholder that
   * pulses) can be pictured.
   */
  fun holdsFor(nowMs: Long): Long? = (nowMs - sinceMs).takeIf { ms ->
    active && !byList && ms in 0 until LONGEST_HOLD_MS && moving.any { it.path?.run { !shownBefore || displaced } == true }
  }

  private val byList get() = listFrames * 2 > frames

  /** Right after a frame made for [frameMs] on the app's clock and [atMs] on the one of the pictures. */
  fun onFrame(decor: View, frameMs: Long, atMs: Long, listMoved: Boolean) {
    this.frameMs = frameMs
    this.atMs = atMs
    // The phone turned: where things were on the other screen says nothing.
    if (decor.width != screenWidth || decor.height != screenHeight) rest()
    frame++
    screenWidth = decor.width
    screenHeight = decor.height
    smallest = screenWidth.toFloat() * screenHeight * SMALLEST_SCREEN
    val last = before
    before = drawn
    drawn = last.apply { clear() }
    if (decor is ViewGroup) walk(decor, AT_REST, alone = true)
    for (big in before) if (big.frame != frame) missing(big)
    if (!active) return
    for (big in moving) big.path?.seen(drawn = big.frame == frame, screenWidth, screenHeight)
    // Another tab, or a page closed as it came in: what moved stays half way, and nothing waits for it.
    if (leftHalfWay(moving.mapNotNull { it.path })) return letGo()
    frames++
    if (listMoved) listFrames++
    if (atMs - sinceMs > LONGEST_MOVE_MS) giveUp()
  }

  /**
   * Since when nothing has moved nor held what did: the app may go on with it right after the finger
   * lets go. Null with a finger on the screen, that may go on pulling.
   */
  private val stillSinceMs get() = if (touches.heldSinceMs != null) null else maxOf(movedAtMs, touches.leftAtMs)

  /** When [settle] has something to say: it has stopped, or gone on for too long. Null when nothing moves. */
  val dueMs get() = if (active) stillSinceMs?.let { it + STILL_MS } ?: (sinceMs + LONGEST_MOVE_MS) else null

  /** Ends the movement if it is over by [nowMs]. True when a screen changed. */
  fun settle(nowMs: Long): Boolean {
    if (!active) return false
    if (stillSinceMs?.let { nowMs - it !in 0 until STILL_MS } != true) {
      if (nowMs - sinceMs !in 0 until LONGEST_MOVE_MS) giveUp()
      return false
    }
    val paths = moving.mapNotNull { big ->
      big.path?.also { it.shownAfter = onView(big) && big.shows(it.places.last()) > 0.05f }
    }
    val move = if (byList) null else screenMove(paths, screenWidth, screenHeight)
    if (move != null) {
      log.add(move)
      if (move.entering) {
        newest = moving.filter { it.path?.run { !shownBefore && shownAfter && shade == null } == true }.maxByOrNull { it.width * it.height }?.view
        newestMs = nowMs
      }
      for (big in moving) big.home = big.place
    }
    letGo()
    return move != null
  }

  /** Forgets what is moving, and where everything was: nobody looks for a while. */
  fun rest() {
    letGo()
    for (big in drawn) big.animation = null
    frame++
  }

  private fun giveUp() {
    for (big in moving) big.restless = true
    letGo()
  }

  private fun letGo() {
    for (big in moving) big.path = null
    moving.clear()
    frames = 0
    listFrames = 0
  }

  /** [alone] is false inside a page on the move: what moves with its page is not followed one by one. */
  private fun walk(group: ViewGroup, place: Place, alone: Boolean) {
    val inside = if (group.scrollX == 0 && group.scrollY == 0) place else {
      place.copy(x = place.x - group.scrollX * place.scale, y = place.y - group.scrollY * place.scale)
    }
    for (i in 0 until group.childCount) {
      val view = group.getChildAt(i)
      if (view.visibility != View.VISIBLE && view.animation == null) continue
      val area = view.width * inside.scale * view.height * inside.scale
      if (area >= smallest) {
        val big = known[view] ?: Big(view, atMs).also { known[view] = it }
        look(view, big, inside, alone)
        if (view is ViewGroup && !view.scrolls()) walk(view, big.place, alone && big.path == null)
      } else if (area == 0f && view is ViewGroup) {
        // React Native lets a view without a size hold others.
        walk(view, Place(view.left + view.translationX, view.top + view.translationY, 1f, view.alpha).within(inside), alone)
      }
    }
  }

  /** Notes where [view] was drawn, and follows it from the moment it moves. */
  private fun look(view: View, big: Big, parent: Place, alone: Boolean) {
    // Drawn in the frame before too: else where it was then means nothing.
    val seen = big.frame == frame - 1
    big.frame = frame
    drawn.add(big)
    if (seen && big.path == null && parent == big.parent && big.animation == null && big.own.isStillOf(view) &&
      big.width == view.width.toFloat() && big.height == view.height.toFloat()
    ) return
    val before = big.place
    val animation = view.animation
    if (animation == null) big.animation = null
    else if (big.animation?.isOf(animation) != true) big.animation = QuietAnimation.of(animation)
    val own = reader.of(view, big.animation, frameMs)
    if (!own.within(parent).isFinite) {
      // An app can put a view nowhere (a division by zero): it stays where it last was, if anywhere.
      if (!seen) big.frame = NEVER
      return
    }
    val changed = seen && own.differs(big.own, maxOf(view.width, view.height).toFloat())
    val stillMs = atMs - big.movedAtMs
    if (changed && alone && big.path == null && rested(big)) big.home = before
    if (!seen) big.sinceMs = atMs
    if (!seen || changed || big.path != null) big.own = own
    if (!seen || changed) {
      big.movedAtMs = atMs
      big.pulled = touches.heldSinceMs != null
    }
    big.parent = parent
    big.place = big.own.within(parent)
    big.width = view.width.toFloat()
    big.height = view.height.toFloat()
    if (big.restless) {
      if (stillMs < RESTED_MS) return
      big.restless = false
    }
    val arrives = !seen && big.animation?.ended == false
    if (alone && big.path == null && (changed || arrives) && !insideNewPage(view)) follow(view, big, before.takeIf { seen })
    val path = big.path ?: return
    path.add(atMs, big.place)
    if (path.movedAtMs == atMs) movedAtMs = atMs
  }

  /**
   * Whether [big] was resting where it was until now. Where a finger left it may be half way: it can
   * pull again, and the app may take a moment to finish what the finger began.
   */
  private fun rested(big: Big): Boolean =
    big.home == null || !big.pulled || (touches.heldSinceMs ?: atMs) - maxOf(big.movedAtMs, touches.leftAtMs) > RESTED_MS

  private fun follow(view: View, big: Big, before: Place?) {
    // A banner that turns by itself in the page below.
    if (windowBox(view)?.let { isCovered(view, it) } == true) return
    if (!active) {
      sinceMs = atMs
      movedAtMs = atMs
    }
    // Something in it may have started before.
    moving.removeAll { inner ->
      val within = inner.view.get()?.let { isInside(it, view) } == true
      if (within) inner.path = null
      within
    }
    val shown = before != null && atMs - big.sinceMs > STILL_MS && big.shows(before) > 0.05f
    // One that holds what was seen some other time is not new either: it is back.
    val back = isKnown(view) || anyInside(view, test = ::isKnown)
    val covers = big.width * big.place.scale >= screenWidth * 0.95f && big.height * big.place.scale >= screenHeight * 0.9f
    val path = ScreenPath(big.width, big.height, shown, back, if (covers) shadeOf(view) else null, big.home)
    // Where it was until this frame.
    if (before != null) path.add(atMs - 1, before)
    big.path = path
    moving.add(big)
  }

  /** One that was drawn in the last frame and is no longer in the tree: it may still be drawn. */
  private fun missing(big: Big) {
    val view = big.view.get() ?: return
    val left = leftTheTree(view)
    val animation = big.animation
    if (left && view.animation == null && animation != null) {
      // Its last frame was just drawn: the animation is over, and the view goes with it.
      big.path?.let { path ->
        path.add(atMs, reader.of(view, animation, frameMs).within(big.parent))
        if (path.movedAtMs == atMs) movedAtMs = atMs
      }
    } else if (left && view.isAttachedToWindow) {
      return look(view, big, big.parent, alone = true)
    }
    // An animation knows who listens to it, often the page itself: nobody here keeps that alive.
    big.animation = null
  }

  /** How much of [this] shows when it is at [place], 0 to 1. */
  private fun Big.shows(place: Place) = place.shows(width, height, screenWidth, screenHeight)

  private fun onView(big: Big): Boolean {
    val view = big.view.get() ?: return false
    return big.frame == frame && view.isAttachedToWindow && !leftTheTree(view) && view.visibility == View.VISIBLE
  }

  /** Whether what moves is content of the page that has just come in. */
  private fun insideNewPage(view: View): Boolean {
    val page = newest?.get() ?: return false
    return atMs - newestMs <= NEW_PAGE_MS && isInside(view, page)
  }

  /** Whether [view] is a big one that was drawn some other time. */
  private fun isKnown(view: View) = known[view]?.let { atMs - it.firstMs > STILL_MS } == true
}
