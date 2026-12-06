import CoreGraphics

/// The name an app gives a view (`nativeID` or `accessibilityLabel`) to hide it in captures.
let maskName = "nabrila-mask"

/// The scale of a capture: the screen's own, lowered so the longest side stays within `maxSide`
/// pixels, never enlarged.
func captureScale(size: CGSize, screenScale: CGFloat, maxSide: CGFloat) -> CGFloat {
  let longest = max(size.width, size.height)
  guard maxSide > 0, longest > 0 else { return screenScale }
  return min(screenScale, maxSide / longest)
}

/// A view's box in the window (points) cut to the picture. Nil when nothing of it is inside, so a
/// view scrolled away paints nothing.
func maskRect(_ box: CGRect, in picture: CGRect) -> CGRect? {
  let rect = box.intersection(picture)
  return rect.isNull || rect.width <= 0 || rect.height <= 0 ? nil : rect
}

/// Light areas get the light placeholder and dark ones the dark one (mean brightness 0...255).
func placeholderColor(meanLuma: Double) -> UInt32 {
  meanLuma >= 128 ? MaskTokens.lightPlaceholder : MaskTokens.darkPlaceholder
}
