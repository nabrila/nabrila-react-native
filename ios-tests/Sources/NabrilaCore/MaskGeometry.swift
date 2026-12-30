import CoreGraphics
import Foundation

/// The name an app gives a view (`nativeID` or `accessibilityLabel`) to hide it in captures.
let maskName = "nabrila-mask"

/// The `nativeID` of the screens of the report (`REPORT_ID` in JavaScript).
let reportName = "nabrila-report"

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

/// What shows of a box inside of something that cuts it to `hole`; nil when nothing does. One that
/// cannot be measured stays as it is, for whoever asks to be careful with it.
func shownPart(of box: CGRect, in hole: CGRect) -> CGRect? {
  isMeasured(box) && isMeasured(hole) ? maskRect(box, in: hole) : box
}

private func isMeasured(_ box: CGRect) -> Bool {
  [box.origin.x, box.origin.y, box.size.width, box.size.height].allSatisfy(\.isFinite)
}

/// Whether the whole of `inner` is inside `outer`, but for what rounding does to the edges.
func holds(_ outer: CGRect, _ inner: CGRect) -> Bool {
  outer.insetBy(dx: -0.01, dy: -0.01).contains(inner)
}

/// The box that hides a view whose on-screen (presentation) box is not where its model says: both.
/// At rest the two match and the model box is used as it is. Where one sees nothing, the other counts.
func coveringBox(model: CGRect?, presentation: CGRect?) -> CGRect? {
  guard let model, let presentation else { return model ?? presentation }
  let pairs = [
    (model.minX, presentation.minX), (model.minY, presentation.minY),
    (model.width, presentation.width), (model.height, presentation.height),
  ]
  return pairs.allSatisfy { abs($0 - $1) < 0.01 } ? model : model.union(presentation)
}

/// Whether a finger that went straight from `a` to `b` was on `box`. One that cannot be measured
/// counts: no trace is better than a leak.
func wentOver(_ box: CGRect, from a: CGPoint, to b: CGPoint) -> Bool {
  guard isMeasured(box), [a.x, a.y, b.x, b.y].allSatisfy(\.isFinite) else { return true }
  if box.isEmpty { return false }
  // The part of the way between the left and right sides that is also between the top and the bottom.
  var (first, last): (CGFloat, CGFloat) = (0, 1)
  for (from, by, low, high) in [(a.x, b.x - a.x, box.minX, box.maxX), (a.y, b.y - a.y, box.minY, box.maxY)] {
    if by == 0 {
      if from < low || from > high { return false }
      continue
    }
    let (one, other) = ((low - from) / by, (high - from) / by)
    first = max(first, min(one, other))
    last = min(last, max(one, other))
  }
  return first <= last
}

/// How long a capture holds back while a screen is moving: it tries again every `stepMs` until it
/// has been held for `limitMs`.
struct TransitionHold {
  let stepMs: Int
  let limitMs: Int
  private var sinceMs: Int?

  init(stepMs: Int, limitMs: Int) {
    self.stepMs = stepMs
    self.limitMs = limitMs
  }

  func isOver(nowMs: Int) -> Bool { sinceMs.map { nowMs - $0 >= limitMs } ?? false }

  /// Milliseconds to wait before trying again; nil once held for `limitMs`.
  mutating func retry(nowMs: Int) -> Int? {
    sinceMs = sinceMs ?? nowMs
    return isOver(nowMs: nowMs) ? nil : stepMs
  }

  mutating func clear() { sinceMs = nil }
}

/// A clock that never jumps, for `TransitionHold`.
func uptimeMs() -> Int { Int(DispatchTime.now().uptimeNanoseconds / 1_000_000) }

/// The clock of the pictures and of the report.
func epochMs() -> Int { Int(Date().timeIntervalSince1970 * 1000) }
