import UIKit

/// Measures how far each list of the app scrolls, whatever moves it: a finger, its own speed or the
/// app. It knows the lists a picture walked by and the ones under a finger, and looks at them once
/// per turn of the main thread: while nothing moves, that is comparing a few numbers.
@MainActor
final class ListWatcher {
  /// A list with a side shorter than this, in points, does not count.
  private static let leastSide: CGFloat = 24
  /// A list that stays put this long, in seconds, is worth a picture.
  private static let still = 0.1
  /// And its path ends after this: a finger that waits, or a list that goes by jumps, is one movement.
  /// By the clock: an app in the background or a main thread that hangs draws no frames to count. It
  /// is also the least a path lasts when the list changes size as it moves.
  private static let rest = 0.25
  /// One that goes on moving is seen to do it at least this often, in seconds.
  private static let look = Double(MotionSeries.lookMs) / 1000
  /// Lists known at once.
  private static let most = 60
  /// How long, in seconds, a list that may not be measured is let be before it is looked at again.
  private static let pause = 0.5

  /// The path of a list that stopped.
  var followed: (MotionLog.Scroll) -> Void = { _ in }
  /// Whether a list, of which this box shows, is hidden: then nothing of it is kept. With `true` it
  /// looks again at everything there is, whatever it costs.
  var isHidden: (UIScrollView, CGRect, Bool) -> Bool = { _, _, _ in true }
  /// Whether another page is over it: then it is not what is on screen.
  var isCovered: (UIScrollView, CGRect) -> Bool = { _, _ in true }

  private let pulse: FramePulse
  private var lists: [WatchedList] = []
  /// The time of the last picture of a list on the move, until that list moves on.
  private var picture: (list: WatchedList, time: PictureTime)?
  private var nextId = 1

  init(pulse: FramePulse) { self.pulse = pulse }

  var scrolling: Bool { lists.contains { $0.track != nil } }

  /// The lists found on screen, none of them hidden. When there are too many, one that is not on
  /// screen makes room, or the one known for longest.
  func found(_ views: [UIScrollView]) {
    lists.removeAll { $0.view == nil && $0.track == nil }
    for view in views where !lists.contains(where: { $0.view === view }) {
      if lists.count >= Self.most {
        guard let idle = lists.firstIndex(where: { $0.away }) ?? lists.firstIndex(where: { $0.track == nil })
        else { return }
        lists.remove(at: idle)
      }
      _ = follow(view)
    }
  }

  private func follow(_ view: UIScrollView) -> WatchedList {
    if let list = lists.first(where: { $0.view === view }) { return list }
    let list = WatchedList(view, id: nextId)
    nextId += 1
    lists.append(list)
    return list
  }

  /// The lists that take a view along when they scroll, closest first.
  private func around(_ view: UIView) -> [Int] {
    sequence(first: view, next: \.superview).dropFirst().compactMap { ($0 as? UIScrollView).map { follow($0).id } }
  }

  /// After a turn of the main thread, when what changed is on its way to the screen. True when a list
  /// that is followed moved.
  func look() -> Bool {
    var moved: [(list: WatchedList, view: UIScrollView, window: UIWindow)] = []
    for list in lists {
      guard let view = list.view, let window = view.window else {
        list.away = true
        end(list)
        continue
      }
      if list.away { back(list, view) }
      if view.contentOffset != list.read { moved.append((list, view, window)) }
    }
    if moved.isEmpty { return false }
    // The outer ones first: where one was when it began depends on how far they took it.
    if moved.count > 1 { moved.sort { depth(of: $0.view) < depth(of: $1.view) } }
    let now = CACurrentMediaTime()
    for (list, view, window) in moved { move(list, view, window, now) }
    return moved.contains { $0.list.track != nil }
  }

  private func depth(of view: UIView) -> Int { sequence(first: view, next: \.superview).reduce(0) { depth, _ in depth + 1 } }

  private func move(_ list: WatchedList, _ view: UIScrollView, _ window: UIWindow, _ now: TimeInterval) {
    // After a stop that no frame was there to see, this is another movement.
    if now - list.movedAt > Self.rest { end(list) }
    let before = list.offset
    list.read(view, at: now)
    if list.offset == before { return }
    // Zooming moves the offset too, but not the content along one axis.
    if view.isZooming || list.track?.strays(at: list.offset) == true || resized(list, view, window, now) {
      end(list)
    }
    let shownMs = pulse.frameMs(now)
    // Until the frame before this one, the screen showed where it was. Until this very one, if it
    // stood still: nobody sees half of a jump.
    let heldMs = shownMs - (now - list.movedAt > Self.look ? 1 : pulse.frameLengthMs)
    if list.track == nil {
      if list.beganAt > list.movedAt && now - list.beganAt < Self.pause { return }
      begin(list, view, window, from: (heldMs, before), now)
      if list.track == nil { return }
    }
    list.movedAt = now
    list.settled = false
    list.animated = isAnimated(view)
    list.track?.hold(until: heldMs)
    if let picture, picture.list === list {
      picture.time.shown(until: heldMs)
      self.picture = nil
    }
    if !list.animated { step(list, to: list.offset, atMs: shownMs) }
  }

  /// At every frame of the screen while something moves: follows the lists that Core Animation moves
  /// on its own, and lets go of the ones that rest. True when one just stopped.
  func settle() -> Bool {
    let now = CACurrentMediaTime()
    var stopped = false
    for list in lists where list.track != nil {
      if list.animated, let view = list.view {
        list.animated = isAnimated(view)
        list.movedAt = now
        let shown = view.layer.presentation()?.bounds.origin ?? view.contentOffset
        step(list, to: list.seen(shown), atMs: epochMs(uptime: now))
        continue
      }
      let since = now - list.movedAt
      if since > Self.still && !list.settled {
        list.settled = true
        stopped = true
      }
      if since > Self.rest { end(list) }
    }
    return stopped
  }

