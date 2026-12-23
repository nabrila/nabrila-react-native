package com.nabrila.reactnative

import com.nabrila.core.Pace
import com.nabrila.core.PaceStore
import com.nabrila.core.PhoneClass
import com.nabrila.core.Signals
import com.nabrila.core.TextStore
import java.nio.file.Files
import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ReplayAdaptationTest {
  private var now = 0L
  private var reads = 0
  private var signals = Signals()

  private fun adaptation(phone: PhoneClass = PhoneClass.HIGH, paces: PaceStore? = null) =
    ReplayAdaptation(1000, { reads++; signals }, { now }, 10_000, { phone }, paces).apply { begin() }

  @Test
  fun readsSignalsAtALowRate() {
    val a = adaptation()
    assertTrue(a.refreshIfDue())
    now = 9_999
    assertFalse(a.refreshIfDue())
    now = 10_000
    assertTrue(a.refreshIfDue())
    assertEquals(2, reads)
  }

  @Test
  fun aHotPhoneRecordsLessOnceRead() {
    val a = adaptation()
    assertEquals(1.0, a.mode().scale, 0.0)
    signals = Signals(thermal = 2)
    a.refreshIfDue()
    val mode = a.mode()
    assertEquals(2.0 / 3, mode.scale, 0.0)
    assertEquals(4000L, mode.intervalMs)
  }

  @Test
  fun littleDiskDropsTheVideo() {
    signals = Signals(freeDiskBytes = 1024)
    val a = adaptation()
    a.refreshIfDue()
    assertFalse(a.mode().videoAllowed)
  }

  @Test
  fun slowCapturesStepTheSizeDown() {
    val a = adaptation()
    repeat(5) { a.captured(120.0) }
    assertTrue(a.mode().scale < 1.0)
  }

  @Test
  fun aFailingReadAnswersFine() {
    val a = ReplayAdaptation(1000, { error("boom") }, { now }, 10_000, { PhoneClass.HIGH })
    a.begin()
    a.refreshIfDue()
    assertEquals(1.0, a.mode().scale, 0.0)
  }

  @Test
  fun itBeginsWhereAPhoneLikeThisOneUsuallyIs() {
    assertEquals(1000L, adaptation(PhoneClass.NORMAL).mode().intervalMs)
    assertEquals(2000L, adaptation(PhoneClass.LOW).mode().intervalMs)
    assertNull(adaptation(PhoneClass.LOW).mode().why)
  }

  @Test
  fun whatItLearnsStartsTheNextRun() {
    val folder = Files.createTempDirectory("nabrila-pace").toFile()
    try {
      fun kept() = PaceStore(TextStore(folder))
      adaptation(paces = kept()).save()
      assertNull(kept().load())
      val a = adaptation(paces = kept())
      repeat(2) { a.captured(300.0) }
      a.save()
      assertEquals(Pace(1, 2), kept().load())
      assertEquals(2.0 / 3, adaptation(paces = kept()).mode().scale, 0.0)
    } finally {
      folder.deleteRecursively()
    }
  }

  @Test
  fun itSaysWhenSomethingHeldTheReplayBack() {
    val a = adaptation()
    assertNull(a.held(0, 0))
    now = 20_000
    signals = Signals(lowMemory = true)
    a.refreshIfDue()
    now = 31_000
    signals = Signals()
    a.refreshIfDue()
    now = 60_000
    val held = JSONArray(a.held(originMs = 5_000, sinceMs = 5_000))
    assertEquals(1, held.length())
    val stretch = held.getJSONObject(0)
    assertEquals(15_000, stretch.getInt("tMs"))
    assertEquals(11_000, stretch.getInt("ms"))
    assertEquals("memory", stretch.getString("why"))
    assertTrue(stretch.getBoolean("paused"))
  }

  @Test
  fun backwardsClockJumpDoesNotFreezeSignalRefreshes() {
    now = 50_000
    val a = adaptation()
    assertTrue(a.refreshIfDue())
    // Clock steps backwards by 40 seconds: must still refresh instead of freezing for 50 seconds.
    now = 10_000
    assertTrue(a.refreshIfDue())
    assertEquals(2, reads)
  }
}
