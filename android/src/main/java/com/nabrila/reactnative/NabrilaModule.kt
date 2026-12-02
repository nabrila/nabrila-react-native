package com.nabrila.reactnative

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.UiThreadUtil
import com.nabrila.core.DeviceSignals
import com.nabrila.core.OutboxFiles
import com.nabrila.core.ShakeDetector
import com.nabrila.core.TextStore
import com.nabrila.core.VideoEncoder
import java.io.File
import java.util.concurrent.Executors

/**
 * Only reads arguments and hands the work to its own class (architecture.md, 3.17, rule 5): the
 * outbox and the store (shared core), [ScreenCapture], [DeviceReader], [HttpUpload] and
 * [sealToOutbox]. Every method answers on a background thread, and every error becomes a promise
 * rejection with a stable code, never a crash of the host app.
 */
class NabrilaModule(reactContext: ReactApplicationContext) : NativeNabrilaSpec(reactContext) {
  private val pool = Executors.newFixedThreadPool(3) { r -> Thread(r, "nabrila-native").apply { isDaemon = true } }
  private val outbox = OutboxFiles.inside(reactContext)
  private val store = TextStore.inside(reactContext)
  private val attachments = Attachments(File(reactContext.cacheDir, "nabrila-attachments"))
  private val capture = ScreenCapture(attachments, com.facebook.react.R.id.view_tag_native_id)
  private val recorder = ReplayRecorder(
    capture, { reactApplicationContext.currentActivity }, pool,
    signals = DeviceSignals(reactContext)::read,
  )
  private var replayVideoQuality = 0.5
  private val taker = ReplayTaker(recorder, attachments, VideoEncoder(reactContext.cacheDir)) { replayVideoQuality }

  init {
    // Leftovers of a process killed mid-write, and captures nobody can ask for any more.
    pool.execute {
      try {
        outbox.deleteLeftovers()
        attachments.deleteAll()
      } catch (_: Throwable) {
      }
    }
  }

  private var shake: ShakeDetector? = null

  override fun invalidate() {
    stopShake()
    UiThreadUtil.runOnUiThread { recorder.stop() }
    taker.shutdown()
    pool.shutdown()
    super.invalidate()
  }

  override fun nativeProbe(promise: Promise) = promise.resolve(NativeProbe.describe())

  override fun deviceModel(promise: Promise) = work(promise, NativeFailure.IO) { DeviceReader.model() }

  override fun deviceInfo(promise: Promise) = work(promise, NativeFailure.IO) {
    val device = DeviceReader.snapshot(reactApplicationContext.currentActivity ?: reactApplicationContext)
    Arguments.createMap().apply {
      putString("platform", "android")
      putString("osVersion", device.osVersion)
      putDouble("logicalWidth", device.logicalWidth)
      putDouble("logicalHeight", device.logicalHeight)
      putDouble("pixelRatio", device.pixelRatio)
      putDouble("textScaleFactor", device.textScaleFactor)
      putString("locale", device.locale)
    }
  }

  override fun appInfo(promise: Promise) = work(promise, NativeFailure.IO) {
    val app = DeviceReader.app(reactApplicationContext)
    Arguments.createMap().apply {
      putString("appName", app.appName)
      putString("appVersion", app.appVersion)
      putString("buildNumber", app.buildNumber)
    }
  }

  override fun captureScreen(options: ReadableMap, promise: Promise) {
    val maxSide = options.getDouble("maxSide").toInt()
    UiThreadUtil.runOnUiThread {
      capture.start(reactApplicationContext.currentActivity, maxSide) { bitmap, error ->
        if (bitmap == null) return@start promise.fail(error ?: NativeFailure(NativeFailure.CAPTURE_FAILED, null), NativeFailure.CAPTURE_FAILED)
        // The PNG is written off the main thread.
        work(promise, NativeFailure.CAPTURE_FAILED) {
          val shot = capture.save(bitmap)
          Arguments.createMap().apply {
            putString("ref", shot.ref)
            putDouble("bytes", shot.bytes.toDouble())
            putDouble("width", shot.width.toDouble())
            putDouble("height", shot.height.toDouble())
          }
        }
      }
    }
  }

