import CoreGraphics
import Foundation

/// A drawing kept as it was drawn, to be made into pixels later and on another queue. The system hands
/// over the window in colors that no bitmap of 8 bits has, so to draw it into one converts the whole
/// screen while the main thread waits. A layer of a PDF context only holds on to the image.
///
/// Apple does not promise that it holds on to it, nor that nothing changes in it meanwhile. If it converts
/// after all, it costs more, and `CopyChoice` picks another way. The rest is looked at: `KeptTrial` compares
/// the first ones with a copy of the same instant, and each one is only good while a few of its lines are
/// the same as when it was drawn, for the masks are of that instant too.
final class KeptDrawing: @unchecked Sendable {
  /// Lines of one pixel that are looked at in every picture, from top to bottom.
  static let lines = 16
  /// Points from one line to the next where something is hidden: the digits of a text of 9 points are
  /// taller, so none fits in between.
  private static let hiddenStep: CGFloat = 6
  /// Points around the drawing. A picture that ends inside a pixel has a soft edge, and the edges of the
  /// layer and of the image in it would soften it again: neither may be where that one is.
  private static let margin: CGFloat = 2

  private let size: CGSize
  private let scale: CGFloat
  private let rows: [Int]
  private let lock = NSLock()
  private var layer: CGLayer?
  private let seen: [UInt8]

  /// `paint` draws in points, counted from the top, and says whether it drew. Nil when it did not, or when
  /// there is no memory for it. `scale` is that of the image that it draws. `hidden` are the places that
  /// will be covered, as they are now: what is in them must not move out of them meanwhile.
  init?(size: CGSize, scale: CGFloat, hiding hidden: [CGRect] = [], paint: (CGContext) -> Bool) {
    var page = CGRect(x: 0, y: 0, width: size.width + 2 * Self.margin, height: size.height + 2 * Self.margin)
    guard size.width >= 1, size.height >= 1, let nowhere = CGDataConsumer(data: NSMutableData()),
      let pdf = CGContext(consumer: nowhere, mediaBox: &page, nil),
      let layer = CGLayer(pdf, size: page.size, auxiliaryInfo: nil), let context = layer.context
    else { return nil }
    context.setShouldAntialias(false)
    context.translateBy(x: Self.margin, y: Self.margin + size.height)
    context.scaleBy(x: 1, y: -1)
    let rows = Self.rows(for: hidden, width: Int(size.width * scale), height: Int(size.height * scale), scale: scale)
    guard paint(context), let seen = Self.look(at: layer, rows, size, scale) else { return nil }
    self.size = size
    self.scale = scale
    self.rows = rows
    self.layer = layer
    self.seen = seen
  }

  /// Whether it still holds its image, which weighs as much as the whole screen.
  var isHeld: Bool {
    lock.lock()
    defer { lock.unlock() }
    return layer != nil
  }

  /// Draws it, only once, in points counted from the top, and lets go of it. False when it was drawn
  /// before or when it is no longer what it was: then what `context` has is good for nothing.
  func draw(in context: CGContext) -> Bool {
    guard let layer = take() else { return false }
    context.saveGState()
    context.translateBy(x: 0, y: size.height)
    context.scaleBy(x: 1, y: -1)
    context.draw(layer, at: CGPoint(x: -Self.margin, y: -Self.margin))
    context.restoreGState()
    // After it, so that a change halfway counts too.
    return Self.look(at: layer, rows, size, scale) == seen
  }

  private func take() -> CGLayer? {
    lock.lock()
    defer { lock.unlock() }
    defer { layer = nil }
    return layer
  }

