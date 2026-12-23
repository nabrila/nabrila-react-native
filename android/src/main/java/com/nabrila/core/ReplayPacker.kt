package com.nabrila.core

/**
 * One picture of the app, already masked and encoded. [atMs] is epoch milliseconds. [changedAtMs] is
 * when what the picture shows appeared, up to a second before the picture; null when nobody can tell.
 */
internal class ReplayFrame(
  val atMs: Long,
  val bytes: ByteArray,
  val width: Int,
  val height: Int,
  val format: String = "jpeg",
  val changedAtMs: Long? = null,
)

/**
 * The last moments of the app as masked JPEGs, in memory. The oldest go first when there are more
 * than [maxFrames] or more than [maxBytes]. Same as the recorder of the Flutter SDK. Not
 * thread-safe: the caller serializes access.
 */
internal class ReplayBuffer(private val maxFrames: Int, private val maxBytes: Int) {
  private val frames = ArrayDeque<ReplayFrame>()
  private var bytes = 0

  /**
   * Keeps [frame] unless it repeats the last one (same bytes) and [keep] is false: a kept repeat
   * shares the bytes of the frame it repeats. Returns false when it was dropped as a repeat.
   */
  fun add(frame: ReplayFrame, keep: Boolean = false): Boolean {
    lastAtMs = frame.atMs
    val last = frames.lastOrNull()
    val same = last != null && last.bytes.contentEquals(frame.bytes)
    if (same && !keep) return false
    val stored = if (same) {
      ReplayFrame(frame.atMs, last!!.bytes, frame.width, frame.height, frame.format, frame.changedAtMs)
    } else {
      frame
    }
    frames.addLast(stored)
    bytes += stored.bytes.size
    while (frames.isNotEmpty() && (frames.size > maxFrames || bytes > maxBytes)) {
      bytes -= frames.removeFirst().bytes.size
    }
    return true
  }

  fun snapshot(): List<ReplayFrame> = frames.toList()

  val size get() = frames.size

  /**
   * When the app was last pictured, also when that picture was dropped as a repeat: up to then
   * nothing had changed. Null before any.
   */
  var lastAtMs: Long? = null
    private set

  fun clear() {
    frames.clear()
    bytes = 0
    lastAtMs = null
  }
}

/** The replay as one file's bytes and the manifest's `replay` as JSON. */
internal class PackedReplay(val blob: ByteArray, val metaJson: String, val isVideo: Boolean)

/**
 * Packs frozen frames the way `_packReplay` does in the Flutter SDK: an MP4 when the encoder works
 * and it is worth sending, else the single JPEGs that fit. The report is never lost because of the
 * replay: a failing encoder is a fallback, not an error.
 */
internal object ReplayPacker {
  /** Longest pause the video shows; the real time of each frame stays in the report. */
  const val MAX_VIDEO_GAP_MS = 1500

  /** Where each frame goes in the video: real gaps, with idle ones shortened. */
  fun videoTimes(frames: List<ReplayFrame>): List<Int> {
    var t = 0
    return frames.mapIndexed { i, frame ->
      if (i > 0) t += (frame.atMs - frames[i - 1].atMs).coerceIn(1L, MAX_VIDEO_GAP_MS.toLong()).toInt()
      t
    }
  }

  /**
   * What each picture may weigh in the video of a phone that only takes a bitrate, and the least that
   * bitrate goes down to.
   */
  const val VIDEO_PICTURE_BYTES = 6000
  const val MIN_VIDEO_BITRATE = 40_000

  /**
   * Bits per second for a video with a picture at each of [times]. A bitrate spends by the second, so
   * a burst would share what one picture needs. Same as `videoBitrate` in Dart.
   */
  fun videoBitrate(times: List<Int>): Int {
    val last = times.lastOrNull() ?: return MIN_VIDEO_BITRATE
    // The last picture stays for one more second.
    return maxOf(MIN_VIDEO_BITRATE.toLong(), VIDEO_PICTURE_BYTES * 8L * times.size * 1000 / (last + 1000)).toInt()
  }

  /**
   * How much the aspect ratio of two frames may differ and still be the same screen (pixel
   * rounding at each scale). Same in the Dart and Swift versions.
   */
  const val ASPECT_TOLERANCE = 0.02

  private fun sameShape(f: ReplayFrame, last: ReplayFrame): Boolean {
    if (f.format != "jpeg" || f.width <= 0 || f.height <= 0 || last.width <= 0 || last.height <= 0) {
      return false
    }
    if ((f.width > f.height) != (last.width > last.height)) return false
    val ratio = last.width.toDouble() / last.height
    return Math.abs(f.width.toDouble() / f.height - ratio) <= ASPECT_TOLERANCE * ratio
  }

