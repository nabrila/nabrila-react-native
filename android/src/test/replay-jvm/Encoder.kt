package com.nabrila.core

/** Asks for each frame, as the real one does, and lets a test act between two of them. */
internal class VideoEncoder {
  var onFrame: (Int) -> Unit = {}
  var broken = false
  val shown = mutableListOf<ByteArray>()
  var videos = 0
  /** What a video weighs, given the bytes its bitrate stands for. */
  var weighs: (Int) -> Int = { 1 }

  fun encode(frames: List<ByteArray>, times: List<Long>, width: Int, height: Int, bitrate: Int, quality: Double): ByteArray {
    check(!broken) { "No encoder" }
    videos++
    for ((index, jpeg) in frames.withIndex()) {
      shown += jpeg
      onFrame(index)
    }
    // The last picture stays for one more second.
    return ByteArray(weighs((bitrate / 8L * (times.last() + 1000) / 1000).toInt()))
  }

  companion object { const val MIN_SDK = 26 }
}