  private func isAnimated(_ view: UIView) -> Bool {
    view.layer.animationKeys()?.contains { $0.hasPrefix("bounds") } ?? false
  }

  private func step(_ list: WatchedList, to offset: CGPoint, atMs: Int) {
    list.track?.step(to: offset, atMs: atMs)
    guard let track = list.track, track.isFull else { return }
    let animated = list.animated
    end(list)
    // The rest goes on from the newest offset, and from where the list was then.
    guard let view = list.view, let box = place(of: view, at: track.newest.atMs) else { return }
    list.track = track.next(showing: box, around: around(view))
    list.animated = animated
  }

  /// Whether it goes on in another place: a header that folds as the list scrolls, a phone that turns.
  private func resized(_ list: WatchedList, _ view: UIScrollView, _ window: UIWindow, _ now: TimeInterval) -> Bool {
    window.bounds.size != list.screen || (view.bounds.size != list.size && now - list.beganAt > Self.rest)
  }

  /// `held` is where it was until this frame.
  private func begin(
    _ list: WatchedList, _ view: UIScrollView, _ window: UIWindow, from held: (atMs: Int, offset: CGPoint), _ now: TimeInterval
  ) {
    list.beganAt = now
    list.size = view.bounds.size
    list.screen = window.bounds.size
    guard !view.isZooming, let box = place(of: view, at: held.atMs) else { return }
    // A step across and another down, as the window sees them.
    let corner = view.convert(view.bounds.origin, to: window)
    func seen(_ x: CGFloat, _ y: CGFloat) -> CGVector {
      let tip = view.convert(CGPoint(x: view.bounds.minX + x, y: view.bounds.minY + y), to: window)
      return CGVector(dx: (tip.x - corner.x) / 100, dy: (tip.y - corner.y) / 100)
    }
    list.track = ListTrack(
      id: list.id, around: around(view), visit: list.visit, box: box, in: list.screen,
      across: seen(100, 0), down: seen(0, 100), from: held, to: list.offset)
  }

  /// The part of a list that showed at `atMs`, when its path begins, if it may be measured. The lists
  /// around it may have taken it along since: whoever draws it goes by where they were at that instant.
  private func place(of view: UIScrollView, at atMs: Int) -> CGRect? {
    func isSeen(_ box: CGRect) -> Bool { box.width >= Self.leastSide && box.height >= Self.leastSide }
    guard let window = view.window else { return nil }
    let now = visibleBox(of: view, in: window)
    guard isSeen(now), !isHidden(view, now, false), !isCovered(view, now) else { return nil }
    let then = visibleBox(of: view, in: window) { around in
      guard let list = lists.first(where: { $0.view === around }), let track = list.track else { return .zero }
      return track.went(since: atMs, to: list.seen(around.contentOffset))
    }
    return isSeen(then) ? then : nil
  }

  private func end(_ list: WatchedList) {
    guard let track = list.track else { return }
    list.track = nil
    list.animated = false
    // Hidden since it began to move: where it went is private too.
    if let view = list.view, let window = view.window, isHidden(view, visibleBox(of: view, in: window), true) { return }
    followed(track.ended())
  }

  /// A list back on screen: the same one, or its view used again for another.
  private func back(_ list: WatchedList, _ view: UIScrollView) {
    list.away = false
    list.visit += 1
    if view.contentOffset == list.read && view.contentSize == list.content { return }
    list.id = nextId
    nextId += 1
    list.read = view.contentOffset
    list.unseen = .zero
    list.mark.forget()
    list.pictured = view.contentOffset
    list.content = view.contentSize
  }

  // The pictures.

  /// Whether the newest offset left for the screen this very moment, or is about to: a copy of the
  /// window could still show the one before. Also of a list that has no path, for whatever reason.
  var isFresh: Bool {
    let now = CACurrentMediaTime()
    return lists.contains { list in
      if let view = list.view, view.window != nil, view.contentOffset != list.read { return true }
      return !list.animated && now - list.changedAt < 0.003
    }
  }

  /// How much of its own box the list that moved most went since the last picture.
  var travelled: Double {
    lists.reduce(0) { max($0, $1.track?.travelled(from: $1.pictured) ?? 0) }
  }

  /// A picture was just taken: distances count from here. The answer is when what it shows of the list
  /// that moved last was on screen; nil when none moves.
  func pictured() -> PictureTime? {
    let now = CACurrentMediaTime()
    picture = nil
    for list in lists {
      guard let view = list.view, view.window != nil else { continue }
      if let track = list.track, !list.animated, now - list.movedAt < Self.still / 2,
        list.movedAt > picture?.list.movedAt ?? 0
      {
        // The copy kept the main thread, so the list held still: at least until the frame before this.
        let time = PictureTime(sinceMs: track.newest.atMs)
        time.shown(until: pulse.frameMs(now) - pulse.frameLengthMs)
        picture = (list, time)
      }
      if list.pictured != list.offset || !list.mark.isSet { list.mark.set(in: view) }
      list.pictured = list.offset
      list.content = view.contentSize
    }
    return picture?.time
  }

  /// Lets go of whatever is moving; what was measured stays.
  func rest() {
    lists.forEach(end)
    picture = nil
  }

  func clear() {
    lists = []
    picture = nil
    nextId = 1
  }
}
