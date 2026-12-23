import Foundation

/// When something held the replay back and why, for the report: a video that skips a few seconds
/// because the phone was short of memory must not look like an app that froze.
struct PaceLog {
  /// Changes kept, the newest: a phone that comes and goes says it all in a few.
  static let mostChanges = 60
  static let mostStretches = 30

  private var changes: [(atMs: Int, mode: ReplayMode)] = []

  /// The replay records like `mode` from `atMs` on.
  mutating func note(_ atMs: Int, _ mode: ReplayMode) {
    if let last = changes.last?.mode, last.why == mode.why, last.paused == mode.paused,
      last.scale == mode.scale, last.intervalMs == mode.intervalMs, last.tookMs == mode.tookMs
    {
      return
    }
    changes.append((atMs, mode))
    if changes.count > Self.mostChanges { changes.removeFirst() }
  }

  mutating func clear() { changes.removeAll() }

  /// Every stretch in which something held it back between `fromMs` and `untilMs`, oldest first, with
  /// its `tMs` counted from `originMs`; `nil` without any. A stretch says the least it recorded with.
  func json(originMs: Int, fromMs: Int, untilMs: Int) -> String? {
    var out: [String] = []
    var open: (atMs: Int, mode: ReplayMode)?
    func close(_ endMs: Int) {
      guard let (atMs, mode) = open, let why = mode.why else { return }
      open = nil
      let startMs = max(atMs, fromMs)
      if endMs <= startMs { return }
      let how =
        mode.paused
        ? "\"paused\":true"
        : "\"scale\":\((mode.scale * 100).rounded() / 100),\"everyMs\":\(mode.intervalMs)"
          + (mode.tookMs.map { ",\"tookMs\":\($0)" } ?? "")
      out.append(
        "{\"tMs\":\(startMs - originMs),\"ms\":\(endMs - startMs),\"why\":\"\(why.rawValue)\",\(how)}")
    }
    for change in changes {
      let mode = change.mode
      if let now = open, now.mode.why == mode.why, now.mode.paused == mode.paused {
        let more = mode.scale > now.mode.scale || mode.intervalMs < now.mode.intervalMs
        if !more { open = (now.atMs, mode) }
        continue
      }
      close(change.atMs)
      if mode.why != nil { open = change }
    }
    close(untilMs)
    return out.isEmpty ? nil : "[" + out.suffix(Self.mostStretches).joined(separator: ",") + "]"
  }
}
