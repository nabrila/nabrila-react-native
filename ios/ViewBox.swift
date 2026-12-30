import UIKit

/// Where views show in a picture of their window, in points of the window: with every move and turn
/// on the way, and cut to what they are inside of, so that one that was scrolled away never covers
/// something else. Good for one reading: what cuts a view is looked up once for all that is in it.
@MainActor
struct ViewBoxes {
  /// Where what is inside a view can be seen, by the model and on screen; nil when nowhere.
  private struct Hole {
    var model: CGRect? = .infinite
    var screen: CGRect? = .infinite
    /// How far the lists around it are scrolled, in points of the window: by the model and on screen.
    var scrolled = (model: CGVector.zero, screen: CGVector.zero)
  }

  private let window: UIWindow
  private let screen: CALayer?
  /// Whether the window is on screen at another size than its own, as when the phone is turned. Nobody knows
  /// then where the edges are in a copy, nor what got past them: nothing is cut.
  private let isTurning: Bool
  private var holes: [ObjectIdentifier: Hole] = [:]
  /// Where each view that was measured is, cut by nothing: by the model and, if it has one, on screen.
  private(set) var whole: [ObjectIdentifier: [HiddenPlace]] = [:]

  init(_ window: UIWindow) {
    self.window = window
    screen = window.layer.presentation()
    isTurning = ScreenTransition.isResized(window)
  }

  /// Where `view` is, or an `area` of it in its own points. Nil when nothing of it shows. A picture
  /// draws the presentation layers, which trail the model: one that moves counts at both places.
  mutating func box(of view: UIView, _ area: CGRect? = nil) -> CGRect? {
    let place = place(of: view, area)
    return coveringBox(model: place.model, presentation: place.screen)
  }

  private mutating func place(of view: UIView, _ area: CGRect? = nil) -> (model: CGRect?, screen: CGRect?) {
    let hole = hole(around: view)
    let box = view.convert(area ?? view.bounds, to: window)
    let model = hole.model.flatMap { shownPart(of: box, in: $0) }
    whole[ObjectIdentifier(view)] = [HiddenPlace(box: box, scrolled: hole.scrolled.model)]
    guard let screen, let shown = view.layer.presentation() else { return (model, nil) }
    let onScreen = shown.convert(area ?? shown.bounds, to: screen)
    whole[ObjectIdentifier(view)]?.append(HiddenPlace(box: onScreen, scrolled: hole.scrolled.screen))
    return (model, hole.screen.flatMap { shownPart(of: onScreen, in: $0) })
  }

  /// Where a view rests, whatever it does now: with no turn nor growth of its own.
  private mutating func rest(of view: UIView) -> (model: CGRect?, screen: CGRect?) {
    guard let parent = view.superview else { return (nil, nil) }
    func box(_ layer: CALayer) -> CGRect {
      let size = layer.bounds.size
      return CGRect(
        x: layer.position.x - size.width * layer.anchorPoint.x, y: layer.position.y - size.height * layer.anchorPoint.y,
        width: size.width, height: size.height)
    }
    let hole = hole(around: view)
    let model = hole.model.flatMap { shownPart(of: parent.convert(box(view.layer), to: window), in: $0) }
    guard let screen, let around = parent.layer.presentation(), let shown = view.layer.presentation() else {
      return (model, nil)
    }
    return (model, hole.screen.flatMap { shownPart(of: around.convert(box(shown), to: screen), in: $0) })
  }

  /// What hides `view` and all that is in it: itself, and each thing in it that shows out of its box,
  /// as a badge that hangs from its corner. React Native lets a view without any size hold others too.
  mutating func covers(of view: UIView) -> [(view: UIView, box: CGRect?)] {
    if let field = view as? UITextField { return [(view, box(of: view, written(in: field)))] }
    var covers = [(view: view, box: box(of: view))]
    for loose in looseViews(in: view) {
      guard let box = box(of: loose), !covers.contains(where: { $0.box.map { holds($0, box) } ?? false }) else { continue }
      covers.append((loose, box))
    }
    return covers
  }

