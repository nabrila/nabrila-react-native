import Foundation

/// How long the main thread was held, and how a list moved under a finger, only the newest of it
/// (architecture.md, 3.19). iOS does not tell an app when its pictures reach the screen, so what is
/// known is when the main thread was free to make one. Numbers, never what is on the screen. Pure;
/// milliseconds of the epoch.
struct MainLog {
  /// A stretch of a list on the move, of up to a second.
  struct Run: Equatable {
    var from: Double
    var to: Double
    var frames = 0
    var late = 0
    var lost = 0.0
    var worst = 0.0
  }

  struct Block: Equatable {
    var from: Double
    var to: Double
    var scrolling: Bool
  }

  private(set) var runs: [Run] = []
  private(set) var late: [(at: Double, lost: Double)] = []
  private(set) var blocks: [Block] = []
  private(set) var ownMs = 0.0
  private(set) var ownLostMs = 0.0
  /// What the SDK itself took, newest last.
  private var own: [(from: Double, to: Double)] = []

  /// From here on it is a freeze: `stallMs` of `performance-rules.ts`.
  static let stallMs = 100.0

  mutating func ownWork(from: Double, to: Double) {
    guard to > from else { return }
    ownMs += to - from
    Self.keep(&own, (from, to), 12)
  }

  /// The main thread did one thing after another from `from` to `to`, with no rest.
  mutating func turn(from: Double, to: Double, scrolling: Bool) {
    guard to - from >= Self.stallMs else { return }
    let theirs = to - from - ownIn(from, to)
    if theirs >= Self.stallMs { Self.keep(&blocks, Block(from: from, to: to, scrolling: scrolling), 40) }
  }

  /// A frame of a list on the move began at `at`, and the one before it at `before`, which was to
  /// last until `due`.
  mutating func scrolled(before: Double, due: Double, at: Double) {
    let length = due - before
    guard length > 0, at > before else { return }
    var lost = max(0, at - due)
    if lost < length / 2 { lost = 0 }
    var theirs = lost - min(lost, ownIn(before, at))
    if theirs < length / 2 { theirs = 0 }
    ownLostMs += lost - theirs
    var run = Run(from: before, to: before)
    if let last = runs.last, abs(before - last.to) <= length, at - last.from <= 1000 {
      run = last
      runs.removeLast()
    }
    run.to = at
    run.frames += 1
    if theirs > 0 {
      run.late += 1
      run.lost += theirs
      run.worst = max(run.worst, theirs)
      Self.keep(&late, (before, theirs), 300)
    }
    Self.keep(&runs, run, 1200)
  }

  private func ownIn(_ from: Double, _ to: Double) -> Double {
    own.reduce(0) { $0 + max(0, min($1.to, to) - max($1.from, from)) }
  }

  /// The shape `src/performance/log.ts` reads, the same as Android's.
  var json: [String: Any] {
    func ms(_ value: Double) -> Int { Int(value.rounded()) }
    return [
      "runs": runs.map { [ms($0.from), ms($0.to), $0.frames, $0.late, 1, 0, 0, ms($0.lost), ms($0.worst)] },
      "late": late.map { [ms($0.at), ms($0.lost)] },
      "stalls": blocks.map {
        [ms($0.from), ms($0.to), ms($0.to - $0.from), $0.scrolling ? 1 : 0, 2, 0, 0, ms($0.to - $0.from)]
      },
      "own": [ms(ownMs), ms(ownLostMs)],
    ]
  }

  private static func keep<T>(_ items: inout [T], _ item: T, _ most: Int) {
    items.append(item)
    if items.count > most { items.removeFirst(items.count - most) }
  }
}
