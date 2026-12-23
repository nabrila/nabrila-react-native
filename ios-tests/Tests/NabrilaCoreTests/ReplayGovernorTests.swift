import XCTest

@testable import NabrilaCore

/// What the rule is for. Its numbers are in the shared vectors (`parity.json`), one set for all
/// languages.
final class ReplayGovernorTests: XCTestCase {
  /// Feeds `count` captures that take what `cost` says for the size in use; gives the sizes they were
  /// taken at.
  @discardableResult
  private func run(_ governor: ReplayGovernor, _ count: Int, _ cost: (Double) -> Double) -> [Double] {
    (0..<count).map { _ in
      let scale = governor.mode(Signals()).scale
      governor.captured(cost(scale))
      return scale
    }
  }

  private func high(_ last: Pace? = nil, sizeLowersCost: Bool = true) -> ReplayGovernor {
    let governor = ReplayGovernor(sizeLowersCost: sizeLowersCost)
    governor.begin(.high, last: last)
    return governor
  }

  func testSlowCapturesStepDownAndSaySoAndFastOnesStepBackUp() {
    let governor = high()
    run(governor, 12) { _ in 85 }
    XCTAssertEqual(
      governor.mode(Signals()),
      ReplayMode(
        scale: 2.0 / 3, intervalMs: 4000, paused: false, videoAllowed: true, why: .slow, tookMs: 85))
    run(governor, 20) { _ in 5 }
    XCTAssertEqual(
      governor.mode(Signals()), ReplayMode(scale: 1, intervalMs: 1000, paused: false, videoAllowed: true))
  }

  func testASizeThePhoneCannotHoldIsTriedLessAndLess() {
    // Fast at 1x, slow at 1.5x: going up and down all day would cost it three slow captures in every
    // five.
    let sizes = run(ReplayGovernor(), 600) { $0 == 1 ? 60 : 12 }
    let slow = sizes.filter { $0 == 1 }.count
    XCTAssert((1...60).contains(slow), "\(slow)")
  }

  func testTheNextRunBeginsWhereThisOneWasAndABadDayIsNotForEver() {
    let slow = high()
    XCTAssertNil(slow.pace)
    run(slow, 40) { _ in 60 }
    let next = high(slow.pace)
    XCTAssertEqual(next.mode(Signals()).intervalMs, 2000)
    XCTAssertEqual(next.mode(Signals()).why, .slow)
    run(next, 12) { _ in 9 }
    XCTAssertEqual(next.mode(Signals()).scale, 1)
  }

  func testOnceThereAreCapturesTheyKnowBetterThanTheMemory() {
    let governor = ReplayGovernor()
    run(governor, 6) { _ in 9 }
    governor.begin(.low, last: Pace(step: 3, patience: 4))
    XCTAssertEqual(governor.mode(Signals()).scale, 1)
  }

  func testWhereTheSizeSavesNothingSlowCapturesSpaceTheFramesAtFullSize() {
    let governor = high(sizeLowersCost: false)
    func mode(_ intervalMs: Int, took: Int? = nil) -> ReplayMode {
      ReplayMode(
        scale: 1, intervalMs: intervalMs, paused: false, videoAllowed: true, why: took.map { _ in .slow },
        tookMs: took)
    }
    XCTAssertEqual(governor.mode(Signals()), mode(1000))
    run(governor, 40) { _ in 64 }
    XCTAssertEqual(governor.mode(Signals()), mode(2000, took: 64))
    run(governor, 40) { _ in 90 }
    XCTAssertEqual(governor.mode(Signals()), mode(4000, took: 90))
    XCTAssertEqual(governor.pace?.step, 2)
    run(governor, 20) { _ in 5 }
    XCTAssertEqual(governor.mode(Signals()), mode(1000))
  }

  func testWhereTheSizeSavesNothingTheOtherRulesStayTheSame() {
    let governor = high(Pace(step: 3, patience: 2), sizeLowersCost: false)
    XCTAssertEqual(governor.mode(Signals()).intervalMs, 4000)
    XCTAssertEqual(
      governor.mode(Signals(powerSave: true)),
      ReplayMode(scale: 1, intervalMs: 4000, paused: false, videoAllowed: true, why: .battery))
    XCTAssertTrue(governor.mode(Signals(lowMemory: true)).paused)
    XCTAssertFalse(governor.mode(Signals(freeDiskBytes: 50 * 1024 * 1024)).videoAllowed)
  }
}
