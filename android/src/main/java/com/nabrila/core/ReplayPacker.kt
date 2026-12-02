package com.nabrila.core

/** One picture of the app, already masked and encoded. [atMs] is epoch milliseconds. */
internal class ReplayFrame(
  val atMs: Long,
  val bytes: ByteArray,
  val width: Int,
  val height: Int,
  val format: String = "jpeg",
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
    val last = frames.lastOrNull()
    val same = last != null && last.bytes.contentEquals(frame.bytes)
    if (same && !keep) return false
    val stored = if (same) ReplayFrame(frame.atMs, last!!.bytes, frame.width, frame.height, frame.format) else frame
    frames.addLast(stored)
    bytes += stored.bytes.size
    while (frames.size > maxFrames || bytes > maxBytes) bytes -= frames.removeFirst().bytes.size
    return true
  }

  fun snapshot(): List<ReplayFrame> = frames.toList()

  val size get() = frames.size

  fun clear() {
    frames.clear()
    bytes = 0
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

  /** The newest frames that are JPEGs of the size of the last one (a rotation starts over). */
  fun sameSizeRun(frames: List<ReplayFrame>): List<ReplayFrame> {
    val last = frames.lastOrNull()?.takeIf { it.format == "jpeg" } ?: return emptyList()
    var start = frames.size - 1
    while (start > 0) {
      val f = frames[start - 1]
      if (f.format != "jpeg" || f.width != last.width || f.height != last.height) break
      start--
    }
    return frames.subList(start, frames.size)
  }

  /** The newest [frames] whose bytes fit in [budget], oldest first. */
  fun framesWithin(frames: List<ReplayFrame>, budget: Int): List<ReplayFrame> {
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
   * @param encode JPEG frames at times (ms from the first) → MP4 bytes, or null/throws when it cannot.
   */
  fun pack(
    frames: List<ReplayFrame>,
    originMs: Long,
    budget: Int,
    encode: (jpegs: List<ByteArray>, times: List<Int>, width: Int, height: Int) -> ByteArray?,
  ): PackedReplay? {
    if (frames.isEmpty()) return null
    var run = sameSizeRun(frames)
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
    if (video != null && video.bytes.size > run.sumOf { it.bytes.size }) video = null
    if (video != null) {
      val last = run.last()
      val points = run.indices.joinToString(",") { i -> """{"tMs":${run[i].atMs - originMs},"vMs":${video.times[i]}}""" }
      val meta = """{"format":"mp4","bytes":${video.bytes.size},"width":${last.width},"height":${last.height},"frames":[$points]}"""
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
      """{"tMs":${f.atMs - originMs},"bytes":${f.bytes.size},"format":"${f.format}","width":${f.width},"height":${f.height}}"""
    }
    return PackedReplay(blob, """{"format":"images","frames":[$points]}""", false)
  }

  private class Video(val bytes: ByteArray, val times: List<Int>)

  private fun video(
    run: List<ReplayFrame>,
    encode: (List<ByteArray>, List<Int>, Int, Int) -> ByteArray?,
  ): Video? {
    if (run.size < 2) return null
    val times = videoTimes(run)
    val bytes = try {
      encode(run.map { it.bytes }, times, run.last().width, run.last().height)
    } catch (e: Exception) {
      null
    } ?: return null
    return Video(bytes, times)
  }
}
