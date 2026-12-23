import CoreGraphics
import XCTest

@testable import NabrilaCore

final class MaskCoversTests: XCTestCase {
  private final class View {}
  private let row = CGRect(x: 20, y: 300, width: 350, height: 44)
  private let views = [View(), View()]
  private func id(_ i: Int) -> ObjectIdentifier { ObjectIdentifier(views[i]) }

  func testAViewThatMovedIsCoveredAtBothEndsAndAllTheWayBetween() {
    var covers = MaskCovers()
    covers.add(row, of: id(0))
    covers.add(row.offsetBy(dx: 0, dy: -120), of: id(0))
    XCTAssertEqual(covers.boxes, [CGRect(x: 20, y: 180, width: 350, height: 164)])
  }

  func testEachViewHasItsOwnInTheOrderInWhichItWasFound() {
    var covers = MaskCovers()
    XCTAssertTrue(covers.isEmpty)
    covers.add(row, of: id(1))
    covers.add(row.offsetBy(dx: 0, dy: 100), of: id(0))
    covers.add(row.offsetBy(dx: 0, dy: 10), of: id(1))
    XCTAssertEqual(covers.boxes, [CGRect(x: 20, y: 300, width: 350, height: 54), row.offsetBy(dx: 0, dy: 100)])
  }

  /// A list takes a row that went out at one end and brings it in at the other: in between it was nowhere.
  func testARowUsedAgainAtTheOtherEndDoesNotCoverTheWholeList() {
    var covers = MaskCovers()
    covers.add(row, of: id(0))
    covers.add(row.offsetBy(dx: 0, dy: 500), of: id(0))
    XCTAssertEqual(covers.boxes, [row, row.offsetBy(dx: 0, dy: 500)])
    covers.add(row.offsetBy(dx: 0, dy: 480), of: id(0))
    XCTAssertEqual(covers.boxes, [row, CGRect(x: 20, y: 780, width: 350, height: 64)], "it goes on from where it is")
  }

  func testOneThatGrowsALotIsNotOneThatWentFar() {
    XCTAssertEqual(covering(row, row.insetBy(dx: -300, dy: -600)), row.insetBy(dx: -300, dy: -600))
    XCTAssertEqual(covering(row, .infinite), .infinite)
  }

  func testAnotherLookAddsWhatItFound() {
    var (before, now) = (MaskCovers(), MaskCovers())
    before.add(row, of: id(0))
    before.add(row.offsetBy(dx: 0, dy: 200), of: id(1))
    now.add(row.offsetBy(dx: 0, dy: 20), of: id(0))
    XCTAssertEqual(
      MaskCovers.all([before, now]).boxes, [CGRect(x: 20, y: 300, width: 350, height: 84), row.offsetBy(dx: 0, dy: 200)])
    XCTAssertEqual(MaskCovers.all([]).boxes, [])
  }

  private func look(_ boxes: CGRect...) -> MaskCovers {
    var covers = MaskCovers()
    for (i, box) in boxes.enumerated() { covers.add(box, of: id(i)) }
    return covers
  }

  func testWhatIsStillMovingIsAlsoHiddenFurtherOn() {
    let (before, now) = (look(row), look(row.offsetBy(dx: 0, dy: -20), row))
    XCTAssertEqual(
      MaskCovers.all([before, now]).boxes, [CGRect(x: 20, y: 260, width: 350, height: 84), row],
      "nobody knows where the other comes from")
    XCTAssertEqual(MaskCovers.all([before, before]).boxes, [row], "one that is still needs no more")
  }

  func testOneThatGrowsOrShrinksGoesOnBySideBySide() {
    let (small, big) = (look(row), look(CGRect(x: 20, y: 300, width: 350, height: 54)))
    XCTAssertEqual(MaskCovers.all([small, big]).boxes, [CGRect(x: 20, y: 300, width: 350, height: 64)])
    XCTAssertEqual(MaskCovers.all([big, small]).boxes, big.boxes, "what shrinks is already hidden")
  }

