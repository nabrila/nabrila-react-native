package com.nabrila.reactnative

/**
 * One spare picture kept between replay frames, so each frame does not allocate a new full-size
 * bitmap. An item is only ever handed back ([give]) after its JPEG was written, and [take] hands
 * it out to a single owner, so nobody reads one while another writes it. A different size gets a
 * fresh one. [clear] (stop, pause) frees the spare and invalidates what is still in flight: its
 * [give] frees it instead of keeping it.
 */
internal class ReusePool<T : Any>(
  private val sizeOf: (T) -> Pair<Int, Int>,
  private val release: (T) -> Unit,
) {
  private var spare: T? = null
  private var epoch = 0

  /** Read before [take]; hand it back to [give] with the item. */
  @Synchronized fun epoch(): Int = epoch

  @Synchronized fun take(width: Int, height: Int): T? {
    val item = spare ?: return null
    spare = null
    if (sizeOf(item) == width to height) return item
    release(item)
    return null
  }

  @Synchronized fun give(item: T, fromEpoch: Int) {
    if (fromEpoch != epoch || spare != null) return release(item)
    spare = item
  }

  @Synchronized fun clear() {
    epoch++
    spare?.let(release)
    spare = null
  }
}

/** A pixel array that grows and is reused for every mask of every frame (one thread at a time). */
internal class PixelScratch {
  private var pixels = IntArray(0)

  fun of(size: Int): IntArray {
    if (pixels.size < size) pixels = IntArray(size)
    return pixels
  }
}

/**
 * Reports the main thread's cost of a capture once, when both are known: that the capture worked
 * (said on the capture thread) and how long the main thread spent starting it (said when the start
 * returns). Either can come first.
 */
internal class MainCost(private val report: (Double) -> Unit) {
  private var ms = -1.0
  private var worked = false
  private var done = false

  @Synchronized fun measured(ms: Double) {
    this.ms = ms
    fire()
  }

  /** More of the main thread's time, spent after [measured] and before [succeeded]. */
  @Synchronized fun add(more: Double) {
    ms += more
  }

  @Synchronized fun succeeded() {
    worked = true
    fire()
  }

  private fun fire() {
    if (done || !worked || ms < 0) return
    done = true
    report(ms)
  }
}
