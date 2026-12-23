import UIKit

/// The window already copied, with the boxes still to hide. It holds no view, only the bitmap and
/// numbers, so `finish` is safe on any queue and never touches what is on screen.
struct PendingShot: @unchecked Sendable {
  let copy: WindowCopy
  let bounds: CGRect
  /// Never changed after `snapshot` built it.
  let format: UIGraphicsImageRendererFormat
  let boxes: [CGRect]
  let nativeBoxes: [CGRect]
  let mark: NativeViewMark?
  let time: PictureTime
  /// What the capture cost the main thread.
  var mainMs = 0.0

  /// The picture with the masks painted over, once it has its final size; the bare picture when there
  /// is nothing to hide, and nil when there is no memory for it.
  func finish() -> UIImage? {
    guard let shot = copy.picture(bounds, as: format) else { return nil }
    if boxes.isEmpty && nativeBoxes.isEmpty { return shot }
    guard let picture = shot.cgImage else { return nil }
    let scale = format.scale
    // Whole pixels, so that a mask that ends inside of one leaves no edge.
    let hidden = boxes.compactMap {
      pixelRect($0, scale: scale, corner: bounds.origin, width: picture.width, height: picture.height)
    }
    // Every tone is known before anything is painted.
    let covers = placeholders(for: hidden, in: picture)
    return UIGraphicsImageRenderer(bounds: bounds, format: format).image { context in
      shot.draw(in: bounds)
      // Native views first: a `NabrilaMask` inside one still covers it entirely.
      if let mark { paintNativeViews(nativeBoxes, mark: mark, scale: scale, in: context.cgContext) }
      for (box, color) in covers {
        argbColor(color).setFill()
        context.fill(
          CGRect(
            x: bounds.minX + CGFloat(box.left) / scale, y: bounds.minY + CGFloat(box.top) / scale,
            width: CGFloat(box.right - box.left) / scale, height: CGFloat(box.bottom - box.top) / scale))
      }
    }
  }
}
