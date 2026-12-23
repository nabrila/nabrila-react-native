package com.nabrila.reactnative

import android.os.Build
import com.nabrila.core.PackedReplay
import com.nabrila.core.ReplayPacker
import com.nabrila.core.VideoEncoder
import java.io.File
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * A replay written to the attachments folder, ready for `sealToOutbox`. [originMs] is where the
 * report's `tMs` count from: the first event, or the first picture when it is older.
 */
internal class TakenReplay(val ref: String, val bytes: Long, val metaJson: String, val originMs: Long)

/**
 * Freezes what the [ReplayRecorder] kept and packs it as the Flutter SDK does: an MP4 from the
 * shared [VideoEncoder], or the single JPEGs when the encoder fails, hangs or is not worth sending.
 * Recording stays paused until the replay is released ([REF_PREFIX] refs), so the screens of the
 * report are not recorded.
 */
internal class ReplayTaker(
  private val recorder: ReplayRecorder,
  private val attachments: Attachments,
  private val video: VideoEncoder,
  private val videoQuality: () -> Double,
) {
  // The encoder is not thread-safe and some phones' encoders hang (reported on HyperOS): one
  // worker, and a bounded wait after which the report goes out with single frames.
  private val videoWorker = Executors.newSingleThreadExecutor { r -> Thread(r, "nabrila-video").apply { isDaemon = true } }

  fun take(budgetBytes: Int, originMs: Long): TakenReplay? {
    recorder.pause()
    var kept = false
    try {
      // A phone short of disk sends the report without the video.
      if (!recorder.videoAllowed()) return null
      val frames = recorder.snapshot()
      if (frames.isEmpty()) return null
      val first = frames.first().atMs
      val origin = if (originMs > 0) minOf(originMs, first) else first
      val motion = recorder.motionSince(origin, first)
      val held = recorder.heldSince(origin, first)
      val packed = ReplayPacker.pack(frames, origin, budgetBytes, motion, held, ::encodeVideo) ?: return null
      val written = write(packed, origin)
      kept = true
      return written
    } finally {
      if (!kept) recorder.resume()
    }
  }

  /** Recording goes on again when the replay's report is done with it. */
  fun released(ref: String) {
    if (ref.startsWith(REF_PREFIX)) recorder.resume()
  }

  fun shutdown() {
    videoWorker.shutdownNow()
  }

  private fun encodeVideo(jpegs: List<ByteArray>, times: List<Int>, width: Int, height: Int): ByteArray? {
    if (Build.VERSION.SDK_INT < VideoEncoder.MIN_SDK) return null
    val job = videoWorker.submit(Callable {
      video.encode(jpegs, times.map { it.toLong() }, width, height, ReplayPacker.videoBitrate(times), videoQuality())
    })
    return try {
      job.get(VIDEO_TIMEOUT_SECONDS, TimeUnit.SECONDS)
    } catch (_: Throwable) {
      job.cancel(true)
      null
    }
  }

  private fun write(packed: PackedReplay, originMs: Long): TakenReplay {
    val (ref, file: File) = attachments.create("replay", if (packed.isVideo) "mp4" else "jpegs")
    file.writeBytes(packed.blob)
    return TakenReplay(ref, file.length(), packed.metaJson, originMs)
  }

  companion object {
    const val REF_PREFIX = "replay-"
    private const val VIDEO_TIMEOUT_SECONDS = 8L
  }
}
