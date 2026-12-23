package com.nabrila.reactnative

/** While a person acts (a tap or a screen change), pictures come this often for [BURST_MS]. */
internal const val BURST_INTERVAL_MS = 400L
internal const val BURST_MS = 2000L

/** Shortest time between two pictures, even for the one a tap asks for. */
internal const val MIN_GAP_MS = 100L

/** Shortest time between two pictures of a list on the move. */
internal const val SCROLL_GAP_MS = 250L

/**
 * How much of itself a list may scroll before it needs a new picture. Under one, so every picture
 * overlaps the one before it.
 */
internal const val SCROLL_STEP = 0.6

/** The same on a phone that struggles: as few pictures as leave no part of the list unseen. */
internal const val SLOW_SCROLL_STEP = 0.85

/** Shortest time between two pictures on a phone that struggles, but for the one a tap asks for. */
internal const val SLOW_GAP_MS = 300L

/**
 * How many pictures that nobody could guess such a phone takes in a row before it goes back to its
 * pace: what a fling needs.
 */
internal const val SLOW_BURST = 3

/**
 * What the app gets to show what the network just answered before a picture is taken of it: a few
 * frames.
 */
internal const val ANSWER_MS = 80L

/**
 * Past this an answer is old news. After the picture of one, the next ones come [BURST_INTERVAL_MS]
 * apart for this long: an app that never stops asking must not fill the replay.
 */
internal const val ANSWER_STALE_MS = 1000L

/**
 * How long the app goes without drawing before the next change counts as a new one, and not as more
 * of the last.
 */
internal const val STILLNESS_MS = 120L

/**
 * When the next picture is due, and when what it shows appeared. The same rules as `ReplayRecorder`
 * in the Flutter SDK. Main thread; times are those of the pictures' clock.
 */
internal class ReplayPace(private val intervalMs: Long) {
  /** A tap wants a picture right away, kept even when it looks like the last one. */
  var anchor = false
    private set

  /** Something just stopped moving: the screen it left is worth a picture. */
  private var settled = false
  private var burstUntilMs = Long.MIN_VALUE
  private var askedAtMs: Long? = null

  /** The newest answer of the network that no picture shows, and when one was last taken for that. */
  private var answeredAtMs: Long? = null
  private var newsAtMs: Long? = null

  /**
   * When the pictures taken in a row would have ended at the pace of a phone that struggles (see
   * [SLOW_BURST]).
   */
  private var owedUntilMs = 0L

  /** When the app last drew, and when it began to after being still. */
  private var paintedAtMs: Long? = null
  private var stirredAtMs: Long? = null

  /** A tap ([tap] true) or a screen change. */
  fun interaction(nowMs: Long, tap: Boolean) {
    burstUntilMs = nowMs + BURST_MS
    if (tap) anchor = true
  }

  fun settled() {
    settled = true
  }

  /**
   * The network just answered the app: what it draws next is likely about that. While a spinner turns
   * nothing else tells when an error came up, and the replay would show it once everything stopped.
   */
  fun answered(nowMs: Long) {
    answeredAtMs = nowMs
  }

  /** The picture a tap asked for did not come out: it is still wanted. */
  fun again() {
    anchor = true
  }

  /**
   * A picture was asked for, or could not be; the next one counts from here. [modeMs] and [travelled]
   * are those of [dueIn].
   */
  fun asked(nowMs: Long, modeMs: Long = intervalMs, travelled: Double? = null) {
    val news = hasNews(nowMs)
    val unseen = settled || news || (travelled != null && travelled >= stepOf(modeMs))
    if (unseen && !anchor && modeMs > intervalMs) owe(nowMs, modeMs / 4)
    if (news) {
      answeredAtMs = null
      newsAtMs = nowMs
    }
    askedAtMs = nowMs
    anchor = false
    settled = false
  }

  /** Counts a picture that nobody could guess towards [SLOW_BURST]. */
  private fun owe(nowMs: Long, spacingMs: Long) {
    val ahead = owedUntilMs - nowMs
    owedUntilMs = nowMs + spacingMs + if (ahead in 1..spacingMs * SLOW_BURST) ahead else 0
  }

  /**
   * Milliseconds until the next picture; zero when it is due. [modeMs] is the interval the governor
   * chose and [travelled] how much of itself a moving list went since the last picture, null when
   * none moves.
   */
  fun dueIn(nowMs: Long, modeMs: Long, travelled: Double?): Long {
    val asked = askedAtMs ?: return 0
    // The clock went back: nobody can tell how long it has been.
    if (nowMs < asked) return 0
    var due = asked + waitMs(nowMs, modeMs, travelled)
    // An answer shortens the wait, but only once the app has had the time to show it.
    val shown = answeredAtMs?.plus(ANSWER_MS)
    if (shown != null && shown > nowMs) due = minOf(due, maxOf(shown, asked + waitMs(shown, modeMs, travelled)))
    return (due - nowMs).coerceAtLeast(0)
  }

