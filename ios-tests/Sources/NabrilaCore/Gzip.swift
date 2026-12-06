import Compression
import Foundation

/// A standard gzip stream (RFC 1952: header, deflate, CRC-32, length) that the viewer's decoder
/// opens. Compression's `COMPRESSION_ZLIB` writes the raw deflate data without a header, so the
/// header and the trailer are written here. Only the report's JSON goes through it; the PNG and
/// the video are already compressed.
enum Gzip {
  static func compress(_ bytes: Data) throws -> Data {
    let headerSize = 10
    let trailerSize = 8
    // Room for the worst case (stored blocks), so one-shot deflate and framing share one allocation.
    let maxDeflate = bytes.isEmpty ? 2 : bytes.count + bytes.count / 8 + 1024
    var out = Data(count: headerSize + maxDeflate + trailerSize)
    let written: Int
    if bytes.isEmpty {
      out.withUnsafeMutableBytes { dst in
        let base = dst.bindMemory(to: UInt8.self).baseAddress!
        base[headerSize] = 0x03
        base[headerSize + 1] = 0x00
      }
      written = 2
    } else {
      written = out.withUnsafeMutableBytes { dst in
        bytes.withUnsafeBytes { src in
          compression_encode_buffer(
            dst.bindMemory(to: UInt8.self).baseAddress!.advanced(by: headerSize), maxDeflate,
            src.bindMemory(to: UInt8.self).baseAddress!, bytes.count, nil, COMPRESSION_ZLIB)
        }
      }
      guard written > 0 else { throw NativeError(code: "gzip_failed") }
    }
    let crc = crc32(bytes)
    let isize = UInt32(truncatingIfNeeded: bytes.count)
    let trailerAt = headerSize + written
    out.withUnsafeMutableBytes { dst in
      let base = dst.bindMemory(to: UInt8.self).baseAddress!
      base[0] = 0x1f; base[1] = 0x8b; base[2] = 0x08; base[3] = 0x00
      base[4] = 0x00; base[5] = 0x00; base[6] = 0x00; base[7] = 0x00
      base[8] = 0x00; base[9] = 0xff
      base[trailerAt] = UInt8(crc & 0xff)
      base[trailerAt + 1] = UInt8((crc >> 8) & 0xff)
      base[trailerAt + 2] = UInt8((crc >> 16) & 0xff)
      base[trailerAt + 3] = UInt8((crc >> 24) & 0xff)
      base[trailerAt + 4] = UInt8(isize & 0xff)
      base[trailerAt + 5] = UInt8((isize >> 8) & 0xff)
      base[trailerAt + 6] = UInt8((isize >> 16) & 0xff)
      base[trailerAt + 7] = UInt8((isize >> 24) & 0xff)
    }
    out.count = trailerAt + trailerSize
    return out
  }

  private static let table: [UInt32] = (0..<256).map { index -> UInt32 in
    var c = UInt32(index)
    for _ in 0..<8 { c = c & 1 == 1 ? 0xedb8_8320 ^ (c >> 1) : c >> 1 }
    return c
  }

  static func crc32(_ bytes: Data) -> UInt32 {
    var crc: UInt32 = 0xffff_ffff
    bytes.withUnsafeBytes { raw in
      guard let ptr = raw.bindMemory(to: UInt8.self).baseAddress else { return }
      for i in 0..<bytes.count {
        crc = table[Int((crc ^ UInt32(ptr[i])) & 0xff)] ^ (crc >> 8)
      }
    }
    return ~crc
  }
}
