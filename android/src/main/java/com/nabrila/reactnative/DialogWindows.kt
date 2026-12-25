package com.nabrila.reactnative

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.os.Build
import android.view.View
import android.view.WindowManager.LayoutParams
import android.view.inspector.WindowInspector

/** Dialog and AlertDialog are application windows. Exclude other activities, displays and system UI. */
internal fun dialogsOf(activity: Activity): List<View> {
  if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return emptyList()
  val base = activity.window.decorView
  return WindowInspector.getGlobalWindowViews().filter { root ->
    val params = root.layoutParams as? LayoutParams
    root !== base && params?.type == LayoutParams.TYPE_APPLICATION &&
      root.display == base.display && root.isAttachedToWindow && root.isShown &&
      root.windowVisibility == View.VISIBLE && root.context.belongsTo(activity)
  }
}

private fun Context.belongsTo(activity: Activity): Boolean {
  var current = this
  while (current is ContextWrapper) {
    if (current is Activity) return current === activity
    current = current.baseContext
  }
  return false
}

/** Draw each dialog synchronously with its own mask scan. Only pixels and numbers go to the painter. */
internal class DialogPicture(
  private val bitmap: Bitmap,
  private val x: Float,
  private val y: Float,
  private val dim: Int,
  private val masks: List<PixelRect>,
  private val natives: List<PixelRect>,
) {
  fun overlay(canvas: Canvas, painter: MaskPainter, mark: NativeViewMark?, perDp: Double) {
    if (mark != null && natives.isNotEmpty()) paintNativeViews(Canvas(bitmap), natives, mark, perDp)
    painter.paint(bitmap, masks)
    if (dim > 0) canvas.drawColor(Color.argb(dim, 0, 0, 0))
    canvas.drawBitmap(bitmap, x, y, null)
  }

  fun recycle() = bitmap.recycle()
}

internal fun drawDialogs(
  activity: Activity,
  maskId: Int,
  options: MaskOptions,
  wantNative: Boolean,
  scaleX: Float,
  scaleY: Float,
): List<DialogPicture> {
  val roots = dialogsOf(activity)
  if (roots.isEmpty()) return emptyList()
  val origin = IntArray(2).also(activity.window.decorView::getLocationOnScreen)
  val scan = ViewScan(maskId) {}
  val pictures = ArrayList<DialogPicture>()
  try {
    for (root in roots) {
      val found = scan.of(root, options, wantNative)
      if (found.astray || root.width == 0 || root.height == 0) throw ScreenMoving()
      val at = IntArray(2).also(root::getLocationOnScreen)
      val pan = pannedBy(root)
      val size = kotlin.math.ceil(root.width * scaleX).toInt() to kotlin.math.ceil(root.height * scaleY).toInt()
      // draw() starts at the decor origin, while windowBox includes the window's keyboard pan.
      fun rect(box: IntArray) = maskRect(box[0], box[1] - pan, box[2], box[3] - pan, scaleX, scaleY, size)
      // The activity does not see dialog touches. Assume every marked view may be lit.
      val step = kotlin.math.ceil(WHOLE_STEP_DP * root.resources.displayMetrics.density).toInt()
      val masks = scan.boxesOf(found.masks, whole = true, step = step).flatten().mapNotNull(::rect)
      val natives = found.natives.mapNotNull(::windowBox).mapNotNull(::rect)
      val params = root.layoutParams as LayoutParams
      val dim = if (params.flags and LayoutParams.FLAG_DIM_BEHIND != 0) params.dimAmount else 0f
      val bitmap = Bitmap.createBitmap(size.first, size.second, Bitmap.Config.ARGB_8888)
      pictures.add(DialogPicture(bitmap, (at[0] - origin[0]) * scaleX, (at[1] - origin[1]) * scaleY,
        (255 * dim).toInt(), masks, natives))
      val canvas = Canvas(bitmap)
      canvas.scale(scaleX, scaleY)
      try {
        root.draw(canvas)
      } catch (error: RuntimeException) {
        // A software canvas cannot draw a hardware bitmap. Discard every pixel of
        // the partial drawing, keeping the dialog opaque over the activity.
        if (error.message?.contains("hardware bitmap", ignoreCase = true) != true) throw error
        bitmap.eraseColor(MaskTokens.LIGHT_PLACEHOLDER)
      }
    }
    return pictures
  } catch (error: Throwable) {
    pictures.forEach(DialogPicture::recycle)
    throw error
  }
}
