package com.nabrila.reactnative

/** The name an app gives a view (`nativeID` or `accessibilityLabel`) to hide it in captures. */
internal const val MASK_NAME = "nabrila-mask"

/** The `nativeID` of the screens of the report (`REPORT_ID` in JavaScript). */
internal const val REPORT_NAME = "nabrila-report"

/** A rectangle in pixels of the captured picture: left, top, right, bottom. */
internal data class PixelRect(val left: Int, val top: Int, val right: Int, val bottom: Int) {
  val width get() = right - left
  val height get() = bottom - top
}

/** The size of a capture: the window's longest side limited to [maxSide], never enlarged. */
internal fun scaledSize(width: Int, height: Int, maxSide: Int): Pair<Int, Int> {
  val longest = maxOf(width, height)
  if (maxSide <= 0 || longest <= maxSide) return width to height
  val scale = maxSide.toDouble() / longest
  return maxOf(1, Math.round(width * scale).toInt()) to maxOf(1, Math.round(height * scale).toInt())
}

/**
 * A view's box in the window (pixels) as a box in the picture, scaled and cut to the picture. Null
 * when nothing of it is inside, so a view scrolled away paints nothing.
 */
internal fun maskRect(
  left: Int, top: Int, right: Int, bottom: Int,
  scaleX: Float, scaleY: Float, picture: Pair<Int, Int>,
): PixelRect? {
  val rect = PixelRect(
    maxOf(0, Math.floor(left * scaleX.toDouble()).toInt()),
    maxOf(0, Math.floor(top * scaleY.toDouble()).toInt()),
    minOf(picture.first, Math.ceil(right * scaleX.toDouble()).toInt()),
    minOf(picture.second, Math.ceil(bottom * scaleY.toDouble()).toInt()),
  )
  return rect.takeIf { it.width > 0 && it.height > 0 }
}

/** Light areas get the light placeholder and dark ones the dark one (mean brightness 0..255). */
internal fun placeholderFor(meanLuma: Double): Int =
  if (meanLuma >= 128) MaskTokens.LIGHT_PLACEHOLDER else MaskTokens.DARK_PLACEHOLDER

/** How far from a box the line that says what is around it goes: the edge of the box blurs into the next pixel. */
private const val AROUND = 2

/** The lines, one pixel wide, that go around [box] in a [picture] of that size; those that fall out of it are not there. */
internal fun linesAround(box: PixelRect, picture: Pair<Int, Int>): List<PixelRect> {
  val (width, height) = picture
  val left = maxOf(0, box.left)
  val right = minOf(width, box.right)
  val top = maxOf(0, box.top)
  val bottom = minOf(height, box.bottom)
  return listOf(
    PixelRect(left, box.top - AROUND, right, box.top - AROUND + 1),
    PixelRect(left, box.bottom + AROUND - 1, right, box.bottom + AROUND),
    PixelRect(box.left - AROUND, top, box.left - AROUND + 1, bottom),
    PixelRect(box.right + AROUND - 1, top, box.right + AROUND, bottom),
  ).filter { it.width > 0 && it.height > 0 && it.left >= 0 && it.top >= 0 && it.right <= width && it.bottom <= height }
}

/** Adds up how bright the pixels are that hide nothing: one that does was left clear. */
internal class Brightness {
  private var sum = 0L
  private var count = 0

  fun add(argb: IntArray, size: Int) {
    for (i in 0 until size) {
      val pixel = argb[i]
      if (pixel ushr 24 == 0) continue
      sum += 299 * ((pixel shr 16) and 0xff) + 587 * ((pixel shr 8) and 0xff) + 114 * (pixel and 0xff)
      count++
    }
  }

  /** 0..255; null when all of them hide something. */
  val mean: Double? get() = if (count == 0) null else sum / 1000.0 / count
}

/** Whether the whole of [inner] is inside [outer]. */
internal fun holds(outer: IntArray, inner: IntArray): Boolean =
  outer[0] <= inner[0] && outer[1] <= inner[1] && outer[2] >= inner[2] && outer[3] >= inner[3]

/** Whether the whole of [inner] is inside this box. */
internal fun PixelRect.holds(inner: PixelRect): Boolean =
  left <= inner.left && top <= inner.top && right >= inner.right && bottom >= inner.bottom

/** A mask where it [rest]s, null when it shows nothing there, and all that it may light up. */
internal class MaskReach(val rest: IntArray?, val boxes: List<IntArray>)

/** The least that a mask covered whole goes past its edge, and what more it goes by, in dp. */
internal const val WHOLE_STEP_DP = 24

/**
 * One box for each of [masks] (null when it does not show), whose shape does not tell what is lit in it:
 * where it rests, and all grown alike, by as many steps as it takes for nothing to stick out of any.
 */
internal fun wholeBoxes(masks: List<MaskReach>, step: Int): List<IntArray?> {
  val rests = masks.map { mask -> mask.rest ?: mask.boxes.reduceOrNull { all, box -> covering(all, box)!! } }
  var far = 0
  for ((i, rest) in rests.withIndex()) if (rest != null) for (box in masks[i].boxes) {
    far = maxOf(far, rest[0] - box[0], rest[1] - box[1])
    far = maxOf(far, box[2] - rest[2], box[3] - rest[3])
  }
  val by = step * maxOf(1, (far + step - 1) / step)
  return rests.map { it?.let { box -> intArrayOf(box[0] - by, box[1] - by, box[2] + by, box[3] + by) } }
}

/**
 * What hides a view ([before] and [after] are its boxes) both where it was when the capture was asked
 * for and where it is once the copy is done.
 */
internal fun covering(before: List<IntArray>, after: List<IntArray>): List<IntArray> {
  if (before.size == after.size) return before.indices.mapNotNull { covering(before[it], after[it]) }
  // Something came or went in between: nobody can say which box is which.
  return listOfNotNull((before + after).fold(null as IntArray?) { all, box -> covering(all, box) })
}

/**
 * The window box (left, top, right, bottom) that covers a view both where it was when the capture
 * was asked for and where it is once the copy is done. Null when it was visible at neither time.
 */
internal fun covering(before: IntArray?, after: IntArray?): IntArray? {
  if (before == null) return after
  if (after == null) return before
  return intArrayOf(
    minOf(before[0], after[0]), minOf(before[1], after[1]),
    maxOf(before[2], after[2]), maxOf(before[3], after[3]),
  )
}