  func testARowUsedAgainElsewhereGoesNowhere() {
    let end = row.offsetBy(dx: 0, dy: 500)
    XCTAssertEqual(MaskCovers.all([look(row), look(end)]).boxes, [end, row])
  }

  // On its own.

  private func went(_ dy: CGFloat, list: CGFloat = 0, grew: CGFloat = 0) -> Bool {
    let now = CGRect(x: row.minX, y: row.minY + dy, width: row.width, height: row.height + grew)
    return wentAlone(
      from: HiddenPlace(box: row, scrolled: CGVector(dx: 0, dy: 700)),
      to: HiddenPlace(box: now, scrolled: CGVector(dx: 0, dy: 700 + list)))
  }

  func testWhatMovesOrGrowsWithNoListMovesOnItsOwn() {
    XCTAssertFalse(went(0))
    XCTAssertFalse(went(0.05), "but for the rounding")
    XCTAssertTrue(went(0.5))
    XCTAssertTrue(went(-30))
    XCTAssertTrue(went(0, grew: 6))
  }

  func testWhatItsListTakesAlongDoesNot() {
    XCTAssertFalse(went(-120, list: 120))
    XCTAssertFalse(went(120, list: -120))
    XCTAssertFalse(went(0, list: 120), "a header that sticks")
    XCTAssertFalse(went(-60, list: 120), "one that goes at another pace")
    XCTAssertTrue(went(-130, list: 120), "a field that shakes in a list that moves")
    XCTAssertTrue(went(10, list: 120))
  }

  func testARowUsedAgainDoesNotMoveOnItsOwn() {
    XCTAssertFalse(went(600, list: 90))
  }

  // Covered whole.

  private let keys = (0..<3).map { CGRect(x: 40 + CGFloat($0) * 100, y: 500, width: 80, height: 60) }

  /// The covers of three keys while one of them grows by `by`.
  private func covers(lit: Int?, by: CGFloat) -> [CGRect?] {
    wholeBoxes(
      keys.enumerated().map { i, key in MaskReach(rest: key, boxes: [i == lit ? key.insetBy(dx: -by, dy: -by) : key]) })
  }

  func testTheCoversOfAPadAreTheSameWhicheverKeyIsLit() {
    for lit in [nil, 0, 1, 2] { XCTAssertEqual(covers(lit: lit, by: 24), keys.map { $0.insetBy(dx: -24, dy: -24) }) }
    for lit in 0..<3 {
      XCTAssertEqual(
        covers(lit: lit, by: 25), keys.map { $0.insetBy(dx: -48, dy: -48) }, "one that grows more takes all of them along")
    }
  }

  func testOneThatShrinksOrMovesALittleTellsNothing() {
    for lit in 0..<3 { XCTAssertEqual(covers(lit: lit, by: -10), keys.map { $0.insetBy(dx: -24, dy: -24) }) }
    let moved = wholeBoxes(keys.map { MaskReach(rest: $0, boxes: [$0, $0.offsetBy(dx: 0, dy: 24.005)]) })
    XCTAssertEqual(moved, keys.map { $0.insetBy(dx: -24, dy: -24) }, "but for the rounding")
  }

  func testAMaskThatShowsNothingAtRestIsCoveredWhereItsContentIs() {
    let loose = [CGRect(x: 10, y: 10, width: 10, height: 10), CGRect(x: 40, y: 0, width: 10, height: 30)]
    XCTAssertEqual(
      wholeBoxes([MaskReach(rest: nil, boxes: loose), MaskReach(rest: nil, boxes: [])]),
      [CGRect(x: 10 - 24, y: 0 - 24, width: 40 + 48, height: 30 + 48), nil])
    XCTAssertEqual(wholeBoxes([]), [])
  }

  func testWhatCannotBeMeasuredCanBeAnywhere() {
    let odd = CGRect(x: 0, y: 0, width: CGFloat.infinity, height: 10)
    XCTAssertEqual(wholeBoxes([MaskReach(rest: keys[0], boxes: [odd]), MaskReach(rest: keys[1], boxes: [])]), [.infinite, .infinite])
  }
}
