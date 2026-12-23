package com.nabrila.reactnative

import android.graphics.Matrix
import android.os.Build
import android.view.View
import android.view.animation.Animation
import android.view.animation.AnimationSet
import android.view.animation.Transformation
import java.lang.ref.WeakReference

/**
 * Where a view animation (`View.startAnimation`) has a view, asked without the animation noticing.
 * A running animation cannot be asked twice: each answer moves it on and tells its listeners. So a
 * copy with no listeners is asked, one of the animation once it has worked out its sizes and its
 * start (after its first frame).
 *
 * Only the platform's own animations are asked: one written by an app or a library may do anything
 * when it is (React Native lays views out; react-native-screens reports the progress to JavaScript).
 * The place those give the view is read from the frame itself where the phone tells (Android 10).
 *
 * The phone draws an animation that moves its view one frame late: what it answers in a frame is
 * kept for the next one (`Animation.getInvalidateRegion`).
 */
internal class QuietAnimation private constructor(animation: Animation, private val parts: List<Animation>) {
  /** Weak: its listeners know the view, which nobody here may keep alive. */
  private val original = WeakReference(animation)
  private val startMs = animation.startTime
  private val whole = Transformation()
  private val part = Transformation()
  private val late = animation.willChangeBounds()

  /** The time of the last frame, and of the one before. */
  private var askedMs: Long? = null
  private var beforeMs: Long? = null

  /** Whether it is over, as its view sees it. */
  val ended get() = original.get()?.hasEnded() != false

  /** Whether it copies [animation] as it runs now: an app can start the same one again. */
  fun isOf(animation: Animation) = original.get() === animation && animation.startTime == startMs

  /** Opacity in the frame made for [frameMs]. [place] gets where it puts the view. */
  fun at(frameMs: Long, view: View, place: Matrix): Float {
    if (askedMs != frameMs) {
      beforeMs = askedMs
      askedMs = frameMs
    }
    val shownMs = beforeMs?.takeIf { late } ?: frameMs
    whole.clear()
    // The order in which a set applies its parts.
    for (i in parts.indices.reversed()) {
      part.clear()
      parts[i].getTransformation(shownMs, part)
      whole.compose(part)
    }
    val drawn = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) view.animationMatrix else whole.matrix
    if (drawn != null) place.set(drawn) else place.reset()
    return whole.alpha
  }

  /** `clone` is only for an animation's own kind: a set of this class copies what it holds. */
  private class Copier : AnimationSet(false) {
    fun copy(animation: Animation): Animation {
      addAnimation(animation)
      return clone().animations.first()
    }
  }

  companion object {
    private val platform = Animation::class.java.classLoader

    /** Null when [animation] has not drawn its first frame. */
    fun of(animation: Animation): QuietAnimation? {
      if (!animation.isInitialized) return null
      val parts = ArrayList<Animation>()
      collect(Copier().copy(animation), parts)
      return QuietAnimation(animation, parts)
    }

    private fun collect(animation: Animation, into: MutableList<Animation>) {
      animation.setAnimationListener(null)
      if (animation is AnimationSet) {
        animation.animations.forEach { collect(it, into) }
      } else if (animation.javaClass.classLoader === platform) {
        into.add(animation)
      }
    }
  }
}
