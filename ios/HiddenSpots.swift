import UIKit

/// The places of the window where a finger must leave no trace: what the pictures hide, wherever it
/// is right now. By position and not by the view that gets the touch, because a finger can come in
/// from outside, land between two keys or on something clear in front.
@MainActor
final class HiddenSpots {
  private struct Spot { weak var view: UIView? }

  /// Walking the views takes at most one part in twenty of the main thread, and so does measuring
  /// again the ones that are known: a page can have a thousand texts.
  private struct Work {
    var doneAt = 0.0
    var cost = 0.0
    func isDue(_ now: TimeInterval) -> Bool { now - doneAt >= cost * 20 }
    mutating func done(since began: TimeInterval) {
      doneAt = CACurrentMediaTime()
      cost = doneAt - began
    }
  }

  var options = MaskOptions()
  private var spots: [Spot] = []
  /// Where they were when they were last measured, in points of the window.
  private var known: [CGRect] = []
  private var walk = Work()
  private var reading = Work()

  /// Walks the views to find what is hidden now, when it is due or, with `always`, whatever it
  /// costs. True when it did. What was hidden until now, and is still there, counts once more.
  func look(in window: UIWindow, always: Bool = false) -> Bool {
    let began = CACurrentMediaTime()
    guard always || walk.isDue(began) else { return false }
    let masks = ViewScan(window, options).masks
    let walked = CACurrentMediaTime()
    var places = ViewBoxes(window)
    let covers = masks.flatMap { places.covers(of: $0.view) }
    let found = Set(covers.map { ObjectIdentifier($0.view) })
    let left = spots.compactMap(\.view).filter { !found.contains(ObjectIdentifier($0)) && $0.window === window }
    known = covers.compactMap(\.box) + left.compactMap { places.box(of: $0) }
    spots = covers.map { Spot(view: $0.view) }
    walk.done(since: began)
    reading.done(since: walked)
    return true
  }

  /// Where they are now, or were when they were last measured, while it is not due again: whoever asks
  /// about a moment asks once more later.
  func boxes(in window: UIWindow) -> [CGRect] {
    let began = CACurrentMediaTime()
    guard reading.isDue(began) else { return known }
    var places = ViewBoxes(window)
    known = spots.compactMap { spot in
      spot.view.flatMap { $0.window === window ? places.box(of: $0) : nil }
    }
    reading.done(since: began)
    return known
  }

  func forget() {
    spots = []
    known = []
  }
}
