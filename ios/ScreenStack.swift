import UIKit

/// The two screens of a transition and what is between them. Which one is on top, what of it moves and
/// what darkens the other are read from how the views are stacked, never from the name of a class, so
/// the animations of an app or of a library read like the ones of UIKit.
@MainActor
struct ScreenStack {
  /// How the animations that move, resize or fade a view are called.
  private static let moving = ["position", "bounds", "transform", "opacity"]

  private(set) var rest: ScreenRest
  private let top: UIView
  private let below: UIView?
  private let between: [UIView]
  private let window: UIWindow

  /// Nil until both are on screen.
  init?(_ transition: UIViewControllerTransitionCoordinator, in window: UIWindow) {
    guard let from = transition.viewController(forKey: .from), let to = transition.viewController(forKey: .to)
    else { return nil }
    // A page that only covers a part of the other, or lets it show, moves alone.
    let leaving = transition.view(forKey: .from)
    let coming = transition.view(forKey: .to)
    let entering: Bool
    switch (leaving, coming) {
    case (let leaving?, let coming?): entering = Self.isInFront(coming, of: leaving)
    case (nil, _?): entering = true
    case (_?, nil): entering = false
    default: return nil
    }
    let page = entering ? to : from
    let other = entering ? from : to
    guard let top = entering ? coming : leaving, top.window === window else { return nil }
    let below = (entering ? leaving : coming) ?? other.viewIfLoaded
    let home = Self.home(of: page, transition.containerView, window)
    self.window = window
    self.top = top
    self.below = below?.window === window ? below : nil
    between = self.below.map { Self.between($0, top) } ?? []
    rest = ScreenRest(
      entering: entering, overlay: leaving == nil || coming == nil, top: home, box: home,
      below: Self.home(of: other, transition.containerView, window))
  }

  var onScreen: Bool { top.window === window }

  /// Whether the screen that stays is the one on view: a tab left half way takes both away.
  var arrived: Bool {
    if rest.entering { return onScreen }
    return !onScreen && (below == nil || below?.window === window)
  }

  /// Whether Core Animation moves it on its own. UIKit also moves screens from the main thread, frame
  /// by frame (a push, a finger that pulls), and what that thread changes is on screen a frame later.
  var animated: Bool {
    var next: UIView? = top
    while let view = next, view !== window {
      let keys = view.layer.animationKeys() ?? []
      if keys.contains(where: { key in Self.moving.contains { key.hasPrefix($0) } }) { return true }
      next = view.superview
    }
    return false
  }

  /// Both screens as they are shown now or, with `shown` false, where the animation takes them. Of a
  /// clear page it also learns what moves in it, which can be laid out after it starts to come in.
  mutating func sample(atMs: Int, shown: Bool = true) -> ScreenSample? {
    guard onScreen else { return nil }
    var shades = between
    if rest.overlay && covers(rest.top) {
      let painted = Painted(top)
      shades += painted.shades
      if !painted.box.isNull && (rest.entering || rest.box == rest.top) {
        rest.box = painted.box.offsetBy(dx: rest.top.minX, dy: rest.top.minY)
      }
    }
    var sample = ScreenSample(atMs: atMs, top: frame(top, shown), opacity: opacity(top, shown))
    if let below, below.window === window {
      sample.below = frame(below, shown)
      sample.belowOpacity = opacity(below, shown)
    }
    sample.shade = 1 - shades.reduce(1) { $0 * (1 - darkness($1, shown)) }
    return sample
  }

  private func covers(_ box: CGRect) -> Bool {
    box.width >= window.bounds.width - 1 && box.height >= window.bounds.height - 1
  }

  private func layer(_ view: UIView, _ shown: Bool) -> CALayer {
    shown ? view.layer.presentation() ?? view.layer : view.layer
  }

  private func frame(_ view: UIView, _ shown: Bool) -> CGRect {
    if shown, let layer = view.layer.presentation(), let root = window.layer.presentation() {
      return layer.convert(layer.bounds, to: root)
    }
    return view.convert(view.bounds, to: window)
  }

