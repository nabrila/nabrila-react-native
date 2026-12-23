import CoreGraphics
import XCTest

@testable import NabrilaCore

final class MaskPainterTests: XCTestCase {
  private let light = MaskTokens.lightPlaceholder
  private let dark = MaskTokens.darkPlaceholder

  /// A picture of 100 by 200 in one gray, with others painted on it, counted from the top.
  private func picture(_ ground: CGFloat, _ painted: [(box: PixelRect, gray: CGFloat)] = []) -> CGImage {
    let context = CGContext(
      data: nil, width: 100, height: 200, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!,
      bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    for (box, gray) in [(PixelRect(left: 0, top: 0, right: 100, bottom: 200), ground)] + painted {
      context.setFillColor(CGColor(red: gray, green: gray, blue: gray, alpha: 1))
      context.fill(CGRect(x: box.left, y: 200 - box.bottom, width: box.right - box.left, height: box.bottom - box.top))
    }
    return context.makeImage()!
  }

  private func tones(_ boxes: [PixelRect], in picture: CGImage) -> [UInt32] {
    let found = Dictionary(uniqueKeysWithValues: placeholders(for: boxes, in: picture).map { ($0.box, $0.color) })
    return boxes.compactMap { found[$0] }
  }

  private let keys = (0..<3).map { PixelRect(left: 10, top: 20 + $0 * 40, right: 60, bottom: 50 + $0 * 40) }

  func testTheToneNeverSaysWhichKeyIsLit() {
    for lit in 0..<3 {
      XCTAssertEqual(tones(keys, in: picture(0.1, [(keys[lit], 1)])), [dark, dark, dark], "a page in the dark")
      XCTAssertEqual(tones(keys, in: picture(0.9, [(keys[lit], 0)])), [light, light, light], "and one in the light")
    }
  }

  func testEachOneTakesTheToneOfWhatIsAroundItCountingFromTheTop() {
    let top = PixelRect(left: 0, top: 0, right: 100, bottom: 100)
    let boxes = [PixelRect(left: 20, top: 20, right: 80, bottom: 60), PixelRect(left: 20, top: 140, right: 80, bottom: 180)]
    XCTAssertEqual(tones(boxes, in: picture(0, [(top, 1)])), [light, dark])
    XCTAssertEqual(tones(boxes, in: picture(1, [(top, 0)])), [dark, light])
  }

  func testAnEdgeThatBlursIntoTheNextPixelDoesNotCount() {
    let blurred = PixelRect(left: 9, top: 19, right: 61, bottom: 51)
    XCTAssertEqual(tones([keys[0]], in: picture(0, [(blurred, 1)])), [dark])
  }

  func testWhatIsHiddenBesideItIsNotReadEither() {
    // All around the small one is another that is hidden, and only the rest of the picture says something.
    let around = PixelRect(left: 5, top: 15, right: 65, bottom: 55)
    XCTAssertEqual(tones([keys[0], around], in: picture(0, [(around, 1)])), [dark, dark])
  }

  func testWithNothingLeftToSeeItIsTheLightOne() {
    let whole = PixelRect(left: 0, top: 0, right: 100, bottom: 200)
    XCTAssertEqual(tones([whole, keys[0]], in: picture(0)), [light, light])
    XCTAssertTrue(placeholders(for: [], in: picture(0)).isEmpty)
  }

  func testTheBiggerOnesArePaintedLast() {
    let around = PixelRect(left: 5, top: 15, right: 65, bottom: 55)
    XCTAssertEqual(placeholders(for: [around, keys[0]], in: picture(0)).map(\.box), [keys[0], around])
  }

  func testABoxTakesEveryPixelThatItTouches() {
    func pixels(_ box: CGRect, scale: CGFloat = 1.5, corner: CGPoint = .zero) -> PixelRect? {
      pixelRect(box, scale: scale, corner: corner, width: 585, height: 1266)
    }
    XCTAssertEqual(pixels(CGRect(x: 10.1, y: 20, width: 10, height: 5)), PixelRect(left: 15, top: 30, right: 31, bottom: 38))
    XCTAssertEqual(pixels(CGRect(x: -50, y: 840, width: 60, height: 90)), PixelRect(left: 0, top: 1260, right: 15, bottom: 1266))
    XCTAssertEqual(
      pixels(CGRect(x: 10, y: 20, width: 10, height: 10), corner: CGPoint(x: 10, y: 10)), PixelRect(left: 0, top: 15, right: 15, bottom: 30))
    XCTAssertNil(pixels(CGRect(x: 400, y: 0, width: 10, height: 10)), "out of the picture")
    XCTAssertNil(pixels(CGRect(x: 10, y: 10, width: 0, height: 0)), "nothing of it")
  }

  func testOneThatCannotBeMeasuredCoversThePicture() {
    let whole = PixelRect(left: 0, top: 0, right: 100, bottom: 200)
    for odd in [CGRect.infinite, CGRect(x: CGFloat.nan, y: CGFloat.nan, width: 1, height: 1)] {
      for scale in [1, 1.5, 2, 3] as [CGFloat] {
        XCTAssertEqual(pixelRect(odd, scale: scale, corner: .zero, width: 100, height: 200), whole)
      }
    }
  }
}
