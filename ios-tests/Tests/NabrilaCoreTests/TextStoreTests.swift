import Foundation
import XCTest

@testable import NabrilaCore

final class TextStoreTests: XCTestCase {
  private var root: URL!

  override func setUpWithError() throws {
    root = FileManager.default.temporaryDirectory.appendingPathComponent("nabrila-test-\(UUID().uuidString)")
  }

  override func tearDownWithError() throws {
    try? FileManager.default.removeItem(at: root)
  }

  func testWritesReadsAndRemovesNestedNames() throws {
    let store = TextStore(directory: root.appendingPathComponent("store"))
    XCTAssertNil(try store.read("loop/sent.json"))
    try store.write("loop/sent.json", #"{"a":"ñ"}"#)
    XCTAssertEqual(try store.read("loop/sent.json"), #"{"a":"ñ"}"#)
    try store.write("loop/sent.json", "[]")
    XCTAssertEqual(try store.read("loop/sent.json"), "[]")
    XCTAssertEqual(
      try FileManager.default.contentsOfDirectory(atPath: store.directory.appendingPathComponent("loop").path),
      ["sent.json"])
    XCTAssertTrue(try store.remove("loop/sent.json"))
    XCTAssertFalse(try store.remove("loop/sent.json"))
    XCTAssertNil(try store.read("loop/sent.json"))
  }

  func testNamesCannotLeaveTheStore() {
    let store = TextStore(directory: root.appendingPathComponent("store"))
    for bad in ["", "../x", "a/../b", "/abs", "a//b", "a\\b", "x.tmp", "."] {
      XCTAssertThrowsError(try store.write(bad, "x"), bad)
    }
  }
}
