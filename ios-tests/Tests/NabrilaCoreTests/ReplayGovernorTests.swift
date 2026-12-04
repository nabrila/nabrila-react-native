import XCTest

@testable import NabrilaCore

final class ReplayGovernorTests: XCTestCase {
  func testAFinePhoneRecordsAtFullSizeEverySecond() {
    XCTAssertEqual(
      ReplayGovernor().mode(Signals()),
      ReplayMode(scale: 1, intervalMs: 1000, paused: false, videoAllowed: true))
  }

  func testSlowCapturesStepDownAndFastOnesStepBackUp() {
    let governor = ReplayGovernor()
    for _ in 0..<3 { governor.captured(80) }
    XCTAssertEqual(governor.mode(Signals()).scale, 0.5)
    XCTAssertEqual(governor.mode(Signals()).intervalMs, 2000)
    for _ in 0..<20 { governor.captured(5) }
    XCTAssertEqual(governor.mode(Signals()).scale, 1)
  }

  func testLowPowerOrAHotPhoneHalvesSizeAndRate() {
    let expected = ReplayMode(scale: 0.5, intervalMs: 2000, paused: false, videoAllowed: true)
    XCTAssertEqual(ReplayGovernor().mode(Signals(powerSave: true)), expected)
    XCTAssertEqual(ReplayGovernor().mode(Signals(thermal: 2)), expected)
  }

  func testLowMemoryOrCriticalHeatPauses() {
    XCTAssertTrue(ReplayGovernor().mode(Signals(lowMemory: true)).paused)
    XCTAssertTrue(ReplayGovernor().mode(Signals(thermal: 3)).paused)
  }

  func testLittleFreeDiskDropsTheVideoOnly() {
    let mode = ReplayGovernor().mode(Signals(freeDiskBytes: 50 * 1024 * 1024))
    XCTAssertFalse(mode.videoAllowed)
    XCTAssertFalse(mode.paused)
    XCTAssertTrue(ReplayGovernor().mode(Signals()).videoAllowed)
  }
}
