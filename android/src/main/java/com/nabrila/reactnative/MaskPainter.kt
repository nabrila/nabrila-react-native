package com.nabrila.reactnative

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode

/** Every how many rows a whole picture is read, when what is around a box says nothing. */
private const val ROWS_APART = 8

/**
 * Paints over what has to be hidden in a picture. The tone of each box comes from what is around it, never
 * from what is in it: the one of a key that is lit would tell which one it is. One thread at a time.
 */
internal class MaskPainter {
  private val scratch = PixelScratch()

  fun paint(bitmap: Bitmap, boxes: List<PixelRect>) {
    val all = boxes.distinct()
    // One inside of another could get another tone, and show its shape.
    val rects = all.filter { box -> all.none { it != box && it.holds(box) } }
    if (rects.isEmpty()) return
    val canvas = Canvas(bitmap)
    val paint = Paint().apply { xfermode = PorterDuffXfermode(PorterDuff.Mode.CLEAR) }
    for (rect in rects) canvas.fill(rect, paint)
    paint.xfermode = null
    val (width, height) = bitmap.width to bitmap.height
    val everywhere by lazy(LazyThreadSafetyMode.NONE) {
      brightnessOf(bitmap, (0 until height step ROWS_APART).map { PixelRect(0, it, width, it + 1) })
    }
    // All of them are read before any is painted.
    val tones = rects.map { rect -> brightnessOf(bitmap, linesAround(rect, width to height)) ?: everywhere ?: 255.0 }
    for ((i, rect) in rects.withIndex()) canvas.fill(rect, paint.apply { color = placeholderFor(tones[i]) })
  }

  /** How bright what is not hidden is along [lines], 0..255; null when all of it is. */
  private fun brightnessOf(bitmap: Bitmap, lines: List<PixelRect>): Double? {
    val brightness = Brightness()
    for (line in lines) {
      val size = line.width * line.height
      val pixels = scratch.of(size)
      bitmap.getPixels(pixels, 0, line.width, line.left, line.top, line.width, line.height)
      brightness.add(pixels, size)
    }
    return brightness.mean
  }

  private fun Canvas.fill(rect: PixelRect, paint: Paint) =
    drawRect(rect.left.toFloat(), rect.top.toFloat(), rect.right.toFloat(), rect.bottom.toFloat(), paint)
}
