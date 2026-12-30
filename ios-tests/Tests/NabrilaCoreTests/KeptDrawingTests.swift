import CoreGraphics
import XCTest

@testable import NabrilaCore

/// An image of the size of a screen, in the colors the system hands over the window in, that counts what is
/// read of it and can change afterwards.
private final class Screen {
  static let (width, height) = (300, 600)
  static var bytes: Int { width * height * 4 }
  var read = 0
  /// Added to every channel: what another moment of the screen shows.
  var shift = 0
  /// The lines of pixels that show another moment, from the top.
  var changed = 0..<height

  /// It holds on to the screen for as long as somebody has it.
  func image() -> CGImage {
    var calls = CGDataProviderDirectCallbacks(
      version: 0, getBytePointer: nil, releaseBytePointer: nil,
      getBytesAtPosition: { info, buffer, position, count in
        let screen = Unmanaged<Screen>.fromOpaque(info!).takeUnretainedValue()
        screen.read += count
        let out = buffer.assumingMemoryBound(to: UInt8.self)
        for i in 0..<count {
          let at = Int(position) + i
          // Bands of 20 lines, a slope across and no transparency.
          let (line, column) = (at / (Screen.width * 4), at % (Screen.width * 4) / 4)
          out[i] = at % 4 == 3 ? 255 : UInt8((line / 20 * 37 + column / 4 + (screen.changed.contains(line) ? screen.shift : 0)) % 256)
        }
        return count
      }, releaseInfo: { Unmanaged<Screen>.fromOpaque($0!).release() })
    let provider = CGDataProvider(directInfo: Unmanaged.passRetained(self).toOpaque(), size: off_t(Self.bytes), callbacks: &calls)!
    return CGImage(
      width: Self.width, height: Self.height, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: Self.width * 4,
      space: CGColorSpace(name: CGColorSpace.extendedSRGB)!,
      bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue),
      provider: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent)!
  }
}

final class KeptDrawingTests: XCTestCase {
  /// The window at two pixels per point, as UIKit draws it: from the top.
  private let size = CGSize(width: 150, height: 300)

  private func paint(_ image: CGImage, in context: CGContext) {
    context.saveGState()
    context.translateBy(x: 0, y: size.height)
    context.scaleBy(x: 1, y: -1)
    context.draw(image, in: CGRect(origin: .zero, size: size))
    context.restoreGState()
  }

  private func keep(_ screen: Screen, hiding hidden: [CGRect] = []) -> KeptDrawing? {
    KeptDrawing(size: size, scale: 2, hiding: hidden) {
      paint(screen.image(), in: $0)
      return true
    }
  }

