import UIKit

/// Epoch milliseconds, the clock of the pictures and the events, of an instant of the phone's own
/// clock (`CACurrentMediaTime`, `UITouch.timestamp`).
func epochMs(uptime: TimeInterval) -> Int {
  Int(((Date().timeIntervalSince1970 - CACurrentMediaTime() + uptime) * 1000).rounded())
}

/// Tells when the main thread put something on screen and, only while something moves, when each
/// frame of the screen begins. An app that is still has no turns of its run loop, and then nothing of
/// this runs: the display link does not even exist.
@MainActor
final class FramePulse {
  /// After every turn of the main run loop, and before it sleeps, once Core Animation sent what
  /// changed to the screen. It runs at every turn, so it must take microseconds.
  var turned: () -> Void = {}
  /// At every frame of the screen, between `wake` and `sleep`.
  var framed: () -> Void = {}

  private var observer: CFRunLoopObserver?
  private var link: CADisplayLink?
  /// When a frame began, and how long they last: the rest begin a whole number of them away.
  private var beganAt = 0.0
  private var length = 0.0
  /// The last frame did not fit with the ones before it.
  private var doubted = false
  /// How long, in seconds, the frames can be told from the last one known.
  private static let steady = 2.0
  /// The last part of a frame, about a millisecond: what is sent then is on screen with the next one.
  private static let late = 0.06

  func start() {
    guard observer == nil else { return }
    // Core Animation commits in an observer of its own, of order 2 000 000. A main thread with more
    // work waiting, as when a screen begins to come in, takes the next turn without going to sleep.
    let moments: CFRunLoopActivity = [.beforeTimers, .beforeWaiting]
    let made = CFRunLoopObserverCreateWithHandler(nil, moments.rawValue, true, CFIndex.max) { [weak self] _, _ in
      MainActor.assumeIsolated { self?.turned() }
    }
    CFRunLoopAddObserver(CFRunLoopGetMain(), made, .commonModes)
    observer = made
  }

  func stop() {
    sleep()
    if let observer { CFRunLoopObserverInvalidate(observer) }
    observer = nil
  }

  func wake() {
    guard link == nil else { return }
    let made = CADisplayLink(target: LinkTarget(self), selector: #selector(LinkTarget.frame(_:)))
    made.add(to: .main, forMode: .common)
    link = made
  }

  func sleep() {
    link?.invalidate()
    link = nil
  }

  /// When the frame of the screen that holds `time` began, in epoch milliseconds: the phone shows
  /// what changed frame by frame, however late in it the main thread got there. The very moment when
  /// no frame was seen lately.
  func frameMs(_ time: TimeInterval) -> Int {
    guard length > 0, abs(time - beganAt) < Self.steady else { return epochMs(uptime: time) }
    return epochMs(uptime: beganAt + ((time - beganAt) / length + Self.late).rounded(.down) * length)
  }

  var frameLengthMs: Int { Int(((length > 0 ? length : 1.0 / 60) * 1000).rounded()) }

  fileprivate func frame(_ link: CADisplayLink) {
    let since = (link.timestamp - beganAt) / link.duration
    let fits = abs(since - since.rounded()) < 0.1 && length == link.duration
    // The first frame after the main thread was busy can come with a time that is not when it began;
    // only a second one in a row is another beat.
    doubted = !fits && !doubted && length == link.duration
    if !doubted { beganAt = link.timestamp }
    length = link.duration
    framed()
  }
}

/// A display link holds its target: this one lets the pulse go.
@MainActor
private final class LinkTarget: NSObject {
  private weak var pulse: FramePulse?

  init(_ pulse: FramePulse) { self.pulse = pulse }

  @objc func frame(_ link: CADisplayLink) {
    guard let pulse else { return link.invalidate() }
    pulse.frame(link)
  }
}
