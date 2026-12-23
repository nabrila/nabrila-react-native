/// How the app moved between the pictures of a replay, as the report carries it (`replay.motion`):
/// the path of each finger, how far each list scrolled and how screens, sheets and dialogs came and
/// went. Positions only, never content. It holds what already stopped; the oldest go first when
/// there is too much. Lengths are in 1/10000 of the screen's width (x) or height (y); scale, opacity
/// and shade in 1/1000. Same limits and order as `ReplayMotion.toJson` in Dart.
struct MotionLog {
  static let maxTouches = 400
  static let maxTouchPoints = 600
  static let maxScrolls = 200
  /// Points in the path of one list; a longer one goes on in another path.
  static let maxScrollPoints = 600
  static let maxMoves = 100
  /// Numbers a report may carry.
  static let maxNumbers = 12_000
  /// A list that got where it is in no more than this, two frames of the screen, jumped there.
  private static let jumpMs = 34

  /// A length in parts of the screen's side, 1/10000 each. An app can hand over anything: a number
  /// that is not finite gives nil, and what it belongs to is not kept.
  static func units(_ length: Double, of side: Double) -> Int? { integer(length / side * 10_000) }

  /// A scale, an opacity or a shade, in 1/1000.
  static func parts(_ share: Double) -> Int? { integer(share * 1000) }

  private static func integer(_ value: Double) -> Int? {
    value.isFinite ? Int(min(max(value, -1e12), 1e12).rounded()) : nil
  }

  /// All of them, or nil when one is missing.
  static func whole(_ values: [Int?]) -> [Int]? {
    let known = values.compactMap { $0 }
    return known.count == values.count ? known : nil
  }

  /// Half a point of the screen each way, about what a finger shakes.
  static func finger() -> MotionSeries { MotionSeries([15, 8]) }

  /// One list, from the moment it starts moving until it stops. The offset grows as the content goes
  /// up or left; the same list keeps its `id` from one gesture to the next.
  struct Scroll {
    let id: Int
    /// The lists it is in, closest first: it goes along when they scroll.
    var around: [Int] = []
    /// How many times the list went out of sight and came back before this.
    var visit = 0
    let vertical: Bool
    /// The part of the list on screen as it starts: `[x, y, width, height]`.
    let box: [Int]
    var offset = MotionSeries([4])
  }

  /// One screen, sheet or dialog coming or going (`x`, `y`, `scale`, `opacity` of its corner), the
  /// screen below it, and how dark that one gets.
  struct Move {
    var entering: Bool
    /// What moves, where it rests.
    var box: [Int]
    var top = MotionSeries([5, 5, 2, 4])
    var under = MotionSeries([5, 5, 2, 4])
    var dim = MotionSeries([4])
  }

  private var touches: [MotionSeries] = []
  private var scrolls: [Scroll] = []
  private var moves: [Move] = []

  /// A finger that left the screen.
  mutating func add(touch: MotionSeries) {
    var touch = touch
    touch.close()
    if !touch.isEmpty { Self.insert(touch, in: &touches, most: Self.maxTouches) { $0.startMs } }
  }

  /// A list that stopped, if it ever moved. A jump goes on in the last path of its list: an app that
  /// jumps often would push every other movement out, and without the jump the viewer draws the next
  /// picture out of place.
  mutating func add(scroll: Scroll) {
    var scroll = scroll
    scroll.offset.close()
    if scroll.offset.still { return }
    if scroll.offset.reachMs <= Self.jumpMs, let last = lastPath(of: scroll),
      scrolls[last].offset.count + scroll.offset.count <= Self.maxScrollPoints,
      scrolls[last].offset.append(scroll.offset)
    {
      return
    }
    Self.insert(scroll, in: &scrolls, most: .max) { $0.offset.startMs }
    // A jump can have made the path of a list that began long ago one of the newest.
    if scrolls.count > Self.maxScrolls,
      let oldest = scrolls.indices.min(by: { scrolls[$0].offset.endMs < scrolls[$1].offset.endMs })
    {
      scrolls.remove(at: oldest)
    }
  }

