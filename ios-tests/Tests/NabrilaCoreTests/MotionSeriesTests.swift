import Foundation
import XCTest

@testable import NabrilaCore

/// The rule that thins out what the phone measures. `motion.json` was worked out by another
/// implementation, and the Flutter SDK and the Android side answer the same cases.
final class MotionSeriesTests: XCTestCase {
  /// `NABRILA_MOTION`, or `test/fixtures/motion.json` of the Flutter package, found from this file up.
  private static func fixture() throws -> URL {
    if let path = ProcessInfo.processInfo.environment["NABRILA_MOTION"] { return URL(fileURLWithPath: path) }
    var dir = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
    for _ in 0..<8 {
      for candidate in ["packages/nabrila/test/fixtures/motion.json", "test/fixtures/motion.json"] {
        let url = dir.appendingPathComponent(candidate)
        if FileManager.default.fileExists(atPath: url.path) { return url }
      }
      dir.deleteLastPathComponent()
    }
    throw NativeError(code: "motion_fixture_not_found")
  }

  func testAnswersEverySharedCaseNumberForNumber() throws {
    let root = try JSONSerialization.jsonObject(with: Data(contentsOf: Self.fixture())) as! [String: Any]
    let cases = root["cases"] as! [[String: Any]]
    XCTAssertGreaterThanOrEqual(cases.count, 12)
    for one in cases {
      var series = MotionSeries(one["tolerance"] as! [Int])
      for point in one["add"] as! [[Int]] { series.add(point[0], Array(point.dropFirst())) }
      series.close()
      XCTAssertEqual(series.numbers(originMs: one["origin"] as! Int), one["json"] as! [Int], one["name"] as! String)
    }
  }

  /// The value at `t` on the straight lines between the points of a series of one value.
  private func value(_ numbers: [Int], at t: Int) -> Double {
    var (time, value) = (numbers[0], numbers[1])
    if t <= time { return Double(value) }
    for i in stride(from: 2, to: numbers.count, by: 2) {
      let (dt, dv) = (numbers[i], numbers[i + 1])
      if t <= time + dt { return Double(value) + Double(dv) * Double(t - time) / Double(dt) }
      time += dt
      value += dv
    }
    return Double(value)
  }

  func testWhateverMovesIsDrawnBackWithinTheTolerance() {
    struct Dice: RandomNumberGenerator {
      var state: UInt64 = 7
      mutating func next() -> UInt64 {
        state = state &* 6_364_136_223_846_793_005 &+ 1_442_695_040_888_963_407
        return state ^ (state >> 29)
      }
    }
    var dice = Dice()
    let tolerance = 6
    for _ in 0..<200 {
      var series = MotionSeries([tolerance])
      var seen: [(t: Int, value: Int)] = []
      var t = Int.random(in: 0..<1000, using: &dice)
      var at = Double.random(in: 0..<10_000, using: &dice)
      var speed = 0.0
      for _ in 0..<120 {
        speed = speed * 0.9 + Double.random(in: -20..<20, using: &dice)
        at += speed
        t += Int.random(in: 1...30, using: &dice)
        seen.append((t, Int(at.rounded())))
        series.add(t, [Int(at.rounded())])
      }
      series.close()
      let numbers = series.numbers(originMs: 0)
      XCTAssertLessThanOrEqual(numbers.count, seen.count * 2)
      for (t, v) in seen { XCTAssertEqual(value(numbers, at: t), Double(v), accuracy: Double(tolerance) + 1e-6) }
    }
  }

  func testTheValueAtAnInstantIsTheOneThatIsDrawn() {
    var series = MotionSeries([4])
    series.add(1000, [50])
    XCTAssertEqual([900, 1000, 2000].map { series.at($0) }, [50, 50, 50])
    // The newest point counts before it is kept, and nothing changes when it is.
    for (t, value) in [(1016, 210), (1032, 90), (1048, 90)] { series.add(t, [value]) }
    XCTAssertEqual(series.at(1040), 90)
    series.close()
    let asked = [990, 1000, 1004, 1016, 1024, 1040, 1048, 5000]
    XCTAssertEqual(asked.map { series.at($0) }, [50, 50, 90, 210, 150, 90, 90, 90])
    for t in 990...1060 { XCTAssertEqual(series.at(t), value(series.numbers(originMs: 0), at: t), accuracy: 1e-9) }
    var both = MotionSeries([4, 4])
    both.add(0, [0, 100])
    both.add(10, [100, 0])
    XCTAssertEqual([both.at(5, 0), both.at(2, 1)], [50, 80])
  }

  func testWhatWaitsHalfWayIsSeenToWait() {
    var series = MotionSeries([4])
    for (t, value) in [(1000, 0), (1016, 100), (1032, 200), (1500, 260), (1516, 360)] { series.look(t, [value]) }
    series.close()
    XCTAssertEqual(series.numbers(originMs: 1000), [0, 0, 32, 200, 467, 0, 1, 60, 16, 100])
    XCTAssertFalse(series.still)
  }

  func testStillIsWithTheSameValuesAllAlong() {
    var series = MotionSeries([4, 4])
    XCTAssertTrue(series.still)
    series.add(10, [5, 7])
    XCTAssertTrue(series.still)
    series.add(20, [5, 7])
    series.close()
    XCTAssertTrue(series.still)
    series.add(30, [5, 8])
    series.close()
    XCTAssertFalse(series.still)
  }

  func testTheNewestPointCountsBeforeItIsKept() {
    var series = MotionSeries([4])
    XCTAssertTrue(series.isEmpty)
    series.add(10, [100])
    series.add(20, [101])
    series.add(20, [900])
    XCTAssertEqual(series.count, 1)
    XCTAssertEqual(series.startMs, 10)
    XCTAssertEqual(series.endMs, 20)
    XCTAssertEqual(series.last(0), 101)
    series.close()
    XCTAssertEqual(series.count, 2)
    XCTAssertEqual(series.last(0), 101)
  }
}
