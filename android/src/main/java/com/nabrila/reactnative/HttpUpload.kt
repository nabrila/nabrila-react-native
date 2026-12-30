package com.nabrila.reactnative

import java.io.File
import java.io.FileInputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpRetryException
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

/** What is sent as the body: a file streamed from disk, small bytes, or nothing. */
internal sealed interface UploadBody {
  data class FromFile(val file: File) : UploadBody
  class Bytes(val bytes: ByteArray) : UploadBody
}

internal class UploadSpec(
  val method: String,
  val url: String,
  val headers: List<Pair<String, String>>,
  val body: UploadBody?,
  val idleMs: Long,
  val totalMs: Long,
  val ceilingMs: Long,
)

/** Header names in lowercase; repeated headers are joined with ", ". */
internal class UploadReply(val status: Int, val headers: Map<String, String>, val body: String)

/**
 * When a request is cut, as in the Dart and TypeScript SDKs: after [idleMs] without a byte going
 * out or coming in, or at [ceilingMs] whatever happens. [totalMs] only cuts a link that is also
 * quiet, so a slow upload that keeps moving is never cut for being slow.
 */
internal class UploadDeadline(
  private val idleMs: Long,
  private val totalMs: Long,
  private val ceilingMs: Long,
) {
  fun shouldCut(lifeMs: Long, quietMs: Long): Boolean =
    lifeMs >= ceilingMs || quietMs >= idleMs || (lifeMs >= totalMs && quietMs >= minOf(idleMs, totalMs))
}

/**
 * One HTTP request with `HttpURLConnection` (no extra dependency). A file body is streamed from
 * disk with a fixed length, so a 2 MB report is never held in memory. A watchdog cuts the
 * connection per [UploadDeadline], which also covers a write that blocks (the connection class
 * only times out reads).
 */
internal object HttpUpload {
  private const val CHUNK = 16 * 1024
  private const val MAX_REPLY_BYTES = 64 * 1024
  private const val TOOK_EVERY_NS = 200_000_000L

  /**
   * [took] hears the open connection take a file body: its first piece, some while it moves, and
   * its last one.
   */
  fun send(spec: UploadSpec, took: (File, last: Boolean) -> Unit = { _, _ -> }): UploadReply {
    val started = System.nanoTime()
    val lastMove = AtomicLong(started)
    val cut = AtomicBoolean(false)
    val deadline = UploadDeadline(spec.idleMs, spec.totalMs, spec.ceilingMs)
    val millis = { from: Long -> (System.nanoTime() - from) / 1_000_000 }
    val conn = open(spec)
    val watchdog: ScheduledExecutorService = Executors.newSingleThreadScheduledExecutor { r ->
      Thread(r, "nabrila-upload-watchdog").apply { isDaemon = true }
    }
    val tick = (spec.idleMs / 4).coerceIn(50, 1000)
    watchdog.scheduleWithFixedDelay({
      if (deadline.shouldCut(millis(started), millis(lastMove.get()))) {
        cut.set(true)
        conn.disconnect()
      }
    }, tick, tick, TimeUnit.MILLISECONDS)
    try {
      val body = spec.body
      if (body != null) write(conn, body, took) { lastMove.set(System.nanoTime()) }
      val status = try {
        conn.responseCode
      } catch (e: HttpRetryException) {
        e.responseCode()
      }
      val stream: InputStream? = if (status >= 400) conn.errorStream else conn.inputStream
      val text = stream?.use { readText(it) { lastMove.set(System.nanoTime()) } }.orEmpty()
      return UploadReply(status, lowercased(conn), text)
    } catch (e: IOException) {
      // The watchdog closed it: a cut, not a network failure.
      if (cut.get()) throw NativeFailure(NativeFailure.TIMEOUT, "no progress for ${spec.idleMs} ms", e)
      throw e.toFailure(NativeFailure.NETWORK)
    } finally {
      watchdog.shutdownNow()
      conn.disconnect()
    }
  }

  private fun open(spec: UploadSpec): HttpURLConnection {
    val conn = URL(spec.url).openConnection() as? HttpURLConnection
      ?: throw NativeFailure(NativeFailure.NETWORK, "not an http url")
    val idle = spec.idleMs.coerceIn(1, Int.MAX_VALUE.toLong()).toInt()
    conn.requestMethod = spec.method
    conn.connectTimeout = idle
    conn.readTimeout = idle
    conn.instanceFollowRedirects = false
    conn.useCaches = false
    for ((name, value) in spec.headers) conn.setRequestProperty(name, value)
    return conn
  }

  private fun write(
    conn: HttpURLConnection,
    body: UploadBody,
    took: (File, last: Boolean) -> Unit,
    moved: () -> Unit,
  ) {
    val length = when (body) {
      is UploadBody.FromFile -> body.file.also {
        if (!it.isFile) throw NativeFailure(NativeFailure.IO, "no such outbox file: ${it.name}")
      }.length()
      is UploadBody.Bytes -> body.bytes.size.toLong()
    }
    conn.doOutput = true
    conn.setFixedLengthStreamingMode(length)
    conn.outputStream.use { out ->
      when (body) {
        is UploadBody.Bytes -> {
          out.write(body.bytes)
          moved()
        }
        is UploadBody.FromFile -> FileInputStream(body.file).use { input ->
          val buffer = ByteArray(CHUNK)
          var told: Long? = null
          while (true) {
            val n = input.read(buffer)
            if (n < 0) break
            out.write(buffer, 0, n)
            moved()
            val now = System.nanoTime()
            if (told == null || now - told >= TOOK_EVERY_NS) {
              told = now
              took(body.file, false)
            }
          }
          out.flush()
          took(body.file, true)
        }
      }
    }
  }

  private fun readText(input: InputStream, moved: () -> Unit): String {
    val out = java.io.ByteArrayOutputStream()
    val buffer = ByteArray(4096)
    while (out.size() < MAX_REPLY_BYTES) {
      val want = minOf(buffer.size, MAX_REPLY_BYTES - out.size())
      val n = input.read(buffer, 0, want)
      if (n < 0) break
      moved()
      out.write(buffer, 0, n)
    }
    return out.toString(Charsets.UTF_8.name())
  }

  private fun lowercased(conn: HttpURLConnection): Map<String, String> {
    val result = LinkedHashMap<String, String>()
    for ((name, values) in conn.headerFields) {
      if (name == null) continue // the status line
      result[name.lowercase(Locale.ROOT)] = values.joinToString(", ")
    }
    return result
  }
}
