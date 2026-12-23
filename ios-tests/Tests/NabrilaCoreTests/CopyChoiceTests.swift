import XCTest

@testable import NabrilaCore

final class CopyChoiceTests: XCTestCase {
  /// Feeds what each way would cost, one picture after another, and returns how each was copied.
  private func run(_ choice: inout CopyChoice, pictures: Int, _ cost: (CopyWay, Int) -> Double) -> [CopyWay] {
    var seen: [CopyWay: Int] = [:]
    return (0..<pictures).map { _ in
      let way = choice.next
      let turn = seen[way, default: 0]
      seen[way] = turn + 1
      choice.took(cost(way, turn), by: way)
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
    choice.took(20, by: .resized)
    XCTAssertEqual(choice.next, .native)
    choice.failed(.native)
    XCTAssertEqual(choice.next, .resized)
    choice.took(.nan, by: .resized)
    XCTAssertEqual(choice.next, .resized)
  }
}
