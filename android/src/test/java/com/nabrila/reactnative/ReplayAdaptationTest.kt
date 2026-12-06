package com.nabrila.reactnative

import com.nabrila.core.Signals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ReplayAdaptationTest {
  private var now = 0L
  private var reads = 0
  private var signals = Signals()

  private fun adaptation() = ReplayAdaptation(1000, { reads++; signals }, { now }, 10_000)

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
  fun aHotPhoneHalvesSizeAndRateOnceRead() {
    val a = adaptation()
    assertEquals(1.0, a.mode().scale, 0.0)
    signals = Signals(thermal = 2)
    a.refreshIfDue()
    val mode = a.mode()
    assertEquals(0.5, mode.scale, 0.0)
    assertEquals(2000L, mode.intervalMs)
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
    repeat(5) { a.captured(120) }
    assertTrue(a.mode().scale < 1.0)
  }

  @Test
  fun aFailingReadAnswersFine() {
    val a = ReplayAdaptation(1000, { error("boom") }, { now }, 10_000)
    a.refreshIfDue()
    assertEquals(1.0, a.mode().scale, 0.0)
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
