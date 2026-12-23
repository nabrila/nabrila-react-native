import UIKit

/// Whether a view paints something of its own that is seen, whatever it holds: a color, a picture, a text,
/// a gradient, a video, a map.
@MainActor
func paints(_ view: UIView) -> Bool {
  // One that is nearly clear only catches the fingers.
  (view.backgroundColor?.cgColor.alpha ?? 0) >= 0.05 || view.layer.contents != nil || hasLayersOfItsOwn(view)
}

@MainActor
func hasLayersOfItsOwn(_ view: UIView) -> Bool {
  type(of: view.layer) != CALayer.self || (view.layer.sublayers?.count ?? 0) > view.subviews.count
}

/// Whether `view`, or something in it, paints at `spot`, in points of the window. One that lets the fingers
/// through only decorates what is behind it, and does not count.
@MainActor
func isPainted(_ view: UIView, at spot: CGPoint, in window: UIWindow) -> Bool {
  // Pictures and texts let them through unless they are told not to.
  guard ViewScan.shows(view), view.isUserInteractionEnabled || view is UIImageView || view is UILabel else { return false }
  let isInside = view.bounds.contains(view.convert(spot, from: window))
  if isInside && view !== window && paints(view) { return true }
  return (isInside || !view.clipsToBounds) && view.subviews.contains { isPainted($0, at: spot, in: window) }
}

/// Whether something of its window is painted there in front of `view`. The app is not asked, as when a
/// finger lands: it would take that for a touch.
@MainActor
func isPaintedOver(_ view: UIView, at spot: CGPoint, in window: UIWindow) -> Bool {
  sequence(first: view, next: \.superview).contains { view in
    view.superview?.subviews.drop { $0 !== view }.dropFirst().contains { isPainted($0, at: spot, in: window) } ?? false
  }
}
