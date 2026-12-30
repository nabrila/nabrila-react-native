package android.os

object Build { object VERSION { @JvmField val SDK_INT = 36 } }

object Looper { @JvmStatic fun getMainLooper() = this }
object SystemClock {
  var now = 0L
  fun uptimeMillis() = now
}

class Handler(looper: Looper) {
  companion object {
    val queue = mutableMapOf<Runnable, Long>()
    fun next() {
      val job = queue.minByOrNull { it.value } ?: error("No scheduled capture")
      SystemClock.now = queue.remove(job.key)!!
      job.key.run()
    }
  }
  fun postAtTime(job: Runnable, at: Long) { queue[job] = at }
  fun removeCallbacks(job: Runnable) { queue.remove(job) }
  fun postDelayed(job: Runnable, delay: Long) = postAtTime(job, SystemClock.now + delay)
  fun post(job: Runnable) = postDelayed(job, 0)
}
