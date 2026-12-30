package com.nabrila.reactnative

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.os.SystemClock
import android.view.MotionEvent
import android.view.PixelCopy
import android.view.View
import android.view.ViewGroup
import android.view.Window
import com.nabrila.core.ScreenshotJpeg
import java.io.FileOutputStream
import java.lang.ref.WeakReference

/** Shortest time between two walks of the view tree that only a drawn frame asked for. */
private const val LOOK_GAP_MS = 100L

/**
 * Until Android 13 the thread that asks for a copy waits for it, about a frame: there the capture
 * thread asks, not the main one.
 */
internal fun copyBlocks(sdk: Int): Boolean = sdk < 34

/** A screenshot written to the attachments folder. [bytes] is what travels of it. */
internal class CapturedScreen(val ref: String, val bytes: Long, val width: Int, val height: Int)

/**
 * The screenshot of the current window with every `nabrila-mask` view painted over. `PixelCopy`
 * reads what is really on screen (video and maps included, where `View.draw` gives black); API 24
 * and 25 have no `PixelCopy` for a window and fall back to drawing the view tree.
 *
 * [start] must run on the main thread: it reads the whole view tree (masks and native views, as
 * pixel boxes) before the copy. No picture is taken while a screen is moving or a finger may have lit
 * something in a mask ([ScreenMoving]), and since the copy ends later, the boxes are read again then
 * and both positions are covered. The masks are then painted on a private background thread (on API 24
 * and 25, on the main thread), where only the copied bitmap is touched, never a `View`. The PNG is
 * written by the caller, off both.
 */
internal class ScreenCapture(private val attachments: Attachments, private val maskId: Int) {
  /** How maps, web views and video players are marked; null marks nothing. */
  @Volatile var nativeMark: NativeViewMark? = null

  /** What is looked for between a picture and the next: all that the replay hides. */
  var watched = MaskOptions()

  private val painter = MaskPainter()
  private var thread: HandlerThread? = null
  private val main = Handler(Looper.getMainLooper())
  private val transition = ScreenTransition()
  private val views = ViewScan(maskId, transition::remember)
  private val frames = FrameWatch(::afterFrame)
  private val stretch = ListStretch()
  private val lit = LitMasks { transition.spots(it, views::isMarked) }
  private val touches = WindowWatch(::touched) { onFocus?.invoke() }
  private var lookedAtMs = 0L
  private var lookLater: Runnable? = null

  /** Called after each frame the app draws, with the root of its window and the time of the frame. */
  var onFrame: ((View, Long) -> Unit)? = null

  /** Called with each touch before the app gets it, and the window it is on. */
  var onTouch: ((Window, MotionEvent) -> Unit)? = null

  /** A dialog may have opened or closed. */
  var onFocus: (() -> Unit)? = null

  /** Called with the lists on screen each time the views are walked. */
  var onLists: ((List<ViewGroup>) -> Unit)? = null

  /** Whether the last picture also covers where views were a moment ago, and so hides too much. */
  @Volatile var coveredThePast = false
    private set

  /** Whether the last [start] had to hold back: a screen that moves, a list stretched, a mask lit. */
  var moving = false
    private set

  /** Whether a finger is down on something the app marked to be hidden, and when (`uptimeMillis`) the last one left. */
  val pressing get() = lit.presses
  val pressedAtMs get() = lit.leftAtMs

  /** How long a picture had better wait for what a finger lit in a mask to go out; zero when no mask shows. */
  val darkInMs get() = lit.waitMs.let { if (it > 0 && transition.shows(views::isMarked)) it else 0 }

  /** Keeps track of what has to be hidden in the window of [activity], from before the first capture. */
  fun watch(activity: Activity?) {
    val decor = activity?.window?.decorView ?: return
    transition.watch(decor, ::look)
    frames.watch(decor)
    // The fingers that were on another window left with it.
    if (!touches.watch(activity.window)) return
    stretch.rest()
    lit.rest()
  }

