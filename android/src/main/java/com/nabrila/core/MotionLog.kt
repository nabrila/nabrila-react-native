package com.nabrila.core

/**
 * How the app moved between the pictures of a replay, as the report carries it (`replay.motion`):
 * the path of each finger, how far each list scrolled and how screens, sheets and dialogs came and
 * went. Positions only, never content. It holds what already stopped; the oldest go first when there
 * is too much. Lengths are in 1/10000 of the screen's width (x) or height (y); scale, opacity and
 * shade in 1/1000. Same limits and order as `ReplayMotion.toJson` in Dart and `MotionLog.swift`. Not
 * thread-safe: the caller serializes access.
 */
internal class MotionLog {
  /**
   * One list, from the moment it starts moving until it stops. The offset grows as the content goes
   * up or left; the same list keeps its [id] from one gesture to the next. [box] is the part of the
   * list on screen as it starts: `[x, y, width, height]`. [around] are the lists it is in, closest
   * first: it goes along when they scroll.
   */
  class Scroll(
    val id: Int,
    val vertical: Boolean,
    val box: IntArray,
    val offset: MotionSeries = MotionSeries(4),
    val around: List<Int> = emptyList(),
  )

  /**
   * One screen, sheet or dialog coming or going (`x`, `y`, `scale`, `opacity` of its corner), the
   * screen below it, and how dark that one gets. [box] is what moves, where it rests.
   */
  class Move(val entering: Boolean, val box: IntArray) {
    val top = MotionSeries(5, 5, 2, 4)
    val under = MotionSeries(5, 5, 2, 4)
    val dim = MotionSeries(4)
  }

  private val touches = ArrayList<MotionSeries>()
  private val scrolls = ArrayList<Scroll>()
  private val moves = ArrayList<Move>()

  /** A finger that left the screen. */
  fun add(touch: MotionSeries) {
    touch.close()
    if (touch.isEmpty) return
    insert(touch, touches) { it.startMs }
    if (touches.size > MAX_TOUCHES) touches.removeAt(0)
  }

  /**
   * A list that stopped, if it ever moved. A jump goes on in the last path of its list: an app that
   * jumps often would push every other movement out, and without the jump the viewer draws the next
   * picture out of place.
   */
  fun add(scroll: Scroll) {
    scroll.offset.close()
    if (scroll.offset.still) return
    if (scroll.offset.endMs - scroll.offset.startMs <= JUMP_MS && goesOn(scroll)) return
    insert(scroll, scrolls) { it.offset.startMs }
    // A jump can have made the path of a list that began long ago one of the newest.
    if (scrolls.size > MAX_SCROLLS) scrolls.minByOrNull { it.offset.endMs }?.let(scrolls::remove)
  }

  /** Whether [jump] could be added to the last path of its list. */
  private fun goesOn(jump: Scroll): Boolean {
    val at = scrolls.indexOfLast {
      it.id == jump.id && it.vertical == jump.vertical && it.box.contentEquals(jump.box) && it.around == jump.around
    }
    val last = scrolls.getOrNull(at)?.offset ?: return false
    if (last.size + jump.offset.size > MAX_SCROLL_POINTS) return false
    // The viewer gives each path to one visit to a screen: what happens in the next one is not part of it.
    if (moves.any { it.top.endMs > last.endMs }) return false
    val both = last.followedBy(jump.offset) ?: return false
    scrolls[at] = Scroll(jump.id, jump.vertical, jump.box, both, jump.around)
    return true
  }

  /**
   * A screen that arrived, or is gone. Nothing is said of one that was never seen to move: the viewer
   * fades what nobody measured.
   */
  fun add(move: Move) {
    move.top.close()
    move.under.close()
    move.dim.close()
    if (move.top.isEmpty || (move.top.still && move.under.still && move.dim.still)) return
    insert(move, moves) { it.top.startMs }
    if (moves.size > MAX_MOVES) moves.removeAt(0)
  }

  /** What it holds now, to be written while more comes in: nothing it holds is ever changed. */
  fun copy(): MotionLog = MotionLog().also {
    it.touches.addAll(touches)
    it.scrolls.addAll(scrolls)
    it.moves.addAll(moves)
  }

  fun clear() {
    touches.clear()
    scrolls.clear()
    moves.clear()
  }

  /** The movements since [sinceMs], timed from [originMs], as JSON; null without any. */
  fun json(originMs: Long, sinceMs: Long): String? {
    var room = MAX_NUMBERS
    /** The newest of [items] that fit, in the order they began, each with the numbers of its [series]. */
    fun <T> newest(items: List<T>, extra: Int, series: (T) -> List<MotionSeries>): List<Pair<T, List<String>>> {
      val out = ArrayList<Pair<T, List<String>>>()
      for (item in items.asReversed()) {
        val parts = series(item)
        // One that began before another can end after it.
        if (parts[0].endMs < sinceMs) continue
        val numbers = parts.map { it.numbers(originMs) }
        val count = numbers.sumOf { it.size } + extra
        if (count > room) break
        room -= count
        out.add(item to numbers.map { it.joinToString(",", "[", "]") })
      }
      return out.asReversed()
    }
    fun <T> all(name: String, items: List<T>, write: (T) -> String) =
      if (items.isEmpty()) null else items.joinToString(",", "\"$name\":[", "]", transform = write)

    val moved = all("moves", newest(moves, 4) { listOf(it.top, it.under, it.dim) }) { (move, numbers) ->
      val (top, under, dim) = numbers
      val below = if (move.under.isEmpty) "" else ""","under":$under"""
      val shade = if (move.dim.isEmpty) "" else ""","dim":$dim"""
      """{"way":"${if (move.entering) "in" else "out"}","box":${list(move.box)},"top":$top$below$shade}"""
    }
    val told = newest(scrolls, 5) { listOf(it.offset) }
    val ids = told.mapTo(HashSet()) { (scroll) -> scroll.id }
    val scrolled = all("scrolls", told) { (scroll, points) ->
      // The closest list that takes it along, of the ones this report tells about.
      val carrier = scroll.around.firstOrNull(ids::contains)?.let { ""","in":$it""" }.orEmpty()
      """{"id":${scroll.id}$carrier,"axis":"${if (scroll.vertical) "y" else "x"}","box":${list(scroll.box)},"points":${points[0]}}"""
    }
    val touched = all("touches", newest(touches, 0) { listOf(it) }) { (_, path) -> path[0] }
    val parts = listOfNotNull(touched, scrolled, moved)
    return if (parts.isEmpty()) null else parts.joinToString(",", "{", "}")
  }

  /** In the order they began, whichever ended first. */
  private fun <T> insert(item: T, items: ArrayList<T>, start: (T) -> Long) =
    items.add(items.indexOfLast { start(it) <= start(item) } + 1, item)

  private fun list(numbers: IntArray) = numbers.joinToString(",", "[", "]")

  companion object {
    const val MAX_TOUCHES = 400
    const val MAX_TOUCH_POINTS = 600
    const val MAX_SCROLLS = 200

    /** Points in the path of one list; a longer one goes on in another path. */
    const val MAX_SCROLL_POINTS = 600
    const val MAX_MOVES = 100

    /** Numbers a report may carry. */
    const val MAX_NUMBERS = 12_000

    /** A list that got where it is in no more than this, two frames of the screen, jumped there. */
    private const val JUMP_MS = 34

    /** Half a point of the screen each way, about what a finger shakes. */
    fun finger() = MotionSeries(15, 8)
  }
}
