import CoreGraphics
import XCTest

@testable import NabrilaCore

final class ScreenPlaceTests: XCTestCase {
  private let screen = CGSize(width: 400, height: 800)
  private let page = CGRect(x: 0, y: 0, width: 400, height: 800)

  private func json(_ samples: [ScreenSample], _ rest: ScreenRest) -> String? {
    guard let move = MotionLog.Move(samples, rest, in: screen) else { return nil }
    var log = MotionLog()
    log.add(move: move)
    return log.json(originMs: 1000, sinceMs: 1000)
  }

  func testAPageThatSlidesInOverAnotherOne() {
    let rest = ScreenRest(entering: true, overlay: false, top: page, box: page, below: page)
    XCTAssertEqual(
      json(
        [
          // Its first frame shows it already in its place.
          ScreenSample(atMs: 1000, top: page, below: page),
          ScreenSample(atMs: 1016, top: page.offsetBy(dx: 400, dy: 0), below: page),
          ScreenSample(atMs: 1316, top: page, below: page.offsetBy(dx: -120, dy: 0), shade: 0.1),
        ], rest),
      #"{"moves":[{"way":"in","box":[0,0,10000,10000],"top":[16,10000,0,1000,1000,300,-10000,0,0,0],"#
        + #""under":[16,0,0,1000,1000,300,-3000,0,0,0],"dim":[16,0,300,100]}]}"#)
  }

  func testAPageThatLeavesStaysUntilItsLastPlace() {
    let rest = ScreenRest(entering: false, overlay: false, top: page, box: page, below: page)
    XCTAssertEqual(
      json(
        [ScreenSample(atMs: 1000, top: page), ScreenSample(atMs: 1300, top: page.offsetBy(dx: 400, dy: 0))], rest),
      #"{"moves":[{"way":"out","box":[0,0,10000,10000],"top":[0,0,0,1000,1000,300,10000,0,0,0]}]}"#)
  }

  func testOneThatLeavesCanBeSeenAtItsEndBeforeItStarts() {
    let rest = ScreenRest(entering: false, overlay: false, top: page, box: page, below: page)
    let gone = page.offsetBy(dx: 400, dy: 0)
    XCTAssertEqual(
      json(
        [ScreenSample(atMs: 1000, top: gone), ScreenSample(atMs: 1016, top: page), ScreenSample(atMs: 1300, top: gone)],
        rest),
      #"{"moves":[{"way":"out","box":[0,0,10000,10000],"top":[16,0,0,1000,1000,284,10000,0,0,0]}]}"#)
  }

  func testOnlyWhatTheMainThreadMovesStandsStillWhileItIsBusy() {
    let rest = ScreenRest(entering: true, overlay: false, top: page, box: page, below: page)
    func path(stepped: Bool) -> String? {
      json(
        [(1000, 400), (1016, 200), (1216, 0)].map { atMs, x in
          ScreenSample(atMs: atMs, top: page.offsetBy(dx: CGFloat(x), dy: 0), stepped: stepped)
        }, rest)
    }
    XCTAssertEqual(
      path(stepped: true),
      #"{"moves":[{"way":"in","box":[0,0,10000,10000],"top":[0,10000,0,1000,1000,16,-5000,0,0,0,"#
        + #"199,0,0,0,0,1,-5000,0,0,0]}]}"#)
    XCTAssertEqual(
      path(stepped: false),
      #"{"moves":[{"way":"in","box":[0,0,10000,10000],"top":[0,10000,0,1000,1000,16,-5000,0,0,0,"#
        + #"200,-5000,0,0,0]}]}"#)
  }

  func testAPageInsideAPageSaysNoShade() {
    // The viewer tells it from a dialog by that, and leaves alone what is around it.
    let inner = CGRect(x: 0, y: 80, width: 400, height: 640)
    let rest = ScreenRest(entering: true, overlay: false, top: inner, box: inner, below: inner)
    XCTAssertEqual(
      json(
        [
          ScreenSample(atMs: 1000, top: inner.offsetBy(dx: 400, dy: 0), below: inner, shade: 0.1),
          ScreenSample(atMs: 1300, top: inner, below: inner.offsetBy(dx: -100, dy: 0), shade: 0.1),
        ], rest),
      #"{"moves":[{"way":"in","box":[0,1000,10000,8000],"top":[0,10000,1000,1000,1000,300,-10000,0,0,0],"#
        + #""under":[0,0,0,1000,1000,300,-2500,0,0,0]}]}"#)
  }

  func testADialogOfAClearPageMovesAloneAndDarkensTheRest() {
    let box = CGRect(x: 100, y: 200, width: 200, height: 100)
    let rest = ScreenRest(entering: true, overlay: true, top: page, box: box, below: page)
    // The whole page comes in at 1.1 its size, half seen.
    let grown = CGRect(x: -20, y: -40, width: 440, height: 880)
    XCTAssertEqual(
      json(
        [ScreenSample(atMs: 1000, top: grown, opacity: 0.5, shade: 0), ScreenSample(atMs: 1200, top: page, shade: 0.4)],
        rest),
      #"{"moves":[{"way":"in","box":[2500,2500,5000,1250],"top":[0,2250,2250,1100,500,200,250,250,-100,500],"dim":[0,0,200,400]}]}"#)
  }

  func testAPageBelowThatShrinksTakesItsPictureWithIt() {
    // A page away from the corner, half its size from its own corner: the picture's corner goes half
    // way there too.
    let rest = ScreenRest(
      entering: true, overlay: true, top: page, box: page, below: CGRect(x: 40, y: 80, width: 200, height: 400))
    let move = MotionLog.Move(
      [
        ScreenSample(
          atMs: 0, top: page.offsetBy(dx: 0, dy: 100), below: CGRect(x: 40, y: 80, width: 100, height: 200))
      ], rest, in: screen)
    XCTAssertEqual(move.map { [$0.under.last(0), $0.under.last(1), $0.under.last(2)] }, [500, 500, 500])
  }

  func testNothingThatMovedIsNothing() {
    let rest = ScreenRest(entering: true, overlay: false, top: page, box: page, below: page)
    XCTAssertNil(json([ScreenSample(atMs: 1000, top: page), ScreenSample(atMs: 1016, top: page)], rest))
    XCTAssertNil(json([], rest))
  }

  func testWhatCannotBeMeasuredIsLeftOut() {
    let odd = CGRect(x: CGFloat.nan, y: CGFloat.infinity, width: 0, height: 0)
    let nowhere = ScreenRest(entering: false, overlay: true, top: .zero, box: odd, below: .null)
    XCTAssertNil(json([ScreenSample(atMs: 1000, top: page)], nowhere))
    let rest = ScreenRest(entering: false, overlay: false, top: page, box: page, below: page)
    XCTAssertEqual(
      json(
        [
          ScreenSample(atMs: 1000, top: page),
          ScreenSample(atMs: 1100, top: odd, opacity: .nan, below: odd, shade: .nan),
          ScreenSample(atMs: 1150, top: page.offsetBy(dx: 200, dy: 0), below: odd),
          ScreenSample(atMs: 1300, top: page.offsetBy(dx: 400, dy: 0)),
        ], rest),
      #"{"moves":[{"way":"out","box":[0,0,10000,10000],"top":[0,0,0,1000,1000,300,10000,0,0,0]}]}"#)
  }

  func testAScreenThatWasNeverSeenToMoveIsNothing() {
    let rest = ScreenRest(entering: false, overlay: false, top: page, box: page, below: page)
    XCTAssertNil(json([ScreenSample(atMs: 1000, top: page), ScreenSample(atMs: 1300, top: page)], rest))
  }
}
