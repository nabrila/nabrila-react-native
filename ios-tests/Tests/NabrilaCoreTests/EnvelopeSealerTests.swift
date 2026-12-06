import Foundation
import XCTest

@testable import NabrilaCore

final class EnvelopeSealerTests: XCTestCase {
  private func b64(_ value: String) -> Data { Data(base64Encoded: value)! }

  private func b64url(_ value: String) -> Data {
    var text = value.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
    while text.count % 4 != 0 { text += "=" }
    return Data(base64Encoded: text)!
  }

  private func vectors() throws -> [[String: Any]] {
    let root = try JSONSerialization.jsonObject(with: Data(contentsOf: Self.vectorsFile())) as! [String: Any]
    return root["vectors"] as! [[String: Any]]
  }

  /// `NABRILA_VECTORS`, or `test/vectors/vectors.json` of the Flutter package, found from this file up.
  private static func vectorsFile() throws -> URL {
    if let path = ProcessInfo.processInfo.environment["NABRILA_VECTORS"] { return URL(fileURLWithPath: path) }
    var dir = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
    for _ in 0..<8 {
      for candidate in ["packages/nabrila/test/vectors/vectors.json", "test/vectors/vectors.json"] {
        let url = dir.appendingPathComponent(candidate)
        if FileManager.default.fileExists(atPath: url.path) { return url }
      }
      dir.deleteLastPathComponent()
    }
    throw NativeError(code: "vectors_not_found")
  }

  private func seal(_ vector: [String: Any]) throws -> Data {
    try EnvelopeSealer.seal(
      plain: b64(vector["payloadB64"] as! String), key: b64url(vector["keyB64url"] as! String),
      iv: b64url(vector["ivB64url"] as! String), flags: vector["flags"] as! Int)
  }

  func testEveryVectorWithAPayloadGivesTheExactEnvelope() throws {
    let withPayload = try vectors().filter { $0["payloadB64"] != nil }
    XCTAssertEqual(
      Set(withPayload.map { $0["name"] as! String }),
      ["plain-json", "no-image", "empty-plain", "one-byte-plain", "zero-json-length"])
    for vector in withPayload {
      XCTAssertEqual(try seal(vector), b64(vector["envelopeB64"] as! String), vector["name"] as! String)
    }
  }

  func testTheHeaderIsMagicVersionFlagsAndIv() throws {
    let iv = Data((1...12).map { UInt8($0) })
    let sealed = try EnvelopeSealer.seal(plain: Data(count: 5), key: Data(count: 32), iv: iv, flags: 1)
    XCTAssertEqual(sealed.count, 18 + 5 + 16)
    XCTAssertEqual(Array(sealed.prefix(6)), [0x4e, 0x42, 0x52, 0x31, 1, 1])
    XCTAssertEqual(sealed.subdata(in: 6..<18), iv)
  }

  func testTheLargestEnvelopeFitsAndOneByteMoreDoesNot() throws {
    XCTAssertEqual(EnvelopeSealer.maxEnvelopeBytes, 2_097_152)
    let room = EnvelopeSealer.maxEnvelopeBytes - 18 - 16
    let key = Data(count: 32)
    let iv = Data(count: 12)
    XCTAssertEqual(
      try EnvelopeSealer.seal(plain: Data(count: room), key: key, iv: iv, flags: 0).count,
      EnvelopeSealer.maxEnvelopeBytes)
    XCTAssertThrowsError(try EnvelopeSealer.seal(plain: Data(count: room + 1), key: key, iv: iv, flags: 0)) {
      XCTAssertEqual($0 as? EnvelopeTooLarge, EnvelopeTooLarge(bytes: EnvelopeSealer.maxEnvelopeBytes + 1))
    }
  }

  func testBadSizesAreRejected() {
    XCTAssertThrowsError(try EnvelopeSealer.seal(plain: Data(), key: Data(count: 31), iv: Data(count: 12), flags: 0))
    XCTAssertThrowsError(try EnvelopeSealer.seal(plain: Data(), key: Data(count: 32), iv: Data(count: 11), flags: 0))
    XCTAssertThrowsError(try EnvelopeSealer.seal(plain: Data(), key: Data(count: 32), iv: Data(count: 12), flags: 256))
  }
}
