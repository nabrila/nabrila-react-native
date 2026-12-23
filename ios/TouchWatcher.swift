import UIKit
import UIKit.UIGestureRecognizerSubclass

/// Follows the fingers on the app's window, and takes no part in what they do. Positions only, on the
/// clock of the touch screen. One that is on something hidden even once leaves no trace at all, not even
/// of what it did before: the spots on a PIN pad spell the PIN, and a pattern is drawn from outside too.
@MainActor
final class TouchWatcher: SilentRecognizer {
  /// Fingers followed at once.
  private static let most = 5
  /// A finger that never goes further than this, in points, was a tap.
  private static let tapTravel: CGFloat = 10

  /// A finger landed on this view: whether its path may be kept.
  var landed: (UIView) -> Bool = { _ in false }
  /// The path of a finger that left.
  var followed: (MotionSeries) -> Void = { _ in }
  /// A finger left without dragging anything.
  var tapped: () -> Void = {}

  private struct Finger {
    let start: CGPoint
    var dragged = false
    /// Nil when nothing of this finger is kept, until it leaves.
    var path: MotionSeries?
    /// Where it went since the views were last walked: something hidden can have shown up meanwhile.
    var since: [CGPoint]
  }
  private var fingers: [ObjectIdentifier: Finger] = [:]
  private let hidden: HiddenSpots

  init(_ hidden: HiddenSpots) {
    self.hidden = hidden
    super.init()
  }

  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
    for touch in touches {
      let point = touch.location(in: view)
      let kept = touch.view.map(landed) == true && fingers.count < Self.most
      fingers[ObjectIdentifier(touch)] = Finger(
        start: point, path: kept ? MotionLog.finger() : nil, since: [point])
      add([touch], to: ObjectIdentifier(touch))
    }
    check(always: true)
  }

  override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
    // The points the screen felt between two frames come together.
    for touch in touches { add(event.coalescedTouches(for: touch) ?? [touch], to: ObjectIdentifier(touch)) }
    check()
  }

  override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
    for touch in touches { add([touch], to: ObjectIdentifier(touch)) }
    check(always: true)
    for touch in touches {
      guard let finger = fingers.removeValue(forKey: ObjectIdentifier(touch)), let path = finger.path else { continue }
      followed(path)
      if !finger.dragged { tapped() }
    }
    giveUpWhenDone()
  }

  override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) {
    check(always: true)
    for touch in touches {
      if let path = fingers.removeValue(forKey: ObjectIdentifier(touch))?.path { followed(path) }
    }
    giveUpWhenDone()
  }

  private func giveUpWhenDone() {
    guard fingers.isEmpty else { return }
    hidden.forget()
    letGo()
  }

  /// Lets go of the fingers still down: what they did until now stays.
  func rest() {
    check(always: true)
    let paths = fingers.values.compactMap(\.path)
    fingers = [:]
    hidden.forget()
    paths.forEach(followed)
  }

  private func add(_ touches: [UITouch], to id: ObjectIdentifier) {
    guard var finger = fingers[id], let bounds = view?.bounds else { return }
    for touch in touches {
      let point = touch.location(in: view)
      if hypot(point.x - finger.start.x, point.y - finger.start.y) > Self.tapTravel { finger.dragged = true }
      finger.since.append(point)
      guard (finger.path?.count ?? 0) < MotionLog.maxTouchPoints,
        let place = MotionLog.whole([MotionLog.units(point.x, of: bounds.width), MotionLog.units(point.y, of: bounds.height)])
      else { continue }
      finger.path?.look(epochMs(uptime: touch.timestamp), place)
    }
    fingers[id] = finger
  }

  /// Forgets the fingers that were on something hidden. Their points are asked about again and again until
  /// the views are walked, which is always done before a finger is let go.
  private func check(always: Bool = false) {
    guard fingers.values.contains(where: { $0.path != nil }) else { return }
    guard let window = view as? UIWindow else { return forgetAll() }
    let isWalked = hidden.look(in: window, always: always)
    forgetTouched(in: window)
    if isWalked { for (id, finger) in fingers { fingers[id]?.since = Array(finger.since.suffix(1)) } }
  }

  private func forgetTouched(in window: UIWindow) {
    let boxes = hidden.boxes(in: window)
    for (id, finger) in fingers where finger.path != nil {
      let ways = zip(finger.since, finger.since.dropFirst())
      if ways.contains(where: { from, to in boxes.contains { wentOver($0, from: from, to: to) } }) {
        fingers[id]?.path = nil
      }
    }
  }

  private func forgetAll() {
    for id in fingers.keys { fingers[id]?.path = nil }
  }
}
