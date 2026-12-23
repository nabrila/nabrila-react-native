import CoreGraphics
import XCTest

@testable import NabrilaCore

final class ListTrackTests: XCTestCase {
  private let screen = CGSize(width: 400, height: 800)
  private let box = CGRect(x: 0, y: 80, width: 400, height: 720)
  /// A list as it is: a point of the offset is a point on screen.
  private let across = CGVector(dx: 1, dy: 0)
  private let down = CGVector(dx: 0, dy: 1)

  private func down(_ y: CGFloat) -> CGPoint { CGPoint(x: 0, y: y) }

  private func track(
    _ across: CGVector? = nil, _ down: CGVector? = nil, from: CGPoint = .zero, to: CGPoint
  ) -> ListTrack? {
    ListTrack(
      id: 7, box: box, in: screen, across: across ?? self.across, down: down ?? self.down,
      from: (1000, from), to: to)
  }

  private func json(_ scrolls: MotionLog.Scroll?...) -> String? {
    var log = MotionLog()
    for case let scroll? in scrolls { log.add(scroll: scroll) }
    return log.json(originMs: 1000, sinceMs: 1000)
  }

  func testAListThatGoesDown() {
    var list = track(to: down(40))
    list?.step(to: down(40), atMs: 1017)
    // Two offsets in the same frame, even if its time is not told twice alike: only the last one was seen.
    list?.step(to: down(50), atMs: 1033)
    list?.step(to: down(60), atMs: 1034)
    list?.step(to: down(90), atMs: 1033)
    XCTAssertEqual(
      json(list?.ended()),
      #"{"scrolls":[{"id":7,"axis":"y","box":[0,1000,10000,9000],"points":[0,0,17,500,17,625]}]}"#)
    XCTAssertEqual(list?.travelled(from: .zero) ?? 0, 90.0 / 720, accuracy: 0.001)
  }

  func testTheAxisAndTheDistanceAreTheOnesOfTheScreen() {
    func moved(_ across: CGVector, _ down: CGVector, by: CGPoint) -> String? {
      var list = track(across, down, to: by)
      list?.step(to: by, atMs: 1017)
      return json(list?.ended())
    }
    func said(_ axis: String, _ by: Int) -> String {
      #"{"scrolls":[{"id":7,"axis":"\#(axis)","box":[0,1000,10000,9000],"points":[0,0,17,\#(by)]}]}"#
    }
    XCTAssertEqual(moved(across, CGVector(dx: 0, dy: -1), by: down(80)), said("y", -1000), "inverted")
    XCTAssertEqual(moved(CGVector(dx: 0.5, dy: 0), CGVector(dx: 0, dy: 0.5), by: down(80)), said("y", 500), "half its size")
    // A quarter turn: what the list calls down goes across the screen.
    XCTAssertEqual(moved(CGVector(dx: 0, dy: 1), CGVector(dx: -1, dy: 0), by: down(80)), said("x", -2000), "turned")
  }

  func testAListThatGoesAtASlantIsNotToldWithOneDistance() {
    // One turned a little, and a picture made larger that a finger drags any way.
    let tilt = CGFloat.pi / 18
    XCTAssertNil(
      track(CGVector(dx: cos(tilt), dy: sin(tilt)), CGVector(dx: -sin(tilt), dy: cos(tilt)), to: down(80)))
    XCTAssertNil(track(to: CGPoint(x: 30, y: 40)))
    let list = track(to: CGPoint(x: 0.5, y: 40))
    XCTAssertEqual(list?.strays(at: CGPoint(x: 3, y: 60)), false)
    XCTAssertEqual(list?.strays(at: CGPoint(x: 20, y: 60)), true)
    XCTAssertEqual(list?.strays(at: CGPoint(x: 20, y: 900)), false)
  }

  func testAnAppThatFreezesHoldsTheListStill() {
    var list = track(to: down(40))
    list?.step(to: down(40), atMs: 1017)
    list?.step(to: down(120), atMs: 1217)
    XCTAssertEqual(
      json(list?.ended()),
      #"{"scrolls":[{"id":7,"axis":"y","box":[0,1000,10000,9000],"points":[0,0,17,500,199,0,1,1000]}]}"#)
  }

  func testAPictureHoldsTheListStill() {
    var list = track(to: down(40))
    list?.step(to: down(40), atMs: 1017)
    list?.hold(until: 1018)
    list?.hold(until: 1050)
    list?.step(to: down(120), atMs: 1067)
    XCTAssertEqual(
      json(list?.ended()),
      #"{"scrolls":[{"id":7,"axis":"y","box":[0,1000,10000,9000],"points":[0,0,17,500,33,0,17,1000]}]}"#)
  }

  func testNobodySeesHalfOfAJump() {
    var list = track(to: down(400))
    list?.step(to: down(400), atMs: 1001)
    // It rests there, and jumps back.
    list?.hold(until: 1500)
    list?.step(to: .zero, atMs: 1501)
    XCTAssertEqual(
      json(list?.ended()),
      #"{"scrolls":[{"id":7,"axis":"y","box":[0,1000,10000,9000],"points":[0,0,1,5000,499,0,1,-5000]}]}"#)
  }

  func testWhereItWasIsWhatItsPathSays() throws {
    var page = try XCTUnwrap(track(to: down(40)))
    page.step(to: down(40), atMs: 1017)
    page.step(to: down(80), atMs: 1033)
    func went(_ list: ListTrack, since atMs: Int, to offset: CGPoint) -> [CGFloat] {
      let far = list.went(since: atMs, to: offset)
      return [far.dx, far.dy].map { ($0 * 100).rounded() / 100 }
    }
    // Now, one frame ago, half way between two, and before it ever moved.
    XCTAssertEqual([1033, 1017, 1025, 900].map { went(page, since: $0, to: down(80)) }, [[0, 0], [0, 40], [0, 20], [0, 80]])
    // Core Animation takes it there, and the list says that it arrived.
    XCTAssertEqual(went(page, since: 1033, to: down(300)), [0, 220])
    // Upside down, and turned: what counts is how it goes on the screen.
    let inverted = try XCTUnwrap(track(across, CGVector(dx: 0, dy: -1), to: down(40)))
    XCTAssertEqual(went(inverted, since: 1000, to: down(40)), [0, -40])
    let turned = try XCTUnwrap(track(CGVector(dx: 0, dy: 1), CGVector(dx: -1, dy: 0), to: down(40)))
    XCTAssertEqual(went(turned, since: 1000, to: down(40)), [-40, 0])
  }

  func testWhatCannotBeMeasuredIsLeftOut() {
    XCTAssertNil(track(to: down(.nan)))
    XCTAssertNil(track(CGVector(dx: CGFloat.infinity, dy: 0), to: down(40)))
    XCTAssertNil(track(from: down(.infinity), to: down(40)))
    var list = track(to: down(40))
    list?.step(to: down(40), atMs: 1017)
    list?.step(to: down(.nan), atMs: 1033)
    XCTAssertEqual(
      json(list?.ended()),
      #"{"scrolls":[{"id":7,"axis":"y","box":[0,1000,10000,9000],"points":[0,0,17,500]}]}"#)
  }

  func testAPathWithoutEndGoesOnInAnother() throws {
    var list = try XCTUnwrap(track(to: down(1)))
    var done: [MotionLog.Scroll] = []
    for i in 1...1500 {
      list.step(to: down(i % 2 == 0 ? 0 : 200), atMs: 1000 + i * 17)
      if list.isFull {
        done.append(list.ended())
        // Meanwhile a page took it along.
        list = try XCTUnwrap(list.next(showing: CGRect(x: 0, y: 40, width: 390, height: 400), around: [4]))
      }
    }
    done.append(list.ended())
    XCTAssertEqual(done.map(\.offset.count), [600, 600, 300])
    XCTAssertEqual(done.map(\.around), [[], [4], [4]])
    XCTAssertEqual(done.map(\.id), [7, 7, 7])
    XCTAssertNotEqual(done[0].box, done[1].box)
    // Each one begins where and when the one before ended.
    for (part, next) in zip(done, done.dropFirst()) {
      XCTAssertEqual(part.offset.numbers(originMs: 0).count, 1200)
      XCTAssertEqual(part.offset.endMs, next.offset.startMs)
    }
  }
}
