import Compression
import Foundation

/// A standard gzip stream (RFC 1952: header, deflate, CRC-32, length) that the viewer's decoder
/// opens. Compression's `COMPRESSION_ZLIB` writes the raw deflate data without a header, so the
/// header and the trailer are written here. Only the report's JSON goes through it; the PNG and
/// the video are already compressed.
enum Gzip {
  static func compress(_ bytes: Data) throws -> Data {
    var out = Data([0x1f, 0x8b, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xff])
    out.append(try deflate(bytes))
    out.append(littleEndian(crc32(bytes)))
    out.append(littleEndian(UInt32(truncatingIfNeeded: bytes.count)))
    return out
  }

  /// Raw deflate. The empty input is the one fixed block `03 00`, which `compression` does not make.
  private static func deflate(_ bytes: Data) throws -> Data {
    if bytes.isEmpty { return Data([0x03, 0x00]) }
    // Room for the worst case (stored blocks), so the one-shot call never runs out.
    let capacity = bytes.count + bytes.count / 8 + 1024
    var output = Data(count: capacity)
    let written = output.withUnsafeMutableBytes { dst in
      bytes.withUnsafeBytes { src in
        compression_encode_buffer(
          dst.bindMemory(to: UInt8.self).baseAddress!, capacity,
          src.bindMemory(to: UInt8.self).baseAddress!, bytes.count, nil, COMPRESSION_ZLIB)
      }
    }
    guard written > 0 else { throw NativeError(code: "gzip_failed") }
    return output.prefix(written)
  }

  private static let table: [UInt32] = (0..<256).map { index -> UInt32 in
    var c = UInt32(index)
    for _ in 0..<8 { c = c & 1 == 1 ? 0xedb8_8320 ^ (c >> 1) : c >> 1 }
    return c
  }

  static func crc32(_ bytes: Data) -> UInt32 {
    var crc: UInt32 = 0xffff_ffff
    for byte in bytes { crc = table[Int((crc ^ UInt32(byte)) & 0xff)] ^ (crc >> 8) }
    return ~crc
  }

  private static func littleEndian(_ value: UInt32) -> Data {
    Data((0..<4).map { UInt8((value >> (8 * UInt32($0))) & 0xff) })
  }
}
