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

  func testWhereTheSizeSavesNothingSlowCapturesSpaceTheFramesAtFullSize() {
    let governor = ReplayGovernor(sizeLowersCost: false)
    XCTAssertEqual(
      governor.mode(Signals()), ReplayMode(scale: 1, intervalMs: 1000, paused: false, videoAllowed: true))
    governor.captured(64)
    XCTAssertEqual(
      governor.mode(Signals()), ReplayMode(scale: 1, intervalMs: 1500, paused: false, videoAllowed: true))
    for _ in 0..<3 { governor.captured(64) }
    XCTAssertEqual(
      governor.mode(Signals()), ReplayMode(scale: 1, intervalMs: 2000, paused: false, videoAllowed: true))
    for _ in 0..<20 { governor.captured(5) }
    XCTAssertEqual(
      governor.mode(Signals()), ReplayMode(scale: 1, intervalMs: 1000, paused: false, videoAllowed: true))
  }

  func testWhereTheSizeSavesNothingTheOtherRulesStayTheSame() {
    let governor = ReplayGovernor(baseIntervalMs: 500, sizeLowersCost: false)
    for _ in 0..<3 { governor.captured(80) }
    XCTAssertEqual(governor.mode(Signals()).intervalMs, 1000)
    XCTAssertEqual(
      governor.mode(Signals(powerSave: true)),
      ReplayMode(scale: 0.5, intervalMs: 1000, paused: false, videoAllowed: true))
    XCTAssertTrue(governor.mode(Signals(lowMemory: true)).paused)
    XCTAssertFalse(governor.mode(Signals(freeDiskBytes: 50 * 1024 * 1024)).videoAllowed)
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