  // An empty ref means there is nothing to send.
  override fun takeReplay(budgetBytes: Double, originMs: Double, promise: Promise) =
    work(promise, NativeFailure.IO) {
      val taken = taker.take(budgetBytes.toInt(), originMs.toLong())
      Arguments.createMap().apply {
        putString("ref", taken?.ref.orEmpty())
        putDouble("bytes", (taken?.bytes ?: 0L).toDouble())
        putString("metaJson", taken?.metaJson.orEmpty())
      }
    }

  // The mark is read on the main thread, when a picture is taken.
  override fun setNativeViewMark(veil: Double, edge: Double, label: Double, labelBackground: Double, text: String) {
    capture.nativeMark = NativeViewMark(veil.toLong().toInt(), edge.toLong().toInt(), label.toLong().toInt(), labelBackground.toLong().toInt(), text)
  }

  override fun releaseAttachment(ref: String, promise: Promise) =
    work(promise, NativeFailure.IO) {
      attachments.release(ref)
      taker.released(ref)
    }

  override fun attachmentUri(ref: String, promise: Promise) = work(promise, NativeFailure.IO) {
    val file = attachments.fileOf(ref)
    if (!file.isFile) throw NativeFailure(NativeFailure.IO, "attachment is gone: $ref")
    android.net.Uri.fromFile(file).toString()
  }

  // The clipboard belongs to the main thread.
  override fun copySensitive(text: String, promise: Promise) {
    UiThreadUtil.runOnUiThread {
      try {
        promise.resolve(SensitiveClipboard.copy(reactApplicationContext, text))
      } catch (e: Throwable) {
        promise.fail(e, NativeFailure.IO)
      }
    }
  }

  // Frames are taken only between startReplay and stopReplay; both are safe to repeat.
  override fun startReplay(options: ReadableMap) {
    val config = replayConfigOf(options)
    UiThreadUtil.runOnUiThread { recorder.start(config) }
  }

  override fun stopReplay() {
    UiThreadUtil.runOnUiThread { recorder.stop() }
  }

  override fun sealToOutbox(request: ReadableMap, promise: Promise) {
    val name = request.getString("name").orEmpty()
    val manifest = request.getString("manifestJson").orEmpty()
    val png = request.getString("pngRef").orEmpty()
    val replay = request.getString("replayRef").orEmpty()
    work(promise, NativeFailure.IO) {
      val sealed = sealToOutbox(attachments, outbox, name, manifest, png, replay)
      Arguments.createMap().apply {
        putString("key", sealed.key)
        putDouble("envelopeBytes", sealed.envelopeBytes.toDouble())
      }
    }
  }

  override fun listOutbox(promise: Promise) = work(promise, NativeFailure.IO) {
    Arguments.createArray().also { list -> outbox.list().forEach(list::pushString) }
  }

  override fun readOutboxText(file: String, promise: Promise) =
    work(promise, NativeFailure.IO) { outbox.read(file)?.toString(Charsets.UTF_8) }

  override fun writeOutboxText(file: String, text: String, promise: Promise) =
    work(promise, NativeFailure.IO) { outbox.write(file, text.toByteArray(Charsets.UTF_8)) }

  override fun outboxFileExists(file: String, promise: Promise) =
    work(promise, NativeFailure.IO) { outboxFile(file).isFile }

  override fun removeOutboxFile(file: String, promise: Promise) =
    work(promise, NativeFailure.IO) { outbox.delete(file); null }

  override fun upload(request: ReadableMap, promise: Promise) {
    val spec = try {
      uploadSpecOf(request)
    } catch (e: Throwable) {
      return promise.fail(e, NativeFailure.IO)
    }
    work(promise, NativeFailure.NETWORK) {
      val reply = HttpUpload.send(spec)
      Arguments.createMap().apply {
        putInt("status", reply.status)
        putArray("headers", Arguments.createArray().also { list ->
          reply.headers.forEach { (name, value) ->
            list.pushMap(Arguments.createMap().apply { putString("name", name); putString("value", value) })
          }
        })
        putString("body", reply.body)
      }
    }
  }

  // Android keeps a backgrounded app running: there is no time to ask for.
  override fun beginBackground(promise: Promise) = promise.resolve(-1.0)

