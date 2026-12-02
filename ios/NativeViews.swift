import AVFoundation
import MapKit
import UIKit
import WebKit

/// How a native view (map, web view, video player) is marked in a picture: a light veil, a dashed
/// edge and a short `text`. The colors (0xAARRGGBB) and the text come from the shared tokens and
/// strings, through `setNativeViewMark`; the same mark the Flutter SDK paints.
struct NativeViewMark {
  let veil: UInt32
  let edge: UInt32
  let label: UInt32
  let labelBackground: UInt32
  let text: String
}

/// Web views, maps, and any view that shows video (its layer, or one of its sublayers, is an
/// `AVPlayerLayer`).
@MainActor
func isNativeView(_ view: UIView) -> Bool {
  if view is WKWebView || view is MKMapView { return true }
  if view.layer is AVPlayerLayer { return true }
  return view.layer.sublayers?.contains { $0 is AVPlayerLayer } ?? false
}

/// Width of the dashed edge for a picture that shows one point as `scale` pixels.
func markStrokeWidth(scale: CGFloat) -> CGFloat { min(max(2 * scale, 1), 4) }

/// The label is written only when it fits with room around it (sizes in points).
func markLabelFits(size: CGSize) -> Bool { size.width > 80 && size.height > 28 }

func argbColor(_ argb: UInt32) -> UIColor {
  UIColor(
    red: CGFloat((argb >> 16) & 0xff) / 255, green: CGFloat((argb >> 8) & 0xff) / 255,
    blue: CGFloat(argb & 0xff) / 255, alpha: CGFloat((argb >> 24) & 0xff) / 255)
}

/// Paints the mark over each box (points of the window); `scale` is the picture's pixels per point.
func paintNativeViews(_ boxes: [CGRect], mark: NativeViewMark, scale: CGFloat, in context: CGContext) {
  let stroke = markStrokeWidth(scale: scale) / scale
  for box in boxes {
    context.setFillColor(argbColor(mark.veil).cgColor)
    context.fill(box)
    context.saveGState()
    context.setStrokeColor(argbColor(mark.edge).cgColor)
    context.setLineWidth(stroke)
    context.setLineDash(phase: 0, lengths: [stroke * 4, stroke * 4])
    context.stroke(box.insetBy(dx: stroke / 2, dy: stroke / 2))
    context.restoreGState()
    if !mark.text.isEmpty && markLabelFits(size: box.size) { paintLabel(box, mark: mark) }
  }
}

private func paintLabel(_ box: CGRect, mark: NativeViewMark) {
  let attributes: [NSAttributedString.Key: Any] = [
    .font: UIFont.systemFont(ofSize: 12), .foregroundColor: argbColor(mark.label),
  ]
  let room = box.width - 24
  let size = (mark.text as NSString).size(withAttributes: attributes)
  let pill = CGRect(x: box.minX + 6, y: box.minY + 6, width: min(size.width, room) + 12, height: size.height + 6)
  argbColor(mark.labelBackground).setFill()
  UIBezierPath(roundedRect: pill, cornerRadius: 6).fill()
  let paragraph = NSMutableParagraphStyle()
  paragraph.lineBreakMode = .byTruncatingTail
  var text = attributes
  text[.paragraphStyle] = paragraph
  (mark.text as NSString).draw(in: CGRect(x: pill.minX + 6, y: pill.minY + 3, width: pill.width - 12, height: size.height), withAttributes: text)
}
