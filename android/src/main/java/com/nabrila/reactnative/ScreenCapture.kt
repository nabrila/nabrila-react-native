package com.nabrila.reactnative

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.PixelCopy
import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import android.widget.ImageView
import android.widget.TextView
import com.nabrila.core.Luma
import java.io.FileOutputStream

/**
 * What else is hidden besides the views named [MASK_NAME]. Text fields are always hidden (what a
 * person types is private); [text] and [images] widen it to every text and every image.
 */
internal class MaskOptions(val text: Boolean = false, val images: Boolean = false)

/** A screenshot written to the attachments folder. */
internal class CapturedScreen(val ref: String, val bytes: Long, val width: Int, val height: Int)

/**
 * The screenshot of the current window with every `nabrila-mask` view painted over. `PixelCopy`
 * reads what is really on screen (video and maps included, where `View.draw` gives black); API 24
 * and 25 have no `PixelCopy` for a window and fall back to drawing the view tree.
 *
 * [start] must run on the main thread (it reads the view tree); the PNG is written in [onDone],
 * which runs on the main thread too, so the caller moves the work off it.
 */
internal class ScreenCapture(private val attachments: Attachments, private val maskId: Int) {
  /** How maps, web views and video players are marked; null marks nothing. */
  @Volatile var nativeMark: NativeViewMark? = null

  fun start(
    activity: Activity?,
    maxSide: Int,
    masks: MaskOptions = MaskOptions(),
    onDone: (Bitmap?, Throwable?) -> Unit,
  ) {
    val window = activity?.window
    val decor = window?.decorView
    if (window == null || decor == null || decor.width <= 0 || decor.height <= 0) {
      return onDone(null, NativeFailure(NativeFailure.CAPTURE_FAILED, "there is no window to capture"))
    }
    try {
      val (w, h) = scaledSize(decor.width, decor.height, maxSide)
      val scaleX = w.toFloat() / decor.width
      val scaleY = h.toFloat() / decor.height
      val boxes = ArrayList<IntArray>()
      val nativeBoxes = ArrayList<IntArray>()
      val mark = nativeMark
      collectMasks(decor, boxes, masks, if (mark != null) nativeBoxes else null)
      // Picture pixels per dp, for the width of the edge and the size of the label.
      val perDp = scaleX * decor.resources.displayMetrics.density.toDouble()
      val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
      val finish = { error: Throwable? ->
        if (error != null) {
          bitmap.recycle()
          onDone(null, error)
        } else {
          try {
            // Native views first: a `NabrilaMask` inside one still covers it entirely.
            if (mark != null) markNativeViews(bitmap, nativeBoxes, mark, scaleX, scaleY, perDp)
            paintMasks(bitmap, boxes, scaleX, scaleY)
            onDone(bitmap, null)
          } catch (e: Throwable) {
            bitmap.recycle()
            onDone(null, e)
          }
        }
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        PixelCopy.request(window, bitmap, { result ->
          finish(if (result == PixelCopy.SUCCESS) null else NativeFailure(NativeFailure.CAPTURE_FAILED, "PixelCopy failed ($result)"))
        }, Handler(Looper.getMainLooper()))
      } else {
        val canvas = Canvas(bitmap)
        canvas.scale(scaleX, scaleY)
        decor.draw(canvas)
        finish(null)
      }
    } catch (e: Throwable) {
      onDone(null, e)
    }
  }

  /** Writes the PNG (off the main thread) and frees the bitmap. */
  fun save(bitmap: Bitmap): CapturedScreen {
    val (ref, file) = attachments.create("shot", "png")
    try {
      FileOutputStream(file).use { out ->
        if (!bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)) {
          throw NativeFailure(NativeFailure.CAPTURE_FAILED, "PNG encoding failed")
        }
      }
      return CapturedScreen(ref, file.length(), bitmap.width, bitmap.height)
    } catch (e: Throwable) {
      file.delete()
      throw e
    } finally {
      bitmap.recycle()
    }
  }

  private fun markNativeViews(
    bitmap: Bitmap, boxes: List<IntArray>, mark: NativeViewMark, scaleX: Float, scaleY: Float, perDp: Double,
  ) {
    val picture = bitmap.width to bitmap.height
    val rects = boxes.mapNotNull { maskRect(it[0], it[1], it[2], it[3], scaleX, scaleY, picture) }
    if (rects.isNotEmpty()) paintNativeViews(Canvas(bitmap), rects, mark, perDp)
  }

  /** Every visible view named [MASK_NAME]: its box in the window, in pixels. */
  private fun collectMasks(view: View, into: MutableList<IntArray>, options: MaskOptions, native: MutableList<IntArray>?) {
    if (view.visibility != View.VISIBLE) return
    if (native != null && isNativeView(view) && view.width > 0 && view.height > 0) {
      val at = IntArray(2)
      view.getLocationInWindow(at)
      native.add(intArrayOf(at[0], at[1], at[0] + view.width, at[1] + view.height))
    }
    if (isMask(view, options) && view.width > 0 && view.height > 0) {
      val at = IntArray(2)
      view.getLocationInWindow(at)
      into.add(intArrayOf(at[0], at[1], at[0] + view.width, at[1] + view.height))
    }
    if (view is ViewGroup) for (i in 0 until view.childCount) collectMasks(view.getChildAt(i), into, options, native)
  }

  private fun isMask(view: View, options: MaskOptions): Boolean =
    // React Native keeps `nativeID` as a view tag; `accessibilityLabel` becomes the description.
    (maskId != 0 && view.getTag(maskId) == MASK_NAME) ||
      view.tag == MASK_NAME || view.contentDescription?.toString() == MASK_NAME ||
      view is EditText || (options.text && view is TextView) || (options.images && view is ImageView)

  private fun paintMasks(bitmap: Bitmap, boxes: List<IntArray>, scaleX: Float, scaleY: Float) {
    val canvas = Canvas(bitmap)
    val paint = Paint().apply { style = Paint.Style.FILL }
    val picture = bitmap.width to bitmap.height
    for (box in boxes) {
      val rect = maskRect(box[0], box[1], box[2], box[3], scaleX, scaleY, picture) ?: continue
      val pixels = IntArray(rect.width * rect.height)
      bitmap.getPixels(pixels, 0, rect.width, rect.left, rect.top, rect.width, rect.height)
      paint.color = placeholderFor(Luma.of(pixels, rect.width, rect.height).mean)
      canvas.drawRect(rect.left.toFloat(), rect.top.toFloat(), rect.right.toFloat(), rect.bottom.toFloat(), paint)
    }
  }
}
