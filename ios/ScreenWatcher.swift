import UIKit

/// Measures how a screen, a sheet or a dialog comes and goes: what moves on top, the screen below it
/// and how dark that one gets. It is all read from the presentation layers after the turns of the main
/// thread, when what each one changed is on its way to the screen.
@MainActor
final class ScreenWatcher {
  /// A transition where nothing moves for this long, in seconds, is not looked at any more: an app can
  /// leave one half way and never end it.
  private static let patience = 1.5
  /// Nor is one that goes on for this long, whatever moves in it.
  private static let longest = 4.0

  /// A screen that arrived, or is gone.
  var followed: (MotionLog.Move) -> Void = { _ in }

  /// It holds the screens, so it goes away as soon as they are not measured.
  private struct Passing {
    /// Only to tell it from another: once it ends, what it is asked goes to something already gone,
    /// and the app with it.
    let transition: AnyObject
    let beganAt = CACurrentMediaTime()
    /// Nil until both screens are in the window.
    var stack: ScreenStack?
    var samples: [ScreenSample] = []
    /// Where the animation ends.
    var goal: ScreenSample?
    var movedAt = CACurrentMediaTime()
    var cancelled = false
  }
  private let pulse: FramePulse
  private weak var window: UIWindow?
  private var passing: Passing?
  /// The transition that was let go before its end, and whether there is one: it can be gone by then.
  private weak var givenUp: AnyObject?
  private var gaveUp = false

  init(pulse: FramePulse) { self.pulse = pulse }

  /// Whether there is something to measure at every frame.
  var moving: Bool { passing != nil }

  /// After a turn of the main thread: while something moves, each frame of the screen has one at
  /// least. True when a transition just ended.
  func look(in window: UIWindow?) -> Bool {
    let transition = ScreenTransition.moving(in: window)?.transitionCoordinator
    if let transition, transition === givenUp { return false }
    if let transition, transition === passing?.transition {
      measure(transition)
      return false
    }
    let ended = passing != nil || gaveUp
    gaveUp = false
    // Of one in a window that is no longer the one on view, nobody sees the end.
    if let last = passing, window === self.window { finish(last) }
    self.window = window
    passing = transition.map { Passing(transition: $0) }
    if let transition { measure(transition) }
    return ended
  }

  private func measure(_ transition: UIViewControllerTransitionCoordinator) {
    guard var now = passing, let window else { return }
    passing = nil
    let time = CACurrentMediaTime()
    now.cancelled = now.cancelled || transition.isCancelled
    if now.stack == nil { now.stack = ScreenStack(transition, in: window) }
    let stepped = now.stack?.animated != true
    if var sample = now.stack?.sample(atMs: stepped ? pulse.frameMs(time) : epochMs(uptime: time)) {
      sample.stepped = stepped
      if sample.top != now.samples.last?.top || sample.opacity != now.samples.last?.opacity { now.movedAt = time }
      // The screen shows what the last turn of each frame left.
      while let last = now.samples.last, last.atMs >= sample.atMs - sameFrameMs { now.samples.removeLast() }
      now.samples.append(sample)
      now.goal = now.stack?.sample(atMs: 0, shown: false)
    }
    // The screen on top can leave before the transition says it ended, or with whatever held it.
    let gone = now.stack.map { !$0.onScreen } ?? false
    if gone || time - now.movedAt > Self.patience || time - now.beganAt > Self.longest {
      givenUp = now.transition
      gaveUp = true
      if gone { finish(now) }
    } else {
      passing = now
    }
  }

  private func finish(_ ended: Passing) {
    var last = ended
    // One let go half way, like a back gesture, leaves everything as it was.
    guard !last.cancelled, let window, let stack = last.stack, stack.arrived else { return }
    if var goal = last.goal {
      goal.atMs = epochMs(uptime: CACurrentMediaTime())
      last.samples.append(goal)
    }
    if let move = MotionLog.Move(last.samples, stack.rest, in: window.bounds.size) { followed(move) }
  }

  /// Lets go of a screen on its way: half a movement says nothing.
  func rest() {
    passing = nil
    gaveUp = false
  }
}
