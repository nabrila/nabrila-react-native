/// The ways of copying the window into a picture of another size.
enum CopyWay: CaseIterable {
  /// Straight at the size asked for: the system converts the screen to it while it draws.
  case resized
  /// At the screen's own scale, and made smaller later, off the main thread.
  case native
  /// Not converted at all while the main thread waits (`KeptDrawing`). It has to prove first that what comes
  /// out is the same picture.
  case kept
}

/// Which way costs this phone's main thread less. Nobody can tell beforehand, so the first pictures
/// try each one three times and the one with the lower median stays until the replay starts again.
///
/// A kept drawing is tried next to a `resized` copy of the same instant, which is the one that stays in the
/// replay, and it only counts once it came out equal as many times.
struct CopyChoice {
  static let tries = 3
  /// `resized` pictures that a kept drawing gets to prove itself: something that moves on its own can make
  /// two copies in a row differ.
  static let mostChecks = 5

  private var costs: [CopyWay: [Double]] = [:]
  private var out: Set<CopyWay> = []
  private var proofs = 0
  /// The one that stays; nil while they are on trial.
  private(set) var chosen: CopyWay?

  /// How the next picture is copied: in turns while they are on trial.
  var next: CopyWay {
    if let chosen { return chosen }
    return !out.contains(.native) && count(.native) < min(count(.resized), Self.tries) ? .native : .resized
  }

  /// Whether a kept drawing is tried too with the next picture.
  var checksKept: Bool { chosen == nil && !out.contains(.kept) && next == .resized }

  /// The best of the others, for a picture that cannot be kept.
  var spare: CopyWay { !out.contains(.native) && median(.native) < median(.resized) ? .native : .resized }

  /// What a copy cost the main thread, in milliseconds.
  mutating func took(_ ms: Double, by way: CopyWay) {
    guard chosen == nil, ms.isFinite, ms >= 0 else { return }
    costs[way, default: []].append(ms)
    settle()
  }

  /// Kept drawings that came out right until now.
  mutating func proved(_ times: Int) {
    guard chosen == nil else { return }
    proofs = times
    // Every one of them had its picture made by now.
    if proofs < Self.tries && count(.resized) >= Self.mostChecks { return failed(.kept) }
    settle()
  }

  /// Whether a copy made this way tells what the next ones will cost: one of the dearer way, which is
  /// only being tried, does not.
  func tells(_ way: CopyWay) -> Bool {
    if let chosen { return way == chosen }
    return CopyWay.allCases.allSatisfy { median(way) <= median($0) }
  }

  /// This way does not work here: the best of the others stays.
  mutating func failed(_ way: CopyWay) {
    out.insert(way)
    costs[way] = nil
    if chosen == way { chosen = nil }
    settle()
  }

  private mutating func settle() {
    let left = CopyWay.allCases.filter { !out.contains($0) }
    guard chosen == nil else { return }
    // `resized` is what the system itself does: when nothing else is left, that.
    if left.count < 2 { return chosen = left.first ?? .resized }
    guard left.allSatisfy({ count($0) >= Self.tries }), out.contains(.kept) || proofs >= Self.tries else { return }
    chosen = left.min { median($0) < median($1) }
  }

  private func count(_ way: CopyWay) -> Int { costs[way]?.count ?? 0 }

  private func median(_ way: CopyWay) -> Double {
    let sorted = (costs[way] ?? []).sorted()
    return sorted.isEmpty ? .infinity : sorted[sorted.count / 2]
  }
}