  private func opacity(_ view: UIView, _ shown: Bool) -> Double {
    var opacity = 1.0
    var next: UIView? = view
    while let view = next, view !== window {
      // A spring goes past its end, but nothing is seen less than not at all.
      opacity *= min(max(Double(layer(view, shown).opacity), 0), 1)
      next = view.superview
    }
    return opacity
  }

  /// How much a view darkens the screen: how dark its color is, how much of it shows and over how much
  /// of the window.
  private func darkness(_ view: UIView, _ shown: Bool) -> Double {
    guard !view.isHidden, let color = layer(view, shown).backgroundColor ?? view.backgroundColor?.cgColor,
      color.alpha > 0
    else { return 0 }
    var (red, green, blue): (CGFloat, CGFloat, CGFloat) = (0, 0, 0)
    UIColor(cgColor: color).getRed(&red, green: &green, blue: &blue, alpha: nil)
    let light = 0.299 * red + 0.587 * green + 0.114 * blue
    let seen = frame(view, shown).intersection(window.bounds)
    let share = seen.isNull ? 0 : seen.width * seen.height / (window.bounds.width * window.bounds.height)
    return Double(min(color.alpha, 1) * max(1 - light, 0) * share) * opacity(view, shown)
  }

  /// Where a screen stays put: a page fills its container, and a presented one is where its
  /// presentation says.
  private static func home(of page: UIViewController, _ container: UIView, _ window: UIWindow) -> CGRect {
    if page.parent != nil { return container.convert(container.bounds, to: window) }
    guard page.presentingViewController != nil, let shown = page.presentationController,
      let container = shown.containerView
    else { return window.bounds }
    return container.convert(shown.frameOfPresentedViewInContainerView, to: window)
  }

  private static func isInFront(_ view: UIView, of other: UIView) -> Bool {
    var branch = view
    while let parent = branch.superview {
      if other.isDescendant(of: parent) {
        // The last of the two among the children of the view that holds both.
        return parent.subviews.last { $0 === branch || other.isDescendant(of: $0) } === branch
      }
      branch = parent
    }
    return true
  }

  /// What is stacked over `lower` and under `upper`.
  private static func between(_ lower: UIView, _ upper: UIView) -> [UIView] {
    if upper.isDescendant(of: lower) { return [] }
    var found: [UIView] = []
    var view = lower
    while let parent = view.superview {
      let over = parent.subviews.drop { $0 !== view }.dropFirst()
      if upper.isDescendant(of: parent) {
        found += over.prefix { !upper.isDescendant(of: $0) }
        break
      }
      found += over
      view = parent
    }
    view = upper
    while let parent = view.superview, !lower.isDescendant(of: parent) {
      found += parent.subviews.prefix { $0 !== view }
      view = parent
    }
    return found
  }
}

/// What a clear page over another one paints: the views that only darken what is behind, and the box
/// around everything else, in points of the page.
@MainActor
private struct Painted {
  var shades: [UIView] = []
  var box = CGRect.null
  private let page: UIView

  init(_ page: UIView) {
    self.page = page
    visit(page, depth: 0)
  }

  private mutating func visit(_ view: UIView, depth: Int) {
    // The page itself can be hidden by its own animation, but not what is inside.
    if depth > 12 || (view !== page && (view.isHidden || view.alpha < 0.01)) { return }
    let frame = view.convert(view.bounds, to: page)
    let paint = view.backgroundColor?.cgColor.alpha ?? 0
    let whole = frame.width >= page.bounds.width - 1 && frame.height >= page.bounds.height - 1
    if whole && paint < 0.95 {
      if paint > 0 { shades.append(view) }
      for child in view.subviews { visit(child, depth: depth + 1) }
    } else if paint > 0 || view.layer.contents != nil || hasLayersOfItsOwn(view) {
      box = box.union(frame.intersection(page.bounds))
    } else {
      for child in view.subviews { visit(child, depth: depth + 1) }
    }
  }
}
