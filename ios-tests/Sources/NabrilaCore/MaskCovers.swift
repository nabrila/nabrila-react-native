import CoreGraphics

/// Nothing scrolls further than this, in points, in the moment between two looks at the views.
private let mostTravel: CGFloat = 400

/// What hides a view that was at one box a moment ago and is at another now: both and all the way between
/// them, which is where a copy of the window can still show it. Nil when they are too far apart: a list
/// used the view again at its other end, and it went nowhere in between.
func covering(_ before: CGRect, _ after: CGRect) -> CGRect? {
  let both = before.union(after)
  let further = max(
    both.width - max(before.width, after.width), both.height - max(before.height, after.height))
  return further > mostTravel ? nil : both
}

/// The boxes that hide each view, in the order in which they were found: one for each, however many times
/// it is looked at.
struct MaskCovers {
  private var found: [(view: ObjectIdentifier, boxes: [CGRect])] = []
  private var places: [ObjectIdentifier: Int] = [:]

  var isEmpty: Bool { found.isEmpty }
  var boxes: [CGRect] { found.flatMap(\.boxes) }

  mutating func add(_ box: CGRect, of view: ObjectIdentifier) {
    guard let place = places[view] else {
      places[view] = found.count
      return found.append((view, [box]))
    }
    for (i, known) in found[place].boxes.enumerated() {
      guard let both = covering(known, box) else { continue }
      found[place].boxes[i] = both
      return
    }
    found[place].boxes.append(box)
  }

  /// What hides everything that several looks found, the last one of them right before the window is copied.
  /// Things go on moving meanwhile: each view is also hidden as much further on as it came since the look
  /// before that one.
  static func all(_ looks: [MaskCovers]) -> MaskCovers {
    guard let now = looks.last else { return MaskCovers() }
    var all = now
    for (i, look) in looks.dropLast().enumerated() {
      for (view, boxes) in look.found {
        boxes.forEach { all.add($0, of: view) }
        guard i == looks.count - 2, let was = boxes.last, let place = now.places[view], let box = now.found[place].boxes.last,
          let next = further(was, box)
        else { continue }
        all.add(next, of: view)
      }
    }
    return all
  }
}

/// Where a view that was at one box, and is at another now, gets to if it moves as much again. Nil when it
/// did not move, or was used again elsewhere.
private func further(_ was: CGRect, _ now: CGRect) -> CGRect? {
  if was == now || covering(was, now) == nil { return nil }
  let corner = CGPoint(x: 2 * now.minX - was.minX, y: 2 * now.minY - was.minY)
  let far = CGPoint(x: 2 * now.maxX - was.maxX, y: 2 * now.maxY - was.maxY)
  guard [corner.x, corner.y, far.x, far.y].allSatisfy(\.isFinite) else { return nil }
  return CGRect(x: corner.x, y: corner.y, width: far.x - corner.x, height: far.y - corner.y)
}

/// Where something hidden is, whatever cuts it, and how far the lists around it are scrolled.
struct HiddenPlace {
  var box: CGRect
  var scrolled = CGVector.zero
}

/// Whether something hidden went elsewhere, or changed its size, and no list around it took it there. One
/// that stays while its list moves, or goes along only in part, is a header that sticks. One that is far
/// away all at once is a row used again.
func wentAlone(from was: HiddenPlace, to now: HiddenPlace) -> Bool {
  if covering(was.box, now.box) == nil { return false }
  func isTaken(_ by: CGFloat, _ list: CGFloat) -> Bool { by >= min(-list, 0) - 0.1 && by <= max(-list, 0) + 0.1 }
  let list = CGVector(dx: now.scrolled.dx - was.scrolled.dx, dy: now.scrolled.dy - was.scrolled.dy)
  return !(isTaken(now.box.minX - was.box.minX, list.dx) && isTaken(now.box.maxX - was.box.maxX, list.dx)
    && isTaken(now.box.minY - was.box.minY, list.dy) && isTaken(now.box.maxY - was.box.maxY, list.dy))
}

/// A mask where it rests, nil when it shows nothing there, and every box of what shows of it now.
struct MaskReach {
  var rest: CGRect?
  var boxes: [CGRect]
}

/// The least that a mask covered whole goes past its edge, and what more it goes by, in points.
let wholeStep: CGFloat = 24

/// One box for each of `masks` (nil when it does not show), whose shape does not tell what is lit in it:
/// where it rests, and all of them grown alike, by as many steps as it takes for nothing to stick out of
/// any. The same rule as in the Kotlin version.
func wholeBoxes(_ masks: [MaskReach]) -> [CGRect?] {
  let rests = masks.map { mask in
    mask.rest ?? mask.boxes.dropFirst().reduce(mask.boxes.first) { all, box in all?.union(box) }
  }
  var far: CGFloat = 0
  for (rest, mask) in zip(rests, masks) {
    guard let rest else { continue }
    for box in mask.boxes {
      far = max(far, rest.minX - box.minX, rest.minY - box.minY, box.maxX - rest.maxX, box.maxY - rest.maxY)
    }
  }
  // What cannot be measured can be anywhere.
  guard far.isFinite else { return rests.map { $0 == nil ? nil : .infinite } }
  // A hair past a step is only how the edges were rounded.
  let steps = max(((far - 0.01) / wholeStep).rounded(.up), 1)
  return rests.map { $0?.insetBy(dx: -steps * wholeStep, dy: -steps * wholeStep) }
}
