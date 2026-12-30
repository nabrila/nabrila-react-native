import CoreGraphics
import ImageIO
import XCTest

@testable import NabrilaCore

/// The same cases as `ScreenshotJpegTest.kt`: the rule is one for both systems. Here there is an encoder too.
final class ScreenshotJpegTests: XCTestCase {
  func testOnlyAClearlyLighterJpegGoes() {
    for (jpeg, png, goes) in [
      (208_000, 1_017_000, true),  // A feed of photos.
      (174_000, 414_000, true),  // A real screen with one photo.
      (600_000, 1_000_000, true),
      (600_001, 1_000_000, false),
      (150_000, 250_000, true),
      (149_000, 248_000, false),  // 60%, and 99 KB less.
      (209_000, 303_000, false),
      (198_000, 183_000, false),  // A list of text.
      (0, 99_999, false),
    ] {
      XCTAssertEqual(ScreenshotJpeg.isClearlyLighter(jpegBytes: jpeg, pngBytes: png), goes, "\(jpeg) next to \(png)")
    }
  }

  func testAPngThatCannotSaveEnoughIsNotEvenTried() {
    XCTAssertFalse(ScreenshotJpeg.mayPay(pngBytes: 80_000))
    XCTAssertFalse(ScreenshotJpeg.mayPay(pngBytes: 100_000))
    XCTAssertTrue(ScreenshotJpeg.mayPay(pngBytes: 100_001))
  }

  func testWhatCannotBeMadeLeavesThePng() {
    let white = Data(repeating: 0xff, count: 16)
    XCTAssertNil(ScreenshotJpeg.insteadOf(pngBytes: 900_000, rgba: Data(repeating: 0xff, count: 12), width: 2, height: 2))
    XCTAssertNil(ScreenshotJpeg.insteadOf(pngBytes: 900_000, rgba: Data(count: 16), width: 2, height: 2))
    XCTAssertNil(ScreenshotJpeg.insteadOf(pngBytes: 900_000, rgba: Data(), width: 0, height: 0))
    XCTAssertNil(ScreenshotJpeg.insteadOf(pngBytes: 900_000, rgba: white, width: .max, height: .max))
    XCTAssertNotNil(ScreenshotJpeg.insteadOf(pngBytes: 900_000, rgba: white, width: 2, height: 2))
    XCTAssertNil(ScreenshotJpeg.insteadOf(pngBytes: 90_000, rgba: white, width: 2, height: 2))
  }

  func testAnEdgeCutByRoundingRepeatsThePixelNextToIt() {
    // 3x3, where the last column and row are half painted, as on a screen of 662.6 pixels wide.
    let solid = pixels(1, 2, 3, 4, 5, 6, 7, 8, 9)
    var cut = solid
    for at in [2, 5, 6, 7, 8] { cut[at * 4 + 3] = 64 }
    XCTAssertEqual(solidPixels(cut, width: 3, height: 3), pixels(1, 2, 2, 4, 5, 5, 4, 5, 5))
    XCTAssertEqual(solidPixels(solid, width: 3, height: 3), solid)
    for inside in [0, 1, 3, 4] {
      var holed = cut
      holed[inside * 4 + 3] = 254
      XCTAssertNil(solidPixels(holed, width: 3, height: 3))
    }
    XCTAssertNil(solidPixels(Data(count: 4), width: 1, height: 1))
  }

  func testAJpegKeepsOnlyItsPicture() {
    let start = Data([0xff, 0xd8])
    let jfif = segment(0xe0, 1, 2, 3)
    let table = segment(0xdb, 4, 5)
    let frame = segment(0xc0, 6, 7)
    let scan = Data([0xff, 0xda, 0, 3, 8, 0xff, 0xe1, 0, 9, 0xff, 0xd9])
    let exif = segment(0xe1, 69, 120, 105, 102)
    let profile = segment(0xe2, 73, 67, 67)
    let photoshop = segment(0xed, 1)
    let comment = segment(0xfe, 104, 105)
    XCTAssertEqual(
      bareJpeg(start + jfif + exif + profile + photoshop + table + comment + frame + scan),
      start + jfif + table + frame + scan)
    // Adobe's note changes how the colors are read: nothing to take out safely.
    XCTAssertNil(bareJpeg(start + segment(0xee, 65) + table + scan))
    for broken in [Data(), start, start + jfif, start + Data([0xff, 0xe1, 0xff, 0xff, 1]), Data([1, 2, 3, 4, 5])] {
      XCTAssertNil(bareJpeg(broken))
    }
  }

