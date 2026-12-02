package com.nabrila.reactnative

/** The name an app gives a view (`nativeID` or `accessibilityLabel`) to hide it in captures. */
internal const val MASK_NAME = "nabrila-mask"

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
