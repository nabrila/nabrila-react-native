package com.nabrila.core

import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ReplayPackerTest {
  private fun frame(at: Long, size: Int = 100, w: Int = 540, h: Int = 960, seed: Int = at.toInt()) =
    ReplayFrame(at, ByteArray(size) { (it + seed).toByte() }, w, h)

  private val goodVideo = { jpegs: List<ByteArray>, _: List<Int>, _: Int, _: Int -> ByteArray(jpegs.sumOf { it.size } / 4) { 7 } }

  @Test
  fun bufferDropsRepeatsUnlessKeptAndSharesBytes() {
    val buffer = ReplayBuffer(10, 10_000)
    assertTrue(buffer.add(frame(0, seed = 1)))
    assertFalse(buffer.add(frame(1000, seed = 1)))
    assertTrue(buffer.add(frame(2000, seed = 1), keep = true))
    assertEquals(2, buffer.size)
    assertTrue(buffer.snapshot()[0].bytes === buffer.snapshot()[1].bytes)
  }

  @Test
  fun aRepeatThatIsDroppedStillSaysThatNothingHadChanged() {
    val buffer = ReplayBuffer(10, 10_000)
    assertNull(buffer.lastAtMs)
    buffer.add(frame(0, seed = 1))
    assertFalse(buffer.add(frame(1000, seed = 1)))
    assertEquals(1000L, buffer.lastAtMs)
    buffer.clear()
    assertNull(buffer.lastAtMs)
  }

  @Test
  fun bufferForgetsTheOldestPastTheFrameAndByteLimits() {
    val byCount = ReplayBuffer(3, 1_000_000)
    for (i in 0 until 5) byCount.add(frame(i * 1000L, seed = i))
    assertEquals(listOf(2000L, 3000L, 4000L), byCount.snapshot().map { it.atMs })
    val byBytes = ReplayBuffer(100, 250)
    for (i in 0 until 5) byBytes.add(frame(i * 1000L, 100, seed = i))
    assertEquals(2, byBytes.size)
    byBytes.clear()
    assertEquals(0, byBytes.size)
  }

  @Test
  fun idlePausesAreShortenedInTheVideoOnly() {
    val frames = listOf(frame(0), frame(500), frame(60_500), frame(60_500))
    assertEquals(listOf(0, 500, 2000, 2001), ReplayPacker.videoTimes(frames))
  }

  @Test
  fun aRotationStartsTheVideoOver() {
    val frames = listOf(frame(0, w = 960, h = 540), frame(1000, w = 960, h = 540), frame(2000), frame(3000))
    assertEquals(listOf(2000L, 3000L), ReplayPacker.sameShapeRun(frames).map { it.atMs })
  }

  @Test
  fun aSmallerScaleOfTheSameScreenStaysInTheVideo() {
    val frames = listOf(
      frame(0, w = 390, h = 844), frame(1000, w = 292, h = 633), frame(2000, w = 195, h = 422), frame(3000, w = 292, h = 633),
    )
    assertEquals(listOf(0L, 1000L, 2000L, 3000L), ReplayPacker.sameShapeRun(frames).map { it.atMs })
    assertEquals(390 to 844, ReplayPacker.videoSize(frames))
  }

  @Test
  fun aRotationOrANewAspectRatioStillCutsTheRun() {
    val rotated = listOf(frame(0, w = 844, h = 390), frame(1000, w = 633, h = 292), frame(2000, w = 292, h = 633), frame(3000, w = 390, h = 844))
    assertEquals(listOf(2000L, 3000L), ReplayPacker.sameShapeRun(rotated).map { it.atMs })
    val wider = listOf(frame(0, w = 400, h = 800), frame(1000, w = 390, h = 844), frame(2000, w = 292, h = 633))
    assertEquals(listOf(1000L, 2000L), ReplayPacker.sameShapeRun(wider).map { it.atMs })
  }

  @Test
  fun theVideoIsEncodedAtTheBiggestFrameAndSaysSo() {
    val frames = listOf(
      frame(0, seed = 1, w = 390, h = 844), frame(1000, seed = 2, w = 292, h = 633), frame(2000, seed = 3, w = 390, h = 844),
    )
    var asked: Pair<Int, Int>? = null
    val encode = { jpegs: List<ByteArray>, _: List<Int>, w: Int, h: Int ->
      asked = w to h
      ByteArray(jpegs.sumOf { it.size } / 4) { 7 }
    }
    val packed = ReplayPacker.pack(frames, originMs = 0, budget = 100_000, encode = encode)!!
    assertEquals(390 to 844, asked)
    val meta = JSONObject(packed.metaJson)
    assertEquals(390, meta.getInt("width"))
    assertEquals(844, meta.getInt("height"))
    assertEquals(3, meta.getJSONArray("frames").length())
  }

  @Test
  fun packsAnMp4WithRealAndVideoTimes() {
    val frames = listOf(frame(1000, seed = 1), frame(2000, seed = 2), frame(62_000, seed = 3))
    val packed = ReplayPacker.pack(frames, originMs = 500, budget = 100_000, encode = goodVideo)!!
    assertTrue(packed.isVideo)
    assertEquals(75, packed.blob.size)
    val meta = JSONObject(packed.metaJson)
    assertEquals("mp4", meta.getString("format"))
    assertEquals(75, meta.getInt("bytes"))
    assertEquals(540, meta.getInt("width"))
    assertEquals(960, meta.getInt("height"))
    val points = meta.getJSONArray("frames")
    assertEquals(500, points.getJSONObject(0).getInt("tMs"))
    assertEquals(61_500, points.getJSONObject(2).getInt("tMs"))
    assertEquals(0, points.getJSONObject(0).getInt("vMs"))
    assertEquals(1000, points.getJSONObject(1).getInt("vMs"))
    assertEquals(2500, points.getJSONObject(2).getInt("vMs"))
  }

  @Test
  fun aFailingOrThrowingEncoderFallsBackToImages() {
    val frames = listOf(frame(0, seed = 1), frame(1000, seed = 2), frame(2000, seed = 3))
    for (encode in listOf<(List<ByteArray>, List<Int>, Int, Int) -> ByteArray?>({ _, _, _, _ -> null }, { _, _, _, _ -> error("hang") })) {
      val packed = ReplayPacker.pack(frames, 0, 100_000, encode = encode)!!
      assertFalse(packed.isVideo)
      assertEquals(300, packed.blob.size)
      val meta = JSONObject(packed.metaJson)
      assertEquals("images", meta.getString("format"))
      val points = meta.getJSONArray("frames")
      assertEquals(3, points.length())
      assertEquals(100, points.getJSONObject(1).getInt("bytes"))
      assertEquals("jpeg", points.getJSONObject(1).getString("format"))
      assertArrayEquals(frames[1].bytes, packed.blob.copyOfRange(100, 200))
    }
  }

  @Test
  fun aVideoHeavierThanItsFramesIsNotSent() {
    val frames = listOf(frame(0, seed = 1), frame(1000, seed = 2))
    val heavy = { _: List<ByteArray>, _: List<Int>, _: Int, _: Int -> ByteArray(500) }
    assertFalse(ReplayPacker.pack(frames, 0, 100_000, encode = heavy)!!.isVideo)
  }

  @Test
  fun aTooBigVideoHalvesToTheNewestFramesThenGivesUp() {
    val frames = (0 until 8).map { frame(it * 1000L, 1000, seed = it) }
    val sizes = ArrayList<Int>()
    val growing = { jpegs: List<ByteArray>, _: List<Int>, _: Int, _: Int -> sizes.add(jpegs.size); ByteArray(jpegs.size * 100) }
    val packed = ReplayPacker.pack(frames, 0, budget = 450, encode = growing)!!
    assertEquals(listOf(8, 4), sizes)
    assertTrue(packed.isVideo)
    assertEquals(400, packed.blob.size)
    val frames2 = (0 until 3).map { frame(it * 1000L, 1000, seed = it) }
    val never = { _: List<ByteArray>, _: List<Int>, _: Int, _: Int -> ByteArray(5000) }
    // 3 frames: 5000 > 3000 bytes of frames, so it falls back; budget 2500 keeps the newest 2.
    val images = ReplayPacker.pack(frames2, 0, 2500, encode = never)!!
    assertFalse(images.isVideo)
    assertEquals(2000, images.blob.size)
  }

  @Test
  fun theMovementThePaceAndWhenAPictureChangedTravelInBothFormats() {
    val known = ReplayFrame(2000, frame(2000, seed = 2).bytes, 540, 960, changedAtMs = 1700)
    val frames = listOf(frame(1000, seed = 1), known)
    val motion = """{"touches":[[0,1,2]]}"""
    val pace = """[{"tMs":0,"ms":900,"why":"memory","paused":true}]"""
    for (encode in listOf<(List<ByteArray>, List<Int>, Int, Int) -> ByteArray?>(goodVideo, { _, _, _, _ -> null })) {
      val meta = JSONObject(ReplayPacker.pack(frames, 500, 100_000, motion, pace, encode)!!.metaJson)
      val points = meta.getJSONArray("frames")
      assertFalse(points.getJSONObject(0).has("cMs"))
      assertEquals(1200, points.getJSONObject(1).getInt("cMs"))
      assertEquals("[[0,1,2]]", meta.getJSONObject("motion").getJSONArray("touches").toString())
      assertEquals("memory", meta.getJSONArray("pace").getJSONObject(0).getString("why"))
      val still = JSONObject(ReplayPacker.pack(frames, 500, 100_000, encode = encode)!!.metaJson)
      assertFalse(still.has("motion") || still.has("pace"))
    }
  }

  @Test
  fun aKeptRepeatSaysWhenItsOwnPictureChanged() {
    val buffer = ReplayBuffer(10, 10_000)
    buffer.add(frame(0, seed = 1))
    buffer.add(ReplayFrame(900, frame(0, seed = 1).bytes, 540, 960, changedAtMs = 400), keep = true)
    assertEquals(listOf(null, 400L), buffer.snapshot().map { it.changedAtMs })
  }

  @Test
  fun everyPictureOfTheVideoGetsItsShareOfTheBitrate() {
    assertEquals(40_000, ReplayPacker.videoBitrate(emptyList()))
    assertEquals(48_000, ReplayPacker.videoBitrate(listOf(0, 1000, 2000, 3000)))
    assertEquals(40_000, ReplayPacker.videoBitrate(listOf(0, 1500, 3000)))
    assertEquals(133_333, ReplayPacker.videoBitrate(listOf(0, 200, 400, 600, 800)))
  }

  @Test
  fun nothingToSendIsNull() {
    assertNull(ReplayPacker.pack(emptyList(), 0, 1000, encode = goodVideo))
    assertNull(ReplayPacker.pack(listOf(frame(0, 5000)), 0, 1000, encode = goodVideo))
    assertNotNull(ReplayPacker.pack(listOf(frame(0, 500)), 0, 1000, encode = goodVideo))
  }

  @Test
  fun aSingleFrameIsSentAsAnImage() {
    val packed = ReplayPacker.pack(listOf(frame(0, 500)), 0, 1000, encode = goodVideo)!!
    assertFalse(packed.isVideo)
  }
}
