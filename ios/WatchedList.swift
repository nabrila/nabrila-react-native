import UIKit

/// What `ListWatcher` knows of a list.
@MainActor
final class WatchedList {
  /// So many moves in a row with the mark along are no content put in place: the mark is pinned.
  private static let mostAlong = 3
  /// Moves further apart than this, in seconds, are not in a row.
  private static let row = 0.25

  weak var view: UIScrollView?
  var id: Int
  /// Its own offset after the last turn, and when it last changed.
  var read: CGPoint
  private(set) var changedAt = 0.0
  /// What the offset changed by without anything moving on screen.
  var unseen = CGPoint.zero
  /// Something of its content and where it is in it, to notice that.
  let mark = ListMark()
  /// The last moves in a row of which that was said, and how far they went.
  private var along = (moves: 0, far: CGPoint.zero)
  /// Where it was in the last picture.
  var pictured: CGPoint
  var content: CGSize
  var away = false
  /// How many times it came back on screen.
  var visit = 0
  var track: ListTrack?
  var movedAt = 0.0
  /// It stopped, and that was already said.
  var settled = false
  /// When it began to be followed, or could not be, and the size it had, and the screen.
  var beganAt = 0.0
  var size = CGSize.zero
  var screen = CGSize.zero
  /// Core Animation is moving it: its own offset is already at the end.
  var animated = false

  init(_ view: UIScrollView, id: Int) {
    self.view = view
    self.id = id
    read = view.contentOffset
    pictured = view.contentOffset
    content = view.contentSize
  }

  /// Where its content is on screen: the offset, but for what nobody saw move.
  var offset: CGPoint { seen(read) }
  func seen(_ own: CGPoint) -> CGPoint { CGPoint(x: own.x - unseen.x, y: own.y - unseen.y) }

  /// Its own offset changed: how much of that nobody saw.
  func read(_ view: UIScrollView, at now: TimeInterval) {
    let own = mark.followed(from: read, to: view.contentOffset, in: view, exact: track == nil)
    read = view.contentOffset
    if own == nil || now - changedAt > Self.row { along = (0, .zero) }
    changedAt = now
    guard let own else { return }
    hide(own)
    along.moves += 1
    along.far.x += own.x
    along.far.y += own.y
    if along.moves < Self.mostAlong { return }
    // The list did move, all this time.
    hide(CGPoint(x: -along.far.x, y: -along.far.y))
    along = (0, .zero)
    mark.change(in: view)
  }

  private func hide(_ far: CGPoint) {
    unseen.x += far.x
    unseen.y += far.y
  }
}
