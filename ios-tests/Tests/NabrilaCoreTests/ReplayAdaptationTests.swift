import XCTest

@testable import NabrilaCore

/// The same cases as `ReplayAdaptationTest` in Android.
@MainActor
final class ReplayAdaptationTests: XCTestCase {
  private final class Phone: @unchecked Sendable {
    var signals = Signals()
    var reads = 0
  }

  private let phone = Phone()
  private let queue = DispatchQueue(label: "test.adaptation")
  private var now = 0

  private func adaptation(_ kind: PhoneClass = .high, paces: PaceStore? = nil) -> ReplayAdaptation {
    let made = ReplayAdaptation(
      intervalMs: 1000, phone: kind, paces: paces, queue: queue, nowMs: { [unowned self] in now }
    ) { [phone] in
      phone.reads += 1
      return phone.signals
    }
    settle()
    return made
  }

  /// What was asked of the queue is done, and what that left to the main thread too.
  private func settle() {
    queue.sync {}
    let done = expectation(description: "main thread")
    DispatchQueue.main.async { done.fulfill() }
    wait(for: [done], timeout: 5)
  }

  private func hear(_ signals: Signals, _ adaptation: ReplayAdaptation) {
    phone.signals = signals
    adaptation.refreshIfDue()
    settle()
  }

  func testReadsSignalsAtALowRate() {
    let a = adaptation()
    // The last one, with the clock of the phone set back.
    for at in [0, 9_999, 10_000, -50_000] {
      now = at
      a.refreshIfDue()
    }
    settle()
    XCTAssertEqual(phone.reads, 3)
  }

  func testAHotPhoneRecordsLessOnceRead() {
    let a = adaptation()
    XCTAssertEqual(a.mode.intervalMs, 1000)
    hear(Signals(thermal: 2), a)
    XCTAssertEqual(a.mode.intervalMs, 4000)
    // Smaller pictures would cost this phone the same.
    XCTAssertEqual(a.mode.scale, 1)
  }

  func testLittleDiskDropsTheVideo() {
    let a = adaptation()
    hear(Signals(freeDiskBytes: 1024), a)
    XCTAssertFalse(a.mode.videoAllowed)
  }

  func testSlowCapturesSpaceThePictures() {
    let a = adaptation()
    a.captured(70)
    a.captured(70)
    XCTAssertEqual(a.mode.intervalMs, 2000)
    XCTAssertEqual(a.mode.why, .slow)
  }

  func testLookingForLongWithNoPictureSpacesThemToo() {
    let a = adaptation()
    // As long as a picture may take at this pace, and no longer.
    for _ in 0..<5 { a.looked(ReplayGovernor.slowMs) }
    XCTAssertEqual(a.mode.intervalMs, 1000)
    for _ in 0..<2 { a.looked(50) }
    XCTAssertEqual(a.mode.intervalMs, 2000)
    // Twice the wait allows twice the time.
    for _ in 0..<5 { a.looked(70) }
    XCTAssertEqual(a.mode.intervalMs, 2000)
    for _ in 0..<2 { a.looked(90) }
    XCTAssertEqual(a.mode.intervalMs, 4000)
  }

  func testAQuickLookDoesNotMakeThePhoneFast() {
    let a = adaptation()
    for _ in 0..<2 { a.captured(70) }
    XCTAssertEqual(a.mode.intervalMs, 2000)
    for _ in 0..<40 { a.looked(1) }
    XCTAssertEqual(a.mode.intervalMs, 2000)
  }

  func testItBeginsWhereAPhoneLikeThisOneUsuallyIs() {
    XCTAssertEqual(adaptation(.normal).mode.intervalMs, 2000)
    XCTAssertEqual(adaptation(.low).mode.intervalMs, 4000)
    XCTAssertNil(adaptation(.low).mode.why)
  }

  func testWhatItLearnsStartsTheNextRun() throws {
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent("nabrila-pace-\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at: folder) }
    func kept() -> PaceStore { PaceStore(TextStore(directory: folder)) }
    adaptation(paces: kept()).save()
    settle()
    XCTAssertNil(kept().load())
    let a = adaptation(paces: kept())
    for _ in 0..<2 { a.captured(70) }
    a.save()
    settle()
    XCTAssertEqual(kept().load(), Pace(step: 1, patience: 2))
    XCTAssertEqual(adaptation(paces: kept()).mode.intervalMs, 2000)
  }

  func testItSaysWhenSomethingHeldTheReplayBack() throws {
    let a = adaptation()
    XCTAssertNil(a.held.json(originMs: 0, fromMs: 0, untilMs: 100))
    now = 20_000
    hear(Signals(lowMemory: true), a)
    XCTAssertTrue(a.mode.paused)
    now = 31_000
    hear(Signals(), a)
    let told = try XCTUnwrap(a.held.json(originMs: 5_000, fromMs: 5_000, untilMs: 60_000))
    XCTAssertEqual(told, #"[{"tMs":15000,"ms":11000,"why":"memory","paused":true}]"#)
  }
}
