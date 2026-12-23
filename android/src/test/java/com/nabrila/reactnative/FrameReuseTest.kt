package com.nabrila.reactnative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class FrameReuseTest {
  private class Pic(val w: Int, val h: Int) {
    var released = false
  }

  private fun pool() = ReusePool<Pic>({ it.w to it.h }, { it.released = true })

  @Test
  fun aPictureGivenBackIsHandedOutOnceAndOnlyAtItsSize() {
    val pool = pool()
    val pic = Pic(10, 20)
    pool.give(pic, pool.epoch())
    val taken = pool.take(10, 20)
    assertSame(pic, taken)
    // It is out: nobody else can take it until it is given back again.
    assertNull(pool.take(10, 20))
    assertTrue(!pic.released)
  }

  @Test
  fun aDifferentSizeFreesTheSpareAndGivesNothing() {
    val pool = pool()
    val pic = Pic(10, 20)
    pool.give(pic, pool.epoch())
    assertNull(pool.take(11, 20))
    assertTrue(pic.released)
    assertNull(pool.take(10, 20))
  }

  @Test
  fun clearFreesTheSpareAndWhatWasInFlight() {
    val pool = pool()
    val kept = Pic(1, 1)
    pool.give(kept, pool.epoch())
    val inFlight = Pic(1, 1)
    val epoch = pool.epoch()
    pool.clear()
    assertTrue(kept.released)
    pool.give(inFlight, epoch)
    assertTrue(inFlight.released)
    assertNull(pool.take(1, 1))
  }

  @Test
  fun aSecondSpareIsFreedInsteadOfKept() {
    val pool = pool()
    val a = Pic(1, 1)
    val b = Pic(1, 1)
    pool.give(a, pool.epoch())
    pool.give(b, pool.epoch())
    assertTrue(b.released)
    assertSame(a, pool.take(1, 1))
    assertNotSame(b, pool.take(1, 1))
  }

  @Test
  fun scratchGrowsButIsReusedWhenItFits() {
    val scratch = PixelScratch()
    val small = scratch.of(100)
    assertSame(small, scratch.of(50))
    val big = scratch.of(1000)
    assertTrue(big.size >= 1000)
    assertSame(big, scratch.of(1000))
  }

  @Test
  fun mainCostIsReportedOnceWhateverComesFirst() {
    val seen = ArrayList<Double>()
    val a = MainCost { seen.add(it) }
    a.succeeded()
    assertTrue(seen.isEmpty())
    a.measured(7.0)
    a.measured(9.0)
    a.succeeded()
    assertEquals(listOf(7.0), seen)

    val b = MainCost { seen.add(it) }
    b.measured(3.0)
    b.add(0.5)
    assertEquals(listOf(7.0), seen)
    b.succeeded()
    assertEquals(listOf(7.0, 3.5), seen)

    val failed = MainCost { seen.add(it) }
    failed.measured(1.0)
    assertEquals(2, seen.size)
  }
}
