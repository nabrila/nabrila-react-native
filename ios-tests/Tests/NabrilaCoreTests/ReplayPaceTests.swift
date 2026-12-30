import XCTest

@testable import NabrilaCore

final class ReplayPaceTests: XCTestCase {
  private func pace(cost: Double) -> ReplayPace {
    var pace = ReplayPace()
    pace.began(nowMs: 10_000)
    pace.cost(cost)
    return pace
  }

  private func mode(_ intervalMs: Int, scale: Double = 1) -> ReplayMode {
    ReplayMode(scale: scale, intervalMs: intervalMs, paused: false, videoAllowed: true)
  }

  func testTheFirstPictureDoesNotWait() {
    XCTAssertEqual(ReplayPace().waitMs(nowMs: 0, mode: mode(1000)), 0)
  }

  func testAPictureIsFollowedByTwelveTimesWhatItCost() {
    XCTAssertEqual(pace(cost: 26).waitMs(nowMs: 10_000, mode: mode(1000)), 312)
    XCTAssertEqual(pace(cost: 26).waitMs(nowMs: 10_300, mode: mode(1000)), 12)
    XCTAssertEqual(pace(cost: 26).waitMs(nowMs: 10_312, mode: mode(1000)), 0)
  }

  func testTheGapStaysBetweenAFifthOfASecondAndTheInterval() {
    XCTAssertEqual(pace(cost: 3).waitMs(nowMs: 10_000, mode: mode(1000)), 200)
    XCTAssertEqual(pace(cost: 400).waitMs(nowMs: 10_000, mode: mode(1000)), 1000)
  }

  func testWhereCopiesAreSlowTheirCostIsWhatSpacesThem() {
    let governor = ReplayGovernor(sizeLowersCost: false)
    for _ in 0..<10 { governor.captured(65) }
    let slow = governor.mode(Signals())
    XCTAssertEqual(slow.intervalMs, 2000)
    XCTAssertEqual(pace(cost: 65).waitMs(nowMs: 10_000, mode: slow), 780)
  }

  /// A picture that came out, asked for by nothing, a tap (`\.tapped`) or what nobody could guess.
  private func take(_ pace: inout ReplayPace, _ ms: Int, _ intervalMs: Int, for reason: WritableKeyPath<ReplayPace, Bool>? = nil) {
    if let reason { pace[keyPath: reason] = true }
    pace.began(nowMs: ms)
    pace.taken(mode: mode(intervalMs))
  }

  func testAPictureThatCouldNotBeTakenIsStillWantedAndHoldsNothingBack() {
    var pace = pace(cost: 26)
    pace.tapped = true
    pace.answered(nowMs: 10_400)
    pace.began(nowMs: 10_500)
    pace.missed()
    XCTAssertTrue(pace.tapped)
    XCTAssertEqual(pace.waitMs(nowMs: 10_500, mode: mode(1000)), 0, "it counts from the one before")
    XCTAssertEqual(pace.newsInMs(nowMs: 10_500, mode: mode(1000)), 0)
    pace.began(nowMs: 10_750)
    pace.taken(mode: mode(1000))
    XCTAssertFalse(pace.tapped)
    XCTAssertNil(pace.newsInMs(nowMs: 10_750, mode: mode(1000)), "that one shows what the network answered")
    var first = ReplayPace()
    first.began(nowMs: 10_000)
    first.missed()
    XCTAssertEqual(first.waitMs(nowMs: 10_000, mode: mode(1000)), 0, "with none before, there is nothing to wait for")
  }

  /// When a list that goes three times its box in a second is pictured, looking at every frame.
  private func fling(_ pace: inout ReplayPace, _ ms: ClosedRange<Int>, every intervalMs: Int, cost: Double = 3) -> [Int] {
    let mode = mode(intervalMs)
    var taken: [Int] = []
    for now in stride(from: ms.lowerBound, through: ms.upperBound, by: 16) {
      if Double(now - (taken.last ?? ms.lowerBound)) * 0.003 >= pace.listStep(mode) { pace.unseen = true }
      guard pace.unseen, pace.waitMs(nowMs: now, mode: mode) == 0 else { continue }
      pace.began(nowMs: now)
      pace.cost(cost)
      pace.taken(mode: mode)
      taken.append(now)
    }
    return taken
  }

  private func gaps(_ taken: [Int]) -> [Int] { zip(taken, taken.dropFirst()).map { $1 - $0 } }

  func testAPhoneThatStrugglesPicturesAListByWhatWouldBeMissing() {
    let pace = ReplayPace()
    XCTAssertEqual(pace.listStep(mode(1000)), 0.6)
    XCTAssertEqual(pace.listStep(mode(2000)), 0.85)
    // An app that asks for a picture every two seconds is not a phone that struggles.
    XCTAssertEqual(ReplayPace(intervalMs: 2000).listStep(mode(2000)), 0.6)
  }

