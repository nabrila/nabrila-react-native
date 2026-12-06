package com.nabrila.core

import java.io.ByteArrayInputStream
import java.io.File
import java.nio.file.Files
import java.util.zip.GZIPInputStream
import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class AdversarialAuditTest {
  private fun frame(at: Long, size: Int = 100, w: Int = 540, h: Int = 960, seed: Int = at.toInt()) =
    ReplayFrame(at, ByteArray(size) { (it + seed).toByte() }, w, h)

  @Test
  fun replayBufferDoesNotCrashOnNegativeLimits() {
    val negFrames = ReplayBuffer(maxFrames = -1, maxBytes = 1000)
    negFrames.add(frame(0, seed = 1))
    assertEquals(0, negFrames.size)

    val negBytes = ReplayBuffer(maxFrames = 10, maxBytes = -1)
    negBytes.add(frame(0, seed = 2))
    assertEquals(0, negBytes.size)
  }

  @Test
  fun replayPackerClampsNegativeTMsForBothMp4AndImages() {
    val frames = listOf(frame(500, seed = 1), frame(1000, seed = 2), frame(2000, seed = 3))
    val goodVideo = { jpegs: List<ByteArray>, _: List<Int>, _: Int, _: Int ->
      ByteArray(jpegs.sumOf { it.size } / 4) { 7 }
    }
    val mp4 = ReplayPacker.pack(frames, originMs = 1500, budget = 100_000, encode = goodVideo)!!
    assertTrue(mp4.isVideo)
    val mp4Points = JSONObject(mp4.metaJson).getJSONArray("frames")
    for (i in 0 until mp4Points.length()) {
      assertTrue(
        "MP4 tMs must be non-negative, got ${mp4Points.getJSONObject(i).getLong("tMs")}",
        mp4Points.getJSONObject(i).getLong("tMs") >= 0L,
      )
    }

    val images = ReplayPacker.pack(frames, originMs = 1500, budget = 100_000) { _, _, _, _ -> null }!!
    val imgPoints = JSONObject(images.metaJson).getJSONArray("frames")
    for (i in 0 until imgPoints.length()) {
      assertTrue(
        "Image tMs must be non-negative, got ${imgPoints.getJSONObject(i).getLong("tMs")}",
        imgPoints.getJSONObject(i).getLong("tMs") >= 0L,
      )
    }
  }

  @Test
  fun replayPackerRejectsZeroOrNegativeDimensions() {
    val bad = listOf(frame(0, w = 540, h = 960, seed = 1), frame(1000, w = -10, h = 960, seed = 2))
    assertEquals(0, ReplayPacker.sameShapeRun(bad).size)
    val zero = listOf(frame(0, w = 0, h = 0, seed = 1), frame(1000, w = 540, h = 960, seed = 2))
    assertEquals(1, ReplayPacker.sameShapeRun(zero).size)
  }

  @Test
  fun shakeRuleFiresEarlyAfterBootAndRecoversFromBackwardsClockJump() {
    val early = ShakeRule()
    var firedEarly = 0
    var t = 100L
    while (t <= 600L) {
      if (early.isShake(t, 20f)) firedEarly++
      t += 20L
    }
    assertEquals("First shake must fire even when uptime < COOLDOWN_MS", 1, firedEarly)

    val jump = ShakeRule()
    // Fire once at t = 10_000..10_500
    var firedFirst = 0
    t = 10_000L
    while (t <= 10_500L) {
      if (jump.isShake(t, 20f)) firedFirst++
      t += 20L
    }
    assertEquals(1, firedFirst)
    // Backwards jump to 2_000..2_500 should still allow detecting a shake cleanly.
    var firedAfterJump = 0
    t = 2_000L
    while (t <= 2_500L) {
      if (jump.isShake(t, 20f)) firedAfterJump++
      t += 20L
    }
    assertEquals("ShakeRule must recover after backwards clock jump", 1, firedAfterJump)
  }

  private fun loadParity(): JSONObject {
    val candidates = listOf(
      "packages/nabrila-core-js/test/fixtures/parity.json",
      "test/fixtures/parity.json",
    )
    var dir: File? = File(checkNotNull(System.getProperty("user.dir"))).absoluteFile
    repeat(8) {
      dir?.let { d ->
        candidates.map { File(d, it) }.firstOrNull { it.isFile }?.let {
          return JSONObject(it.readText())
        }
      }
      dir = dir?.parentFile
    }
    error("parity.json not found")
  }

  @Test
  fun sharedParityVectorsMatchReplayGovernorPackerAndStorageNames() {
    val parity = loadParity()

    // ReplayGovernor shared vectors
    val govCases = parity.getJSONArray("replayGovernor")
    for (i in 0 until govCases.length()) {
      val c = govCases.getJSONObject(i)
      val name = c.getString("name")
      val gov = ReplayGovernor(baseIntervalMs = c.getLong("baseIntervalMs"))
      val captures = c.getJSONArray("captures")
      for (j in 0 until captures.length()) gov.captured(captures.getDouble(j))
      val sig = c.getJSONObject("signals")
      val mode = gov.mode(
        Signals(
          lowMemory = sig.getBoolean("lowMemory"),
          powerSave = sig.getBoolean("powerSave"),
          thermal = sig.getInt("thermal"),
          freeDiskBytes = if (sig.isNull("freeDiskBytes")) null else sig.getLong("freeDiskBytes"),
        ),
      )
      val exp = c.getJSONObject("expect")
      assertEquals(name, exp.getDouble("scale"), mode.scale, 1e-9)
      assertEquals(name, exp.getLong("intervalMs"), mode.intervalMs)
      assertEquals(name, exp.getBoolean("paused"), mode.paused)
      assertEquals(name, exp.getBoolean("videoAllowed"), mode.videoAllowed)
    }

    // ReplayPacker shared vectors
    val packer = parity.getJSONObject("replayPacker")
    val vtCases = packer.getJSONArray("videoTimes")
    for (i in 0 until vtCases.length()) {
      val c = vtCases.getJSONObject(i)
      val atMs = c.getJSONArray("atMs")
      val exp = c.getJSONArray("expect")
      val frames = (0 until atMs.length()).map { j -> frame(atMs.getLong(j), seed = j) }
      val expected = (0 until exp.length()).map { j -> exp.getInt(j) }
      assertEquals(expected, ReplayPacker.videoTimes(frames))
    }
    val shapeCases = packer.getJSONArray("sameShapeRun")
    for (i in 0 until shapeCases.length()) {
      val c = shapeCases.getJSONObject(i)
      val arr = c.getJSONArray("frames")
      val frames = (0 until arr.length()).map { j ->
        val f = arr.getJSONObject(j)
        ReplayFrame(j * 1000L, byteArrayOf(j.toByte()), f.getInt("w"), f.getInt("h"), f.getString("format"))
      }
      assertEquals(c.getString("name"), c.getInt("expectCount"), ReplayPacker.sameShapeRun(frames).size)
    }
    val fwCases = packer.getJSONArray("framesWithin")
    for (i in 0 until fwCases.length()) {
      val c = fwCases.getJSONObject(i)
      val sizes = c.getJSONArray("sizes")
      val frames = (0 until sizes.length()).map { j -> frame(j * 1000L, size = sizes.getInt(j), seed = j) }
      assertEquals(c.getInt("expectCount"), ReplayPacker.framesWithin(frames, c.getInt("budget")).size)
    }

    // Storage names shared vectors (OutboxFiles + TextStore)
    val names = parity.getJSONObject("storageNames")
    val tmp = Files.createTempDirectory("nabrila-parity").toFile()
    try {
      val outbox = OutboxFiles(File(tmp, "outbox"))
      val outboxValid = names.getJSONArray("outboxValid")
      for (i in 0 until outboxValid.length()) {
        val n = outboxValid.getString(i)
        outbox.write(n, byteArrayOf(1, 2, 3))
        assertArrayEquals(byteArrayOf(1, 2, 3), outbox.read(n))
      }
      val outboxInvalid = names.getJSONArray("outboxInvalid")
      for (i in 0 until outboxInvalid.length()) {
        val n = outboxInvalid.getString(i)
        try {
          outbox.write(n, byteArrayOf(1))
          fail("OutboxFiles accepted invalid name: $n")
        } catch (_: IllegalArgumentException) {}
      }
      val subdir = File(outbox.dir, "subdir").apply { mkdirs() }
      assertNull(outbox.read("subdir"))
      assertTrue("OutboxFiles.list must exclude directories", !outbox.list().contains("subdir"))
      assertTrue("OutboxFiles.delete must not delete directories", !outbox.delete("subdir"))
      assertTrue(subdir.isDirectory)

      val store = TextStore(File(tmp, "store"))
      val storeValid = names.getJSONArray("textStoreValid")
      for (i in 0 until storeValid.length()) {
        val n = storeValid.getString(i)
        store.write(n, "ok")
        assertEquals("ok", store.read(n))
      }
      val storeInvalid = names.getJSONArray("textStoreInvalid")
      for (i in 0 until storeInvalid.length()) {
        val n = storeInvalid.getString(i)
        try {
          store.write(n, "x")
          fail("TextStore accepted invalid name: $n")
        } catch (_: IllegalArgumentException) {}
      }
    } finally {
      tmp.deleteRecursively()
    }
  }

  @Test
  fun replayPackerHandlesEmptyRunZeroBudgetAndEmptyVideoBytes() {
    assertNull(ReplayPacker.videoSize(emptyList()))
    var encoded = false
    val frames = listOf(frame(0, size = 100, seed = 1), frame(1000, size = 100, seed = 2))
    assertNull(
      ReplayPacker.pack(frames, originMs = 0, budget = 0) { _, _, _, _ ->
        encoded = true
        byteArrayOf(1, 2, 3)
      },
    )
    assertTrue("encoder must not run when budget <= 0", !encoded)

    val fallback = ReplayPacker.pack(frames, originMs = 0, budget = 10_000) { _, _, _, _ -> ByteArray(0) }!!
    assertTrue("empty MP4 bytes must fall back to images", !fallback.isVideo)

    // Special characters in frame.format must still yield valid JSON.
    val weird = listOf(ReplayFrame(1000, byteArrayOf(1, 2, 3), 100, 200, "jpeg\"evil\\\n"))
    val packedWeird = ReplayPacker.pack(weird, originMs = 0, budget = 10_000) { _, _, _, _ -> null }!!
    val parsedWeird = JSONObject(packedWeird.metaJson).getJSONArray("frames").getJSONObject(0)
    assertEquals("jpeg\"evil\\\n", parsedWeird.getString("format"))
  }

  @Test
  fun jpegEncoderVideoEncoderAndLumaRejectInvalidAndOverflowingArgs() {
    val jpeg = JpegEncoder()
    for (call in listOf<() -> Unit>(
      { jpeg.encode(ByteArray(16), 2_000_000_000, 2_000_000_000, 80) },
      { jpeg.encode(ByteArray(16), 2, 2, -1) },
      { jpeg.encode(ByteArray(16), 2, 2, 101) },
    )) {
      try {
        call()
        fail("expected IllegalArgumentException")
      } catch (_: IllegalArgumentException) {}
    }

    val tmp = Files.createTempDirectory("nabrila-video-args").toFile()
    try {
      val ve = VideoEncoder(tmp)
      for ((w, h) in listOf(0 to 64, 64 to 0, -16 to 64)) {
        try {
          ve.encode(listOf(byteArrayOf(1)), listOf(0L), w, h, 40_000, 0.5)
          fail("expected IllegalArgumentException for ${w}x$h")
        } catch (_: IllegalArgumentException) {}
      }
    } finally {
      tmp.deleteRecursively()
    }

    for (call in listOf<() -> Unit>(
      { Luma.of(IntArray(4), 0, 2) },
      { Luma.of(IntArray(4), 2, -1) },
      { Luma.of(IntArray(3), 2, 2) },
    )) {
      try {
        call()
        fail("expected IllegalArgumentException")
      } catch (_: IllegalArgumentException) {}
    }
  }

  @Test
  fun gzipRoundTripsEmptyOneByteAndIncompressibleBuffers() {
    fun gunzip(data: ByteArray) = GZIPInputStream(ByteArrayInputStream(data)).use { it.readBytes() }
    val incompressible = ByteArray(100_000) { i -> ((i * 2654435761L) ushr 7).toByte() }
    for (sample in listOf(ByteArray(0), byteArrayOf(0x2a), incompressible)) {
      assertArrayEquals(sample, gunzip(Gzip.compress(sample)))
    }
  }
}
