package com.nabrila.reactnative

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The same answers as the recorder of the Flutter SDK (`replay_test.dart`, `replay_motion_test.dart`). */
class ReplayPaceTest {
  private val pace = ReplayPace(1000)

  @Test
  fun aTapOrAScreenChangeBringsPicturesCloserForAWhile() {
    pace.asked(0)
    assertEquals(1000L, pace.waitMs(0, 1000, null))
    pace.interaction(0, tap = false)
    assertEquals(400L, pace.waitMs(0, 1000, null))
    assertEquals(400L, pace.waitMs(1999, 1000, null))
    assertEquals(1000L, pace.waitMs(2000, 1000, null))
    // The clock went back an hour: the burst does not last until it catches up.
    assertEquals(1000L, pace.waitMs(-3_600_000, 1000, null))
    // An app that asks for pictures more often keeps its interval in a burst too.
    val quick = ReplayPace(300)
    quick.interaction(0, tap = false)
    assertEquals(300L, quick.waitMs(0, 300, null))
  }

  @Test
  fun aTapTakesOneRightAwayAndOnlyOne() {
    pace.asked(0)
    assertEquals(970L, pace.dueIn(30, 1000, null))
    pace.interaction(30, tap = true)
    assertTrue(pace.anchor)
    assertEquals(70L, pace.dueIn(30, 1000, null))
    assertEquals(0L, pace.dueIn(500, 1000, null))
    pace.asked(500)
    assertFalse(pace.anchor)
    assertEquals(400L, pace.dueIn(500, 1000, null))
  }

  @Test
  fun aTapWhosePictureDidNotComeOutStillWantsIt() {
    pace.interaction(0, tap = true)
    pace.asked(0)
    pace.again()
    assertTrue(pace.anchor)
    assertEquals(50L, pace.dueIn(50, 1000, null))
  }

  @Test
  fun aMovingListIsPicturedByTheDistanceItCovers() {
    pace.asked(0)
    pace.interaction(0, tap = false)
    assertEquals(1000L, pace.waitMs(10, 1000, 0.59))
    assertEquals(250L, pace.waitMs(10, 1000, 0.6))
  }

  @Test
  fun whatStoppedIsPicturedSoon() {
    pace.asked(0)
    pace.settled()
    assertEquals(100L, pace.waitMs(10, 1000, null))
    pace.asked(100)
    assertEquals(1000L, pace.waitMs(110, 1000, null))
  }

  @Test
  fun aPhoneThatStrugglesKeepsTheRateTheGovernorChose() {
    pace.asked(0)
    pace.interaction(0, tap = false)
    assertEquals(2000L, pace.waitMs(10, 2000, null))
    // As few pictures of a list as leave no part of it unseen.
    assertEquals(2000L, pace.waitMs(10, 2000, 0.84))
    assertEquals(300L, pace.waitMs(10, 2000, 0.85))
    pace.settled()
    assertEquals(300L, pace.waitMs(10, 4000, null))
    pace.interaction(20, tap = true)
    assertEquals(100L, pace.waitMs(20, 4000, null))
  }

  /** When a list that goes three times its box in a second is pictured, looking at every frame. */
  private fun ReplayPace.fling(ms: LongRange, modeMs: Long): List<Long> {
    val taken = ArrayList<Long>()
    for (now in ms step 16) {
      val travelled = (now - (taken.lastOrNull() ?: ms.first)) * 0.003
      if (dueIn(now, modeMs, travelled) > 0) continue
      asked(now, modeMs, travelled)
      taken += now
    }
    return taken
  }

  private fun gaps(taken: List<Long>) = taken.zipWithNext { a, b -> b - a }

  @Test
  fun aFlingIsSeenWholeOnAPhoneThatStruggles() {
    for (modeMs in listOf(2000L, 4000L)) {
      val pace = ReplayPace(1000).apply { asked(0) }
      val taken = pace.fling(5000L..6000L, modeMs)
      assertTrue("$taken", taken.size >= 3)
      assertTrue("$taken", gaps(taken).all { it >= 300 })
    }
  }

