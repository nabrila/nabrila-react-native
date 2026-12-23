import XCTest

@testable import NabrilaCore

final class PhoneClassTests: XCTestCase {
  private func of(_ gib: Double) -> PhoneClass {
    PhoneClass.of(memoryBytes: UInt64(gib * 1_073_741_824))
  }

  func testEachGenerationOfIPhoneHasItsClass() {
    XCTAssertEqual(of(1.95), .low)  // iPhone 8
    XCTAssertEqual(of(2.8), .normal)  // iPhone XR
    XCTAssertEqual(of(3.7), .high)  // iPhone 11
    XCTAssertEqual(of(7.5), .high)  // iPhone 17
  }
}
