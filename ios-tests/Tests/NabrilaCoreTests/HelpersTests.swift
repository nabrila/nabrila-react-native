import CoreGraphics
import Foundation
import XCTest

@testable import NabrilaCore

final class HelpersTests: XCTestCase {
  private var root: URL!

  override func setUpWithError() throws {
    root = FileManager.default.temporaryDirectory.appendingPathComponent("nabrila-rn-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
  }

  override func tearDownWithError() throws {
    try? FileManager.default.removeItem(at: root)
  }

  func testBase64UrlHasNoPaddingAndTheUrlAlphabet() {
    XCTAssertEqual(Base64Url.encode(Data()), "")
    XCTAssertEqual(Base64Url.encode(Data([0xfb, 0xff])), "-_8")
    XCTAssertEqual(Base64Url.encode(Data([1, 2, 3])), "AQID")
    XCTAssertEqual(Base64Url.encode(Data([1])), "AQ")
  }

  func testBase64DecodesStandardAndUrlSafeWithOrWithoutPadding() {
    let bytes = Data((0..<77).map { UInt8(truncatingIfNeeded: $0 * 7) })
    let standard = bytes.base64EncodedString()
    let urlSafe = standard.replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
    for text in [standard, urlSafe, urlSafe.replacingOccurrences(of: "=", with: ""), " \(standard)\n"] {
      XCTAssertEqual(Base64Url.decode(text), bytes, text)
    }
    XCTAssertEqual(Base64Url.decode(Base64Url.encode(bytes)), bytes)
    XCTAssertNil(Base64Url.decode("a$%"))
    XCTAssertNil(Base64Url.decode("abcde"))
  }

  func testAViewAtRestKeepsItsModelBox() {
    let box = CGRect(x: 10, y: 20, width: 100, height: 40)
    XCTAssertEqual(coveringBox(model: box, presentation: box.offsetBy(dx: 0.001, dy: 0)), box)
  }

  func testAViewInMotionIsCoveredWhereItIsAndWhereItIsGoing() {
    let box = coveringBox(
      model: CGRect(x: 0, y: 0, width: 100, height: 40), presentation: CGRect(x: 30, y: 10, width: 100, height: 40))
    XCTAssertEqual(box, CGRect(x: 0, y: 0, width: 130, height: 50))
  }

  func testAViewSeenAtOnlyOneOfTheTwoPlacesIsCoveredThere() {
    let box = CGRect(x: 30, y: 10, width: 100, height: 40)
    XCTAssertEqual(coveringBox(model: nil, presentation: box), box)
    XCTAssertEqual(coveringBox(model: box, presentation: nil), box)
    XCTAssertNil(coveringBox(model: nil, presentation: nil))
  }

  func testABoxIsCutToWhatItIsInside() {
    let list = CGRect(x: 0, y: 200, width: 390, height: 400)
    let row = CGRect(x: 20, y: 150, width: 350, height: 120)
    XCTAssertEqual(shownPart(of: row, in: list), CGRect(x: 20, y: 200, width: 350, height: 70), "half gone under a bar")
    XCTAssertNil(shownPart(of: row.offsetBy(dx: 0, dy: -100), in: list), "scrolled away")
    XCTAssertNil(shownPart(of: .zero, in: list), "without any size")
    XCTAssertEqual(shownPart(of: row, in: .infinite), row, "nothing cuts it")
    let odd = CGRect(x: 0, y: CGFloat.nan, width: 10, height: 10)
    XCTAssertEqual(shownPart(of: odd, in: list).map { wentOver($0, from: .zero, to: .zero) }, true, "nobody knows where it is")
    XCTAssertEqual(shownPart(of: row, in: odd), row, "nor what cuts it")
  }

  func testWhatHangsOutOfABoxIsNotInIt() {
    let box = CGRect(x: 10, y: 10, width: 100, height: 50)
    XCTAssertTrue(holds(box, CGRect(x: 10, y: 10, width: 100.001, height: 50)), "but for the rounding")
    XCTAssertFalse(holds(box, CGRect(x: 90, y: 0, width: 30, height: 30)), "a badge on its corner")
    XCTAssertFalse(holds(CGRect(x: 10, y: 10, width: 0, height: 0), box), "what a view without size holds")
  }

  func testAHeldCaptureTriesAgainUntilTheLimit() {
    var hold = TransitionHold(stepMs: 100, limitMs: 250)
    XCTAssertEqual(hold.retry(nowMs: 1000), 100)
    XCTAssertEqual(hold.retry(nowMs: 1249), 100)
    XCTAssertFalse(hold.isOver(nowMs: 1249))
    XCTAssertTrue(hold.isOver(nowMs: 1250), "asking changes nothing")
    XCTAssertNil(hold.retry(nowMs: 1250))
    hold.clear()
    XCTAssertFalse(hold.isOver(nowMs: 5000))
    XCTAssertEqual(hold.retry(nowMs: 5000), 100)
  }

  func testFailuresCarryAStableCode() {
    XCTAssertEqual(NativeFailure.of(EnvelopeTooLarge(bytes: 9), fallback: "io").code, "too_large")
    XCTAssertEqual(NativeFailure.of(URLError(.timedOut), fallback: "network").code, "timeout")
    XCTAssertEqual(NativeFailure.of(URLError(.notConnectedToInternet), fallback: "network").code, "network")
    XCTAssertEqual(NativeFailure.of(URLError(.cannotOpenFile), fallback: "capture_failed").code, "io")
    XCTAssertEqual(NativeFailure.of(NativeError(code: "bad_name"), fallback: "network").code, "io")
    XCTAssertEqual(NativeFailure.of(CocoaError(.fileNoSuchFile), fallback: "network").code, "io")
    struct Odd: Error {}
    XCTAssertEqual(NativeFailure.of(Odd(), fallback: "capture_failed").code, "capture_failed")
    let own = NativeFailure(code: "unsupported", message: "no")
    XCTAssertEqual(NativeFailure.of(own, fallback: "io").code, "unsupported")
    XCTAssertEqual(NativeFailure.of(own, fallback: "io").message, "no")
  }

  func testAttachmentRefsAreOnlyPlainNamesInsideTheirFolder() throws {
    let attachments = Attachments(directory: root.appendingPathComponent("att"))
    let made = try attachments.create(kind: "shot", ext: "png")
    try Data([1, 2, 3]).write(to: made.url)
    XCTAssertTrue(made.ref.hasPrefix("shot-") && made.ref.hasSuffix(".png"))
    XCTAssertEqual(try attachments.read(made.ref), Data([1, 2, 3]))
    try attachments.release(made.ref)
    try attachments.release(made.ref)  // already gone: fine
    XCTAssertThrowsError(try attachments.read(made.ref)) { error in
      XCTAssertEqual((error as? NativeFailure)?.code, "io")
    }
    for bad in ["", "../x", "a/b", "..", ".", "a\\b"] {
      XCTAssertThrowsError(try attachments.file(bad), "'\(bad)'") { error in
        XCTAssertEqual((error as? NativeFailure)?.code, "io")
      }
    }
    let second = try attachments.create(kind: "shot", ext: "png")
    try Data([1]).write(to: second.url)
    attachments.send(Data([2]), insteadOf: second.ref)
    attachments.deleteAll()
    XCTAssertFalse(FileManager.default.fileExists(atPath: second.url.path))
    XCTAssertThrowsError(try attachments.readShot(second.ref))
  }

  func testCaptureScaleKeepsTheScreenScaleAndNeverEnlarges() {
    let phone = CGSize(width: 390, height: 844)
    XCTAssertEqual(captureScale(size: phone, screenScale: 3, maxSide: 4000), 3)
    XCTAssertEqual(captureScale(size: phone, screenScale: 3, maxSide: 1688), 2, accuracy: 0.0001)
    XCTAssertEqual(captureScale(size: CGSize(width: 844, height: 390), screenScale: 3, maxSide: 844), 1)
    XCTAssertEqual(captureScale(size: phone, screenScale: 3, maxSide: 0), 3)
    XCTAssertEqual(captureScale(size: .zero, screenScale: 2, maxSide: 100), 2)
  }

  func testAMaskBoxIsCutToThePicture() {
    let picture = CGRect(x: 0, y: 0, width: 390, height: 844)
    XCTAssertEqual(maskRect(CGRect(x: 10, y: 20, width: 50, height: 50), in: picture), CGRect(x: 10, y: 20, width: 50, height: 50))
    XCTAssertEqual(maskRect(CGRect(x: -100, y: -100, width: 150, height: 150), in: picture), CGRect(x: 0, y: 0, width: 50, height: 50))
    XCTAssertNil(maskRect(CGRect(x: 500, y: 0, width: 50, height: 50), in: picture))
    // Sub-point views still map to visible pixels at Retina scales (e.g. 0.5pt -> 1.5px at 3x).
    XCTAssertEqual(maskRect(CGRect(x: 5, y: 5, width: 0.5, height: 50), in: picture), CGRect(x: 5, y: 5, width: 0.5, height: 50))
    XCTAssertNil(maskRect(CGRect(x: 5, y: 5, width: 0, height: 50), in: picture))
  }

  func testAFingerThatCrossesABoxWasOnIt() {
    let pad = CGRect(x: 100, y: 200, width: 100, height: 100)
    func went(_ x0: CGFloat, _ y0: CGFloat, _ x1: CGFloat, _ y1: CGFloat) -> Bool {
      wentOver(pad, from: CGPoint(x: x0, y: y0), to: CGPoint(x: x1, y: y1))
    }
    XCTAssertTrue(went(150, 250, 150, 250), "still, inside")
    XCTAssertTrue(went(50, 250, 150, 250), "from outside")
    XCTAssertTrue(went(150, 250, 50, 20), "to outside")
    XCTAssertTrue(went(50, 250, 300, 250), "from side to side, with no point inside")
    XCTAssertTrue(went(90, 280, 120, 310), "over a corner")
    XCTAssertTrue(went(100, 200, 100, 200), "on the edge")
    XCTAssertFalse(went(50, 250, 90, 250), "short of it")
    XCTAssertFalse(went(50, 280, 110, 340), "past a corner")
    XCTAssertFalse(went(50, 50, 300, 50), "above")
    XCTAssertFalse(went(250, 100, 250, 400), "beside")
  }

  func testABoxThatCannotBeMeasuredCounts() {
    let far = CGPoint(x: 900, y: 900)
    for odd in [CGRect(x: CGFloat.nan, y: 0, width: 1, height: 1), CGRect(x: 0, y: 0, width: CGFloat.infinity, height: 1), .null] {
      XCTAssertTrue(wentOver(odd, from: far, to: far))
    }
    XCTAssertTrue(wentOver(CGRect(x: 0, y: 0, width: 1, height: 1), from: far, to: CGPoint(x: CGFloat.nan, y: 0)))
    XCTAssertFalse(wentOver(CGRect(x: 900, y: 900, width: 0, height: 10), from: far, to: far), "nothing of it shows")
  }

  func testLightAreasGetTheLightPlaceholder() {
    XCTAssertEqual(placeholderColor(meanLuma: 240), MaskTokens.lightPlaceholder)
    XCTAssertEqual(placeholderColor(meanLuma: 20), MaskTokens.darkPlaceholder)
    XCTAssertEqual(placeholderColor(meanLuma: 128), MaskTokens.lightPlaceholder)
  }
}
