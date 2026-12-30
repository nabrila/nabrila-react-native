import UIKit

/// What else is hidden besides the views named `maskName`. Text fields are always hidden (what a
/// person types is private); `text` and `images` widen it to every text and every image.
struct MaskOptions {
  var text = false
  var images = false
}

/// What one walk of the views of a window that show finds.
@MainActor
struct ViewScan {
  /// What is hidden: every view named `maskName`, every text field and, with the options, every text and
  /// image. Only what the app named can light up under a finger.
  private(set) var masks: [(view: UIView, named: Bool)] = []
  /// Views that fade away from a picture of what they had before: nobody knows what was hidden there.
  private(set) var fading: [UIView] = []
  /// System bars and effects can spread a background color beyond the view that painted it.
  private(set) var backdrops: [UIView] = []
  /// Every web view, map and video player.
  private(set) var natives: [UIView] = []
  /// Every list with nothing hidden about it or above it.
  private(set) var lists: [UIScrollView] = []
  /// Something hidden may be drawn where no box says: UIKit lifted it, or opened the menu or the calendar
  /// of something hidden.
  private(set) var isLifted = false

  private let options: MaskOptions
  private let wantNative: Bool
  private var hasPlatter = false
  private var hasMenu = false
  private var hasCalendar = false
  private var hidesMenu = false
  private var hidesPicker = false

  init(_ window: UIWindow, _ options: MaskOptions, wantNative: Bool = false) {
    self.options = options
    self.wantNative = wantNative
    visit(window, inMask: false)
    isLifted = hasPlatter && holdsHidden(window) || hasMenu && hidesMenu || hasCalendar && hidesPicker
  }

  private mutating func visit(_ view: UIView, inMask: Bool) {
    if !Self.shows(view) { return }
    let kind = ViewKind.of(view)
    if view is UIVisualEffectView || (view as? UINavigationBar)?.isTranslucent == true
      || (view as? UIToolbar)?.isTranslucent == true || (view as? UITabBar)?.isTranslucent == true {
      backdrops.append(view)
    }
    if kind.isPlatter { hasPlatter = true }
    if kind.isMenu { hasMenu = true }
    if kind.isCalendar { hasCalendar = true }
    let named = !kind.isField && Self.isNamed(view)
    if named || Self.isMasked(kind, options) { masks.append((view, named)) }
    let hidden = inMask || named || Self.isMasked(kind, options)
    if !hidden {
      if Self.isFading(view) { fading.append(view) }
      if let list = view as? UIScrollView { lists.append(list) }
    } else if kind.isPicker {
      hidesPicker = true
    } else if !kind.isField && view.interactions.contains(where: { $0 is UIContextMenuInteraction }) {
      hidesMenu = true
    }
    if wantNative && isNativeView(view) { natives.append(view) }
    for child in view.subviews { visit(child, inMask: hidden) }
  }

  /// Also what does not show: UIKit can take away what it lifted, and leave only its picture.
  private func holdsHidden(_ view: UIView) -> Bool {
    Self.isMasked(.of(view), options) || Self.isNamed(view) || view.subviews.contains(where: holdsHidden)
  }

  /// Whether a view is on screen. Its own alpha is already zero while Core Animation still takes it out
  /// of sight.
  static func shows(_ view: UIView) -> Bool {
    if view.isHidden { return false }
    return view.alpha >= 0.01 || (view.layer.presentation()?.opacity ?? 0) >= 0.01
  }

  static func isFading(_ view: UIView) -> Bool {
    view.layer.animationKeys()?.contains { view.layer.animation(forKey: $0) is CATransition } ?? false
  }

  // What is hidden.

  /// What a finger on `view` is on: whether it is inside something hidden, or on the SDK's own button
  /// or banner, and then it must leave no trace; and the lists around it with nothing hidden above.
  static func around(_ view: UIView, _ options: MaskOptions) -> (hidden: Bool, lists: [UIScrollView]) {
    var hidden = false
    var lists: [UIScrollView] = []
    for view in sequence(first: view, next: \.superview) {
      if isMasked(.of(view), options) || isNamed(view) || nativeName(view)?.hasPrefix(ownPrefix) == true {
        hidden = true
        lists = []
      } else if let list = view as? UIScrollView {
        lists.append(list)
      }
    }
    return (hidden, lists)
  }

  private static func isMasked(_ kind: ViewKind, _ options: MaskOptions) -> Bool {
    kind.isField || options.text && kind.isText || options.images && kind.isImage
  }

  /// Whether the app named this view to hide it.
  static func isNamed(_ view: UIView) -> Bool {
    view.accessibilityLabel == maskName || view.accessibilityIdentifier == maskName || nativeName(view) == maskName
  }

  /// Whether the screens of the report are in `view`, where the last thing that came is the last subview.
  static func showsReport(_ view: UIView) -> Bool {
    nativeName(view) == reportName || view.subviews.reversed().contains(where: showsReport)
  }

  /// How the `nativeID` of every view of the SDK begins, `maskName` too.
  private static let ownPrefix = "nabrila-"

  /// React Native keeps `nativeID` as `nativeID` (Paper) or `nativeId` (Fabric).
  private static let nativeIdKeys: [(key: String, selector: Selector)] = [
    ("nativeID", Selector(("nativeID"))), ("nativeId", Selector(("nativeId"))),
  ]

  private static func nativeName(_ view: UIView) -> String? {
    for id in nativeIdKeys where view.responds(to: id.selector) {
      if let name = view.value(forKey: id.key) as? String { return name }
    }
    return nil
  }
}
