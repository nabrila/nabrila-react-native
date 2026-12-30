import XCTest

@testable import NabrilaCore

final class CopyChoiceTests: XCTestCase {
  /// Feeds what each way would cost, one picture after another, and returns how each was copied. `proves`
  /// says whether a kept drawing comes out right at each try; without it, none can be made here.
  private func run(
    _ choice: inout CopyChoice, pictures: Int, proves: ((Int) -> Bool)? = nil, _ cost: (CopyWay, Int) -> Double
  ) -> [CopyWay] {
    var seen: [CopyWay: Int] = [:]
    var proofs = 0
    func took(_ way: CopyWay) {
      choice.took(cost(way, seen[way, default: 0]), by: way)
      seen[way, default: 0] += 1
    }
    return (0..<pictures).map { _ in
      choice.proved(proofs)
      let way = choice.next
      let checks = choice.checksKept
      took(way)
      if checks {
        if let proves {
          if proves(seen[.kept, default: 0]) { proofs += 1 }
          took(.kept)
        } else {
          choice.failed(.kept)
        }
      }
      return way
    }
  }

  func testTriesEachWayThreeTimesInTurnsAndKeepsTheCheaperOne() {
    var choice = CopyChoice()
    let ways = run(&choice, pictures: 9) { way, _ in way == .native ? 12 : 60 }
    XCTAssertEqual(ways, [.resized, .native, .resized, .native, .resized, .native, .native, .native, .native])
    var other = CopyChoice()
    XCTAssertEqual(run(&other, pictures: 8) { way, _ in way == .native ? 30 : 26 }.suffix(2), [.resized, .resized])
  }

  func testOneSlowCopyDoesNotDecide() {
    var choice = CopyChoice()
    // The first of all pays for what the others reuse.
    _ = run(&choice, pictures: 6) { way, turn in way == .native ? (turn == 0 ? 300 : 10) : 25 }
    XCTAssertEqual(choice.next, .native)
  }

  func testWhatIsChosenStays() {
    var choice = CopyChoice()
    _ = run(&choice, pictures: 6) { way, _ in way == .native ? 10 : 25 }
    for _ in 0..<20 { choice.took(500, by: .native) }
    XCTAssertEqual(choice.next, .native)
  }

  func testOnlyTheCheaperWayTellsWhatAPictureCosts() {
    var choice = CopyChoice()
    choice.failed(.kept)
    var told: [CopyWay] = []
    for _ in 0..<8 {
      let way = choice.next
      choice.took(way == .native ? 35 : 66, by: way)
      if choice.tells(way) { told.append(way) }
    }
    // The first one had nothing to be compared with.
    XCTAssertEqual(told, [.resized, .native, .native, .native, .native, .native])
    // The memory was with another picture and this one was copied the other way.
    XCTAssertFalse(choice.tells(.resized))
  }

  func testAWayThatFailsIsNotTriedAgain() {
    var choice = CopyChoice()
    choice.failed(.kept)
    choice.took(20, by: .resized)
    XCTAssertEqual(choice.next, .native)
    choice.failed(.native)
    XCTAssertEqual(choice.next, .resized)
    choice.took(.nan, by: .resized)
    XCTAssertEqual(choice.next, .resized)
  }

  // A kept drawing.

  func testAKeptDrawingIsUsedOnceItProvedToBeRightAndCheaper() {
    var choice = CopyChoice()
    let ways = run(&choice, pictures: 8, proves: { _ in true }) { way, _ in [.resized: 35, .native: 16, .kept: 5][way]! }
    // Until then the picture is always one of the other two.
    XCTAssertEqual(ways, [.resized, .native, .resized, .native, .resized, .native, .kept, .kept])
  }

  func testAKeptDrawingThatIsDearerIsNotUsed() {
    var choice = CopyChoice()
    // What happens where the system converts it after all.
    let ways = run(&choice, pictures: 9, proves: { _ in true }) { way, _ in [.resized: 35, .native: 16, .kept: 17][way]! }
    XCTAssertEqual(ways.suffix(3), [.native, .native, .native])
  }

  func testAKeptDrawingThatNeverComesOutRightIsNotUsed() {
    var choice = CopyChoice()
    let ways = run(&choice, pictures: 12, proves: { _ in false }) { way, _ in [.resized: 20, .native: 30, .kept: 1][way]! }
    XCTAssertEqual(ways.filter { $0 == .resized }.count, 9)
    XCTAssertFalse(ways.contains(.kept))
    XCTAssertFalse(choice.checksKept, "it is not tried for ever")
    XCTAssertEqual(choice.chosen, .resized)
  }

  func testSomethingThatMovedInOneOfTheTriesDoesNotRuleItOut() {
    var choice = CopyChoice()
    let ways = run(&choice, pictures: 10, proves: { $0 != 1 }) { way, _ in [.resized: 35, .native: 16, .kept: 5][way]! }
    XCTAssertEqual(ways.last, .kept)
    XCTAssertEqual(ways.filter { $0 == .resized }.count, 4)
  }

  func testAKeptDrawingThatStopsBeingRightGivesWayToTheBestOfTheOthers() {
    var choice = CopyChoice()
    _ = run(&choice, pictures: 7, proves: { _ in true }) { way, _ in [.resized: 35, .native: 16, .kept: 5][way]! }
    XCTAssertEqual(choice.next, .kept)
    XCTAssertEqual(choice.spare, .native)
    choice.failed(.kept)
    XCTAssertEqual(choice.next, .native)
    choice.failed(.native)
    XCTAssertEqual(choice.next, .resized)
  }

  func testAPictureThatMustBeExactIsNeverKept() {
    var choice = CopyChoice()
    choice.failed(.kept)
    choice.failed(.resized)
    XCTAssertEqual(choice.next, .native)
    XCTAssertFalse(choice.checksKept)
    choice.failed(.native)
    XCTAssertEqual(choice.next, .resized)
  }
}
