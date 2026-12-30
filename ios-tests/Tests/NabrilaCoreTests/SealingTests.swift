import CryptoKit
import Foundation
import XCTest

@testable import NabrilaCore

final class SealingTests: XCTestCase {
  private var root: URL!
  private var attachments: Attachments!
  private var outbox: OutboxFiles!

  override func setUpWithError() throws {
    root = FileManager.default.temporaryDirectory.appendingPathComponent("nabrila-seal-\(UUID().uuidString)")
    attachments = Attachments(directory: root.appendingPathComponent("att"))
    outbox = OutboxFiles(directory: root.appendingPathComponent("outbox"))
  }

  override func tearDownWithError() throws {
    try? FileManager.default.removeItem(at: root)
  }

  private func attach(_ kind: String, _ ext: String, _ bytes: Data) throws -> String {
    let made = try attachments.create(kind: kind, ext: ext)
    try bytes.write(to: made.url)
    return made.ref
  }

  /// Opens an envelope with CryptoKit alone, the way a viewer does: header, IV, ciphertext, tag.
  private func open(_ envelope: Data, _ keyText: String) throws -> Data {
    let key = try XCTUnwrap(Base64Url.decode(keyText))
    XCTAssertEqual(key.count, 32)
    let bytes = [UInt8](envelope)
    let box = try AES.GCM.SealedBox(
      nonce: AES.GCM.Nonce(data: Data(bytes[6..<18])),
      ciphertext: Data(bytes[18..<(bytes.count - 16)]),
      tag: Data(bytes[(bytes.count - 16)...]))
    return try AES.GCM.open(box, using: SymmetricKey(data: key), authenticating: Data(bytes[0..<6]))
  }

  private func jsonLength(_ plain: Data) -> Int {
    plain.prefix(4).reduce(0) { $0 << 8 | Int($1) }
  }

  /// The same vector as the server, the Flutter SDK and the TypeScript tests.
  func testTheIdIsTheOneTheServerWorksOutFromTheSameBytes() {
    XCTAssertEqual(reportIdOf(Data((0..<256).map { UInt8($0) })), "QK_y6dLYki5Hr9RkjmlnSQ")
  }

  func testSealsTheScreenshotAndTheReplayFromTheirRefsIntoTheOutbox() throws {
    let png = Data([0x89, 0x50, 0x4e, 0x47, 5, 6])
    let mp4 = Data((0..<40).map { UInt8($0 + 3) })
    let manifest = #"{"schemaVersion":1,"note":"ñ","screenshotBytes":6}"#
    let result = try sealToOutbox(
      attachments: attachments, outbox: outbox, name: "r1", manifestJson: manifest,
      pngRef: attach("shot", "png", png), replayRef: attach("replay", "mp4", mp4))

    XCTAssertEqual(outbox.list(), ["r1.nbr"])
    let envelope = try XCTUnwrap(outbox.read("r1.nbr"))
    XCTAssertEqual(envelope.count, result.envelopeBytes)
    XCTAssertEqual(reportIdOf(envelope), result.reportId)
    XCTAssertFalse(result.key.contains("=") || result.key.contains("+") || result.key.contains("/"))
    XCTAssertEqual([UInt8](envelope.prefix(6)), [0x4e, 0x42, 0x52, 0x31, 1, 1])

    let plain = try open(envelope, result.key)
    let length = jsonLength(plain)
    let gzip = plain.subdata(in: 4..<(4 + length))
    XCTAssertEqual([UInt8](gzip.prefix(2)), [0x1f, 0x8b], "the manifest is gzip")
    XCTAssertEqual(plain.subdata(in: (4 + length)..<(4 + length + png.count)), png)
    XCTAssertEqual(plain.suffix(from: 4 + length + png.count), mp4)
  }