  /**
   * The newest frames that are JPEGs shaped like the last one: a rotation or a new aspect ratio
   * starts over, but a smaller scale (the governor's steps) does not.
   */
  fun sameShapeRun(frames: List<ReplayFrame>): List<ReplayFrame> {
    val last = frames.lastOrNull()?.takeIf { it.format == "jpeg" && it.width > 0 && it.height > 0 }
      ?: return emptyList()
    var start = frames.size - 1
    while (start > 0 && sameShape(frames[start - 1], last)) start--
    return frames.subList(start, frames.size)
  }

  /**
   * The biggest frame of [run] sets the video size (the first one on a tie): it gives the sharpest
   * video, and a smaller frame is enlarged when encoded.
   */
  fun videoSize(run: List<ReplayFrame>): Pair<Int, Int>? {
    val biggest = run.maxByOrNull { it.width.toDouble() * it.height.toDouble() } ?: return null
    return biggest.width to biggest.height
  }

  /** The newest [frames] whose bytes fit in [budget], oldest first. */
  fun framesWithin(frames: List<ReplayFrame>, budget: Int): List<ReplayFrame> {
    if (budget <= 0) return emptyList()
    val kept = ArrayList<ReplayFrame>()
    var used = 0L
    for (frame in frames.asReversed()) {
      if (used + frame.bytes.size > budget) break
      used += frame.bytes.size
      kept.add(frame)
    }
    return kept.asReversed()
  }

  /**
   * @param originMs where `tMs` counts from (the oldest event), epoch milliseconds.
   * @param motion how the app moved between the frames, already JSON ([MotionLog.json]).
   * @param pace when something held the replay back and why, already JSON ([PaceLog.json]).
   * @param encode JPEG frames at times (ms from the first) → MP4 bytes, or null/throws when it cannot.
   */
  fun pack(
    frames: List<ReplayFrame>,
    originMs: Long,
    budget: Int,
    motion: String? = null,
    pace: String? = null,
    encode: (jpegs: List<ByteArray>, times: List<Int>, width: Int, height: Int) -> ByteArray?,
  ): PackedReplay? {
    if (frames.isEmpty() || budget <= 0) return null
    var run = sameShapeRun(frames)
    var video = video(run, encode)
    // Too long for the budget: keep halving to the newest frames.
    while (video != null && video.bytes.size > budget) {
      val fewer = run.size / 2
      if (fewer < 2) {
        video = null
      } else {
        run = run.subList(run.size - fewer, run.size)
        video = video(run, encode)
      }
    }
    // Some encoders ignore the quality asked for; a video heavier than its own frames is not worth it.
    if (video != null && video.bytes.size.toLong() > run.sumOf { it.bytes.size.toLong() }) video = null
    val more = (motion?.let { ""","motion":$it""" } ?: "") + (pace?.let { ""","pace":$it""" } ?: "")
    // When what the picture shows appeared, only when somebody knows.
    fun changed(f: ReplayFrame) = f.changedAtMs?.let { ""","cMs":${maxOf(0L, it - originMs)}""" } ?: ""
    if (video != null) {
      val points = run.indices.joinToString(",") { i ->
        """{"tMs":${maxOf(0L, run[i].atMs - originMs)},"vMs":${video.times[i]}${changed(run[i])}}"""
      }
      val meta = """{"format":"mp4","bytes":${video.bytes.size},"width":${video.width},"height":${video.height},"frames":[$points]$more}"""
      return PackedReplay(video.bytes, meta, true)
    }
    val kept = framesWithin(frames, budget)
    if (kept.isEmpty()) return null
    val blob = ByteArray(kept.sumOf { it.bytes.size })
    var at = 0
    for (f in kept) {
      f.bytes.copyInto(blob, at)
      at += f.bytes.size
    }
    val points = kept.joinToString(",") { f ->
      """{"tMs":${maxOf(0L, f.atMs - originMs)}${changed(f)},"bytes":${f.bytes.size},"format":${jsonString(f.format)},"width":${f.width},"height":${f.height}}"""
    }
    return PackedReplay(blob, """{"format":"images","frames":[$points]$more}""", false)
  }

  private fun jsonString(value: String): String {
    val sb = StringBuilder(value.length + 2).append('"')
    for (ch in value) {
      when {
        ch == '"' -> sb.append("\\\"")
        ch == '\\' -> sb.append("\\\\")
        ch.code < 0x20 -> sb.append(String.format(java.util.Locale.ROOT, "\\u%04x", ch.code))
        else -> sb.append(ch)
      }
    }
    return sb.append('"').toString()
  }

  private class Video(val bytes: ByteArray, val times: List<Int>, val width: Int, val height: Int)

  private fun video(
    run: List<ReplayFrame>,
    encode: (List<ByteArray>, List<Int>, Int, Int) -> ByteArray?,
  ): Video? {
    if (run.size < 2) return null
    val (width, height) = videoSize(run) ?: return null
    val times = videoTimes(run)
    val bytes = try {
      encode(run.map { it.bytes }, times, width, height)
    } catch (e: Exception) {
      null
    }?.takeIf { it.isNotEmpty() } ?: return null
    return Video(bytes, times, width, height)
  }
}
