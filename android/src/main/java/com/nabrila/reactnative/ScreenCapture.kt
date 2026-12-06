package com.nabrila.reactnative

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Rect
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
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
 * [start] must run on the main thread: it reads the whole view tree (masks and native views, as
 * pixel boxes) before the copy. Painting the masks and measuring their brightness then run in
 * [onDone] on a private background thread (on API 24 and 25, on the main thread), where only the
 * copied bitmap is touched, never a `View`. The PNG is written by the caller, off both.
 */
internal class ScreenCapture(private val attachments: Attachments, private val maskId: Int) {
  /** How maps, web views and video players are marked; null marks nothing. */
  @Volatile var nativeMark: NativeViewMark? = null

  private val scratch = PixelScratch()
  private var thread: HandlerThread? = null

  private fun painterHandler(): Handler = synchronized(this) {
    val t = thread ?: HandlerThread("nabrila-capture").also { it.start(); thread = it }
    Handler(t.looper)
  }

  /** Ends the private thread once what it already holds is done; a later [start] makes a new one. */
  fun close() = synchronized(this) {
    thread?.quitSafely()
    thread = null
  }

  /**
   * Starts a capture; returns the nanoseconds the main thread spent in this call, so the caller
   * can tell what the app felt. [reuse] may hand out a bitmap of that exact size to draw over instead of a new one; it is
   * recycled if the capture fails.
   */
  fun start(
    activity: Activity?,
    maxSide: Int,
    masks: MaskOptions = MaskOptions(),
    reuse: ((Int, Int) -> Bitmap?)? = null,
    onDone: (Bitmap?, Throwable?) -> Unit,
  ): Long {
    val began = System.nanoTime()
    val window = activity?.window
    val decor = window?.decorView
    if (window == null || decor == null || decor.width <= 0 || decor.height <= 0) {
      onDone(null, NativeFailure(NativeFailure.CAPTURE_FAILED, "there is no window to capture"))
      return System.nanoTime() - began
    }
    try {
      val (w, h) = scaledSize(decor.width, decor.height, maxSide)
      val scaleX = w.toFloat() / decor.width
      val scaleY = h.toFloat() / decor.height
      val picture = w to h
      val boxes = ArrayList<IntArray>()
      val nativeBoxes = ArrayList<IntArray>()
      val mark = nativeMark
      collectMasks(decor, boxes, masks, if (mark != null) nativeBoxes else null)
      // Already in picture pixels and cut to it: from here on no View is read.
      val maskRects = boxes.mapNotNull { maskRect(it[0], it[1], it[2], it[3], scaleX, scaleY, picture) }
      val nativeRects = nativeBoxes.mapNotNull { maskRect(it[0], it[1], it[2], it[3], scaleX, scaleY, picture) }
      // Picture pixels per dp, for the width of the edge and the size of the label.
      val perDp = scaleX * decor.resources.displayMetrics.density.toDouble()
      val spare = reuse?.invoke(w, h)?.takeIf { !it.isRecycled && it.width == w && it.height == h }
      val bitmap = spare ?: Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
      val finish = { error: Throwable? ->
        if (error != null) {
          bitmap.recycle()
          onDone(null, error)
        } else {
          try {
            // Native views first: a `NabrilaMask` inside one still covers it entirely.
            if (mark != null && nativeRects.isNotEmpty()) paintNativeViews(Canvas(bitmap), nativeRects, mark, perDp)
            paintMasks(bitmap, maskRects)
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
        }, painterHandler())
      } else {
        if (spare != null) bitmap.eraseColor(0)
        val canvas = Canvas(bitmap)
        canvas.scale(scaleX, scaleY)
        decor.draw(canvas)
        finish(null)
      }
    } catch (e: Throwable) {
      onDone(null, e)
    }
    return System.nanoTime() - began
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

  /** Every visible view named [MASK_NAME]: its box in the window, in pixels. */
  private fun collectMasks(view: View, into: MutableList<IntArray>, options: MaskOptions, native: MutableList<IntArray>?) {
    if (view.visibility != View.VISIBLE) return
    if (native != null && isNativeView(view) && view.width > 0 && view.height > 0) {
      windowBox(view)?.let(native::add)
    }
    if (isMask(view, options) && view.width > 0 && view.height > 0) {
      windowBox(view)?.let(into::add)
    }
    if (view is ViewGroup) for (i in 0 until view.childCount) collectMasks(view.getChildAt(i), into, options, native)
  }

  /**
   * Transformed visible bounding box of [view] in window coordinates: honors ancestor and self
   * `scaleX`/`scaleY`/`rotation` transforms and ancestor clipping. Returns null when the view is
   * completely clipped out / off-screen so scrolled-away masks never cover unrelated visible UI.
   */
  private fun windowBox(view: View): IntArray? {
    val rect = Rect()
    return if (view.getGlobalVisibleRect(rect) && rect.width() > 0 && rect.height() > 0) {
      intArrayOf(rect.left, rect.top, rect.right, rect.bottom)
    } else {
      null
    }
  }

  private fun isMask(view: View, options: MaskOptions): Boolean =
    // React Native keeps `nativeID` as a view tag; `accessibilityLabel` becomes the description.
    (maskId != 0 && view.getTag(maskId) == MASK_NAME) ||
      view.tag == MASK_NAME || view.contentDescription?.toString() == MASK_NAME ||
      view is EditText || (options.text && view is TextView) || (options.images && view is ImageView)

  /** Each box takes the placeholder of its own brightness, read after the boxes painted before it. */
  private fun paintMasks(bitmap: Bitmap, rects: List<PixelRect>) {
    if (rects.isEmpty()) return
    val canvas = Canvas(bitmap)
    val paint = Paint().apply { style = Paint.Style.FILL }
    for (rect in rects) {
      val pixels = scratch.of(rect.width * rect.height)
      bitmap.getPixels(pixels, 0, rect.width, rect.left, rect.top, rect.width, rect.height)
      paint.color = placeholderFor(Luma.of(pixels, rect.width, rect.height).mean)
      canvas.drawRect(rect.left.toFloat(), rect.top.toFloat(), rect.right.toFloat(), rect.bottom.toFloat(), paint)
    }
  }
}