  /// Smooth colors, as a photo has, from both ways in: the same picture, close to the one that went in.
  func testARealJpegHasNoNotesAndTheSameColors() throws {
    let (width, height) = (320, 640)
    var rgba = Data(capacity: width * height * 4)
    for y in 0..<height { for x in 0..<width { rgba.append(contentsOf: [UInt8(x * 255 / width), UInt8(y * 255 / height), 90, 255]) } }
    let fromPixels = try XCTUnwrap(ScreenshotJpeg.insteadOf(pngBytes: 900_000, rgba: rgba, width: width, height: height))
    let image = try picture(rgba, width, height, CGColorSpace.sRGB, .noneSkipLast)
    XCTAssertEqual(ScreenshotJpeg.insteadOf(pngBytes: 900_000, image: image), fromPixels)
    XCTAssertEqual(notes(fromPixels), [])

    let source = try XCTUnwrap(CGImageSourceCreateWithData(fromPixels as CFData, nil))
    let read = try XCTUnwrap(CGImageSourceCreateImageAtIndex(source, 0, nil))
    XCTAssertEqual(read.bitsPerComponent, 8)
    XCTAssertEqual(read.colorSpace?.name, CGColorSpace.sRGB)
    var back = [UInt8](repeating: 0, count: rgba.count)
    let context = try XCTUnwrap(
      CGContext(
        data: &back, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
        space: XCTUnwrap(CGColorSpace(name: CGColorSpace.sRGB)), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
    context.draw(read, in: CGRect(x: 0, y: 0, width: width, height: height))
    for i in stride(from: 0, to: back.count, by: 4 * 97) {
      for channel in 0..<3 { XCTAssertEqual(Double(back[i + channel]), Double(rgba[i + channel]), accuracy: 6) }
    }
  }

  func testAPictureThatIsNotOpaqueSRGBLeavesThePng() throws {
    let white = Data(repeating: 0xff, count: 16)
    for (space, alpha) in [(CGColorSpace.displayP3, CGImageAlphaInfo.noneSkipLast), (CGColorSpace.sRGB, .premultipliedLast)] {
      XCTAssertNil(ScreenshotJpeg.insteadOf(pngBytes: 900_000, image: try picture(white, 2, 2, space, alpha)))
    }
  }

  private func picture(_ rgba: Data, _ width: Int, _ height: Int, _ space: CFString, _ alpha: CGImageAlphaInfo) throws -> CGImage {
    try XCTUnwrap(
      CGImage(
        width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: width * 4,
        space: XCTUnwrap(CGColorSpace(name: space)), bitmapInfo: CGBitmapInfo(rawValue: alpha.rawValue),
        provider: XCTUnwrap(CGDataProvider(data: rgba as CFData)), decode: nil, shouldInterpolate: false,
        intent: .defaultIntent))
  }

  /// The notes (`APP1` to `APP15` and comments) before the picture's data.
  private func notes(_ jpeg: Data) -> [UInt8] {
    var found: [UInt8] = []
    var i = 2
    while jpeg[i + 1] != 0xda {
      let marker = jpeg[i + 1]
      if (0xe1...0xef).contains(marker) || marker == 0xfe { found.append(marker) }
      i += 2 + Int(jpeg[i + 2]) << 8 + Int(jpeg[i + 3])
    }
    return found
  }

  private func pixels(_ grays: UInt8...) -> Data { Data(grays.flatMap { [$0, $0, $0, 255] }) }

  private func segment(_ marker: UInt8, _ body: UInt8...) -> Data {
    Data([0xff, marker, 0, UInt8(body.count + 2)] + body)
  }
}
