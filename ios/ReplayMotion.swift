import UIKit

/// Measures how the app moves between two pictures of the replay: where the finger goes, how far
/// each list scrolls and how screens, sheets and dialogs come and go. The viewer moves the real
/// pictures along those measures, so the replay flows at the speed of the screen while the phone
/// takes one or two pictures a second.
///
/// It keeps positions, never content, and nothing at all of a finger that was on something hidden
/// nor of a list inside it: the spots on a PIN pad spell the PIN. While the app is still, nothing of
/// this runs.
@MainActor
final class ReplayMotion {
  /// A list or a screen just stopped: what is on screen now is worth a picture.
  var settled: () -> Void = {}
  /// A list is on the move, and how much of its own box it went since the last picture.
  var scrolled: (Double) -> Void = { _ in }
  /// A finger touched something without dragging it.
  var tapped: () -> Void = {}

  /// What already stopped; `rest` closes the rest.
  private(set) var log = MotionLog()
  let pulse = FramePulse()
  private let hidden = HiddenSpots()
  private let touches: TouchWatcher
  private let lists: ListWatcher
  private let screens: ScreenWatcher
  private var measuring = false
  private var observers: [NSObjectProtocol] = []

  init() {
    touches = TouchWatcher(hidden)
    lists = ListWatcher(pulse: pulse)
    screens = ScreenWatcher(pulse: pulse)
    lists.followed = { [weak self] in self?.log.add(scroll: $0) }
    lists.isHidden = { [weak self] in self?.isHidden($0, showing: $1, always: $2) ?? true }
    lists.isCovered = { [weak self] in self?.isCovered($0, showing: $1) ?? true }
    screens.followed = { [weak self] in self?.log.add(move: $0) }
    touches.followed = { [weak self] in self?.log.add(touch: $0) }
    touches.tapped = { [weak self] in self?.tapped() }
    touches.landed = { [weak self] in self?.landed($0) ?? false }
    pulse.turned = { [weak self] in self?.turned() }
    pulse.framed = { [weak self] in self?.framed() }
  }

  /// Safe to repeat: it also follows the app to another window.
  func start(_ masks: MaskOptions) {
    hidden.options = masks
    if observers.isEmpty {
      // Out of sight nothing is seen moving: what was on its way ends there, and the time away does
      // not turn into a very slow movement.
      observe(UIApplication.willResignActiveNotification) { $0.halt() }
      observe(UIApplication.didBecomeActiveNotification) { $0.measure() }
      // An alert can bring a window of its own.
      observe(UIWindow.didBecomeKeyNotification) { if $0.measuring { $0.measure() } }
    }
    measure()
  }

  /// Lets go of whatever is moving, and measures nothing until `start`; what was measured stays.
  func rest() {
    observers.forEach(NotificationCenter.default.removeObserver)
    observers = []
    halt()
  }

  func clear() {
    rest()
    log = MotionLog()
    lists.clear()
  }

  private func observe(_ name: Notification.Name, _ act: @escaping @MainActor (ReplayMotion) -> Void) {
    observers.append(
      NotificationCenter.default.addObserver(forName: name, object: nil, queue: nil) { [weak self] _ in
        MainActor.assumeIsolated { if let self { act(self) } }
      })
  }

  private func measure() {
    measuring = true
    pulse.start()
    guard let window = AppWindows.measured(AppWindows.shown()), touches.view !== window else { return }
    touches.rest()
    touches.view?.removeGestureRecognizer(touches)
    window.addGestureRecognizer(touches)
  }

  private func halt() {
    guard measuring else { return }
    measuring = false
    pulse.stop()
    touches.rest()
    lists.rest()
    screens.rest()
    touches.view?.removeGestureRecognizer(touches)
  }

  /// A finger landed on this view: the lists around it may be about to move, and the first frame is
  /// needed to time them. True when it may be followed.
  private func landed(_ view: UIView) -> Bool {
    let around = ViewScan.around(view, hidden.options)
    lists.found(around.lists)
    if !around.lists.isEmpty { pulse.wake() }
    return !around.hidden
  }

  /// Whether a list is inside something hidden, or something hidden is over all that shows of it.
  private func isHidden(_ list: UIScrollView, showing box: CGRect, always: Bool) -> Bool {
    guard let window = list.window, !ViewScan.around(list, hidden.options).hidden else { return true }
    _ = hidden.look(in: window, always: always)
    return hidden.boxes(in: window).contains { $0.contains(box) }
  }

  /// Whether another page or another window is over a list: a banner that turns by itself down there is
  /// not what is on screen. It looks in its middle and near its corners.
  private func isCovered(_ list: UIScrollView, showing box: CGRect) -> Bool {
    guard let window = list.window else { return true }
    let shown = AppWindows.shown().drop { $0 !== window }
    return shown.isEmpty || [(0.5, 0.5), (0.2, 0.2), (0.8, 0.2), (0.2, 0.8), (0.8, 0.8)].allSatisfy { x, y in
      let spot = CGPoint(x: box.minX + box.width * x, y: box.minY + box.height * y)
      return isPaintedOver(list, at: spot, in: window)
        || shown.dropFirst().contains { isPainted($0, at: $0.convert(spot, from: window), in: $0) }
    }
  }

  /// After every turn of the main thread: a few numbers compared while nothing moves.
  private func turned() {
    let moved = lists.look()
    let arrived = screens.look(in: touches.view as? UIWindow)
    if moved || screens.moving { pulse.wake() }
    if arrived { settled() }
  }

  /// At every frame of the screen, only while something moves.
  private func framed() {
    let stopped = lists.settle()
    if lists.scrolling { scrolled(lists.travelled) }
    if stopped { settled() }
    if !lists.scrolling && !screens.moving { pulse.sleep() }
  }

  // The pictures.

  /// The lists a picture walked by.
  func found(_ views: [UIScrollView]) {
    if measuring { lists.found(views) }
  }

  /// Whether what moved last may still not be in a copy of the window.
  var isFresh: Bool { measuring && lists.isFresh }

  /// The window is about to be copied, with what changed since the last turn too.
  func picturing() {
    if measuring && lists.look() { pulse.wake() }
  }

  /// It was copied: when what it shows of a list on the move was on screen, or nil when none moves.
  func pictured() -> PictureTime? { measuring ? lists.pictured() : nil }
}
