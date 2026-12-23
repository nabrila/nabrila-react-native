import Foundation
import XCTest

@testable import NabrilaCore

final class MotionLogTests: XCTestCase {
  private func series(_ tolerance: [Int], _ points: [[Int]]) -> MotionSeries {
    var out = MotionSeries(tolerance)
    for point in points { out.add(point[0], Array(point.dropFirst())) }
    return out
  }

  /// A path that needs every one of its points.
  private func zigzag(_ count: Int, from start: Int = 0) -> MotionSeries {
    series([15, 8], (0..<count).map { [start + $0 * 10, $0 % 2 * 1000, 0] })
  }

  private func object(_ log: MotionLog, origin: Int = 0, since: Int = 0) throws -> [String: Any] {
    try JSONSerialization.jsonObject(with: Data(XCTUnwrap(log.json(originMs: origin, sinceMs: since)).utf8))
      as! [String: Any]
  }

  func testNothingThatMovedIsNil() {
    var log = MotionLog()
    XCTAssertNil(log.json(originMs: 0, sinceMs: 0))
    log.add(touch: MotionLog.finger())
    log.add(scroll: MotionLog.Scroll(id: 1, vertical: true, box: [0, 0, 10_000, 10_000]))
    log.add(move: MotionLog.Move(entering: true, box: [0, 0, 10_000, 10_000]))
    XCTAssertNil(log.json(originMs: 0, sinceMs: 0))
  }