  func testAFlingIsSeenWholeOnAPhoneThatStruggles() {
    for intervalMs in [2000, 4000] {
      var pace = pace(cost: 3)
      let taken = fling(&pace, 20_000...21_000, every: intervalMs)
      XCTAssertGreaterThanOrEqual(taken.count, 3)
      XCTAssertTrue(gaps(taken).allSatisfy { $0 >= 300 }, "\(taken)")
    }
    // Where copies are slow, their cost is still what spaces them.
    var slow = pace(cost: 65)
    XCTAssertTrue(gaps(fling(&slow, 20_000...23_000, every: 4000, cost: 65)).allSatisfy { $0 >= 780 })
  }

  func testAListThatNeverStopsGoesBackToAPaceThePhoneCanHold() {
    var pace = pace(cost: 3)
    let taken = fling(&pace, 20_000...30_000, every: 4000)
    // Three in a row, and then one a second and not one every four.
    XCTAssertEqual(taken.filter { $0 < 21_000 }.count, 3)
    let later = taken.filter { $0 > 22_000 }
    XCTAssertTrue((8...9).contains(later.count) && gaps(later).allSatisfy { (980...1020).contains($0) }, "\(taken)")
  }

  func testOnlyWhatNobodyCouldGuessCountsTowardsThoseInARow() {
    var pace = pace(cost: 3)
    for ms in [10_300, 10_600, 10_900] { take(&pace, ms, 4000, for: \.tapped) }
    // Their time had come.
    for ms in [11_200, 11_500] { take(&pace, ms, 4000) }
    XCTAssertEqual(pace.waitMs(nowMs: 11_500, mode: mode(4000)), 300)
    for ms in [12_000, 12_300, 12_600] { take(&pace, ms, 4000, for: \.unseen) }
    pace.unseen = true
    // They would have ended at 15000 at one a second: with two more seconds to go another one fits.
    XCTAssertEqual(pace.waitMs(nowMs: 12_600, mode: mode(4000)), 400)
    XCTAssertEqual(pace.waitMs(nowMs: 13_000, mode: mode(4000)), 0)
    // A tap does not wait for that.
    pace.tapped = true
    XCTAssertEqual(pace.waitMs(nowMs: 12_600, mode: mode(4000)), 200)
  }

  func testAPictureThatDidNotComeOutCountsOnceAndKeepsWhatItWasFor() {
    var pace = pace(cost: 3)
    pace.unseen = true
    // A screen was moving: it began three times until it was still.
    for ms in [12_000, 12_100, 12_200] { pace.began(nowMs: ms) }
    XCTAssertTrue(pace.unseen)
    pace.taken(mode: mode(4000))
    XCTAssertFalse(pace.unseen)
    for ms in [12_500, 12_800] {
      XCTAssertEqual(pace.waitMs(nowMs: ms, mode: mode(4000)), 0)
      take(&pace, ms, 4000, for: \.unseen)
    }
    XCTAssertEqual(pace.waitMs(nowMs: 12_800, mode: mode(4000)), 400)
  }

  func testAnotherPaceDoesNotHoldTheNextOne() {
    var pace = pace(cost: 3)
    let last = fling(&pace, 20_000...21_000, every: 4000).last!
    // At twice the rate, the pictures of a slower one are not that far ahead. Nor if the clock went back.
    XCTAssertEqual(pace.waitMs(nowMs: last, mode: mode(2000)), 300)
    pace.began(nowMs: 9000)
    XCTAssertEqual(pace.waitMs(nowMs: 9000, mode: mode(4000)), 300)
  }

  func testAPhoneThatDoesNotStruggleCountsNothing() {
    var pace = pace(cost: 3)
    let taken = fling(&pace, 20_000...24_000, every: 1000)
    XCTAssertGreaterThanOrEqual(taken.count, 18)
    XCTAssertTrue(gaps(taken).allSatisfy { (200...216).contains($0) }, "\(taken)")
  }

  func testWhatTheNetworkAnsweredIsPicturedAsSoonAsTheAppCanHaveShownIt() {
    var pace = pace(cost: 3)
    XCTAssertNil(pace.newsInMs(nowMs: 10_300, mode: mode(1000)))
    pace.answered(nowMs: 10_300)
    XCTAssertEqual(pace.newsInMs(nowMs: 10_300, mode: mode(1000)), 80)
    XCTAssertEqual(pace.newsInMs(nowMs: 10_400, mode: mode(1000)), 0)
    take(&pace, 10_380, 1000)
    XCTAssertNil(pace.newsInMs(nowMs: 10_381, mode: mode(1000)))
  }

  func testAPictureTakenTooSoonDoesNotShowTheAnswer() {
    var pace = pace(cost: 3)
    pace.answered(nowMs: 10_300)
    // A tap took one 30 ms before the app could show it.
    take(&pace, 10_350, 1000, for: \.tapped)
    XCTAssertEqual(pace.newsInMs(nowMs: 10_350, mode: mode(1000)), 200)
    take(&pace, 10_550, 1000)
    XCTAssertNil(pace.newsInMs(nowMs: 10_550, mode: mode(1000)))
  }