  /** How long to wait after the last picture before taking the next one. */
  fun waitMs(nowMs: Long, modeMs: Long, travelled: Double?): Long = when {
    anchor -> MIN_GAP_MS
    travelled != null -> if (travelled < stepOf(modeMs)) modeMs else soonMs(nowMs, modeMs, SCROLL_GAP_MS)
    settled -> soonMs(nowMs, modeMs, MIN_GAP_MS)
    hasNews(nowMs) -> soonMs(nowMs, modeMs, if (hadNews(nowMs)) BURST_INTERVAL_MS else MIN_GAP_MS)
    // A phone that struggles gets no bursts: the rate the governor chose is the rate.
    modeMs > intervalMs -> modeMs
    // Not a window left in the future by a clock that went back.
    burstUntilMs - nowMs in 1..BURST_MS -> minOf(BURST_INTERVAL_MS, modeMs)
    else -> modeMs
  }

  private fun stepOf(modeMs: Long) = if (modeMs > intervalMs) SLOW_SCROLL_STEP else SCROLL_STEP

  /** Whether the app has had the time to show an answer that nobody pictured. */
  private fun hasNews(nowMs: Long) = answeredAtMs?.let { nowMs - it in ANSWER_MS..ANSWER_STALE_MS } ?: false

  /** Whether a picture was taken for one a moment ago. */
  private fun hadNews(nowMs: Long) = newsAtMs?.let { Math.abs(nowMs - it) < ANSWER_STALE_MS } ?: false

  /**
   * The wait for what nobody could tell from the pictures around it: a screen that came to rest, what
   * the network answered, or the part of a list that was not seen yet. It is [usualMs] or, on a phone
   * that struggles, [SLOW_GAP_MS] for [SLOW_BURST] in a row and then a quarter of its interval: a list
   * goes by in a second, and one that never stops costs no more than that pace.
   */
  private fun soonMs(nowMs: Long, modeMs: Long, usualMs: Long): Long {
    if (modeMs <= intervalMs) return usualMs
    val gap = maxOf(usualMs, SLOW_GAP_MS)
    val spacing = modeMs / 4
    val early = owedUntilMs - nowMs - spacing * (SLOW_BURST - 1)
    // More than that is not a debt: the clock went back, or the pace changed.
    if (early !in 1..spacing) return gap
    return maxOf(gap, nowMs - (askedAtMs ?: nowMs) + early)
  }

  /** The app drew a frame at [atMs]. */
  fun painted(atMs: Long) {
    val last = paintedAtMs
    if (last == null || atMs - last > STILLNESS_MS) stirredAtMs = atMs
    paintedAtMs = atMs
  }

  /**
   * When what is on screen at [atMs] appeared: the app began to draw after being still or, if it was
   * drawing all along (a spinner), it stopped. Null when it never stopped, so nobody can tell.
   *
   * Nothing is pictured while somebody types on a mask, and what is there now may have come with the
   * last key: it is not told before the finger left it, at [typedAtMs].
   */
  fun changedBy(atMs: Long, lastPictureMs: Long?, typedAtMs: Long? = null): Long? {
    val painted = paintedAtMs ?: return null
    var stirred = stirredAtMs ?: return null
    if (painted > atMs) return null
    if (typedAtMs != null && typedAtMs in stirred..painted) stirred = typedAtMs
    if (lastPictureMs == null || stirred > lastPictureMs) return stirred
    return if (atMs - painted > STILLNESS_MS) painted else null
  }
}

/**
 * Puts the time of a frame or a touch (`uptimeMillis`) on the clock of the pictures. The two run
 * alike, so the distance between them is kept: it only changes when the phone slept or its clock
 * was set.
 */
internal class FrameClock(private val wall: () -> Long, private val uptime: () -> Long) {
  private var gapMs: Long? = null

  fun wallOf(uptimeMs: Long): Long {
    val before = uptime()
    val now = wall() - before
    val known = gapMs
    // Interrupted between the two readings, they say nothing about each other.
    val sure = uptime() - before <= 1
    val gap = if (known == null || (sure && Math.abs(now - known) > SAME_GAP_MS)) now else known
    gapMs = gap
    return uptimeMs + gap
  }

  private companion object {
    const val SAME_GAP_MS = 20L
  }
}
