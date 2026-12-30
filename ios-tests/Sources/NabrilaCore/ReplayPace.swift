import Foundation

/// When the replay takes the pictures that something asks for: a list that went far, a screen that
/// just stopped, a tap that changed something, what the network answered. Each picture holds the app's
/// main thread while the window is copied, so it is followed by twelve times what it cost: they never
/// take more than about 8% of that thread.
///
/// A phone struggles when the governor gave it a longer interval than the one that was asked for. It
/// still gets what nobody could tell from the pictures around it, at a pace it can hold: `slowBurst` in
/// a row and then one every quarter of its interval. A list goes by in a second, and one that never
/// stops costs no more than that pace.
struct ReplayPace {
  static let costsPerGap = 12.0
  static let shortestGapMs = 200
  /// The same on a phone that struggles, but for the picture a tap asks for.
  static let slowGapMs = 300
  /// How many pictures that nobody could guess such a phone takes in a row: what a fling needs.
  static let slowBurst = 3
  /// How far a list goes, in parts of its own box, before it is worth another picture: under one, so
  /// two pictures in a row share some content.
  static let listStep = 0.6
  /// The same on a phone that struggles: as few pictures as leave no part of the list unseen.
  static let slowListStep = 0.85
  /// What a tap changes takes this long to be on screen, after the finger leaves.
  static let afterTapMs = 300
  /// What the app gets to show what the network just answered before a picture is taken of it.
  static let answerMs = 80
  /// Past this an answer is old news. After the picture of one, the next ones come `answerGapMs` apart
  /// for this long: an app that never stops asking must not fill the replay.
  static let answerStaleMs = 1000
  static let answerGapMs = 400

  /// What the next picture is for, other than its time having come: what a tap changed, or something
  /// nobody could tell from the pictures around it (a screen that came to rest, a part of a list).
  var tapped = false
  var unseen = false
  /// The picture of an answer showed nothing new, and nothing has changed or been touched since.
  var idle = false

  private let intervalMs: Int
  /// When the last picture began, and the one before.
  private var lastMs: Int?
  private var beforeMs: Int?
  /// What the last picture cost the main thread, as it was.
  private var costMs = 0.0
  /// When the pictures taken in a row would have ended at the pace of a phone that struggles.
  private var owedUntilMs = 0
  /// The newest answer of the network that no picture shows, the one that the picture being taken does,
  /// and when one was last taken for that.
  private var answeredMs: Int?
  /// The oldest of them: when they keep coming, the newest is always too young to be in a picture.
  private var oldestMs: Int?
  private var showing: Int?
  private var newsMs: Int?

  init(intervalMs: Int = 1000) { self.intervalMs = intervalMs }

  private func struggles(_ mode: ReplayMode) -> Bool { mode.intervalMs > intervalMs }

  /// How far a list goes before it is worth another picture, with the phone as `mode` says.
  func listStep(_ mode: ReplayMode) -> Double { struggles(mode) ? Self.slowListStep : Self.listStep }

  /// Milliseconds to wait before the next picture, with the phone as `mode` says.
  func waitMs(nowMs: Int, mode: ReplayMode) -> Int {
    guard let lastMs else { return 0 }
    let shortest = struggles(mode) && !tapped ? slowMs(nowMs, mode, lastMs) : Self.shortestGapMs
    let gap = min(max(Int(costMs * Self.costsPerGap), shortest), mode.intervalMs)
    return max(0, lastMs + gap - nowMs)
  }

  private func slowMs(_ nowMs: Int, _ mode: ReplayMode, _ lastMs: Int) -> Int {
    let spacing = mode.intervalMs / 4
    let early = owedUntilMs - nowMs - spacing * (Self.slowBurst - 1)
    // More than that is not a debt: the pace changed.
    guard early > 0, early <= spacing else { return Self.slowGapMs }
    return max(Self.slowGapMs, nowMs - lastMs + early)
  }

  /// A picture begins.
  mutating func began(nowMs: Int) {
    beforeMs = lastMs
    lastMs = nowMs
    showing = [answeredMs, oldestMs].compactMap { $0 }.first { (Self.answerMs...Self.answerStaleMs).contains(nowMs - $0) }
  }

  /// The one that began could not be taken: nothing has to wait because of it.
  mutating func missed() {
    lastMs = beforeMs
    showing = nil
  }

  /// The one that began cost this.
  mutating func cost(_ ms: Double) {
    if ms.isFinite, ms >= 0 { costMs = ms }
  }

  /// The one that began came out, with the phone as `mode` says: what it was for is in it.
  mutating func taken(mode: ReplayMode) {
    guard let lastMs else { return }
    if !tapped, unseen || showing != nil, struggles(mode) {
      let spacing = mode.intervalMs / 4
      let ahead = owedUntilMs - lastMs
      owedUntilMs = lastMs + spacing + (ahead > 0 && ahead <= spacing * Self.slowBurst ? ahead : 0)
    }
    if let showing {
      // Another one may have come meanwhile.
      if answeredMs == showing { answeredMs = nil }
      oldestMs = answeredMs
      newsMs = lastMs
    }
    tapped = false
    unseen = false
  }

  /// The one that came out was kept or, when it was the same as the one before, dropped.
  mutating func stored(repeated: Bool) {
    if !repeated { idle = false } else if newsMs == lastMs { idle = true }
  }

  /// The network just answered the app: what it draws next is likely about that. UIKit tells nobody
  /// that it drew, so an app that asks the network again and again and shows nothing of it would have
  /// its window copied each time: after one that was for nothing, the answers wait for a change.
  mutating func answered(nowMs: Int) {
    if idle { return }
    answeredMs = nowMs
    if oldestMs.map({ nowMs - $0 > Self.answerStaleMs }) ?? true { oldestMs = nowMs }
  }

  /// The answer did not change the layer tree. The next interval still checks for a delayed update.
  mutating func unchanged() {
    if answeredMs != nil { idle = true }
    (answeredMs, oldestMs) = (nil, nil)
  }

  /// Milliseconds until the picture of what the network answered; nil when there is none to take, or
  /// it would be old news by then.
  func newsInMs(nowMs: Int, mode: ReplayMode) -> Int? {
    guard !idle, let answeredMs else { return nil }
    let shownMs = max(nowMs, answeredMs + Self.answerMs)
    var dueMs = shownMs + waitMs(nowMs: shownMs, mode: mode)
    if let newsMs, let lastMs, shownMs - newsMs < Self.answerStaleMs { dueMs = max(dueMs, lastMs + Self.answerGapMs) }
    return dueMs - answeredMs <= Self.answerStaleMs ? dueMs - nowMs : nil
  }
}

/// When what a picture shows was on screen, in epoch milliseconds: the middle of that time. With a list
/// on the move its end is only known once the list moves on, a moment after the picture was taken.
final class PictureTime: @unchecked Sendable {
  private let lock = NSLock()
  private let sinceMs: Int
  private var untilMs: Int

  init(sinceMs: Int) {
    self.sinceMs = sinceMs
    untilMs = sinceMs
  }

  func shown(until ms: Int) {
    lock.lock()
    defer { lock.unlock() }
    untilMs = max(sinceMs, ms)
  }

  /// Any queue may ask, the main thread may still be telling it.
  var ms: Int {
    lock.lock()
    defer { lock.unlock() }
    return (sinceMs + untilMs) / 2
  }
}
