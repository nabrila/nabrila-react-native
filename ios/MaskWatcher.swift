import UIKit

/// Hears the fingers on every window of the app while the SDK is on, to know when something inside a mask
/// may be lit (`MaskTouches`). Nothing of where they go gets to a report.
@MainActor
final class MaskWatcher {
  static let shared = MaskWatcher()
  /// With one of these an app is used with no finger on what it lights up, and nobody can tell when.
  static var isAssisted = { UIAccessibility.isVoiceOverRunning || UIAccessibility.isSwitchControlRunning }

  private var touches = MaskTouches<ObjectIdentifier>()
  /// Whether the last touch was the pointer of a mouse, which lights what it is over before it presses it.
  private var hasPointer = false
  /// The lists around what each finger landed on: UIKit forgets it once one of them follows the finger.
  private var lists: [ObjectIdentifier: NSHashTable<UIScrollView>] = [:]
  private let listeners = NSHashTable<UIGestureRecognizer>.weakObjects()
  private var observer: NSObjectProtocol?

  /// Safe to repeat.
  func start() {
    if observer != nil { return }
    observer = NotificationCenter.default.addObserver(
      forName: UIWindow.didBecomeVisibleNotification, object: nil, queue: nil
    ) { [weak self] note in
      let window = note.object as? UIWindow
      MainActor.assumeIsolated { if let window { self?.listen(to: window) } }
    }
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    scenes.flatMap(\.windows).forEach(listen)
  }

  /// Nothing here looks at the app any more.
  func stop() {
    observer.map(NotificationCenter.default.removeObserver)
    observer = nil
    for listener in listeners.allObjects { listener.view?.removeGestureRecognizer(listener) }
    listeners.removeAllObjects()
    touches = MaskTouches()
    hasPointer = false
    lists = [:]
  }

  private func listen(to window: UIWindow) {
    let isKnown = window.gestureRecognizers?.contains(where: listeners.contains) ?? false
    if isKnown || !AppWindows.isOwn(window) { return }
    let listener = MaskListener(self)
    window.addGestureRecognizer(listener)
    listeners.add(listener)
  }

  /// Whether something may be lit and nobody can tell when.
  private var isBlind: Bool { hasPointer || Self.isAssisted() }

  /// Whether the masks have to be covered whole.
  var isLit: Bool { isBlind || touches.isLit(uptimeMs()) }

  /// How long it is worth waiting for what may be lit in the masks to go out. They show in `boxes`, in
  /// points of `window`: a finger can be on one through something clear in front of it.
  func waitMs(for boxes: [CGRect], in window: UIWindow) -> Int {
    let now = uptimeMs()
    touches.look(at: boxes.map { window.convert($0, to: nil) }, nowMs: now)
    return isBlind ? 0 : touches.waitMs(now)
  }

  // The fingers, in points of the screen.

  fileprivate func began(_ touch: UITouch) {
    hasPointer = touch.type == .indirectPointer
    let finger = ObjectIdentifier(touch)
    let above = touch.view.map { Array(sequence(first: $0, next: \.superview)) } ?? []
    let around = NSHashTable<UIScrollView>.weakObjects()
    above.compactMap { $0 as? UIScrollView }.forEach(around.add)
    lists[finger] = around
    let isMasked = above.isEmpty || above.contains(where: ViewScan.isNamed)
    touches.began(finger, at: place(touch), masked: isMasked, nowMs: uptimeMs())
  }

  fileprivate func moved(_ touch: UITouch) {
    let finger = ObjectIdentifier(touch)
    touches.moved(finger, to: place(touch))
    if lists[finger]?.allObjects.contains(where: \.isDragging) == true { touches.scrolled(finger) }
  }

  fileprivate func ended(_ finger: ObjectIdentifier) {
    lists[finger] = nil
    touches.ended(finger, nowMs: uptimeMs())
  }

  private func place(_ touch: UITouch) -> CGPoint {
    let point = touch.location(in: nil)
    return touch.window?.convert(point, to: nil) ?? point
  }
}

@MainActor
private final class MaskListener: SilentRecognizer {
  private weak var watcher: MaskWatcher?
  private var fingers = Set<ObjectIdentifier>()

  init(_ watcher: MaskWatcher) {
    self.watcher = watcher
    super.init()
  }

  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
    for touch in touches {
      fingers.insert(ObjectIdentifier(touch))
      watcher?.began(touch)
    }
  }

  override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) { touches.forEach { watcher?.moved($0) } }
  override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) { left(touches) }
  override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) { left(touches) }

  private func left(_ touches: Set<UITouch>) {
    for touch in touches { left(ObjectIdentifier(touch)) }
    if fingers.isEmpty { letGo() }
  }

  /// UIKit can end this without a word of the fingers that were left: those of a window that went.
  override func reset() {
    super.reset()
    fingers.forEach(left)
  }

  private func left(_ finger: ObjectIdentifier) {
    if fingers.remove(finger) != nil { watcher?.ended(finger) }
  }
}