  /// The lines of pixels to look at, from the top: some everywhere, and where something is hidden enough of
  /// them for nothing to leave its place unseen. Each one goes from side to side, which costs the same as a
  /// short one, so that places side by side share theirs, and the height of the screen says how many there
  /// can be.
  static func rows(for hidden: [CGRect], width: Int, height: Int, scale: CGFloat) -> [Int] {
    var rows = Set((0..<lines).map { (2 * $0 + 1) * height / (2 * lines) })
    let step = max(Int(hiddenStep * scale), 1)
    for box in hidden {
      guard let place = pixelRect(box, scale: scale, corner: .zero, width: width, height: height) else { continue }
      // Its edges too: what is the same all the way down, as a bar code, only shows there that it moved.
      rows.formUnion([place.top, place.bottom - 1])
      // At the same heights for all of them.
      rows.formUnion(stride(from: (place.top + step - 1) / step * step, to: place.bottom, by: step))
    }
    return rows.sorted()
  }

  /// A few lines of it, at its own scale: only they are converted.
  private static func look(at layer: CGLayer, _ rows: [Int], _ size: CGSize, _ scale: CGFloat) -> [UInt8]? {
    let (width, height) = (Int(size.width * scale), Int(size.height * scale))
    guard
      let context = CGContext(
        data: nil, width: width, height: rows.count, bitsPerComponent: 8, bytesPerRow: width * 4,
        space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue),
      let data = context.data
    else { return nil }
    context.interpolationQuality = .none
    for (line, row) in rows.enumerated() {
      context.saveGState()
      context.clip(to: CGRect(x: 0, y: line, width: width, height: 1))
      context.translateBy(x: 0, y: CGFloat(line - (height - 1 - row)))
      context.scaleBy(x: scale, y: scale)
      context.draw(layer, at: CGPoint(x: -margin, y: -margin))
      context.restoreGState()
    }
    return Array(UnsafeRawBufferPointer(start: data, count: width * 4 * rows.count))
  }
}

/// What is found out, on the queue where the pictures are made, about the drawings that were kept. The main
/// thread asks before it copies the window again.
final class KeptTrial: @unchecked Sendable {
  private let lock = NSLock()
  private var right = 0
  private var broken = false

  /// Pictures that came out equal to the ones that the system made of the same instant.
  var proofs: Int {
    lock.lock()
    defer { lock.unlock() }
    return right
  }

  /// One of them was no longer what had been drawn: none can be trusted.
  var isBroken: Bool {
    lock.lock()
    defer { lock.unlock() }
    return broken
  }

  func broke() {
    lock.lock()
    defer { lock.unlock() }
    broken = true
  }

  /// One picture made both ways, or nil when there was no memory for it.
  func compare(_ picture: CGImage?, with reference: CGImage?) {
    guard let picture, let reference, isSamePicture(picture, reference) else { return }
    lock.lock()
    defer { lock.unlock() }
    right += 1
  }
}

/// Whether two pictures show the same, pixel by pixel. One of a single tone proves nothing: it is also what
/// comes out when nothing gets drawn.
func isSamePicture(_ one: CGImage, _ other: CGImage) -> Bool {
  /// How far apart one channel can be, of 255: what rounding the colors twice does.
  let most = 3
  func pixels(_ image: CGImage) -> [UInt8]? {
    var bytes = [UInt8](repeating: 0, count: image.width * image.height * 4)
    let isDrawn = bytes.withUnsafeMutableBytes { bytes in
      guard
        let context = CGContext(
          data: bytes.baseAddress, width: image.width, height: image.height, bitsPerComponent: 8,
          bytesPerRow: image.width * 4, space: CGColorSpaceCreateDeviceRGB(),
          bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
      else { return false }
      context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
      return true
    }
    return isDrawn ? bytes : nil
  }
  guard one.width == other.width, one.height == other.height, let a = pixels(one), let b = pixels(other) else {
    return false
  }
  var (least, greatest) = (UInt8.max, UInt8.min)
  for i in a.indices where i % 4 != 3 {
    if abs(Int(a[i]) - Int(b[i])) > most { return false }
    least = min(least, b[i])
    greatest = max(greatest, b[i])
  }
  return greatest > least && greatest - least > 32
}
