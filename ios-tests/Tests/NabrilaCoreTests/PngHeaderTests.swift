import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers
import XCTest

@testable import NabrilaCore

final class PngHeaderTests: XCTestCase {
  private func png(bitsPerComponent: Int) throws -> Data {
    let bitmapInfo = CGImageAlphaInfo.noneSkipLast.rawValue | (bitsPerComponent == 16 ? CGBitmapInfo.byteOrder16Little.rawValue : 0)
    let context = try XCTUnwrap(
      CGContext(
        data: nil, width: 4, height: 4, bitsPerComponent: bitsPerComponent, bytesPerRow: 0,
        space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: bitmapInfo))
    context.setFillColor(CGColor(red: 1, green: 0, blue: 0, alpha: 1))
    context.fill(CGRect(x: 0, y: 0, width: 4, height: 4))
    let data = NSMutableData()
    let destination = try XCTUnwrap(CGImageDestinationCreateWithData(data, UTType.png.identifier as CFString, 1, nil))
    CGImageDestinationAddImage(destination, try XCTUnwrap(context.makeImage()), nil)
    XCTAssertTrue(CGImageDestinationFinalize(destination))
    return data as Data
  }

  func testAnEightBitPngReportsEight() throws {
    XCTAssertEqual(pngBitDepth(try png(bitsPerComponent: 8)), 8)
  }

  func testASixteenBitPngIsNotEight() throws {
    XCTAssertEqual(pngBitDepth(try png(bitsPerComponent: 16)), 16)
  }

  func testWhatIsNotAPngHasNoDepth() {
    XCTAssertNil(pngBitDepth(Data()))
    XCTAssertNil(pngBitDepth(Data(repeating: 0, count: 64)))
    XCTAssertNil(pngBitDepth(Data("not a png at all, just text that is long enough".utf8)))
  }
}