  override fun endBackground(task: Double, promise: Promise) = promise.resolve(null)

  override fun readStorage(name: String, promise: Promise) = work(promise, NativeFailure.IO) { store.read(name) }

  override fun writeStorage(name: String, text: String, promise: Promise) =
    work(promise, NativeFailure.IO) { store.write(name, text); null }

  override fun removeStorage(name: String, promise: Promise) =
    work(promise, NativeFailure.IO) { store.remove(name); null }

  // The accelerometer runs only between startShake and stopShake; both are safe to repeat.
  @Synchronized
  override fun startShake() {
    if (shake != null) return
    try {
      val detector = ShakeDetector(reactApplicationContext) { emitOnShake() }
      if (detector.start()) shake = detector
    } catch (_: Throwable) {
      // No sensor, or the system refused: no shake, never a crash.
    }
  }

  @Synchronized
  override fun stopShake() {
    shake?.stop()
    shake = null
  }

  private fun replayConfigOf(options: ReadableMap): ReplayConfig {
    fun number(name: String, default: Double) = if (options.hasKey(name)) options.getDouble(name) else default
    replayVideoQuality = number("videoQuality", 0.5).coerceIn(0.05, 1.0)
    return ReplayConfig(
      frameIntervalMs = number("frameIntervalMs", 1000.0).toLong().coerceAtLeast(100),
      maxFrames = number("maxFrames", 120.0).toInt().coerceAtLeast(2),
      maxMemoryBytes = number("maxMemoryBytes", 4_000_000.0).toInt().coerceAtLeast(200_000),
      maxSide = number("maxSide", 960.0).toInt().coerceAtLeast(240),
      imageQuality = number("imageQuality", 45.0).toInt().coerceIn(10, 100),
      videoQuality = replayVideoQuality,
      maskAllText = options.hasKey("maskAllText") && options.getBoolean("maskAllText"),
      maskAllImages = options.hasKey("maskAllImages") && options.getBoolean("maskAllImages"),
    )
  }

  private fun uploadSpecOf(request: ReadableMap): UploadSpec {
    val headers = request.getArray("headers")
    val list = (0 until (headers?.size() ?: 0)).mapNotNull { i ->
      headers?.getMap(i)?.let { h -> h.getString("name").orEmpty() to h.getString("value").orEmpty() }
    }
    val file = request.getString("bodyFile").orEmpty()
    val base64 = request.getString("bodyBase64").orEmpty()
    val body = when {
      file.isNotEmpty() -> UploadBody.FromFile(outboxFile(file))
      base64.isNotEmpty() -> UploadBody.Bytes(Base64Url.decode(base64))
      else -> null
    }
    return UploadSpec(
      method = request.getString("method").orEmpty().uppercase(),
      url = request.getString("url").orEmpty(),
      headers = list,
      body = body,
      idleMs = request.getDouble("idleTimeoutMs").toLong(),
      totalMs = request.getDouble("totalTimeoutMs").toLong(),
      ceilingMs = request.getDouble("ceilingMs").toLong(),
    )
  }

  // The outbox rejects anything but a plain name, so a body file never leaves the folder.
  private fun outboxFile(name: String): File {
    require(name.isNotEmpty() && !name.contains('/') && !name.contains('\\') && name != "." && name != "..") {
      "not a plain file name: $name"
    }
    return File(outbox.dir, name)
  }

  /** Runs [block] off the main thread and settles the promise with its value or its failure. */
  private fun work(promise: Promise, fallback: String, block: () -> Any?) {
    try {
      pool.execute {
        try {
          settle(promise, block())
        } catch (e: Throwable) {
          promise.fail(e, fallback)
        }
      }
    } catch (e: Throwable) {
      promise.fail(e, fallback)
    }
  }

  private fun settle(promise: Promise, value: Any?) {
    promise.resolve(if (value == Unit) null else value)
  }

  private fun Promise.fail(error: Throwable, fallback: String) {
    val failure = error.toFailure(fallback)
    reject(failure.code, failure.message, failure)
  }

  companion object {
    const val NAME = NativeNabrilaSpec.NAME
  }
}
