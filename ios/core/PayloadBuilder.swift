import Foundation
import Security

/// The sealed `NBR1` file and the key that opens it (32 bytes; it never travels with the file).
struct SealedReport {
  let envelope: Data
  let key: Data
}

/// Lays out the plaintext of an envelope: `[uint32_be json_length][json][png][replay]`, where the
/// PNG and the replay are optional (the same as `buildPayload` in `envelope.ts` and `envelope.dart`).
enum PayloadBuilder {
  static func build(json: Data, png: Data?, replay: Data?) -> Data {
    var out = Data()
    let length = UInt32(json.count)
    out.append(contentsOf: [24, 16, 8, 0].map { UInt8((length >> $0) & 0xff) })
    out.append(json)
    if let png { out.append(png) }
    if let replay { out.append(replay) }
    return out
  }
}

/// Gzips the manifest, builds the payload and seals it with a fresh key and IV.
enum ReportSealer {
  /// Bit 0 of the flags byte: the JSON segment is gzip-compressed.
  static let flagGzipJson = 1

  /// `count` bytes from the system's CSPRNG.
  static func systemRandom(_ count: Int) throws -> Data {
    var bytes = [UInt8](repeating: 0, count: count)
    guard SecRandomCopyBytes(kSecRandomDefault, count, &bytes) == errSecSuccess else {
      throw NativeError(code: "random_failed")
    }
    return Data(bytes)
  }

  /// Throws `EnvelopeTooLarge` when the file would pass `EnvelopeSealer.maxEnvelopeBytes`.
  /// `random` is a CSPRNG unless a test passes its own.
  static func seal(
    manifestJson: String, png: Data?, replay: Data?,
    random: (Int) throws -> Data = systemRandom
  ) throws -> SealedReport {
    let json = try Gzip.compress(Data(manifestJson.utf8))
    let key = try random(32)
    let iv = try random(12)
    let plain = PayloadBuilder.build(json: json, png: png, replay: replay)
    let envelope = try EnvelopeSealer.seal(plain: plain, key: key, iv: iv, flags: flagGzipJson)
    return SealedReport(envelope: envelope, key: key)
  }
}
