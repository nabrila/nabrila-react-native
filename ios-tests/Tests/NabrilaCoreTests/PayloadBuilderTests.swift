import CryptoKit
import Foundation
import XCTest

@testable import NabrilaCore

final class PayloadBuilderTests: XCTestCase {
  private let png = Data([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])
  private let replay = Data([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 9])

  /// Opens an envelope with plain CryptoKit, the way a viewer does.
  private func open(_ envelope: Data, key: Data) throws -> Data {
    let box = try AES.GCM.SealedBox(
      nonce: AES.GCM.Nonce(data: envelope.subdata(in: 6..<18)),
      ciphertext: envelope.subdata(in: 18..<(envelope.count - 16)),
      tag: envelope.suffix(16))
    return try AES.GCM.open(
      box, using: SymmetricKey(data: key), authenticating: envelope.prefix(6))
  }

  /// Runs the system `gzip -dc`: an independent decoder of what `Gzip` wrote.
  private func systemGunzip(_ bytes: Data) throws -> Data {
    #if os(macOS)
      let process = Process()
      process.executableURL = URL(fileURLWithPath: "/usr/bin/gzip")
      process.arguments = ["-dc"]
      let input = Pipe()
      let output = Pipe()
      process.standardInput = input
      process.standardOutput = output
      try process.run()
      input.fileHandleForWriting.write(bytes)
      try input.fileHandleForWriting.close()
      let result = output.fileHandleForReading.readDataToEndOfFile()
      process.waitUntilExit()
      XCTAssertEqual(process.terminationStatus, 0, "gzip -dc rejected the stream")
      return result
    #else
      throw XCTSkip("needs /usr/bin/gzip")
    #endif
  }

  func testPayloadIsLengthPrefixJsonPngThenReplay() {
    let payload = PayloadBuilder.build(json: Data([7, 8, 9]), png: png, replay: replay)
    XCTAssertEqual(Array(payload.prefix(7)), [0, 0, 0, 3, 7, 8, 9])
    XCTAssertEqual(payload.subdata(in: 7..<(7 + png.count)), png)
    XCTAssertEqual(payload.suffix(replay.count), replay)
  }

  func testPayloadWithoutAttachmentsIsJustThePrefixAndTheJson() {
    XCTAssertEqual(Array(PayloadBuilder.build(json: Data([1, 2]), png: nil, replay: nil)), [0, 0, 0, 2, 1, 2])
    XCTAssertEqual(PayloadBuilder.build(json: Data([1]), png: nil, replay: replay).count, 5 + replay.count)
  }

  func testLengthPrefixIsBigEndianBeyondOneByte() {
    let payload = PayloadBuilder.build(json: Data(count: 0x0102), png: nil, replay: nil)
    XCTAssertEqual(Array(payload.prefix(4)), [0, 0, 1, 2])
  }

  func testGzipIsAStandardStreamThatSystemGzipOpens() throws {
    let text = Data(#"{"schemaVersion":1,"note":"ñandú \#(String(repeating: "x", count: 500))"}"#.utf8)
    let zipped = try Gzip.compress(text)
    XCTAssertEqual(Array(zipped.prefix(3)), [0x1f, 0x8b, 0x08])
    XCTAssertLessThan(zipped.count, text.count)
    XCTAssertEqual(try systemGunzip(zipped), text)
    XCTAssertEqual(try systemGunzip(try Gzip.compress(Data())), Data())
    let big = Data((0..<200_000).map { UInt8(truncatingIfNeeded: $0 &* 2654435761 >> 7) })
    XCTAssertEqual(try systemGunzip(try Gzip.compress(big)), big)
  }

  func testCrc32MatchesTheKnownCheckValue() {
    XCTAssertEqual(Gzip.crc32(Data("123456789".utf8)), 0xcbf4_3926)
  }

  func testSealedReportOpensWithPlainCryptoAndHasTheSpecLayout() throws {
    let manifest = #"{"schemaVersion":1,"note":"hola","screenshotBytes":7}"#
    let sealed = try ReportSealer.seal(manifestJson: manifest, png: png, replay: replay)
    XCTAssertEqual(sealed.key.count, 32)
    XCTAssertEqual(Array(sealed.envelope.prefix(6)), [0x4e, 0x42, 0x52, 0x31, 1, 1])

    let plain = try open(sealed.envelope, key: sealed.key)
    let length = plain.prefix(4).reduce(0) { $0 << 8 | Int($1) }
    let json = plain.subdata(in: 4..<(4 + length))
    XCTAssertEqual(String(decoding: try systemGunzip(json), as: UTF8.self), manifest)
    XCTAssertEqual(plain.subdata(in: (4 + length)..<(4 + length + png.count)), png)
    XCTAssertEqual(plain.suffix(replay.count), replay)
  }

  func testEveryReportGetsAFreshKeyAndIv() throws {
    let a = try ReportSealer.seal(manifestJson: "{}", png: nil, replay: nil)
    let b = try ReportSealer.seal(manifestJson: "{}", png: nil, replay: nil)
    XCTAssertNotEqual(a.key, b.key)
    XCTAssertNotEqual(a.envelope.subdata(in: 6..<18), b.envelope.subdata(in: 6..<18))
  }

  func testAFixedRandomGivesTheSameEnvelope() throws {
    let random: (Int) throws -> Data = { n in Data((0..<n).map { UInt8($0 + 1) }) }
    let a = try ReportSealer.seal(manifestJson: "{}", png: png, replay: nil, random: random)
    let b = try ReportSealer.seal(manifestJson: "{}", png: png, replay: nil, random: random)
    XCTAssertEqual(a.envelope, b.envelope)
  }

  func testAnEnvelopeOverTheCapIsRejected() throws {
    var generator = SystemRandomNumberGenerator()
    let big = Data((0..<EnvelopeSealer.maxEnvelopeBytes).map { _ in UInt8.random(in: 0...255, using: &generator) })
    XCTAssertThrowsError(try ReportSealer.seal(manifestJson: "{}", png: big, replay: nil)) { error in
      XCTAssertTrue(error is EnvelopeTooLarge)
    }
  }
}
