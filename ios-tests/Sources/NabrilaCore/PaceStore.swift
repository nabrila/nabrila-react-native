import Foundation

/// Keeps what the phone kept up with (`Pace`) in the SDK's private folder, so the replay begins there
/// the next time. Two numbers about the phone and nothing about the person. Never throws: a phone
/// without it begins like any other of its class. It touches the disk: any queue but the main one.
final class PaceStore: @unchecked Sendable {
  static let name = "replay/pace.json"

  private let store: TextStore
  private let lock = NSLock()
  private var kept: Pace?

  init(_ store: TextStore) { self.store = store }

  /// What was kept the last time; `nil` when there is nothing or it is broken.
  func load() -> Pace? {
    lock.lock()
    defer { lock.unlock() }
    guard let text = (try? store.read(Self.name)) ?? nil,
      let json = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any],
      json["v"] as? Int == 1, let step = json["step"] as? Int, let patience = json["patience"] as? Int,
      ReplayGovernor.steps.indices.contains(step)
    else { return nil }
    kept = Pace(step: step, patience: patience)
    return kept
  }

  /// Writes `pace` when it is not what the disk already has.
  func save(_ pace: Pace) {
    lock.lock()
    defer { lock.unlock() }
    if pace == kept { return }
    guard (try? store.write(Self.name, #"{"v":1,"step":\#(pace.step),"patience":\#(pace.patience)}"#)) != nil
    else { return }
    kept = pace
  }
}
