import UIKit

/// Whether UIKit is moving a screen (push, pop, modal, fade) or turning the window. While it does, what is
/// on screen can be an old picture, or views away from where the model says, so the mask boxes would miss it.
@MainActor
enum ScreenTransition {
  /// How long, in seconds, one in a page that left the window still counts: a copy of the window can
  /// show the frame before.
  private static let echo = 0.08
  /// Zero for the pages seen in a window, and since when the ones that just left it are in none.
  private static let known = NSMapTable<UIViewController, NSNumber>.weakToStrongObjects()

  /// Since when a window is on screen at another size than its own, and when that was last seen.
  private final class Turn {
    let since = CACurrentMediaTime()
    var seen = CACurrentMediaTime()
  }
  /// How long, in seconds, a window counts as turning. A turn takes a third of one; a report waits a whole one
  /// for its screenshot.
  private static let longestTurn = 0.6
  /// Whoever waits for a turn looks again sooner than this, in seconds: after it, it is another turn.
  private static let sameTurn = 0.3
  private static let turns = NSMapTable<UIWindow, Turn>.weakToStrongObjects()

  /// Also when the app fades from one root page to another, or the phone was just turned.
  static func running(in window: UIWindow?) -> Bool {
    guard let window else { return false }
    if isTurning(window) { return true }
    let root = window.rootViewController
    return root.flatMap(moving) != nil || ViewScan.isFading(window) || root?.viewIfLoaded.map(ViewScan.isFading) == true
  }

  /// Whether a window is on screen at another size than its own. Its views have the places of the end already.
  static func isResized(_ window: UIWindow) -> Bool {
    window.layer.presentation().map { $0.bounds.size != window.layer.bounds.size } ?? false
  }

  /// One that never gets to its size stops counting, or there would be no more pictures.
  private static func isTurning(_ window: UIWindow) -> Bool {
    guard isResized(window) else {
      turns.removeObject(forKey: window)
      return false
    }
    let now = CACurrentMediaTime()
    guard let turn = turns.object(forKey: window), now - turn.seen < sameTurn else {
      turns.setObject(Turn(), forKey: window)
      return true
    }
    turn.seen = now
    return now - turn.since < longestTurn
  }

  /// The controller that is coming, going or moving another one.
  static func moving(in window: UIWindow?) -> UIViewController? { window?.rootViewController.flatMap(moving) }

  private static func moving(_ controller: UIViewController) -> UIViewController? {
    if controller.transitionCoordinator != nil || controller.isBeingPresented || controller.isBeingDismissed {
      return controller
    }
    for child in controller.children {
      if let found = isAway(child) ? presented(by: child) : moving(child) { return found }
    }
    return presented(by: controller)
  }

  /// In what a page presented, which can have taken its place in the window. UIKit gives the same answer
  /// for the pages inside of the one that did: looking again for each of them would be slow.
  private static func presented(by page: UIViewController) -> UIViewController? {
    guard let shown = page.presentedViewController else { return nil }
    if let presenter = shown.presentingViewController, presenter !== page { return nil }
    return moving(shown)
  }

  /// Whether nothing shows of a page: the tabs in the back, with all that was opened in each. One that the
  /// app left half way through a push can stay like that until it is back.
  private static func isAway(_ page: UIViewController) -> Bool {
    let since = known.object(forKey: page)?.doubleValue
    if page.viewIfLoaded?.window != nil {
      if since != 0 { known.setObject(0, forKey: page) }
      return false
    }
    guard let since else { return true }
    let now = CACurrentMediaTime()
    if since == 0 { known.setObject(NSNumber(value: now), forKey: page) }
    if since == 0 || now - since <= echo { return false }
    known.removeObject(forKey: page)
    return true
  }
}
