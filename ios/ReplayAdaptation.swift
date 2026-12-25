import Foundation

/// Joins the shared `ReplayGovernor` with what the phone says, for the recorder (T-52): `captured`
/// tells it what each picture cost and `mode` is how to record now. It also keeps what the governor
/// learns about the phone for the next run (`save`) and when something held the replay back, for the
/// report (`held`). The system and the disk are only read on `queue`, never on the main thread.
@MainActor
final class ReplayAdaptation {
  static let signalsEveryMs = 10_000

  private let governor: ReplayGovernor
  private let intervalMs: Int
  private let queue: DispatchQueue
  private let paces: PaceStore?
  private let read: @Sendable () -> Signals
  private let nowMs: () -> Int
  private var signals = Signals()
  private var readAtMs: Int?
  private(set) var mode: ReplayMode
  private(set) var held = PaceLog()

  init(
    intervalMs: Int, phone: PhoneClass = PhoneClass.read(), paces: PaceStore?, queue: DispatchQueue,
    nowMs: @escaping () -> Int = epochMs, read: @escaping @Sendable () -> Signals
  ) {
    // A smaller picture costs `drawHierarchy` the same (it converts the whole screen at its own
    // scale), so a slow phone gets fewer frames, not smaller ones.
    governor = ReplayGovernor(baseIntervalMs: intervalMs, sizeLowersCost: false)
    governor.begin(phone)
    self.intervalMs = intervalMs
    self.queue = queue
    self.paces = paces
    self.nowMs = nowMs
    self.read = read
    mode = governor.mode(signals)
    guard let paces else { return }
    // What is remembered comes a moment later: it does not hold up the first pictures, which count more.
    queue.async { [weak self] in
      guard let last = paces.load() else { return }
      DispatchQueue.main.async {
        MainActor.assumeIsolated {
          self?.governor.begin(phone, last: last)
          self?.decide()
        }
      }
    }
  }

  /// What a picture cost the main thread, in milliseconds.
  func captured(_ ms: Double) {
    governor.captured(ms, signals)
    decide()
  }

  /// What it cost the main thread to find out that nothing changed, with no picture taken. A quick look
  /// says nothing of what a picture takes, and must not make the phone pass for a fast one. One that alone
  /// takes more than a picture may is as good as a slow picture.
  func looked(_ ms: Double) {
    if ms > ReplayGovernor.slowMs * Double(mode.intervalMs) / Double(intervalMs) { captured(ms) }
  }

  /// The phone just said this.
  func heard(_ fresh: Signals) {
    signals = fresh
    decide()
  }

  /// Asks the phone how it is doing, at most every few seconds.
  func refreshIfDue() {
    let now = nowMs()
    // A clock that went back does not stop it.
    if let readAtMs, abs(now - readAtMs) < Self.signalsEveryMs { return }
    readAtMs = now
    queue.async { [weak self, read] in
      let fresh = read()
      DispatchQueue.main.async { MainActor.assumeIsolated { self?.heard(fresh) } }
    }
  }

  /// Keeps what the phone kept up with, once there is something to keep.
  func save() {
    guard let paces, let learned = governor.pace else { return }
    queue.async { paces.save(learned) }
  }

  private func decide() {
    mode = governor.mode(signals)
    held.note(nowMs(), mode)
  }
}
