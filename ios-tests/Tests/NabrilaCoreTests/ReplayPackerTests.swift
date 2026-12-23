import Foundation
import XCTest

@testable import NabrilaCore

final class ReplayPackerTests: XCTestCase {
  private func frame(_ at: Int, size: Int = 100, w: Int = 540, h: Int = 960, seed: Int? = nil) -> ReplayFrame {
    let s = seed ?? at
    return ReplayFrame(atMs: at, bytes: Data((0..<size).map { UInt8(truncatingIfNeeded: $0 + s) }), width: w, height: h)
  }

  private func json(_ text: String) throws -> [String: Any] {
    try JSONSerialization.jsonObject(with: Data(text.utf8)) as! [String: Any]
  }

  private let goodVideo: ([Data], [Int], Int, Int) throws -> Data? = { jpegs, _, _, _ in
    Data(repeating: 7, count: jpegs.reduce(0) { $0 + $1.count } / 4)
  }

  func testBufferDropsRepeatsUnlessKept() {
    var buffer = ReplayBuffer(maxFrames: 10, maxBytes: 10_000)
    XCTAssertTrue(buffer.add(frame(0, seed: 1)))
    XCTAssertFalse(buffer.add(frame(1000, seed: 1)))
    XCTAssertTrue(buffer.add(frame(2000, seed: 1), keep: true))
    XCTAssertEqual(buffer.frames.count, 2)
  }

  func testBufferForgetsTheOldestPastItsLimits() {
    var byCount = ReplayBuffer(maxFrames: 3, maxBytes: 1_000_000)
    for i in 0..<5 { byCount.add(frame(i * 1000, seed: i)) }
    XCTAssertEqual(byCount.frames.map(\.atMs), [2000, 3000, 4000])
    var byBytes = ReplayBuffer(maxFrames: 100, maxBytes: 250)
    for i in 0..<5 { byBytes.add(frame(i * 1000, seed: i)) }
    XCTAssertEqual(byBytes.frames.count, 2)
  }

  func testIdlePausesAreShortenedInTheVideoOnly() {
    XCTAssertEqual(ReplayPacker.videoTimes([frame(0), frame(500), frame(60_500), frame(60_500)]), [0, 500, 2000, 2001])
  }

  func testARotationStartsTheVideoOver() {
    let frames = [frame(0, w: 960, h: 540), frame(1000, w: 960, h: 540), frame(2000), frame(3000)]
    XCTAssertEqual(ReplayPacker.sameShapeRun(frames).map(\.atMs), [2000, 3000])
  }

  func testASmallerScaleOfTheSameScreenStaysInTheVideo() {
    let frames = [
      frame(0, w: 390, h: 844), frame(1000, w: 292, h: 633), frame(2000, w: 195, h: 422), frame(3000, w: 292, h: 633),
    ]
    XCTAssertEqual(ReplayPacker.sameShapeRun(frames).map(\.atMs), [0, 1000, 2000, 3000])
    let size = ReplayPacker.videoSize(frames)
    XCTAssertEqual(size?.width, 390)
    XCTAssertEqual(size?.height, 844)
  }

  func testARotationOrANewAspectRatioStillCutsTheRun() {
    let rotated = [
      frame(0, w: 844, h: 390), frame(1000, w: 633, h: 292), frame(2000, w: 292, h: 633), frame(3000, w: 390, h: 844),
    ]
    XCTAssertEqual(ReplayPacker.sameShapeRun(rotated).map(\.atMs), [2000, 3000])
    let wider = [frame(0, w: 400, h: 800), frame(1000, w: 390, h: 844), frame(2000, w: 292, h: 633)]
    XCTAssertEqual(ReplayPacker.sameShapeRun(wider).map(\.atMs), [1000, 2000])
  }

  func testTheVideoIsEncodedAtTheBiggestFrameAndSaysSo() throws {
    let frames = [
      frame(0, w: 390, h: 844, seed: 1), frame(1000, w: 292, h: 633, seed: 2), frame(2000, w: 390, h: 844, seed: 3),
    ]
    var asked: (Int, Int)?
    let encode: ([Data], [Int], Int, Int) throws -> Data? = { jpegs, _, w, h in
      asked = (w, h)
      return Data(repeating: 7, count: jpegs.reduce(0) { $0 + $1.count } / 4)
    }
    let packed = try XCTUnwrap(ReplayPacker.pack(frames: frames, originMs: 0, budget: 100_000, encode: encode))
    XCTAssertEqual(asked?.0, 390)
    XCTAssertEqual(asked?.1, 844)
    let meta = try json(packed.metaJson)
    XCTAssertEqual(meta["width"] as? Int, 390)
    XCTAssertEqual(meta["height"] as? Int, 844)
    XCTAssertEqual((meta["frames"] as? [Any])?.count, 3)
  }

