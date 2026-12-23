import XCTest

@testable import NabrilaCore

final class PaceStoreTests: XCTestCase {
  private let root = FileManager.default.temporaryDirectory
    .appendingPathComponent("nabrila-pace-\(UUID().uuidString)")
  private var file: URL { root.appendingPathComponent(PaceStore.name) }
  private func store() -> PaceStore { PaceStore(TextStore(directory: root)) }

  override func tearDown() {
    try? FileManager.default.removeItem(at: root)
  }

  func testWhatThePhoneKeepsUpWithIsThereTheNextTime() {
    XCTAssertNil(store().load())
    store().save(Pace(step: 2, patience: 8))
    XCTAssertEqual(store().load(), Pace(step: 2, patience: 8))
  }

  func testABrokenFileIsNoMemoryAtAll() throws {
    try FileManager.default.createDirectory(
      at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
    for text in [
      "", "{", "[]", #"{"v":2,"step":1,"patience":2}"#, #"{"v":1,"step":7,"patience":2}"#,
    ] {
      try Data(text.utf8).write(to: file)
      XCTAssertNil(store().load(), text)
    }
  }

  func testTheSamePaceIsNotWrittenTwice() throws {
    let store = store()
    store.save(Pace(step: 1, patience: 2))
    try FileManager.default.removeItem(at: file)
    store.save(Pace(step: 1, patience: 2))
    XCTAssertNil(store.load())
    store.save(Pace(step: 0, patience: 2))
    XCTAssertEqual(self.store().load(), Pace(step: 0, patience: 2))
  }
}
