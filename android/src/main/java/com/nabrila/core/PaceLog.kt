package com.nabrila.core

/**
 * When something held the replay back and why, for the report: a video that skips a few seconds
 * because the phone was short of memory must not look like an app that froze.
 */
class PaceLog {
  private data class Change(val atMs: Long, val mode: ReplayMode)

  private val changes = ArrayDeque<Change>()

  /** The replay records like [mode] from [atMs] on. */
  fun note(atMs: Long, mode: ReplayMode) {
    val last = changes.lastOrNull()?.mode
    if (last != null && last.why == mode.why && last.paused == mode.paused && last.scale == mode.scale &&
      last.intervalMs == mode.intervalMs && last.tookMs == mode.tookMs
    ) {
      return
    }
    changes.addLast(Change(atMs, mode))
    if (changes.size > MOST_CHANGES) changes.removeFirst()
  }

  fun clear() = changes.clear()

  /**
   * Every stretch in which something held it back between [fromMs] and [untilMs], oldest first, with
   * its `tMs` counted from [originMs]; `null` without any. A stretch says the least it recorded with.
   */
  fun json(originMs: Long, fromMs: Long, untilMs: Long): String? {
    val out = ArrayList<String>()
    var open: Change? = null
    fun close(endMs: Long) {
      val (atMs, mode) = open ?: return
      open = null
      val startMs = maxOf(atMs, fromMs)
      if (endMs <= startMs) return
      val how = if (mode.paused) {
        "\"paused\":true"
      } else {
        "\"scale\":${Math.round(mode.scale * 100) / 100.0},\"everyMs\":${mode.intervalMs}" +
          (mode.tookMs?.let { ",\"tookMs\":$it" } ?: "")
      }
      out.add(
        "{\"tMs\":${startMs - originMs},\"ms\":${endMs - startMs}," +
          "\"why\":\"${mode.why?.name?.lowercase()}\",$how}",
      )
    }
    for (change in changes) {
      val mode = change.mode
      val now = open
      if (now != null && now.mode.why == mode.why && now.mode.paused == mode.paused) {
        val more = mode.scale > now.mode.scale || mode.intervalMs < now.mode.intervalMs
        if (!more) open = Change(now.atMs, mode)
        continue
      }
      close(change.atMs)
      if (mode.why != null) open = change
    }
    close(untilMs)
    return if (out.isEmpty()) null else out.takeLast(MOST_STRETCHES).joinToString(",", "[", "]")
  }

  companion object {
    /** Changes kept, the newest: a phone that comes and goes says it all in a few. */
    const val MOST_CHANGES = 60
    const val MOST_STRETCHES = 30
  }
}
