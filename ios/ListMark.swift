import UIKit

/// Something of a list's content, to tell a list that moved from one whose offset changed together
/// with its content, and then nothing moves on screen: a pager that goes back to its middle page, a
/// chat that puts older messages above. Without this the viewer would draw the next picture away.
@MainActor
final class ListMark {
  /// How far a list goes on its own, in points, in the same frame in which its content is moved.
  private static let most: CGFloat = 40

  @MainActor private final class Mark {
    weak var view: UIView?
    var at: CGPoint

    init(_ view: UIView, in list: UIScrollView) {
      self.view = view
      at = view.convert(view.bounds.origin, to: list)
    }
  }

  private var marks: [Mark] = []
  /// What goes along with the list all the time, as a header that stays at the top.
  private let pinned = NSHashTable<UIView>.weakObjects()

  var isSet: Bool { marks.contains { $0.view != nil } }

  func forget() { marks.removeAll() }

  /// The one it had is pinned: takes another.
  func change(in list: UIScrollView) {
    for mark in marks { if let view = mark.view { pinned.add(view) } }
    set(in: list)
  }

  /// Three distinct rows vote, so a pinned header at the middle cannot speak for the list.
  func set(in list: UIScrollView) {
    forget()
    for part: CGFloat in [0.5, 0.25, 0.75] {
      let point = CGPoint(x: list.bounds.minX + part * list.bounds.width, y: list.bounds.minY + part * list.bounds.height)
      if let row = row(at: point, in: list), !marks.contains(where: { $0.view === row }) {
        marks.append(Mark(row, in: list))
      }
    }
  }

  private func row(at middle: CGPoint, in list: UIScrollView) -> UIView? {
    var node: UIView = list
    for _ in 0..<8 {
      let point = node.convert(middle, from: list)
      let next = node.subviews.last {
        !$0.isHidden && $0.frame.contains(point) && !ViewKind.of($0).isSystem && !pinned.contains($0)
      }
      guard let next else { return nil }
      node = next
      if node.bounds.width <= list.bounds.width && node.bounds.height <= list.bounds.height { break }
    }
    return node
  }

  /// How much the content went along with an offset that changes from one value to another; nil when
  /// it stayed where it was and the list did move. `exact` when the mark may be old: then only the
  /// same distance counts.
  func followed(from before: CGPoint, to after: CGPoint, in list: UIScrollView, exact: Bool) -> CGPoint? {
    let by = CGPoint(x: after.x - before.x, y: after.y - before.y)
    var votes = 0
    var along = 0
    var first: CGPoint?
    for mark in marks {
      guard let view = mark.view, view.isDescendant(of: list) else { continue }
      votes += 1
      let now = view.convert(view.bounds.origin, to: list)
      let went = CGPoint(x: now.x - mark.at.x, y: now.y - mark.at.y)
      mark.at = now
      let far = hypot(went.x, went.y)
      let apart = hypot(by.x - went.x, by.y - went.y)
      guard far > 1, hypot(by.x, by.y) >= far / 2, apart < (exact ? 1 : Self.most) else { continue }
      along += 1
      if first == nil { first = apart < 1 ? by : went }
    }
    return along * 2 > votes ? first : nil
  }
}
