package com.nabrila.core

/** Asks for each frame, as the real one does, and lets a test act between two of them. */
internal class VideoEncoder {
  var onFrame: (Int) -> Unit = {}
  var broken = false
  val shown = mutableListOf<ByteArray>()

  fun encode(frames: List<ByteArray>, times: List<Long>, width: Int, height: Int, bitrate: Int, quality: Double): ByteArray {
    check(!broken) { "No encoder" }
    for ((index, jpeg) in frames.withIndex()) {
      shown += jpeg
      onFrame(index)
    }
    return byteArrayOf(9)
  }

  companion object { const val MIN_SDK = 26 }
}
