import UIKit

/// Something of a list's content, to tell a list that moved from one whose offset changed together
/// with its content, and then nothing moves on screen: a pager that goes back to its middle page, a
/// chat that puts older messages above. Without this the viewer would draw the next picture away.
@MainActor
final class ListMark {
  /// How far a list goes on its own, in points, in the same frame in which its content is moved.
  private static let most: CGFloat = 40

  private weak var view: UIView?
  private var at = CGPoint.zero
  /// What goes along with the list all the time, as a header that stays at the top.
  private let pinned = NSHashTable<UIView>.weakObjects()

  var isSet: Bool { view != nil }

  func forget() { view = nil }

  /// The one it had is pinned: takes another.
  func change(in list: UIScrollView) {
    if let view { pinned.add(view) }
    set(in: list)
  }

  /// Takes the first thing around the middle of what the list shows that is not longer than the
  /// list: a row, a page. UIKit pins views of its own there, for the bars that the list goes under.
  func set(in list: UIScrollView) {
    let middle = CGPoint(x: list.bounds.midX, y: list.bounds.midY)
    var node: UIView = list
    view = nil
    for _ in 0..<8 {
      let point = node.convert(middle, from: list)
      let next = node.subviews.last {
        !$0.isHidden && $0.frame.contains(point) && !ViewKind.of($0).isSystem && !pinned.contains($0)
      }
      guard let next else { return }
      node = next
      if node.bounds.width <= list.bounds.width && node.bounds.height <= list.bounds.height { break }
    }
    view = node
    at = node.convert(node.bounds.origin, to: list)
  }

  /// How much the content went along with an offset that changes from one value to another; nil when
  /// it stayed where it was and the list did move. `exact` when the mark may be old: then only the
  /// same distance counts.
  func followed(from before: CGPoint, to after: CGPoint, in list: UIScrollView, exact: Bool) -> CGPoint? {
    guard let view, view.isDescendant(of: list) else { return nil }
    let now = view.convert(view.bounds.origin, to: list)
    let went = CGPoint(x: now.x - at.x, y: now.y - at.y)
    at = now
    let by = CGPoint(x: after.x - before.x, y: after.y - before.y)
    let far = hypot(went.x, went.y)
    let apart = hypot(by.x - went.x, by.y - went.y)
    guard far > 1, hypot(by.x, by.y) >= far / 2, apart < (exact ? 1 : Self.most) else { return nil }
    // Less than a point apart is only how each one was rounded.
    return apart < 1 ? by : went
  }
}