  @Test
  fun aListThatNeverStopsGoesBackToAPaceThePhoneCanHold() {
    pace.asked(0)
    val taken = pace.fling(5000L..15_000L, 4000)
    // One whose time had come, three in a row, and then one a second and not one every four.
    assertEquals(4, taken.count { it < 6000 })
    val later = taken.filter { it > 7000 }
    assertTrue("$taken", later.size in 8..9 && gaps(later).all { it in 980..1020 })
  }

  @Test
  fun onlyWhatNobodyCouldGuessCountsTowardsThoseInARow() {
    for (at in listOf(0L, 300L, 600L)) {
      pace.interaction(at, tap = true)
      pace.asked(at, 4000)
    }
    // Their time had come, one of them with a list that hardly moved.
    pace.asked(610, 4000)
    pace.asked(620, 4000, 0.5)
    pace.settled()
    assertEquals(300L, pace.waitMs(630, 4000, null))
    for (at in listOf(1000L, 1300L, 1600L)) {
      pace.settled()
      pace.asked(at, 4000)
    }
    pace.settled()
    // They would have ended at 4000 at one a second: with two more seconds to go another one fits.
    assertEquals(400L, pace.waitMs(1610, 4000, null))
    assertEquals(390L, pace.dueIn(1610, 4000, null))
    assertEquals(0L, pace.dueIn(2000, 4000, null))
    // A tap does not wait for that.
    pace.interaction(1610, tap = true)
    assertEquals(90L, pace.dueIn(1610, 4000, null))
  }

  @Test
  fun aClockThatGoesBackOrAnotherPaceDoesNotHoldTheNextOne() {
    pace.asked(0)
    val taken = pace.fling(5_000_000L..5_001_000L, 4000)
    // At twice the rate, the pictures of a slower one are not that far ahead.
    assertEquals(300L, pace.waitMs(taken.last() + 10, 2000, 3.0))
    // An hour back.
    assertEquals(0L, pace.dueIn(1_400_000, 4000, 3.0))
    assertTrue(pace.fling(1_400_000L..1_401_000L, 4000).size >= 3)
  }

  @Test
  fun aPhoneThatDoesNotStruggleCountsNothing() {
    pace.asked(0)
    val taken = pace.fling(5000L..9000L, 1000)
    assertTrue("$taken", taken.size >= 15 && gaps(taken).all { it in 250..272 })
    // Nor does an app that asks for a picture every two seconds make a phone struggle.
    val calm = ReplayPace(2000).apply { asked(0) }
    assertTrue(gaps(calm.fling(5000L..9000L, 2000)).all { it in 250..272 })
  }

  @Test
  fun whatTheNetworkAnsweredIsPicturedAsSoonAsTheAppCanHaveShownIt() {
    pace.asked(0)
    pace.answered(300)
    assertEquals(80L, pace.dueIn(300, 1000, null))
    assertEquals(1L, pace.dueIn(379, 1000, null))
    assertEquals(0L, pace.dueIn(380, 1000, null))
    pace.asked(380)
    assertEquals(1000L, pace.dueIn(380, 1000, null))
  }

  @Test
  fun aPictureTakenTooSoonDoesNotShowTheAnswer() {
    pace.asked(0)
    pace.answered(300)
    // A tap took one in between, 30 ms before the app could show it.
    pace.asked(350)
    assertEquals(100L, pace.dueIn(350, 1000, null))
    pace.asked(450)
    assertEquals(1000L, pace.dueIn(450, 1000, null))
  }

  @Test
  fun anAnswerIsOldNewsAfterASecond() {
    pace.asked(0)
    pace.answered(100)
    // Nothing was drawn until now, so nobody asked.
    assertEquals(0L, pace.dueIn(1100, 2000, null))
    assertEquals(899L, pace.dueIn(1101, 2000, null))
  }

