import CoreGraphics
import Foundation
import ImageIO
import XCTest

@testable import NabrilaCore

final class ReplayTakeTests: XCTestCase {
  private var attachments: Attachments!
  private var taker: ReplayTaker!

  override func setUp() {
    attachments = Attachments(
      directory: FileManager.default.temporaryDirectory.appendingPathComponent("nabrila-take-\(UUID().uuidString)"))
    taker = ReplayTaker(attachments: attachments)
  }

  override func tearDown() { try? FileManager.default.removeItem(at: attachments.directory) }

  private func files() -> [String] {
    (try? FileManager.default.contentsOfDirectory(atPath: attachments.directory.path)) ?? []
  }

  private func frames(_ count: Int) throws -> [ReplayFrame] {
    try (0..<count).map { index in
      let context = try XCTUnwrap(
        CGContext(
          data: nil, width: 200, height: 400, bitsPerComponent: 8, bytesPerRow: 0,
          space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
      for row in 0..<100 {
        context.setFillColor(CGColor(gray: CGFloat((row * 37 + index * 11) % 100) / 100, alpha: 1))
        context.fill(CGRect(x: 0, y: row * 4, width: 200, height: 4))
      }
      let out = NSMutableData()
      let file = try XCTUnwrap(CGImageDestinationCreateWithData(out, "public.jpeg" as CFString, 1, nil))
      CGImageDestinationAddImage(file, try XCTUnwrap(context.makeImage()), nil)
      XCTAssertTrue(CGImageDestinationFinalize(file))
      return ReplayFrame(atMs: 1000 + index * 200, bytes: out as Data, width: 200, height: 400)
    }
  }

  private func freeze(_ frames: [ReplayFrame]) throws -> FrozenReplay {
    try XCTUnwrap(taker.freeze(frames: frames, originMs: 400, videoQuality: 0.5))
  }

  func testPacksWhatWasFrozenAndNothingLater() throws {
    var kept = try frames(4)
    let frozen = try freeze(Array(kept.prefix(3)))
    kept.removeAll()
    let taken = try XCTUnwrap(taker.pack(frozen.ref, budgetBytes: 1_000_000))
    XCTAssertEqual(taken.ref, frozen.ref)
    XCTAssertEqual(taken.originMs, 400)
    XCTAssertTrue(taken.metaJson.hasPrefix(#"{"format":"mp4""#), taken.metaJson)
    for ms in [600, 800, 1000] { XCTAssertTrue(taken.metaJson.contains(#""tMs":\#(ms),"#), taken.metaJson) }
    XCTAssertFalse(taken.metaJson.contains(#""tMs":1200"#))
    XCTAssertEqual(files(), [frozen.ref])
    XCTAssertTrue(try taker.release(frozen.ref))
    XCTAssertEqual(files(), [])
  }

  func testAReleaseInTheMiddleLeavesNoFile() throws {
    let frozen = try freeze(try frames(60))
    let packed = expectation(description: "packed")
    DispatchQueue.global().async { [taker] in
      _ = try? taker!.pack(frozen.ref, budgetBytes: 10_000_000)
      packed.fulfill()
    }
    Thread.sleep(forTimeInterval: 0.02)
    XCTAssertTrue(try taker.release(frozen.ref))
    wait(for: [packed], timeout: 20)
    XCTAssertEqual(files(), [])
    XCTAssertNil(try taker.pack(frozen.ref, budgetBytes: 10_000_000))
  }

  func testNothingToGiveStillWaitsForTheRelease() throws {
    XCTAssertNil(try taker.freeze(frames: [], originMs: 0, videoQuality: 0.5))
    let first = try freeze(try frames(2))
    XCTAssertNil(try taker.pack(first.ref, budgetBytes: 0))
    let second = try freeze(try frames(2))
    XCTAssertNil(try taker.pack(first.ref, budgetBytes: 1_000_000))
    XCTAssertFalse(try taker.release(first.ref), "the other report is still open")
    XCTAssertNotNil(try taker.pack(second.ref, budgetBytes: 1_000_000))
    XCTAssertTrue(try taker.release(second.ref))
  }

  func testLettingGoWhileTheNextOneIsFrozenResumesNothing() throws {
    let first = try freeze(try frames(2))
    let second = try taker.freezing {
      XCTAssertFalse(try taker.release(first.ref), "the next report has paused the recording")
      return try freeze(try frames(2))
    }
    XCTAssertNotNil(try taker.pack(second.ref, budgetBytes: 1_000_000))
    XCTAssertEqual(files(), [second.ref])
    XCTAssertTrue(try taker.release(second.ref))
    // One that ends in nothing gives the next release its say back.
    XCTAssertThrowsError(try taker.freezing { throw NativeError(code: "io") })
    XCTAssertTrue(try taker.release(second.ref))
  }

  func testForgetsTheReportOfAJavaScriptThatIsGone() throws {
    taker.forget()
    let packed = try freeze(try frames(2))
    XCTAssertNotNil(try taker.pack(packed.ref, budgetBytes: 1_000_000))
    taker.forget()
    XCTAssertEqual(files(), [])
    let frozen = try freeze(try frames(2))
    taker.forget()
    XCTAssertNil(try taker.pack(frozen.ref, budgetBytes: 1_000_000))
    XCTAssertEqual(files(), [])
  }
}
