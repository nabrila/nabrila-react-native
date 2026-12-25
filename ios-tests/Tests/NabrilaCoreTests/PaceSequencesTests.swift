import XCTest

@testable import NabrilaCore

/// When the pace of iOS takes its pictures, against the sequences that the recorders of Flutter and
/// Android run too (`pace.json`, T-70). `ReplayRecorder.swift` needs UIKit and does not build here, so
/// `Phone` does what it does around `ReplayPace`: the timer of the interval, one more for what asked for a
/// picture, and what makes it ask. A change there has to change `Phone` too.
final class PaceSequencesTests: XCTestCase {
  private struct File: Decodable {
    struct Scroll: Decodable {
      let fromMs: Int
      let ms: Int
      let boxesPerSecond: Double
    }
    struct Other: Decodable { let pictures: [Int] }
    struct Sequence: Decodable {
      let name: String
      let phone: String
      let untilMs: Int
      let taps: [Int]?
      let answers: [Int]?
      let scrolls: [Scroll]?
      let pictures: [Int]
      let slackMs: [String: Int]?
      let except: [String: Other]?
    }
    let frameIntervalMs: Int
    let phones: [String: Int]
    let iosCopyMs: Double
    let sequences: [Sequence]
  }

  /// How long a list stands still before it counts as stopped (`ListWatcher.still`).
  private static let stillMs = 100

  private struct Phone {
    var pace: ReplayPace
    let mode: ReplayMode
    let copyMs: Double
    var nowMs = 0
    var timerMs: Int
    var extraMs: Int?
    var lastMs = 0
    var taken: [Int] = []

    init(intervalMs: Int, mode: ReplayMode, copyMs: Double) {
      pace = ReplayPace(intervalMs: intervalMs)
      self.mode = mode
      self.copyMs = copyMs
      timerMs = mode.intervalMs
      picture()
      taken = []
    }

    mutating func picture() {
      pace.began(nowMs: nowMs)
      extraMs = nil
      timerMs = nowMs + mode.intervalMs
      pace.cost(copyMs)
      pace.taken(mode: mode)
      pace.stored(repeated: false)
      lastMs = nowMs
      taken.append(nowMs)
      wishForNews()
    }

    mutating func tick() {
      let wait = pace.waitMs(nowMs: nowMs, mode: mode)
      if wait > 0 { wish(afterMs: wait) } else { picture() }
    }

    mutating func wish(afterMs: Int) {
      let at = nowMs + afterMs
      if let extraMs, extraMs <= at + 2 { return }
      extraMs = at
    }

    mutating func wish(for reason: WritableKeyPath<ReplayPace, Bool>) {
      pace[keyPath: reason] = true
      wish(afterMs: pace.waitMs(nowMs: nowMs, mode: mode))
    }

    mutating func wishForNews() {
      if let ms = pace.newsInMs(nowMs: nowMs, mode: mode) { wish(afterMs: ms) }
    }

    /// The timers that are due.
    mutating func fire() {
      if nowMs >= timerMs {
        timerMs += mode.intervalMs
        tick()
      }
      if let extraMs, nowMs >= extraMs {
        self.extraMs = nil
        tick()
      }
    }
  }

  /// `test/fixtures/pace.json`, found from this file up: a link here and the file in the public mirror.
  private static func fixture() throws -> File {
    var dir = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
    for _ in 0..<8 {
      let url = dir.appendingPathComponent("test/fixtures/pace.json")
      if FileManager.default.fileExists(atPath: url.path) {
        return try JSONDecoder().decode(File.self, from: Data(contentsOf: url))
      }
      dir.deleteLastPathComponent()
    }
    throw CocoaError(.fileNoSuchFile)
  }

  private func run(_ one: File.Sequence, _ file: File) throws -> [Int] {
    let intervalMs = try XCTUnwrap(file.phones[one.phone])
    let mode = ReplayMode(scale: 1, intervalMs: intervalMs, paused: false, videoAllowed: true)
    var phone = Phone(intervalMs: file.frameIntervalMs, mode: mode, copyMs: file.iosCopyMs)
    for now in 1...one.untilMs {
      phone.nowMs = now
      for at in one.taps ?? [] {
        if now == at { phone.pace.idle = false }
        if now == at + ReplayPace.afterTapMs { phone.wish(for: \.tapped) }
      }
      if one.answers?.contains(now) == true {
        phone.pace.answered(nowMs: now)
        phone.wishForNews()
      }
      for scroll in one.scrolls ?? [] {
        let end = scroll.fromMs + scroll.ms
        if now > scroll.fromMs && now <= end + Self.stillMs {
          let went = Double(max(0, min(now, end) - max(phone.lastMs, scroll.fromMs))) * scroll.boxesPerSecond / 1000
          if went >= phone.pace.listStep(mode) { phone.wish(for: \.unseen) }
        }
        if now == end + Self.stillMs + 1 { phone.wish(for: \.unseen) }
      }
      phone.fire()
    }
    return phone.taken
  }

  func testThePicturesOfEverySharedSequence() throws {
    let file = try Self.fixture()
    XCTAssertFalse(file.sequences.isEmpty)
    for one in file.sequences {
      let expected = one.except?["ios"]?.pictures ?? one.pictures
      let slack = one.slackMs?["ios"] ?? 0
      let taken = try run(one, file)
      XCTAssertTrue(
        taken.count == expected.count && zip(taken, expected).allSatisfy { abs($0 - $1) <= slack },
        "\(one.name): expected \(expected), took \(taken)")
    }
  }
}
