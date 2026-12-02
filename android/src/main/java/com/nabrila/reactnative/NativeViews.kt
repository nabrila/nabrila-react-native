package com.nabrila.reactnative

import android.graphics.Canvas
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.graphics.RectF
import android.text.TextPaint
import android.text.TextUtils
import android.view.SurfaceView
import android.view.TextureView
import android.view.View
import android.webkit.WebView

/**
 * How a native view (map, web view, video player) is marked in a picture: a light veil, a dashed
 * edge and a short [text]. The colors (0xAARRGGBB) and the text come from the shared tokens and
 * strings, through `setNativeViewMark`; the same mark the Flutter SDK paints.
 */
internal class NativeViewMark(val veil: Int, val edge: Int, val label: Int, val labelBackground: Int, val text: String)

/** Web views, and the surfaces video players and maps draw on, which a screenshot cannot copy as is. */
internal fun isNativeView(view: View): Boolean = view is WebView || view is SurfaceView || view is TextureView

/** Width of the dashed edge for a picture that shows one dp as [scale] pixels. */
internal fun markStrokeWidth(scale: Double): Double = (2 * scale).coerceIn(1.0, 4.0)

/** The label is written only when it fits with room around it. */
internal fun markLabelFits(width: Int, height: Int, scale: Double): Boolean = width > 80 * scale && height > 28 * scale

/** Paints the mark over each box (pixels of the picture); [scale] is the picture's pixels per dp. */
internal fun paintNativeViews(canvas: Canvas, boxes: List<PixelRect>, mark: NativeViewMark, scale: Double) {
  val veil = Paint().apply { style = Paint.Style.FILL; color = mark.veil }
  val stroke = markStrokeWidth(scale).toFloat()
  val edge = Paint().apply {
    style = Paint.Style.STROKE
    color = mark.edge
    strokeWidth = stroke
    pathEffect = DashPathEffect(floatArrayOf(stroke * 4, stroke * 4), 0f)
  }
  for (box in boxes) {
    canvas.drawRect(box.left.toFloat(), box.top.toFloat(), box.right.toFloat(), box.bottom.toFloat(), veil)
    val half = stroke / 2
    canvas.drawRect(box.left + half, box.top + half, box.right - half, box.bottom - half, edge)
    if (mark.text.isNotEmpty() && markLabelFits(box.width, box.height, scale)) paintLabel(canvas, box, mark, scale.toFloat())
  }
}

private fun paintLabel(canvas: Canvas, box: PixelRect, mark: NativeViewMark, scale: Float) {
  val paint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply { color = mark.label; textSize = 12 * scale }
  val room = box.width - 24 * scale
  val text = TextUtils.ellipsize(mark.text, paint, room, TextUtils.TruncateAt.END).toString()
  val pad = 6 * scale
  val metrics = paint.fontMetrics
  val textHeight = metrics.descent - metrics.ascent
  val pill = RectF(
    box.left + 6 * scale, box.top + 6 * scale,
    box.left + 6 * scale + minOf(paint.measureText(text), room) + pad * 2,
    box.top + 6 * scale + textHeight + pad,
  )
  canvas.drawRoundRect(pill, 6 * scale, 6 * scale, Paint().apply { style = Paint.Style.FILL; color = mark.labelBackground })
  canvas.drawText(text, pill.left + pad, pill.top + pad / 2 - metrics.ascent, paint)
}
