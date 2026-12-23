import UIKit

/// The windows of the app that a picture shows. An alert of React Native, a lock screen or a tool of the
/// app lives in a window of its own, with the rest of the app in view behind it.
@MainActor
enum AppWindows {
  /// From the one that lets nothing behind it be seen, which says how big the picture is, to the one in
  /// front. The keyboard and the other windows of UIKit are left out.
  static func shown() -> [UIWindow] {
    guard let key = ScreenCapture.keyWindow() else { return [] }
    guard let scene = key.windowScene else { return [key] }
    // Among the ones of a level UIKit does not say which is in front: the one that has the keyboard was
    // most likely brought there.
    let all = scene.windows.filter { isOwn($0) && ViewScan.shows($0) }.sorted { one, other in
      one.windowLevel == other.windowLevel ? other === key && one !== key : one.windowLevel < other.windowLevel
    }
    let area = scene.coordinateSpace.bounds
    func fills(_ window: UIWindow) -> Bool { holds(window.frame, area) }
    let base = all.lastIndex { fills($0) && isSolid($0) } ?? all.firstIndex(where: fills) ?? all.firstIndex(of: key)
    guard let base else { return [key] }
    // Some apps keep a clear one over everything, for what may come: it is not worth another copy.
    return [all[base]] + all[(base + 1)...].filter(showsSomething)
  }

  /// The one whose fingers, lists and screens are measured, among the ones that a picture shows: the one
  /// with the keyboard. The measures are in parts of the picture, so it has to be as big as that.
  static func measured(_ shown: [UIWindow]) -> UIWindow? {
    shown.first { $0.isKeyWindow && $0.bounds.size == shown[0].bounds.size } ?? shown.first
  }

  /// Whether a window is of the app, or of a library in it, and not one that UIKit puts there.
  static func isOwn(_ window: UIWindow) -> Bool {
    let kind = type(of: window)
    return kind == UIWindow.self || Bundle(for: kind) != uiKit
  }
  private static let uiKit = Bundle(for: UIWindow.self)

  /// From the points of a window to the ones of another. By way of the screen: straight from one to the
  /// other, UIKit forgets that a window can be turned or made smaller.
  static func place(of window: UIWindow, in base: UIWindow) -> CGAffineTransform {
    if window === base { return .identity }
    func seen(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
      base.convert(window.convert(CGPoint(x: x, y: y), to: nil), from: nil)
    }
    let (corner, across, down) = (seen(0, 0), seen(1, 0), seen(0, 1))
    return CGAffineTransform(
      a: across.x - corner.x, b: across.y - corner.y, c: down.x - corner.x, d: down.y - corner.y,
      tx: corner.x, ty: corner.y)
  }

  /// Whether nothing can be seen through a window.
  private static func isSolid(_ window: UIWindow) -> Bool {
    func isOpaque(_ view: UIView) -> Bool {
      !view.isHidden && view.alpha == 1 && (view.layer.presentation()?.opacity ?? 1) == 1
    }
    func hasColor(_ view: UIView) -> Bool { (view.backgroundColor?.cgColor.alpha ?? 0) >= 1 }
    guard isOpaque(window) else { return false }
    if hasColor(window) { return true }
    guard let page = window.rootViewController?.viewIfLoaded, page.window === window else { return false }
    return isOpaque(page) && hasColor(page) && holds(page.convert(page.bounds, to: window), window.bounds)
  }

  private static func showsSomething(_ window: UIWindow) -> Bool {
    func any(in view: UIView) -> Bool {
      view.subviews.contains { ViewScan.shows($0) && (paints($0) || any(in: $0)) }
    }
    return (window.backgroundColor?.cgColor.alpha ?? 0) > 0 || any(in: window)
  }
}
