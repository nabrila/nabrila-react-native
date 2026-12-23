import CoreGraphics

/// A box in pixels of a picture, counted from its top left corner.
struct PixelRect: Hashable {
  let left: Int
  let top: Int
  let right: Int
  let bottom: Int

  var area: Int { (right - left) * (bottom - top) }
}

/// The pixels that a box touches, for a picture of `width` by `height` that shows one point as `scale` of
/// them; `corner` is the point at its top left. Whole pixels, so that no edge is left half covered. Nil
/// when none of them is in the picture. A side that cannot be measured is taken to be past the picture.
func pixelRect(_ box: CGRect, scale: CGFloat, corner: CGPoint, width: Int, height: Int) -> PixelRect? {
  func first(_ side: CGFloat, _ most: Int) -> Int {
    let pixel = (side * scale).rounded(.down)
    return pixel.isNaN ? 0 : Int(min(max(pixel, 0), CGFloat(most)))
  }
  func last(_ side: CGFloat, _ most: Int) -> Int {
    let pixel = (side * scale).rounded(.up)
    return pixel.isNaN ? most : Int(min(max(pixel, 0), CGFloat(most)))
  }
  let rect = PixelRect(
    left: first(box.minX - corner.x, width), top: first(box.minY - corner.y, height),
    right: last(box.maxX - corner.x, width), bottom: last(box.maxY - corner.y, height))
  return rect.right > rect.left && rect.bottom > rect.top ? rect : nil
}

/// What to paint over a picture to hide `boxes`, in this order, and in which color (0xAARRGGBB). The tone of
/// each one comes from what is around it, never from what is in it: that of a key that is lit would tell
/// which one it is.
func placeholders(for boxes: [PixelRect], in picture: CGImage) -> [(box: PixelRect, color: UInt32)] {
  if boxes.isEmpty { return [] }
  // The bigger ones last: one inside of another could get another tone, and its shape would show.
  let sorted = boxes.sorted { $0.area < $1.area }
  let light = placeholderColor(meanLuma: 255)
  guard let seen = SeenPixels(picture, without: sorted) else { return sorted.map { ($0, light) } }
  // The whole picture says it when all that is around a box is hidden too.
  lazy var everywhere = seen.brightness(seen.everyFewRows)
  return sorted.map { box in
    let mean = seen.brightness(seen.around(box)) ?? everywhere
    return (box, mean.map(placeholderColor) ?? light)
  }
}

/// A copy of a picture where what has to be hidden is left clear, so that nobody reads it.
private final class SeenPixels {
  /// How far from a box the line that says what is around it goes: its edge blurs into the next pixel.
  private static let gap = 2

  let width: Int
  let height: Int
  private let context: CGContext
  private let pixels: UnsafePointer<UInt8>

  /// Nil when there is no memory for it.
  init?(_ picture: CGImage, without boxes: [PixelRect]) {
    guard
      let context = CGContext(
        data: nil, width: picture.width, height: picture.height, bitsPerComponent: 8, bytesPerRow: 0,
        space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue),
      let data = context.data
    else { return nil }
    (width, height) = (picture.width, picture.height)
    self.context = context
    pixels = UnsafePointer(data.assumingMemoryBound(to: UInt8.self))
    context.draw(picture, in: CGRect(x: 0, y: 0, width: width, height: height))
    // Core Graphics counts from the bottom.
    for box in boxes {
      context.clear(CGRect(x: box.left, y: height - box.bottom, width: box.right - box.left, height: box.bottom - box.top))
    }
  }

  /// The lines, one pixel wide, that go around a box; the ones that fall out of the picture are not there.
  func around(_ box: PixelRect) -> [PixelRect] {
    let (above, below) = (box.top - Self.gap, box.bottom + Self.gap - 1)
    let (before, after) = (box.left - Self.gap, box.right + Self.gap - 1)
    return [
      PixelRect(left: box.left, top: above, right: box.right, bottom: above + 1),
      PixelRect(left: box.left, top: below, right: box.right, bottom: below + 1),
      PixelRect(left: before, top: box.top, right: before + 1, bottom: box.bottom),
      PixelRect(left: after, top: box.top, right: after + 1, bottom: box.bottom),
    ].filter { $0.left >= 0 && $0.top >= 0 && $0.right <= width && $0.bottom <= height }
  }

  var everyFewRows: [PixelRect] {
    stride(from: 0, to: height, by: 8).map { PixelRect(left: 0, top: $0, right: width, bottom: $0 + 1) }
  }

  /// How bright what is not hidden is in `lines`, 0...255; nil when all of it is.
  func brightness(_ lines: [PixelRect]) -> Double? {
    var (sum, count) = (0, 0)
    for line in lines {
      for y in line.top..<line.bottom {
        let row = pixels + y * context.bytesPerRow
        for x in line.left..<line.right where row[x * 4 + 3] != 0 {
          sum += 299 * Int(row[x * 4]) + 587 * Int(row[x * 4 + 1]) + 114 * Int(row[x * 4 + 2])
          count += 1
        }
      }
    }
    return count == 0 ? nil : Double(sum) / 1000 / Double(count)
  }
}
