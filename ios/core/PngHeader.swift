import Foundation

/// The bit depth a PNG declares in its header (`IHDR`, byte 24), or nil when it is not a PNG. The
/// viewer only shows 8-bit PNGs, so a capture that is not is a failure to report, not to send.
func pngBitDepth(_ png: Data) -> Int? {
  let signature: [UInt8] = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  guard png.count > 24, Array(png.prefix(8)) == signature, png[png.startIndex + 12...png.startIndex + 15].elementsEqual("IHDR".utf8)
  else { return nil }
  return Int(png[png.startIndex + 24])
}