  /// The same, to cover it whole (`wholeBoxes`): by the model and on screen, for each has to be compared
  /// with itself. One without any size rests where what it holds does.
  mutating func reaches(of view: UIView) -> [MaskReach] {
    let loose = looseViews(in: view)
    let places = ([view] + loose).map { place(of: $0) }
    var rests = [rest(of: view)]
    if view.bounds.isEmpty { rests = loose.map { rest(of: $0) } }
    func all(_ boxes: [CGRect]) -> CGRect? { boxes.dropFirst().reduce(boxes.first) { $0?.union($1) } }
    return [
      MaskReach(rest: all(rests.compactMap(\.model)), boxes: places.compactMap(\.model)),
      MaskReach(rest: all(rests.compactMap(\.screen)), boxes: places.compactMap(\.screen)),
    ]
  }

  /// React Native cuts with `clipsToBounds`, on the view or on one that it puts inside. A layer mask
  /// is not counted: what it cuts gets covered too, and never the other way around.
  private mutating func hole(around view: UIView) -> Hole {
    guard let parent = view.superview, parent !== window else { return Hole() }
    if let known = holes[ObjectIdentifier(parent)] { return known }
    var hole = hole(around: parent)
    if parent.clipsToBounds && !isTurning {
      hole.model = hole.model.flatMap { shownPart(of: parent.convert(parent.bounds, to: window), in: $0) }
      if let screen, let shown = parent.layer.presentation() {
        hole.screen = hole.screen.flatMap { shownPart(of: shown.convert(shown.bounds, to: screen), in: $0) }
      }
    }
    if parent is UIScrollView {
      // How far it is scrolled as the window sees it: a list can be upside down.
      func add(_ by: CGPoint, _ all: inout CGVector, _ toWindow: (CGPoint) -> CGPoint) {
        let (start, end) = (toWindow(.zero), toWindow(by))
        all.dx += end.x - start.x
        all.dy += end.y - start.y
      }
      add(parent.bounds.origin, &hole.scrolled.model) { parent.convert($0, to: window) }
      if let screen, let shown = parent.layer.presentation() {
        add(shown.bounds.origin, &hole.scrolled.screen) { shown.convert($0, to: screen) }
      }
    }
    holes[ObjectIdentifier(parent)] = hole
    return hole
  }
}

/// The part of a view that is on screen, in points of the window: cut by everything that clips it.
/// Or the part that was, a moment ago: `went` says how far each list around it took it along since.
@MainActor
func visibleBox(
  of view: UIView, in window: UIWindow, since went: (UIScrollView) -> CGVector = { _ in .zero }
) -> CGRect {
  var box = view.convert(view.bounds, to: window)
  var above = view.superview
  while let parent = above, parent !== window {
    if let list = parent as? UIScrollView {
      let far = went(list)
      box = box.offsetBy(dx: far.dx, dy: far.dy)
    }
    // The edge of a list stays where it is while it scrolls.
    if parent.clipsToBounds { box = box.intersection(parent.convert(parent.bounds, to: window)) }
    above = parent.superview
  }
  box = box.intersection(window.bounds)
  return box.isNull ? .zero : box
}

/// What in `view` may show out of it: it is not all inside of what holds it, or only measuring it can
/// tell, because it is turned, on the move or seen from an angle.
@MainActor
private func looseViews(in view: UIView) -> [UIView] {
  var found: [UIView] = []
  func look(in view: UIView) {
    if view.clipsToBounds { return }
    let isFlat = CATransform3DIsIdentity(view.layer.sublayerTransform)
    for child in view.subviews where ViewScan.shows(child) {
      let layer = child.layer
      let isHeld =
        isFlat && holds(view.bounds, child.frame) && CATransform3DIsIdentity(layer.transform)
        && layer.animationKeys() == nil
      if !isHeld { found.append(child) }
      look(in: child)
    }
  }
  look(in: view)
  return found
}

/// The part of a field where it draws what somebody wrote: out of its box, up and down, when the
/// letters are taller. To the sides UIKit only leaves room around them, and no letter gets there.
@MainActor
private func written(in field: UITextField) -> CGRect {
  looseViews(in: field).reduce(field.bounds) { area, loose in
    let box = loose.convert(loose.bounds, to: field)
    return box.isEmpty ? area : area.union(CGRect(x: area.minX, y: box.minY, width: area.width, height: box.height))
  }
}
