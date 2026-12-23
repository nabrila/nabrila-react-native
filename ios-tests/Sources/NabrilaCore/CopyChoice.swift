/// The two ways of copying the window into a picture of another size.
enum CopyWay: CaseIterable {
  /// Straight at the size asked for: the system converts the screen to it while it draws.
  case resized
  /// At the screen's own scale, and made smaller later, off the main thread.
  case native
}

/// Which way costs this phone's main thread less. Nobody can tell beforehand, so the first pictures
/// try each one three times and the one with the lower median stays until the replay starts again.
struct CopyChoice {
  static let tries = 3

  private var costs: [CopyWay: [Double]] = [:]
  /// The one that stays; nil while both are on trial.
  private(set) var chosen: CopyWay?

  /// How the next picture is copied: in turns while both are on trial.
  var next: CopyWay {
    if let chosen { return chosen }
    return count(.native) < count(.resized) ? .native : .resized
  }

  /// What a copy cost the main thread, in milliseconds.
  mutating func took(_ ms: Double, by way: CopyWay) {
    guard chosen == nil, ms.isFinite, ms >= 0 else { return }
    costs[way, default: []].append(ms)
    guard CopyWay.allCases.allSatisfy({ count($0) >= Self.tries }) else { return }
    chosen = median(.native) < median(.resized) ? .native : .resized
  }

  /// Whether a copy made this way tells what the next ones will cost: one of the dearer way, which is
  /// only being tried, does not.
  func tells(_ way: CopyWay) -> Bool {
    if let chosen { return way == chosen }
    return CopyWay.allCases.allSatisfy { median(way) <= median($0) }
  }

  /// This way does not work here: the other one stays.
  mutating func failed(_ way: CopyWay) { chosen = way == .native ? .resized : .native }

  private func count(_ way: CopyWay) -> Int { costs[way]?.count ?? 0 }

  private func median(_ way: CopyWay) -> Double {
    let sorted = (costs[way] ?? []).sorted()
    return sorted.isEmpty ? .infinity : sorted[sorted.count / 2]
  }
}