  func testAnAnswerIsOldNewsAfterASecond() {
    var pace = pace(cost: 3)
    pace.answered(nowMs: 10_300)
    XCTAssertEqual(pace.newsInMs(nowMs: 11_300, mode: mode(1000)), 0)
    XCTAssertNil(pace.newsInMs(nowMs: 11_301, mode: mode(1000)))
    // Copies that cost so much that its turn comes later than that.
    var slow = self.pace(cost: 100)
    slow.answered(nowMs: 10_050)
    XCTAssertNil(slow.newsInMs(nowMs: 10_050, mode: mode(4000)))
  }

  func testAnswersThatKeepComingDoNotFillTheReplay() {
    var pace = pace(cost: 3)
    var taken: [Int] = []
    for now in 10_500..<12_500 {
      if now % 100 == 0 { pace.answered(nowMs: now) }
      guard pace.newsInMs(nowMs: now, mode: mode(1000)) == 0 else { continue }
      take(&pace, now, 1000)
      taken.append(now)
    }
    XCTAssertEqual(taken.first, 10_580)
    XCTAssertTrue((2...6).contains(taken.count) && gaps(taken).allSatisfy { $0 >= 400 }, "\(taken)")
  }

  /// The timer was set for the first one, and another came right before the picture.
  func testAPictureIsForTheOldestAnswerItCanShow() {
    var pace = pace(cost: 3)
    pace.answered(nowMs: 10_500)
    pace.answered(nowMs: 10_600)
    take(&pace, 10_620, 1000)
    XCTAssertEqual(pace.newsInMs(nowMs: 10_620, mode: mode(1000)), 400)
    // Again, and none is owed for the first any more.
    pace.answered(nowMs: 11_000)
    take(&pace, 11_020, 1000)
    pace.answered(nowMs: 11_100)
    XCTAssertEqual(pace.newsInMs(nowMs: 11_100, mode: mode(1000)), 320)
    take(&pace, 11_420, 1000)
    XCTAssertNil(pace.newsInMs(nowMs: 11_420, mode: mode(1000)))
  }

  func testAnAppThatShowsNothingOfTheAnswersHasItsWindowCopiedOnce() {
    var pace = pace(cost: 3)
    pace.answered(nowMs: 10_500)
    take(&pace, 10_580, 1000)
    pace.stored(repeated: true)
    pace.answered(nowMs: 11_000)
    XCTAssertNil(pace.newsInMs(nowMs: 11_080, mode: mode(1000)))
    // A tap: something may be about to change.
    var touched = pace
    touched.idle = false
    touched.answered(nowMs: 11_000)
    XCTAssertEqual(touched.newsInMs(nowMs: 11_000, mode: mode(1000)), 80)
    // The one that comes with the interval shows something new: the app is alive again.
    take(&pace, 11_580, 1000)
    pace.stored(repeated: false)
    pace.answered(nowMs: 12_000)
    XCTAssertEqual(pace.newsInMs(nowMs: 12_000, mode: mode(1000)), 80)
    // One that repeats the last says nothing when no answer asked for it.
    take(&pace, 12_040, 1000)
    pace.stored(repeated: true)
    XCTAssertNotNil(pace.newsInMs(nowMs: 12_080, mode: mode(1000)))
  }

  func testAnAnswerThatComesWhileOneIsTakenIsForTheNext() {
    var pace = pace(cost: 3)
    pace.answered(nowMs: 10_500)
    pace.began(nowMs: 10_580)
    pace.answered(nowMs: 10_600)
    pace.taken(mode: mode(1000))
    // Not right behind the one that was taken for the first.
    XCTAssertEqual(pace.newsInMs(nowMs: 10_600, mode: mode(1000)), 380)
    // That one was for nothing, so neither is there one for this.
    pace.stored(repeated: true)
    XCTAssertNil(pace.newsInMs(nowMs: 10_600, mode: mode(1000)))
  }

  func testAPhoneThatStrugglesTakesTheAnswerAtItsOwnPace() {
    var pace = pace(cost: 3)
    pace.answered(nowMs: 10_100)
    XCTAssertEqual(pace.newsInMs(nowMs: 10_100, mode: mode(4000)), 200)
    // It counts: with two more, the next one waits its turn.
    take(&pace, 10_300, 4000)
    for ms in [10_600, 10_900] { take(&pace, ms, 4000, for: \.unseen) }
    XCTAssertEqual(pace.waitMs(nowMs: 10_900, mode: mode(4000)), 400)
  }

  func testOnlyTheLastCostCounts() {
    var pace = pace(cost: 72)
    pace.began(nowMs: 20_000)
    pace.cost(20)
    XCTAssertEqual(pace.waitMs(nowMs: 20_000, mode: mode(1000)), 240)
    pace.cost(.nan)
    XCTAssertEqual(pace.waitMs(nowMs: 20_000, mode: mode(1000)), 240)
  }

  func testAPictureIsOfTheMiddleOfTheTimeThatWhatItShowsWasOnScreen() {
    let time = PictureTime(sinceMs: 1000)
    XCTAssertEqual(time.ms, 1000)
    // The list moved on within the same frame.
    time.shown(until: 983)
    XCTAssertEqual(time.ms, 1000)
    time.shown(until: 1034)
    XCTAssertEqual(time.ms, 1017)
  }
}