  /// The path that this one can go on in. The viewer gives each path to one visit to a screen: what
  /// happens in the next one is not part of it.
  private func lastPath(of list: Scroll) -> Int? {
    let last = scrolls.lastIndex {
      $0.id == list.id && $0.visit == list.visit && $0.vertical == list.vertical && $0.box == list.box
        && $0.around == list.around
    }
    guard let last, !moves.contains(where: { $0.top.endMs > scrolls[last].offset.endMs }) else { return nil }
    return last
  }

  /// A screen that arrived, or is gone. Some transitions draw a picture of the screen at another size
  /// and leave the screen itself where it was: nothing is said of one that was never seen to move, and
  /// the viewer fades what nobody measured.
  mutating func add(move: Move) {
    var move = move
    move.top.close()
    move.under.close()
    move.dim.close()
    if move.top.isEmpty || (move.top.still && move.under.still && move.dim.still) { return }
    Self.insert(move, in: &moves, most: Self.maxMoves) { $0.top.startMs }
  }

  /// In the order they began, whichever ended first.
  private static func insert<T>(_ item: T, in items: inout [T], most: Int, by start: (T) -> Int) {
    let after = items.lastIndex { start($0) <= start(item) }.map { $0 + 1 } ?? 0
    items.insert(item, at: after)
    if items.count > most { items.removeFirst(items.count - most) }
  }

  /// The movements since `sinceMs`, timed from `originMs`, as JSON; nil without any.
  func json(originMs: Int, sinceMs: Int) -> String? {
    var room = Self.maxNumbers
    /// The newest that fit, in the order they began, each with the numbers of its `series`.
    func newest<T>(_ items: [T], _ extra: Int, series: (T) -> [MotionSeries]) -> [(item: T, numbers: [[Int]])] {
      var out: [(item: T, numbers: [[Int]])] = []
      for item in items.reversed() {
        let parts = series(item)
        // One that began before another can end after it.
        if parts[0].endMs < sinceMs { continue }
        let numbers = parts.map { $0.isEmpty ? [] : $0.numbers(originMs: originMs) }
        let count = numbers.reduce(extra) { $0 + $1.count }
        if count > room { break }
        room -= count
        out.append((item, numbers))
      }
      return out.reversed()
    }
    func list(_ numbers: [Int]) -> String { "[" + numbers.map(String.init).joined(separator: ",") + "]" }

    let moved = newest(moves, 4) { [$0.top, $0.under, $0.dim] }.map { move, numbers in
      let (under, dim) = (numbers[1], numbers[2])
      var json = #"{"way":"\#(move.entering ? "in" : "out")","box":\#(list(move.box)),"top":\#(list(numbers[0]))"#
      if !under.isEmpty { json += #","under":\#(list(under))"# }
      if !dim.isEmpty { json += #","dim":\#(list(dim))"# }
      return json + "}"
    }
    let told = newest(scrolls, 5) { [$0.offset] }
    let ids = Set(told.map(\.item.id))
    let scrolled = told.map { scroll, numbers in
      // The closest list that takes it along, of the ones this report tells about.
      let carrier = scroll.around.first(where: ids.contains).map { #","in":\#($0)"# } ?? ""
      let axis = scroll.vertical ? "y" : "x"
      return #"{"id":\#(scroll.id)\#(carrier),"axis":"\#(axis)","box":\#(list(scroll.box)),"points":\#(list(numbers[0]))}"#
    }
    let touched = newest(touches, 0) { [$0] }.map { list($0.numbers[0]) }
    let kinds = [("touches", touched), ("scrolls", scrolled), ("moves", moved)].filter { !$0.1.isEmpty }
    let parts = kinds.map { name, items in #""\#(name)":[\#(items.joined(separator: ","))]"# }
    return parts.isEmpty ? nil : "{" + parts.joined(separator: ",") + "}"
  }
}