  /** Stops looking at the app. Main thread. */
  fun unwatch() {
    transition.unwatch()
    frames.unwatch()
    touches.unwatch()
    lookLater?.let(main::removeCallbacks)
    lookLater = null
    stretch.rest()
    lit.rest()
  }

  /** Whether the screens of the report are in [view], where the last thing that came is the last child. */
  fun showsReport(view: View): Boolean = view.getTag(maskId) == REPORT_NAME ||
    view is ViewGroup && (view.childCount - 1 downTo 0).any { showsReport(view.getChildAt(it)) }

  private fun touched(window: Window, event: MotionEvent) {
    val decor = window.decorView
    // From a finger that comes to one that goes, the frames the app draws tell what is new.
    if (event.actionMasked != MotionEvent.ACTION_MOVE) look(decor)
    stretch.onTouch(decor, event)
    lit.onTouch(decor, event)
    onTouch?.invoke(window, event)
  }

  private fun afterFrame(decor: View, frameMs: Long) {
    lookSoon(decor)
    stretch.drawn { list -> if (lit.presses) windowBox(list)?.let(lit::scrolled) }
    transition.drawn()
    onFrame?.invoke(decor, frameMs)
  }

  /** Walks the views between two pictures. It runs in the middle of what the app does, and never breaks it. */
  private fun look(decor: View) {
    try {
      scan(decor, watched, wantNative = false)
    } catch (_: Throwable) {
      // A view of the app that fails when it is asked something: the next look asks again.
    }
  }

  /**
   * Walks the views, now or as soon as [LOOK_GAP_MS] have passed since the last time. React Native
   * can mount a view without asking for a layout: a covered one that comes and goes between two
   * pictures is only told by the frames it is drawn in.
   */
  private fun lookSoon(decor: View) {
    if (lookLater != null) return
    val waitMs = lookedAtMs + LOOK_GAP_MS - SystemClock.uptimeMillis()
    if (waitMs <= 0) return look(decor)
    val root = WeakReference(decor)
    val later = Runnable {
      lookLater = null
      root.get()?.let(::look)
    }
    lookLater = later
    main.postDelayed(later, waitMs)
  }

  private fun painterHandler(): Handler = synchronized(this) {
    val t = thread ?: HandlerThread("nabrila-capture").also { it.start(); thread = it }
    Handler(t.looper)
  }

  /** Ends the private thread once what it already holds is done; a later [start] makes a new one. */
  fun close() = synchronized(this) {
    main.post(::unwatch)
    thread?.quitSafely()
    thread = null
  }