  @Test
  fun answersThatKeepComingDoNotFillTheReplay() {
    pace.asked(0)
    val taken = ArrayList<Long>()
    for (now in 500L until 2500L) {
      if (now % 100 == 0L) pace.answered(now)
      if (pace.dueIn(now, 1000, null) > 0) continue
      pace.asked(now)
      taken += now
    }
    assertEquals(580L, taken.first())
    assertTrue("$taken", taken.size in 2..6 && gaps(taken).all { it >= 400 })
  }

  @Test
  fun aPhoneThatStrugglesTakesTheAnswerAtItsOwnPace() {
    pace.asked(0)
    pace.answered(100)
    assertEquals(200L, pace.dueIn(100, 4000, null))
    // It counts: with two more, the next one waits its turn.
    pace.asked(300, 4000)
    for (at in listOf(600L, 900L)) {
      pace.settled()
      pace.asked(at, 4000)
    }
    pace.settled()
    assertEquals(400L, pace.dueIn(900, 4000, null))
  }

  @Test
  fun theFirstOneIsDueAtOnceAndAClockThatGoesBackDoesNotStopIt() {
    assertEquals(0L, pace.dueIn(5, 1000, null))
    pace.asked(10_000)
    assertEquals(0L, pace.dueIn(2000, 1000, null))
  }

  @Test
  fun aPictureSaysWhenItsContentAppeared() {
    assertNull(pace.changedBy(0, null))
    pace.painted(1000)
    assertEquals(1000L, pace.changedBy(1500, null))
    // Still since the last picture, then a change drawn over three frames.
    for (at in listOf(3000L, 3016L, 3032L)) pace.painted(at)
    assertEquals(3000L, pace.changedBy(3900, 1500))
  }

  @Test
  fun behindASpinnerTheContentAppearedWhenTheDrawingStopped() {
    for (at in 0L..3000L step 16) pace.painted(at)
    assertEquals(2992L, pace.changedBy(3500, 2500))
  }

  @Test
  fun nobodyCanTellWhileTheAppNeverStopsDrawing() {
    for (at in 0L..3000L step 16) pace.painted(at)
    assertNull(pace.changedBy(2995, 2500))
    // Nor for a picture of a frame that is not the last one.
    assertNull(pace.changedBy(2900, 2500))
  }

  @Test
  fun whatCameWithTheLastKeyOfAPinIsNotToldBeforeThatKey() {
    // Four keys in a row, with no picture in between.
    for (atMs in 1000L..3000L step 100) pace.painted(atMs)
    assertEquals(1000L, pace.changedBy(4000, 500))
    assertEquals(2600L, pace.changedBy(4000, 500, typedAtMs = 2600))
    // One before the app began to draw, or after it stopped, says nothing of it.
    assertEquals(1000L, pace.changedBy(4000, 500, typedAtMs = 900))
    assertEquals(1000L, pace.changedBy(4000, 500, typedAtMs = 3100))
  }

  @Test
  fun framesAndPicturesShareOneClock() {
    var wall = 1_790_000_000_000L
    var uptime = 5000L
    val clock = FrameClock({ wall }, { uptime })
    assertEquals(1_789_999_999_990L, clock.wallOf(4990))
    wall += 1007
    uptime += 1000
    // Read a little late: the distance is the one already known.
    assertEquals(1_790_000_000_990L, clock.wallOf(5990))
    // The clock of the phone was set an hour ahead.
    wall += 3_600_000
    assertEquals(1_790_003_601_007L - 10, clock.wallOf(5990))
  }

  @Test
  fun anInterruptedReadingDoesNotMoveTheClock() {
    val uptimes = ArrayDeque(listOf(100L, 100L, 200L, 260L))
    val clock = FrameClock({ 1000L }, { uptimes.removeFirst() })
    assertEquals(1000L, clock.wallOf(100))
    assertEquals(1100L, clock.wallOf(200))
  }
}