  func testALighterJpegTravelsInsteadOfThePngUntilItIsReleased() throws {
    let ref = try attach("shot", "png", Data([1, 2, 3]))
    // A copy of the folder's value sees it too: the capture and the seal hold one each.
    let other: Attachments = attachments
    other.send(Data([9]), insteadOf: ref)
    let result = try sealToOutbox(
      attachments: attachments, outbox: outbox, name: "a", manifestJson: "{}", pngRef: ref, replayRef: "")
    let plain = try open(XCTUnwrap(outbox.read("a.nbr")), result.key)
    XCTAssertEqual(plain.suffix(from: 4 + jsonLength(plain)), Data([9]))
    // What the person sees and draws on.
    XCTAssertEqual(try attachments.read(ref), Data([1, 2, 3]))
    try attachments.release(ref)
    XCTAssertThrowsError(try attachments.readShot(ref))
  }

  func testWhatIsDrawnOnAPngStaysAPng() throws {
    let bare = try attach("shot", "png", Data([1]))
    XCTAssertFalse(attachments.holdsPng)
    attachments.send(Data([9]), insteadOf: bare)
    XCTAssertFalse(attachments.holdsPng)
    try attachments.release(bare)
    let text = try attach("shot", "png", Data([2]))
    attachments.send(nil, insteadOf: text)
    XCTAssertTrue(attachments.holdsPng)
    XCTAssertEqual(try attachments.readShot(text), Data([2]))
    try attachments.release(text)
    XCTAssertFalse(attachments.holdsPng)
  }

  func testAReportWithoutAttachmentsIsJustTheJson() throws {
    let result = try sealToOutbox(
      attachments: attachments, outbox: outbox, name: "r2", manifestJson: "{}", pngRef: "", replayRef: "")
    let plain = try open(XCTUnwrap(outbox.read("r2.nbr")), result.key)
    XCTAssertEqual(plain.count, 4 + jsonLength(plain))
  }

  func testAKeyIsNeverReused() throws {
    let a = try sealToOutbox(attachments: attachments, outbox: outbox, name: "a", manifestJson: "{}", pngRef: "", replayRef: "")
    let b = try sealToOutbox(attachments: attachments, outbox: outbox, name: "b", manifestJson: "{}", pngRef: "", replayRef: "")
    XCTAssertNotEqual(a.key, b.key)
  }

  func testAnEnvelopeOverTheCapIsRejectedAndNothingIsWritten() throws {
    var generator = SystemRandomNumberGenerator()
    let big = Data((0..<EnvelopeSealer.maxEnvelopeBytes).map { _ in UInt8.random(in: 0...255, using: &generator) })
    let ref = try attach("shot", "png", big)
    XCTAssertThrowsError(
      try sealToOutbox(attachments: attachments, outbox: outbox, name: "big", manifestJson: "{}", pngRef: ref, replayRef: "")
    ) { error in
      XCTAssertTrue(error is EnvelopeTooLarge)
      XCTAssertEqual(NativeFailure.of(error, fallback: "io").code, "too_large")
    }
    XCTAssertEqual(outbox.list(), [])
  }

  func testAMissingAttachmentIsAnIoFailure() {
    XCTAssertThrowsError(
      try sealToOutbox(attachments: attachments, outbox: outbox, name: "x", manifestJson: "{}", pngRef: "shot-gone.png", replayRef: "")
    ) { error in
      XCTAssertEqual((error as? NativeFailure)?.code, "io")
    }
  }

  func testABadReportNameIsRejected() {
    XCTAssertThrowsError(
      try sealToOutbox(attachments: attachments, outbox: outbox, name: "../evil", manifestJson: "{}", pngRef: "", replayRef: "")
    ) { error in
      XCTAssertEqual(NativeFailure.of(error, fallback: "network").code, "io")
    }
    XCTAssertEqual(outbox.list(), [])
  }

  func testTheKeyFromTheSeedIsTheOneThatOpensIt() throws {
    var calls = 0
    let result = try sealToOutbox(
      attachments: attachments, outbox: outbox, name: "seeded", manifestJson: "{}", pngRef: "", replayRef: "",
      random: { count in
        calls += 1
        return Data(repeating: UInt8(calls), count: count)
      })
    XCTAssertEqual(result.key, Base64Url.encode(Data(repeating: 1, count: 32)))
    XCTAssertNoThrow(try open(XCTUnwrap(outbox.read("seeded.nbr")), result.key))
  }
}
