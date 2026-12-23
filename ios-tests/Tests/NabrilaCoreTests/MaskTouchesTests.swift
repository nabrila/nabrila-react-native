import CoreGraphics
import XCTest

@testable import NabrilaCore

/// The same answers as `MaskTouches` in Kotlin and in the Flutter SDK.
final class MaskTouchesTests: XCTestCase {
  private var touches = MaskTouches<Int>()
  private let pad = CGRect(x: 50, y: 150, width: 100, height: 100)

  /// A finger that lands at 1000, out of the pad.
  private func press(_ id: Int = 0, masked: Bool = true, at ms: Int = 1000) {
    touches.began(id, at: CGPoint(x: 100, y: 100), masked: masked, nowMs: ms)
  }

  override func setUp() { touches = MaskTouches() }

  func testAKeyIsLitWhileAFingerIsOnItAndAWhileAfter() {
    XCTAssertFalse(touches.isLit(1000))
    press()
    XCTAssertTrue(touches.presses && touches.isLit(1000))
    XCTAssertEqual(touches.waitMs(1000), 10_000, "nobody knows when it leaves")
    touches.ended(0, nowMs: 1200)
    XCTAssertFalse(touches.presses)
    XCTAssertEqual(touches.waitMs(1200), 900)
    XCTAssertTrue(touches.isLit(2099))
    XCTAssertFalse(touches.isLit(2100))
    XCTAssertEqual(touches.waitMs(2100), 0)
  }

  func testWhatIsOutOfTheMasksLightsNothingInThem() {
    press(masked: false)
    touches.look(at: [pad], nowMs: 1000)
    XCTAssertFalse(touches.isLit(1000))
    touches.ended(0, nowMs: 1200)
    touches.look(at: [pad], nowMs: 1200)
    XCTAssertFalse(touches.isLit(1200))
    XCTAssertEqual(touches.waitMs(1200), 0)
  }

  func testAFingerThatGetsToOneMovingCountsFromThere() {
    press(masked: false)
    touches.moved(0, to: CGPoint(x: 100, y: 200))
    touches.look(at: [pad], nowMs: 1500)
    XCTAssertEqual(touches.waitMs(1500), 10_000)
    touches.moved(0, to: CGPoint(x: 100, y: 300))
    touches.look(at: [pad], nowMs: 1600)
    XCTAssertTrue(touches.presses, "and goes on counting when it leaves it: the key may keep its glow")
  }

  func testAFingerThatWentOverOneAndLeftBetweenTwoLooksCounts() {
    press(masked: false)
    touches.moved(0, to: CGPoint(x: 100, y: 400))
    touches.ended(0, nowMs: 1300)
    XCTAssertFalse(touches.isLit(1300), "nobody looked for the masks yet")
    touches.look(at: [pad], nowMs: 1500)
    XCTAssertEqual(touches.waitMs(1500), 700)
    touches.look(at: [pad], nowMs: 2200)
    XCTAssertFalse(touches.isLit(2200))
  }

  func testAMaskThatShowsUpWhereAFingerWasIsNotUnderIt() {
    press(masked: false)
    touches.moved(0, to: CGPoint(x: 100, y: 200))
    touches.moved(0, to: CGPoint(x: 300, y: 200))
    touches.look(at: [], nowMs: 1100)
    touches.look(at: [pad], nowMs: 1200)
    XCTAssertFalse(touches.isLit(1200), "the finger is somewhere else by now")
    touches.ended(0, nowMs: 1300)
    touches.look(at: [], nowMs: 1310)
    touches.look(at: [CGRect(x: 290, y: 190, width: 20, height: 20)], nowMs: 1320)
    XCTAssertFalse(touches.isLit(1320), "nor when it is gone")
  }

  func testAListThatFollowsTheFingerLetsGoOfTheKey() {
    press()
    touches.scrolled(0)
    XCTAssertTrue(touches.presses, "another finger, or its own speed, moved it")
    touches.moved(0, to: CGPoint(x: 100, y: 150))
    touches.scrolled(0)
    XCTAssertFalse(touches.presses)
    touches.moved(0, to: CGPoint(x: 100, y: 200))
    touches.look(at: [pad], nowMs: 1200)
    touches.ended(0, nowMs: 1300)
    XCTAssertFalse(touches.isLit(1300), "a key let go of types nothing")
  }

  func testAFingerThatRestsOnOneDoesNotStopThePicturesForGood() {
    press()
    XCTAssertEqual(touches.waitMs(10_999), 1)
    XCTAssertEqual(touches.waitMs(11_000), 0)
    XCTAssertTrue(touches.isLit(11_000), "it is still lit, and covered whole")
    touches.ended(0, nowMs: 10_500)
    XCTAssertEqual(touches.waitMs(10_500), 500, "what it leaves lit does not make it longer")
  }

  func testKeyAfterKeyIsOneWaitAndOneThatComesLaterIsAnother() {
    var now = 1000
    // A key every 400 ms: never dark in between.
    while now < 11_000 {
      press(at: now)
      touches.ended(0, nowMs: now + 100)
      now += 400
    }
    XCTAssertEqual(touches.waitMs(now), 0)
    let later = now + 900
    XCTAssertFalse(touches.isLit(later))
    press(at: later)
    XCTAssertEqual(touches.waitMs(later), 10_000)
  }

  func testTwoFingersAreDarkOnlyWhenBothAre() {
    press(0)
    press(1, at: 1100)
    touches.ended(0, nowMs: 1200)
    XCTAssertTrue(touches.presses)
    touches.ended(1, nowMs: 1900)
    XCTAssertEqual(touches.waitMs(2000), 800)
    touches.ended(7, nowMs: 2000)
    XCTAssertEqual(touches.waitMs(2000), 800, "a finger that nobody heard of")
  }
}
