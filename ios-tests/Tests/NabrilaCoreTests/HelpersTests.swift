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
    attachments.deleteAll()
    XCTAssertFalse(FileManager.default.fileExists(atPath: second.url.path))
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

  func testLightAreasGetTheLightPlaceholder() {
    XCTAssertEqual(placeholderColor(meanLuma: 240), MaskTokens.lightPlaceholder)
    XCTAssertEqual(placeholderColor(meanLuma: 20), MaskTokens.darkPlaceholder)
    XCTAssertEqual(placeholderColor(meanLuma: 128), MaskTokens.lightPlaceholder)
  }
}
