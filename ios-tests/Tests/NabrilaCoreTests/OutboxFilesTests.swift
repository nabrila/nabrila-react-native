import Foundation
import XCTest

@testable import NabrilaCore

final class OutboxFilesTests: XCTestCase {
  private var root: URL!

  override func setUpWithError() throws {
    root = FileManager.default.temporaryDirectory.appendingPathComponent("nabrila-test-\(UUID().uuidString)")
  }

  override func tearDownWithError() throws {
    try? FileManager.default.removeItem(at: root)
  }

  private func outbox() -> OutboxFiles { OutboxFiles(directory: root.appendingPathComponent("outbox")) }

  func testWritesReadsListsAndDeletes() throws {
    let outbox = outbox()
    try outbox.write("b.nbr", Data([2]))
    try outbox.write("a.nbr", Data([1, 1]))
    XCTAssertEqual(outbox.list(), ["a.nbr", "b.nbr"])
    XCTAssertEqual(try outbox.read("a.nbr"), Data([1, 1]))
    XCTAssertTrue(try outbox.delete("a.nbr"))
    XCTAssertFalse(try outbox.delete("a.nbr"))
    XCTAssertNil(try outbox.read("a.nbr"))
    XCTAssertEqual(outbox.list(), ["b.nbr"])
  }

  func testWritingAgainReplacesAndLeavesNoTemporaryFile() throws {
    let outbox = outbox()
    try outbox.write("a.nbr", Data([1]))
    try outbox.write("a.nbr", Data([9, 9]))
    XCTAssertEqual(try outbox.read("a.nbr"), Data([9, 9]))
    XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: outbox.directory.path), ["a.nbr"])
  }

  func testALeftoverTemporaryFileIsNeitherListedNorKept() throws {
    let outbox = outbox()
    try outbox.write("a.nbr", Data([1]))
    try Data([7]).write(to: outbox.directory.appendingPathComponent("half.nbr.tmp"))
    XCTAssertEqual(outbox.list(), ["a.nbr"])
    outbox.deleteLeftovers()
    XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: outbox.directory.path), ["a.nbr"])
  }

  func testAnEmptyFolderListsNothing() {
    XCTAssertEqual(outbox().list(), [])
  }

  func testNamesWithPathsAreRejected() {
    for bad in ["../x", "a/b", "", "..", "x.tmp"] {
      XCTAssertThrowsError(try outbox().write(bad, Data([1])), bad)
    }
  }
}