  func testPacksAnMp4WithRealAndVideoTimes() throws {
    let frames = [frame(1000, seed: 1), frame(2000, seed: 2), frame(62_000, seed: 3)]
    let packed = try XCTUnwrap(ReplayPacker.pack(frames: frames, originMs: 500, budget: 100_000, encode: goodVideo))
    XCTAssertTrue(packed.isVideo)
    XCTAssertEqual(packed.blob.count, 75)
    let meta = try json(packed.metaJson)
    XCTAssertEqual(meta["format"] as? String, "mp4")
    XCTAssertEqual(meta["width"] as? Int, 540)
    let points = meta["frames"] as! [[String: Int]]
    XCTAssertEqual(points.map { $0["tMs"] }, [500, 1500, 61_500])
    XCTAssertEqual(points.map { $0["vMs"] }, [0, 1000, 2500])
  }

  func testAFailingOrThrowingEncoderFallsBackToImages() throws {
    let frames = [frame(0, seed: 1), frame(1000, seed: 2), frame(2000, seed: 3)]
    struct Hang: Error {}
    let encoders: [([Data], [Int], Int, Int) throws -> Data?] = [{ _, _, _, _ in nil }, { _, _, _, _ in throw Hang() }]
    for encode in encoders {
      let packed = try XCTUnwrap(ReplayPacker.pack(frames: frames, originMs: 0, budget: 100_000, encode: encode))
      XCTAssertFalse(packed.isVideo)
      XCTAssertEqual(packed.blob.count, 300)
      let meta = try json(packed.metaJson)
      XCTAssertEqual(meta["format"] as? String, "images")
      let points = meta["frames"] as! [[String: Any]]
      XCTAssertEqual(points.count, 3)
      XCTAssertEqual(points[1]["bytes"] as? Int, 100)
      XCTAssertEqual(points[1]["format"] as? String, "jpeg")
      XCTAssertEqual(packed.blob.subdata(in: 100..<200), frames[1].bytes)
    }
  }

  func testAVideoHeavierThanItsFramesIsNotSent() throws {
    let frames = [frame(0, seed: 1), frame(1000, seed: 2)]
    let heavy: ([Data], [Int], Int, Int) throws -> Data? = { _, _, _, _ in Data(count: 500) }
    XCTAssertFalse(try XCTUnwrap(ReplayPacker.pack(frames: frames, originMs: 0, budget: 100_000, encode: heavy)).isVideo)
  }

  func testATooBigVideoHalvesToTheNewestFrames() throws {
    let frames = (0..<8).map { frame($0 * 1000, size: 1000, seed: $0) }
    var sizes: [Int] = []
    let growing: ([Data], [Int], Int, Int) throws -> Data? = { jpegs, _, _, _ in
      sizes.append(jpegs.count)
      return Data(count: jpegs.count * 100)
    }
    let packed = try XCTUnwrap(ReplayPacker.pack(frames: frames, originMs: 0, budget: 450, encode: growing))
    XCTAssertEqual(sizes, [8, 4])
    XCTAssertTrue(packed.isVideo)
    XCTAssertEqual(packed.blob.count, 400)
  }

  func testTheMovementThePaceAndWhenAPictureChangedTravelInBothFormats() throws {
    var known = frame(2000, seed: 2)
    known.changedAtMs = 1700
    let frames = [frame(1000, seed: 1), known]
    let motion = #"{"touches":[[0,1,2]]}"#
    let pace = #"[{"tMs":0,"ms":900,"why":"memory","paused":true}]"#
    for encode in [goodVideo, { _, _, _, _ in nil }] {
      let packed = try XCTUnwrap(
        ReplayPacker.pack(frames: frames, originMs: 500, budget: 100_000, motion: motion, pace: pace, encode: encode))
      let meta = try json(packed.metaJson)
      let points = meta["frames"] as! [[String: Any]]
      XCTAssertNil(points[0]["cMs"])
      XCTAssertEqual(points[1]["cMs"] as? Int, 1200)
      XCTAssertEqual((meta["motion"] as? [String: [[Int]]])?["touches"], [[0, 1, 2]])
      let still = try XCTUnwrap(ReplayPacker.pack(frames: frames, originMs: 500, budget: 100_000, encode: encode))
      XCTAssertEqual((meta["pace"] as? [[String: Any]])?.first?["why"] as? String, "memory")
      let bare = try json(still.metaJson)
      XCTAssertTrue(bare["motion"] == nil && bare["pace"] == nil)
    }
  }

  func testNothingToSendIsNil() {
    XCTAssertNil(ReplayPacker.pack(frames: [], originMs: 0, budget: 1000, encode: goodVideo))
    XCTAssertNil(ReplayPacker.pack(frames: [frame(0, size: 5000)], originMs: 0, budget: 1000, encode: goodVideo))
    XCTAssertFalse(ReplayPacker.pack(frames: [frame(0, size: 500)], originMs: 0, budget: 1000, encode: goodVideo)!.isVideo)
  }
}
