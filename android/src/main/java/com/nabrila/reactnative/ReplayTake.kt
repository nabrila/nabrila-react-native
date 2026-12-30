package com.nabrila.reactnative

import android.os.Build
import com.nabrila.core.ReplayFrame
import com.nabrila.core.ReplayPacker
import com.nabrila.core.VideoEncoder
import java.util.concurrent.Callable
import java.util.concurrent.CancellationException
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * A replay written to the attachments folder, ready for `sealToOutbox`. [originMs] is where the
 * report's `tMs` count from: the first event, or the first picture when it is older.
 */
internal class TakenReplay(val ref: String, val bytes: Long, val metaJson: String, val originMs: Long)

/**
 * What the replay kept until the report was opened. Nothing that is drawn later gets in: the frames
 * are pictures already masked, and [motion] and [held] are already written.
 */
internal class FrozenReplay(
  val ref: String,
  /** Emptied once they are packed. */
  @Volatile var frames: List<ReplayFrame>,
  val originMs: Long,
  val motion: String?,
  val held: String?,
) {
  /** From the first picture to the last. */
  val spanMs = frames.last().atMs - frames.first().atMs
}

/**
 * Freezes what the [ReplayRecorder] kept and packs it as the Flutter SDK does: an MP4 from the
 * shared [VideoEncoder], or the single JPEGs when the encoder fails, hangs or is not worth sending.
 * The two halves are apart so that the report opens without waiting for the video. Recording stays
 * paused until the replay is released ([REF_PREFIX] refs), whether or not there is a video by then,
 * so the screens of the report are not recorded.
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

  /** Taken by a write of its file and by its release, so that no file outlives the release. */
  private val lock = Any()
  /** The one that keeps the recording paused. A report is made at a time: a new one replaces it. */
  @Volatile private var current: FrozenReplay? = null
  /** Between a freeze that began and its [current]: letting go of an older one resumes nothing. */
  private var freezing = false

  /** Null, and recording goes on, when there is nothing to send. */
  fun freeze(originMs: Long): FrozenReplay? {
    synchronized(lock) { freezing = true }
    recorder.pause()
    var kept = false
    try {
      // A phone short of disk sends the report without the video.
      if (!recorder.videoAllowed()) return null
      val frames = recorder.snapshot()
      if (frames.isEmpty()) return null
      val first = frames.first().atMs
      val origin = if (originMs > 0) minOf(originMs, first) else first
      val (ref) = attachments.create("replay", "take")
      val frozen = FrozenReplay(ref, frames, origin, recorder.motionSince(origin, first), recorder.heldSince(origin, first))
      synchronized(lock) { current = frozen }
      kept = true
      return frozen
    } finally {
      synchronized(lock) { freezing = false }
      if (!kept) recorder.resume()
    }
  }

  /** Null when there is nothing to send, or when [ref] was released meanwhile. */
  fun pack(ref: String, budgetBytes: Int): TakenReplay? {
    val frozen = current?.takeIf { it.ref == ref } ?: return null
    val packed = ReplayPacker.pack(frozen.frames, frozen.originMs, budgetBytes, frozen.motion, frozen.held) { jpegs, times, width, height ->
      encodeVideo(frozen, jpegs, times, width, height)
    }
    frozen.frames = emptyList()
    if (packed == null) return null
    synchronized(lock) {
      if (current !== frozen) return null
      attachments.fileOf(ref).writeBytes(packed.blob)
    }
    return TakenReplay(ref, packed.blob.size.toLong(), packed.metaJson, frozen.originMs)
  }

  /** Both halves, for a report with no screens. */
  fun take(budgetBytes: Int, originMs: Long): TakenReplay? {
    val frozen = freeze(originMs) ?: return null
    var taken: TakenReplay? = null
    try {
      taken = pack(frozen.ref, budgetBytes)
      return taken
    } finally {
      if (taken == null) release(frozen.ref)
    }
  }

  /**
   * Deletes the file of [ref], or stops it from being made. Recording goes on again, unless another
   * report holds it.
   */
  fun release(ref: String) {
    val holds = synchronized(lock) {
      attachments.release(ref)
      current.let { it == null || it.ref == ref }.also { if (it) current = null } && !freezing
    }
    if (holds) recorder.resume()
  }

  fun shutdown() {
    current = null
    videoWorker.shutdownNow()
  }

  private fun encodeVideo(frozen: FrozenReplay, jpegs: List<ByteArray>, times: List<Int>, width: Int, height: Int): ByteArray? {
    if (Build.VERSION.SDK_INT < VideoEncoder.MIN_SDK) return null
    // The encoder asks for a frame at a time: with the report closed it gets no more, and the next
    // report does not wait for this video.
    val wanted = object : AbstractList<ByteArray>() {
      override val size = jpegs.size
      override fun get(index: Int): ByteArray {
        if (current !== frozen) throw CancellationException("released")
        return jpegs[index]
      }
    }
    val job = videoWorker.submit(Callable {
      video.encode(wanted, times.map { it.toLong() }, width, height, ReplayPacker.videoBitrate(times), videoQuality())
    })
    return try {
      job.get(VIDEO_TIMEOUT_SECONDS, TimeUnit.SECONDS)
    } catch (_: Throwable) {
      job.cancel(true)
      null
    }
  }

  companion object {
    const val REF_PREFIX = "replay-"
    private const val VIDEO_TIMEOUT_SECONDS = 8L
  }
}
