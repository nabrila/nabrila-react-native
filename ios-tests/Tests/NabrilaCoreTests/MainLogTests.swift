import XCTest

@testable import NabrilaCore

final class MainLogTests: XCTestCase {
  func testAFreezeIsATurnThatDoesNotLetGo() {
    var log = MainLog()
    log.turn(from: 1000, to: 1090, scrolling: false)
    log.turn(from: 2000, to: 2300, scrolling: true)
    XCTAssertEqual(log.blocks, [MainLog.Block(from: 2000, to: 2300, scrolling: true)])
    XCTAssertEqual((log.json["stalls"] as? [[Int]])?.first, [2000, 2300, 300, 1, 2, 0, 0, 300])
  }

  func testAListOnTheMoveLosesWhatItsFramesWaited() {
    var log = MainLog()
    log.scrolled(before: 1000, due: 1016, at: 1016)
    log.scrolled(before: 1016, due: 1032, at: 1082)
    log.scrolled(before: 1082, due: 1098, at: 1099)
    XCTAssertEqual(log.runs, [MainLog.Run(from: 1000, to: 1099, frames: 3, late: 1, lost: 50, worst: 50)])
    XCTAssertEqual(log.late.map { [$0.at, $0.lost] }, [[1016, 50]])
    // Another one, later on.
    log.scrolled(before: 5000, due: 5016, at: 5016)
    XCTAssertEqual(log.runs.count, 2)
  }

  func testWhatTheReplayTookIsNotTheApps() {
    var log = MainLog()
    log.ownWork(from: 1010, to: 1130)
    log.turn(from: 1000, to: 1140, scrolling: false)
    log.scrolled(before: 1000, due: 1016, at: 1130)
    XCTAssertEqual(log.blocks, [])
    XCTAssertEqual(log.runs.first?.lost, 0)
    XCTAssertEqual(log.ownMs, 120)
    XCTAssertEqual(log.ownLostMs, 114)
  }

  func testItKeepsOnlyTheNewest() {
    var log = MainLog()
    for i in 0..<100 { log.turn(from: Double(i * 1000), to: Double(i * 1000 + 200), scrolling: false) }
    XCTAssertEqual(log.blocks.count, 40)
    XCTAssertEqual(log.blocks.last?.from, 99000)
  }
}
