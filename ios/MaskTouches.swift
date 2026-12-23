import CoreGraphics

/// The fingers on the app, and whether one of them may have lit something inside a mask. A key that
/// grows, or whose glow goes out of its mask, tells the digit as well as its number would. So nothing is
/// pictured of a mask while it may be lit: the replay waits until the glow is gone, and a picture that
/// cannot wait covers it whole (`wholeBoxes`). The same rule as `MaskTouches` in the Flutter SDK and in
/// Kotlin.
///
/// Places are in points of the scene, and times in milliseconds of a clock that never jumps.
struct MaskTouches<ID: Hashable> {
  private struct Finger {
    let start: CGPoint
    /// Where it went since the masks were last looked for: it can come in from outside.
    var way: [CGPoint]
    var masked: Bool
    /// It moved enough to be dragging.
    var far = false
    var scrolls = false
    var leftMs: Int?
    var presses: Bool { masked && !scrolls }
  }

  private var fingers: [ID: Finger] = [:]
  /// The ones that left a moment ago: what they lit can still be going out.
  private var gone: [Finger] = []
  private var litSinceMs: Int?

  /// Whether a finger is down on something in a mask.
  var presses: Bool { fingers.values.contains(where: \.presses) }

  /// A finger landed at `point`, on something `masked` or not.
  mutating func began(_ id: ID, at point: CGPoint, masked: Bool, nowMs: Int) {
    if masked { lights(nowMs) }
    fingers[id] = Finger(start: point, way: [point], masked: masked)
  }

  mutating func moved(_ id: ID, to point: CGPoint) {
    guard var finger = fingers[id] else { return }
    if hypot(point.x - finger.start.x, point.y - finger.start.y) > MaskGlow.slop { finger.far = true }
    finger.way.append(point)
    if finger.way.count > MaskGlow.mostPoints { finger.way.removeFirst() }
    fingers[id] = finger
  }

  /// A list follows this finger: what it touched was let go of, and that types nothing.
  mutating func scrolled(_ id: ID) {
    if fingers[id]?.far == true { fingers[id]?.scrolls = true }
  }

  mutating func ended(_ id: ID, nowMs: Int) {
    guard var finger = fingers.removeValue(forKey: id) else { return }
    finger.leftMs = nowMs
    gone.removeAll { !Self.glows($0, nowMs) }
    gone.append(finger)
  }

  /// The masks show in `boxes`: a finger that went over one of them is on it from then on.
  mutating func look(at boxes: [CGRect], nowMs: Int) {
    func reached(_ finger: Finger) -> Bool {
      if finger.masked || finger.scrolls { return false }
      let next = finger.way.count > 1 ? finger.way.dropFirst() : finger.way[...]
      return zip(finger.way, next).contains { from, to in boxes.contains { wentOver($0, from: from, to: to) } }
    }
    for (id, finger) in fingers {
      if reached(finger) {
        lights(nowMs)
        fingers[id]?.masked = true
      }
      fingers[id]?.way = Array(finger.way.suffix(1))
    }
    for (i, finger) in gone.enumerated() {
      if Self.glows(finger, nowMs) && reached(finger) {
        lights(nowMs)
        gone[i].masked = true
      }
      // It will not go anywhere else: what shows up there later was not under it.
      gone[i].way = []
    }
  }

  /// Whether something inside a mask may be lit right now.
  func isLit(_ nowMs: Int) -> Bool { presses || gone.contains { $0.presses && Self.glows($0, nowMs) } }

  /// How long it is worth waiting for it to go out; zero when nothing is lit, or when it has been for too
  /// long. While a finger is down nobody knows: then it is the longest it may be.
  func waitMs(_ nowMs: Int) -> Int {
    guard isLit(nowMs), let litSinceMs else { return 0 }
    let longest = litSinceMs + MaskGlow.longestMs
    let left = gone.filter(\.presses).compactMap(\.leftMs).max() ?? nowMs
    return max(0, (presses ? longest : min(longest, left + MaskGlow.lastsMs)) - nowMs)
  }

  private mutating func lights(_ nowMs: Int) {
    if !isLit(nowMs) { litSinceMs = nowMs }
  }

  private static func glows(_ finger: Finger, _ nowMs: Int) -> Bool {
    finger.leftMs.map { nowMs - $0 < MaskGlow.lastsMs } ?? true
  }
}

enum MaskGlow {
  /// What the slowest glow lasts once the finger left.
  static let lastsMs = 900
  /// Past this the pictures go on, with every mask covered whole: a finger that rests on one must not
  /// leave the report without a replay.
  static let longestMs = 10_000
  /// A finger that goes further than this from where it landed is dragging.
  fileprivate static let slop: CGFloat = 10
  /// How many places are kept of a finger while nobody looks for the masks: seconds of its way.
  fileprivate static let mostPoints = 500
}