  func testWritesWhatTheViewerReads() {
    var log = MotionLog()
    log.add(touch: series([15, 8], [[1100, 5000, 7000], [1200, 5000, 3000]]))
    log.add(
      scroll: MotionLog.Scroll(
        id: 3, vertical: true, box: [0, 1000, 10_000, 9000], offset: series([4], [[1150, 0], [1200, 420]])))
    log.add(
      move: MotionLog.Move(
        entering: true, box: [0, 0, 10_000, 10_000],
        top: series([5, 5, 2, 4], [[1500, 10_000, 0, 1000, 1000], [1900, 0, 0, 1000, 1000]]),
        under: series([5, 5, 2, 4], [[1500, 0, 0, 1000, 1000], [1900, -3000, 0, 1000, 1000]]),
        dim: series([4], [[1500, 0], [1900, 100]])))
    log.add(
      move: MotionLog.Move(
        entering: false, box: [0, 5000, 10_000, 5000],
        top: series([5, 5, 2, 4], [[2500, 0, 5000, 1000, 1000], [2900, 0, 10_000, 1000, 1000]])))
    XCTAssertEqual(
      log.json(originMs: 1000, sinceMs: 1000),
      #"{"touches":[[100,5000,7000,100,0,-4000]],"#
        + #""scrolls":[{"id":3,"axis":"y","box":[0,1000,10000,9000],"points":[150,0,50,420]}],"#
        + #""moves":[{"way":"in","box":[0,0,10000,10000],"top":[500,10000,0,1000,1000,400,-10000,0,0,0],"#
        + #""under":[500,0,0,1000,1000,400,-3000,0,0,0],"dim":[500,0,400,100]},"#
        + #"{"way":"out","box":[0,5000,10000,5000],"top":[1500,0,5000,1000,1000,400,0,5000,0,0]}]}"#)
  }

  func testNothingIsSaidOfWhatWasNeverSeenToMove() throws {
    var log = MotionLog()
    log.add(scroll: MotionLog.Scroll(id: 1, vertical: false, box: [0, 0, 1, 1], offset: series([4], [[10, 5]])))
    log.add(scroll: MotionLog.Scroll(id: 1, vertical: false, box: [0, 0, 1, 1], offset: series([4], [[20, 5], [90, 5]])))
    let place = series([5, 5, 2, 4], [[100, 0, 0, 1000, 1000], [400, 0, 0, 1000, 1000]])
    log.add(move: MotionLog.Move(entering: true, box: [0, 0, 10_000, 10_000], top: place, under: place))
    log.add(touch: series([15, 8], [[10, 1, 1]]))
    XCTAssertEqual(Array(try object(log).keys), ["touches"])
  }

  func testANumberThatIsNotFiniteIsNotOne() {
    XCTAssertEqual(MotionLog.units(195, of: 390), 5000)
    XCTAssertEqual(MotionLog.parts(0.5), 500)
    for odd in [Double.nan, .infinity, -.infinity] {
      XCTAssertNil(MotionLog.units(odd, of: 390))
      XCTAssertNil(MotionLog.parts(odd))
    }
    XCTAssertNil(MotionLog.units(195, of: 0))
    XCTAssertNil(MotionLog.units(195, of: .nan))
    XCTAssertEqual(MotionLog.whole([1, 2]), [1, 2])
    XCTAssertNil(MotionLog.whole([1, nil]))
  }

  private func path(
    _ id: Int, _ points: [[Int]], box: [Int] = [0, 0, 10_000, 9000], around: [Int] = []
  ) -> MotionLog.Scroll {
    MotionLog.Scroll(id: id, around: around, vertical: true, box: box, offset: series([4], points))
  }

  private func carriers(_ log: MotionLog, since: Int = 0) throws -> [Int: Int?] {
    let scrolls = try object(log, since: since)["scrolls"] as! [[String: Any]]
    return Dictionary(uniqueKeysWithValues: scrolls.map { ($0["id"] as! Int, $0["in"] as? Int) })
  }

  /// The same movements and the same text as in `MotionLogTest.kt`.
  func testAListSaysWhichOneTakesItAlong() {
    var log = MotionLog()
    log.add(scroll: path(2, [[100, 0], [200, 900]], box: [0, 0, 1, 1]))
    log.add(
      scroll: MotionLog.Scroll(
        id: 1, around: [2], vertical: false, box: [0, 1000, 10_000, 700], offset: series([4], [[300, 0], [400, 500]])))
    XCTAssertEqual(
      log.json(originMs: 0, sinceMs: 0),
      #"{"scrolls":[{"id":2,"axis":"y","box":[0,0,1,1],"points":[100,0,100,900]},"#
        + #"{"id":1,"in":2,"axis":"x","box":[0,1000,10000,700],"points":[300,0,100,500]}]}"#)
  }

  /// The closest of the ones the report tells about: one that never moved takes nothing along.
  func testAListThatNeverMovedTakesNothingAlong() throws {
    var log = MotionLog()
    log.add(scroll: path(1, [[300, 0], [400, 500]], around: [5, 2, 9]))
    XCTAssertEqual(try carriers(log), [1: nil])
    log.add(scroll: path(5, [[500, 7], [600, 7]]))
    log.add(scroll: path(9, [[100, 0], [200, 900]]))
    XCTAssertEqual(try carriers(log), [9: nil, 1: 9])
    log.add(scroll: path(2, [[700, 0], [800, 900]]))
    XCTAssertEqual(try carriers(log), [9: nil, 1: 2, 2: nil])
    // It moved long before what this report tells.
    XCTAssertEqual(try carriers(log, since: 300), [1: 2, 2: nil])
  }

  func testAJumpGoesOnInTheLastPathOfItsList() throws {
    var log = MotionLog()
    log.add(scroll: path(1, [[1000, 0], [1200, 900]]))
    log.add(scroll: path(2, [[1300, 0], [1500, 700]]))
    // One frame, far away, and then a picture that found it there.
    log.add(scroll: path(1, [[5000, 900], [5017, 30_000], [5067, 30_000]]))
    // The same list in another place of the screen, and one that nobody saw before.
    log.add(scroll: path(1, [[6000, 30_000], [6017, 0]], box: [0, 0, 10_000, 5000]))
    log.add(scroll: path(3, [[7000, 0], [7017, 800]]))
    log.add(scroll: path(3, [[8000, 800], [8017, 0]], around: [1]))
    let scrolls = try object(log)["scrolls"] as! [[String: Any]]
    XCTAssertEqual(scrolls.map { $0["id"] as! Int }, [1, 2, 1, 3, 3])
    XCTAssertEqual(scrolls[0]["points"] as! [Int], [1000, 0, 200, 900, 3800, 0, 17, 29_100, 50, 0])
    // The first path began long before, but its jump is recent.
    let recent = try object(log, since: 4000)["scrolls"] as! [[String: Any]]
    XCTAssertEqual(recent.map { $0["id"] as! Int }, [1, 1, 3, 3])
  }

  func testAJumpInAnotherVisitToTheScreenIsAPathOfItsOwn() throws {
    var log = MotionLog()
    log.add(scroll: path(1, [[1000, 0], [1200, 900]]))
    var back = path(1, [[2000, 900], [2017, 0]])
    back.visit = 1
    log.add(scroll: back)
    log.add(
      move: MotionLog.Move(
        entering: true, box: [0, 0, 10_000, 10_000],
        top: series([5, 5, 2, 4], [[3000, 10_000, 0, 1000, 1000], [3400, 0, 0, 1000, 1000]])))
    var later = path(1, [[4000, 0], [4017, 900]])
    later.visit = 1
    log.add(scroll: later)
    let scrolls = try object(log)["scrolls"] as! [[String: Any]]
    XCTAssertEqual(scrolls.map { ($0["points"] as! [Int])[0] }, [1000, 2000, 4000])
  }

  func testAThousandJumpsLeaveRoomForTheRest() throws {
    var log = MotionLog()
    log.add(scroll: path(1, [[0, 0], [200, 900]]))
    for i in 1...1000 { log.add(scroll: path(2, [[i * 1000, i % 2 * 5000], [i * 1000 + 17, (i + 1) % 2 * 5000]])) }
    let scrolls = try object(log)["scrolls"] as! [[String: Any]]
    XCTAssertEqual(scrolls.map { $0["id"] as! Int }, [1, 2, 2, 2, 2])
    let ends = scrolls.dropFirst().map { list -> Int in
      let points = list["points"] as! [Int]
      return stride(from: 0, to: points.count, by: 2).reduce(0) { $0 + points[$1] }
    }
    XCTAssertEqual(ends.last, 1_000_017)
  }

  func testOldMovementsStayOutAndTheRestGoInTheOrderTheyBegan() throws {
    var log = MotionLog()
    log.add(touch: zigzag(3, from: 100))
    // A long one that began before the short one, and ended after it.
    log.add(touch: zigzag(3, from: 1000))
    log.add(touch: zigzag(20, from: 900))
    let starts = (try object(log, since: 500)["touches"] as! [[Int]]).map { $0[0] }
    XCTAssertEqual(starts, [900, 1000])
  }

  func testTheOldestGoFirstWhenThereAreTooMany() throws {
    var log = MotionLog()
    for i in 0..<(MotionLog.maxTouches + 5) { log.add(touch: series([15, 8], [[i, 0, 0]])) }
    for i in 0..<(MotionLog.maxScrolls + 5) {
      log.add(
        scroll: MotionLog.Scroll(id: i, vertical: true, box: [0, 0, 1, 1], offset: series([4], [[i, 0], [i + 1, 9]])))
    }
    for i in 0..<(MotionLog.maxMoves + 5) {
      log.add(
        move: MotionLog.Move(
          entering: true, box: [0, 0, 1, 1], top: series([5, 5, 2, 4], [[i, 0, 0, 0, 0], [i + 1, 900, 0, 0, 0]])))
    }
    let root = try object(log)
    let touches = root["touches"] as! [[Int]]
    XCTAssertEqual(touches.count, MotionLog.maxTouches)
    XCTAssertEqual(touches.first?.first, 5)
    let scrolls = root["scrolls"] as! [[String: Any]]
    XCTAssertEqual(scrolls.count, MotionLog.maxScrolls)
    XCTAssertEqual(scrolls.first?["id"] as? Int, 5)
    XCTAssertEqual((root["moves"] as! [Any]).count, MotionLog.maxMoves)
  }

  func testAReportCarriesNoMoreNumbersThanItsLimit() throws {
    var log = MotionLog()
    // 1800 numbers each, and a screen of 19: six fingers fit, the oldest two do not.
    for i in 0..<8 { log.add(touch: zigzag(600, from: i * 10_000)) }
    log.add(
      move: MotionLog.Move(
        entering: true, box: [0, 0, 1, 1], top: series([5, 5, 2, 4], [[0, 0, 0, 0, 0], [9, 900, 0, 0, 0]]),
        under: series([5, 5, 2, 4], [[0, 0, 0, 0, 0]])))
    let root = try object(log)
    let touches = root["touches"] as! [[Int]]
    XCTAssertEqual(touches.map(\.count), Array(repeating: 1800, count: 6))
    XCTAssertEqual(touches.first?.first, 20_000)
    XCTAssertEqual((root["moves"] as! [Any]).count, 1)
  }
}