  private func picture(scale: CGFloat = 1, _ draw: (CGContext) -> Void) -> CGImage {
    let (width, height) = (ceil(size.width * scale), ceil(size.height * scale))
    let context = CGContext(
      data: nil, width: Int(width), height: Int(height), bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!,
      bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    context.interpolationQuality = .high
    context.translateBy(x: 0, y: height)
    context.scaleBy(x: scale, y: -scale)
    draw(context)
    return context.makeImage()!
  }

  func testKeepsTheDrawingWithoutConvertingIt() throws {
    let drawn = Screen()
    _ = picture { paint(drawn.image(), in: $0) }
    XCTAssertGreaterThanOrEqual(drawn.read, Screen.bytes, "to draw it reads all of it")

    let screen = Screen()
    let kept = try XCTUnwrap(keep(screen))
    // The lines that are looked at, and not much around them.
    XCTAssertLessThan(screen.read, Screen.bytes / 10, "the main thread waits for what is read here")
    XCTAssertTrue(kept.isHeld)
    _ = picture { XCTAssertTrue(kept.draw(in: $0)) }
    XCTAssertGreaterThanOrEqual(screen.read, Screen.bytes)
  }

  func testGivesTheSamePictureAsDrawingIt() throws {
    let screen = Screen()
    let kept = try XCTUnwrap(keep(screen))
    let made = picture { XCTAssertTrue(kept.draw(in: $0)) }
    XCTAssertTrue(isSamePicture(made, picture { paint(screen.image(), in: $0) }))
  }

  /// 393 points at 1.5 pixels are 589.5: most iPhones end inside a pixel.
  func testGivesTheSameEdgeInsideAPixel() throws {
    for scale in [1.503, 1.33, 0.77] {
      let screen = Screen()
      let kept = try XCTUnwrap(keep(screen))
      let made = picture(scale: scale) { XCTAssertTrue(kept.draw(in: $0)) }
      XCTAssertTrue(isSamePicture(made, picture(scale: scale) { paint(screen.image(), in: $0) }), "at \(scale)")
    }
  }

  func testIsDrawnOnceAndLetsGoOfTheImage() throws {
    weak var image: Screen?
    let kept = try autoreleasepool {
      let screen = Screen()
      image = screen
      return try XCTUnwrap(keep(screen))
    }
    XCTAssertNotNil(image)
    autoreleasepool { _ = picture { XCTAssertTrue(kept.draw(in: $0)) } }
    XCTAssertFalse(kept.isHeld)
    XCTAssertNil(image, "it weighs as much as the whole screen")
    _ = picture { XCTAssertFalse(kept.draw(in: $0)) }
  }

  func testAnImageThatChangedAfterwardsIsNotGood() throws {
    let screen = Screen()
    let kept = try XCTUnwrap(keep(screen))
    // The app moved on, and the masks were measured before.
    screen.shift = 60
    _ = picture { XCTAssertFalse(kept.draw(in: $0)) }
  }

  /// Something small that is hidden moved on, between two of the lines that are looked at everywhere.
  func testWhatChangedInAHiddenPlaceIsNotGood() throws {
    // At two pixels per point; the lines everywhere are 18 and 56 pixels from the top.
    let place = CGRect(x: 40, y: 11, width: 50, height: 14)
    for changed in [22..<50, 30..<44, 22..<23, 49..<50] {
      let screen = Screen()
      let (without, with) = (try XCTUnwrap(keep(screen)), try XCTUnwrap(keep(screen, hiding: [place])))
      (screen.shift, screen.changed) = (60, changed)
      _ = picture { XCTAssertTrue(without.draw(in: $0), "the lines everywhere do not see \(changed)") }
      _ = picture { XCTAssertFalse(with.draw(in: $0), "\(changed)") }
    }
  }

  func testLooksAtEveryHiddenPlaceOnce() {
    func rows(_ hidden: [CGRect]) -> [Int] { KeptDrawing.rows(for: hidden, width: 300, height: 600, scale: 2) }
    let everywhere = rows([])
    XCTAssertEqual(everywhere.count, KeptDrawing.lines)
    let one = CGRect(x: 10, y: 100, width: 30, height: 40)
    let beside = CGRect(x: 90, y: 100, width: 30, height: 40)
    // Side by side they share their lines.
    XCTAssertEqual(rows([one]), rows([one, beside, one]))
    // None is further from the next than the smallest text is tall, and both edges are looked at.
    let inside = rows([one]).filter { (200..<280).contains($0) }
    XCTAssertEqual([inside.first, inside.last], [200, 279])
    XCTAssertTrue(zip(inside, inside.dropFirst()).allSatisfy { $1 - $0 <= 12 }, "\(inside)")
    // What is out of the picture has none, and what cannot be measured is everywhere.
    XCTAssertEqual(rows([CGRect(x: 0, y: 900, width: 30, height: 40)]), everywhere)
    XCTAssertLessThanOrEqual(rows([.infinite]).count, 600 / 12 + 2 + KeptDrawing.lines)
    XCTAssertGreaterThanOrEqual(rows([.infinite]).count, 600 / 12)
  }

  func testThereIsNoneWhenNothingWasDrawn() {
    XCTAssertNil(KeptDrawing(size: size, scale: 2) { _ in false })
    XCTAssertNil(KeptDrawing(size: .zero, scale: 2) { _ in true })
  }

  // What proves that a kept drawing is right.

  func testOnlyTheSamePictureProvesIt() {
    let screen = Screen()
    let right = picture { paint(screen.image(), in: $0) }
    let trial = KeptTrial()
    trial.compare(right, with: right)
    XCTAssertEqual(trial.proofs, 1)
    // Black, half drawn, or of another moment.
    trial.compare(picture { _ in }, with: right)
    trial.compare(
      picture {
        $0.clip(to: CGRect(x: 0, y: 0, width: 150, height: 280))
        paint(screen.image(), in: $0)
      }, with: right)
    let later = Screen()
    later.shift = 8
    trial.compare(picture { paint(later.image(), in: $0) }, with: right)
    trial.compare(nil, with: right)
    XCTAssertEqual(trial.proofs, 1)
    XCTAssertFalse(trial.isBroken)
  }

  func testAPictureOfOneToneProvesNothing() {
    let blank = picture {
      $0.setFillColor(red: 1, green: 1, blue: 1, alpha: 1)
      $0.fill(CGRect(origin: .zero, size: size))
    }
    XCTAssertFalse(isSamePicture(blank, blank))
  }
}
