package com.nabrila.reactnative

import android.os.Build
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import java.util.WeakHashMap

/** What a list takes to be back in its shape once nobody pulls it, with room to spare. */
internal const val STRETCH_MS = 500L

/** Places where a finger landed that are kept: a hand, twice. */
private const val MOST_SPOTS = 10

/**
 * Tells which lists may be stretched. From Android 12 on, one that is pulled past its end, or that gets
 * there with speed, is drawn stretched until a spring brings it back. What it holds shows then away
 * from where its views are, and away from what covers it. Android tells nobody (the `EdgeEffect` that
 * knows is private to each list), so this goes by what causes it. Main thread.
 */
internal class ListStretch {
  private class Place(var x: Int, var y: Int) {
    var movedAtMs: Long? = null
  }

  private val places = WeakHashMap<ViewGroup, Place>()
  private var pull: Pull? = null

  /** The lists that a walk of the views found. */
  fun found(lists: List<ViewGroup>) {
    for (list in lists) if (places[list] == null) places[list] = Place(list.scrollX, list.scrollY)
  }

  /** The app drew a frame: notes which lists moved in it, and says it ([onMoved]). */
  fun drawn(onMoved: (ViewGroup) -> Unit) {
    for ((list, place) in places) {
      if (list.scrollX == place.x && list.scrollY == place.y) continue
      place.x = list.scrollX
      place.y = list.scrollY
      place.movedAtMs = SystemClock.uptimeMillis()
      onMoved(list)
    }
  }

  /** [event], on the window whose root is [decor]. */
  fun onTouch(decor: View, event: MotionEvent) {
    if (!possible) return
    val pull = pull ?: Pull(ViewConfiguration.get(decor.context).scaledTouchSlop.toFloat()).also { pull = it }
    val panned = pannedBy(decor)
    val action = event.actionMasked
    if (action == MotionEvent.ACTION_DOWN || action == MotionEvent.ACTION_POINTER_DOWN) {
      val i = event.actionIndex
      pull.began(event.getPointerId(i), event.getX(i), event.getY(i) + panned, event.eventTime)
    }
    for (i in 0 until event.pointerCount) pull.moved(event.getPointerId(i), event.getX(i), event.getY(i) + panned)
    if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) pull.ended(event.eventTime)
  }

  /** Forgets what the fingers did. */
  fun rest() {
    pull = null
  }

  /** The lists that hold any of [views] and may be stretched right now. */
  fun around(views: List<View>): List<ViewGroup> {
    if (!possible) return emptyList()
    val now = SystemClock.uptimeMillis()
    val stretched = ArrayList<ViewGroup>()
    // Past one that was already looked at, so were all that hold it.
    val looked = HashSet<ViewGroup>()
    for (view in views) {
      var at = view.parent
      while (at is ViewGroup && looked.add(at)) {
        if (mayBe(at, now)) stretched += at
        at = at.parent
      }
    }
    return stretched
  }

  private fun mayBe(list: ViewGroup, nowMs: Long): Boolean {
    val always = list.overScrollMode == View.OVER_SCROLL_ALWAYS
    // Most of what holds a view is not a list.
    if (list.overScrollMode == View.OVER_SCROLL_NEVER || !always && list !in places) return false
    val ends = ListEnds(
      up = list.canScrollVertically(-1), down = list.canScrollVertically(1),
      left = list.canScrollHorizontally(-1), right = list.canScrollHorizontally(1),
      always = always,
    )
    return mayStretch(ends, places[list]?.movedAtMs, pull, nowMs) { windowBox(list) }
  }

  companion object {
    /** Before Android 12 the end of a list glows, and nothing in it moves. */
    val possible = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
  }
}

/**
 * The ends of itself that a list is at, from the ways it can still go: only those can be pulled past,
 * and only when there is more of it the other way or it `always` lets itself be pulled.
 */
internal class ListEnds(up: Boolean, down: Boolean, left: Boolean, right: Boolean, always: Boolean) {
  val top = !up && (down || always)
  val bottom = !down && (up || always)
  val start = !left && (right || always)
  val end = !right && (left || always)
  val any get() = top || bottom || start || end
}

/**
 * What the fingers did since the first one came down: where each one landed and which ways they went.
 * It counts until [STRETCH_MS] after the last one leaves, and a finger that comes before that goes on
 * with it, since it catches the list on its way back. Places are in window pixels.
 */
internal class Pull(private val slop: Float) {
  private class Spot(val x: Float, val y: Float)

  private val fingers = HashMap<Int, Spot>()
  private val landed = ArrayDeque<Spot>()
  private var up = false
  private var down = false
  private var left = false
  private var right = false
  private var endedAtMs: Long? = null

  /** When the first of these fingers came. */
  var sinceMs = 0L
    private set

  fun began(id: Int, x: Float, y: Float, nowMs: Long) {
    if (!lasts(nowMs)) {
      sinceMs = nowMs
      landed.clear()
      up = false
      down = false
      left = false
      right = false
    }
    endedAtMs = null
    val spot = Spot(x, y)
    fingers[id] = spot
    landed.addLast(spot)
    if (landed.size > MOST_SPOTS) landed.removeFirst()
  }

  fun moved(id: Int, x: Float, y: Float) {
    val from = fingers[id] ?: return
    if (x - from.x > slop) right = true
    if (from.x - x > slop) left = true
    if (y - from.y > slop) down = true
    if (from.y - y > slop) up = true
  }

  fun ended(nowMs: Long) {
    fingers.clear()
    endedAtMs = nowMs
  }

  fun lasts(nowMs: Long): Boolean = fingers.isNotEmpty() || endedAtMs?.let { nowMs - it < STRETCH_MS } == true

  /**
   * Whether one of them pulled a list that is at [ends] and shows in [box] past one of them. The list may
   * be drawn upside down (a chat), and then the finger goes the other way: any way along it counts.
   */
  fun pulls(ends: ListEnds, box: IntArray): Boolean {
    val past = (ends.top || ends.bottom) && (up || down) || (ends.start || ends.end) && (left || right)
    return past && landed.any { it.x >= box[0] && it.x <= box[2] && it.y >= box[1] && it.y <= box[3] }
  }
}

/** Whether a list at [ends] that last moved at [movedAtMs] may be stretched at [nowMs]. */
internal fun mayStretch(ends: ListEnds, movedAtMs: Long?, pull: Pull?, nowMs: Long, box: () -> IntArray?): Boolean {
  if (!ends.any) return false
  // It just got there, and maybe with speed.
  if (movedAtMs != null && nowMs - movedAtMs < STRETCH_MS) return true
  if (pull == null || !pull.lasts(nowMs)) return false
  // It got there with these fingers, or they caught it on its way back.
  if (movedAtMs != null && movedAtMs > pull.sinceMs - STRETCH_MS) return true
  return box()?.let { pull.pulls(ends, it) } == true
}