  /**
   * Starts a capture; returns the nanoseconds the main thread spent in this call, so the caller
   * can tell what the app felt ([onRecheck] gets what it spends after the copy). [reuse] may hand
   * out a bitmap of that exact size to draw over instead of a new one; it is recycled if the
   * capture fails. With [evenIfAnimating], an animation that has nothing hidden in it does not stop the
   * picture. A list that may be stretched ([ListStretch]) with something to hide in it stops it too, and
   * so does what a finger may have lit in a mask ([LitMasks]), unless [evenIfStretched] and [evenIfLit]:
   * then they are hidden whole.
   */
  fun start(
    activity: Activity?,
    maxSide: Int,
    masks: MaskOptions = MaskOptions(),
    reuse: ((Int, Int) -> Bitmap?)? = null,
    evenIfAnimating: Boolean = false,
    evenIfStretched: Boolean = false,
    evenIfLit: Boolean = false,
    onRecheck: (Long) -> Unit = {},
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
      val width = decor.width
      val height = decor.height
      val (w, h) = scaledSize(width, height, maxSide)
      val scaleX = w.toFloat() / width
      val scaleY = h.toFloat() / height
      val mark = nativeMark
      watch(activity)
      val found = scan(decor, masks, wantNative = mark != null)
      val leaving = transition.leaving(decor)
      val astray = transition.astray.of(found.astray || leaving)
      val animated = transition.moving.of(found.animating || astray) || found.justEnded
      // An animation alone hides nothing: one that takes something hidden with it does.
      val tolerated = evenIfAnimating && !astray
      val stretched = stretch.around(found.masks)
      val marked = found.masks.any(views::isMarked)
      fun isLit() = marked && !evenIfLit && lit.waitMs > 0
      // What is on screen may be from before anyone looked, and the views may have moved since: asks
      // for a frame to go by.
      val unknown = !transition.sawFrame && !evenIfAnimating
      if (unknown) decor.invalidate()
      val held = unknown || stretched.isNotEmpty() && !evenIfStretched || isLit()
      moving = animated || held
      if (animated && !tolerated || held) {
        onDone(null, ScreenMoving())
        return System.nanoTime() - began
      }
      val whole = marked && lit.whole(decor)
      val step = Math.ceil(WHOLE_STEP_DP * decor.resources.displayMetrics.density.toDouble()).toInt()
      val maskBoxes = views.boxesOf(found.masks, whole, step)
      // The copy has the last frame, and the app may have moved its views since.
      val shownBoxes = transition.shownBoxes { views.isMask(it, masks) }
      val listBoxes = stretched.map(::windowBox)
      val nativeBoxes = found.natives.map(::windowBox)
      val drawn = frames.draws
      val picture = w to h
      // Picture pixels per dp, for the width of the edge and the size of the label.
      val perDp = scaleX * decor.resources.displayMetrics.density.toDouble()
      val spare = reuse?.invoke(w, h)?.takeIf { !it.isRecycled && it.width == w && it.height == h }
      val bitmap = spare ?: Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
      fun toPicture(boxes: List<IntArray?>) =
        boxes.mapNotNull { box -> box?.let { maskRect(it[0], it[1], it[2], it[3], scaleX, scaleY, picture) } }
      var dialogs = emptyList<DialogPicture>()
      // Runs off the main thread (from API 26): only the bitmap and numbers are read.
      val finish = { error: Throwable?, maskRects: List<PixelRect>, nativeRects: List<PixelRect> ->
        if (error != null) {
          bitmap.recycle()
          onDone(null, error)
        } else {
          try {
            // Native views first: a `NabrilaMask` inside one still covers it entirely.
            if (mark != null && nativeRects.isNotEmpty()) paintNativeViews(Canvas(bitmap), nativeRects, mark, perDp)
            painter.paint(bitmap, maskRects)
            if (dialogs.isNotEmpty()) {
              val canvas = Canvas(bitmap)
              for (dialog in dialogs) dialog.overlay(canvas, painter, mark, perDp)
            }
            onDone(bitmap, null)
          } catch (e: Throwable) {
            bitmap.recycle()
            onDone(null, e)
          } finally {
            dialogs.forEach(DialogPicture::recycle)
          }
        }
      }
      // Main thread, once the copy is done: the screen may have changed while it was made.
      val recheck = { painting: Handler ->
        val since = System.nanoTime()
        var error: Throwable? = null
        var maskRects = emptyList<PixelRect>()
        var nativeRects = emptyList<PixelRect>()
        try {
          // Only a frame drawn in between can have added a covered view or started a transition.
          val now = if (frames.draws != drawn) scan(decor, masks, wantNative = false) else null
          val gone = transition.leaving(decor)
          val appeared = now != null && !found.masks.containsAll(now.masks)
          val started = now != null && (now.astray || !tolerated && (now.animating || now.justEnded))
          val stretchedNow = stretch.around(found.masks)
          val pulled = stretchedNow.isNotEmpty() && !evenIfStretched
          if (gone || started) transition.moving.of(true)
          if (decor.width != width || decor.height != height || gone || appeared || started || pulled || isLit()) {
            error = ScreenMoving()
          } else {
            val boxesNow = views.boxesOf(found.masks, whole || marked && lit.whole(decor), step)
            val covered = toPicture(
              boxesNow.flatMapIndexed { i, boxes -> covering(maskBoxes[i], boxes) } + listBoxes + stretchedNow.map(::windowBox),
            )
            val past = toPicture(shownBoxes + transition.recentBoxes { views.isMask(it, masks) })
              .filter { box -> covered.none { it.holds(box) } }
            coveredThePast = past.isNotEmpty()
            maskRects = covered + past
            nativeRects = toPicture(found.natives.mapIndexed { i, view -> covering(nativeBoxes[i], windowBox(view)) })
            dialogs = drawDialogs(activity, maskId, masks, mark != null, scaleX, scaleY)
          }
        } catch (e: Throwable) {
          error = e
        }
        onRecheck(System.nanoTime() - since)
        if (!painting.post { finish(error, maskRects, nativeRects) }) finish(error, maskRects, nativeRects)
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val painting = painterHandler()
        val ask = {
          PixelCopy.request(window, bitmap, { result ->
            if (result == PixelCopy.SUCCESS) {
              main.post { recheck(painting) }
            } else {
              finish(NativeFailure(NativeFailure.CAPTURE_FAILED, "PixelCopy failed ($result)"), emptyList(), emptyList())
            }
          }, painting)
        }
        // Asked from here, the copy waits its turn behind the last frame, so that is the one it has.
        if (!copyBlocks(Build.VERSION.SDK_INT)) ask() else painting.post {
          try {
            // Another frame since: nobody knows which of the two would be copied.
            if (frames.draws == drawn) ask() else finish(ScreenMoving(), emptyList(), emptyList())
          } catch (e: Throwable) {
            finish(e, emptyList(), emptyList())
          }
        }
      } else {
        // Drawn right here from the model, so there is nothing to read again.
        if (spare != null) bitmap.eraseColor(0)
        val canvas = Canvas(bitmap)
        canvas.scale(scaleX, scaleY)
        decor.draw(canvas)
        finish(null, toPicture(maskBoxes.flatten()), toPicture(nativeBoxes))
      }
    } catch (e: Throwable) {
      onDone(null, e)
    }
    return System.nanoTime() - began
  }

  /** Writes the PNG, and the JPEG that goes instead when it is clearly lighter (off the main thread), and frees the bitmap. */
  fun save(bitmap: Bitmap): CapturedScreen {
    val (ref, file) = attachments.create("shot", "png")
    try {
      FileOutputStream(file).use { out ->
        if (!bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)) {
          throw NativeFailure(NativeFailure.CAPTURE_FAILED, "PNG encoding failed")
        }
      }
      val jpeg = if (attachments.holdsPng()) null else ScreenshotJpeg.insteadOf(file.length().toInt(), bitmap)
      attachments.send(jpeg, insteadOf = ref)
      return CapturedScreen(ref, jpeg?.size?.toLong() ?: file.length(), bitmap.width, bitmap.height)
    } catch (e: Throwable) {
      file.delete()
      throw e
    } finally {
      bitmap.recycle()
    }
  }

  /** Whether [view] is hidden in the pictures: by itself, by what it is in or by something drawn over all of it. */
  fun hides(view: View, options: MaskOptions): Boolean {
    if (views.hides(view, options)) return true
    val box = windowBox(view) ?: return false
    return transition.covers(box) { views.isMask(it, options) }
  }

  /** What is hidden in the pictures of the window of [decor], for the fingers to leave no path over it. */
  fun hiddenSpots(decor: View, options: MaskOptions): HiddenSpots {
    val boxes = transition.spots(decor) { views.isMask(it, options) }
    return HiddenSpots(boxes?.map { spotOf(it, decor.width, decor.height) }, transition.seenSoFar)
  }

  private fun scan(decor: View, options: MaskOptions, wantNative: Boolean): Scan {
    lookedAtMs = SystemClock.uptimeMillis()
    return views.of(decor, options, wantNative).also {
      stretch.found(it.lists)
      onLists?.invoke(it.lists)
    }
  }

}
