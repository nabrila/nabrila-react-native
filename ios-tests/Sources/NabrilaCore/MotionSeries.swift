/// Values over time, kept with as few points as they need: a point goes away while the straight
/// line between its neighbours passes within `tolerance` of it. A finger held still costs two
/// points and a fling about twenty, and whoever draws straight lines between the points gets the
/// movement back.
///
/// The same rule as `motion_series.dart` (Flutter) and `MotionSeries.kt` (Android): the cases of
/// `motion.json` are the ones the three must answer alike, number for number.
struct MotionSeries {
  /// Longest wait, in ms, between two looks at something that is on the move: a few frames.
  static let lookMs = 40

  /// How far each value of a dropped point may be from the line, both ways.
  let tolerance: [Int]

  /// `[t, v0, v1, …]` of each point kept, one after the other.
  private var points: [Int] = []

  /// The slopes, per value, of the lines that start at the last point kept and pass close enough to
  /// every point seen after it.
  private var low: [Double]
  private var high: [Double]

  /// The newest point, not kept yet.
  private var newest: [Int]
  private var pending = false

  init(_ tolerance: [Int]) {
    self.tolerance = tolerance
    low = Array(repeating: -.infinity, count: tolerance.count)
    high = Array(repeating: .infinity, count: tolerance.count)
    newest = Array(repeating: 0, count: tolerance.count + 1)
  }

  private var width: Int { tolerance.count + 1 }

  var isEmpty: Bool { points.isEmpty }

  /// Points kept so far.
  var count: Int { points.count / width }

  /// Whether every point kept has the values of the first one.
  var still: Bool {
    points.indices.dropFirst(width).allSatisfy { $0 % width == 0 || points[$0] == points[$0 - width] }
  }

  /// How long, in ms, the points kept took to get to their last values; staying there does not count.
  /// Only for a series that is not empty.
  var reachMs: Int {
    var at = points.count - width
    while at > 0 && (1..<width).allSatisfy({ points[at + $0] == points[at - width + $0] }) { at -= width }
    return points[at] - points[0]
  }

  /// Time of the first point and of the newest one, in ms. Only for a series that is not empty.
  var startMs: Int { points[0] }
  var endMs: Int { pending ? newest[0] : points[points.count - width] }

  /// The newest value number `i`. Only for a series that is not empty.
  func last(_ i: Int) -> Int { pending ? newest[i + 1] : points[points.count - width + i + 1] }

  /// Value number `i` at `t` ms on the straight lines between the points, as whoever draws them has
  /// it: still before the first one and after the newest. Only for a series that is not empty.
  func at(_ t: Int, _ i: Int = 0) -> Double {
    var (later, to) = (endMs, last(i))
    if t >= later { return Double(to) }
    for point in stride(from: points.count - width, through: 0, by: -width) {
      let (time, value) = (points[point], points[point + i + 1])
      if t >= time { return Double(value) + Double(to - value) * Double(t - time) / Double(later - time) }
      (later, to) = (time, value)
    }
    return Double(to)
  }

  /// Adds the `values` at `t` ms. A point that is not newer than the last one is ignored: time never
  /// goes back.
  mutating func add(_ t: Int, _ values: [Int]) {
    guard values.count == tolerance.count else { return }
    if points.isEmpty { return keep(t, values) }
    if t <= endMs { return }
    var since = Double(t - points[points.count - width])
    if pending && !fits(since, values) {
      keepNewest()
      since = Double(t - points[points.count - width])
    }
    let from = points.count - width + 1
    for i in tolerance.indices {
      let step = values[i] - points[from + i]
      low[i] = max(low[i], Double(step - tolerance[i]) / since)
      high[i] = min(high[i], Double(step + tolerance[i]) / since)
      newest[i + 1] = values[i]
    }
    newest[0] = t
    pending = true
  }

  /// `add`, for what is read as it is shown. With more than `lookMs` since the last time nothing new
  /// was shown, so it stood still until now: a finger that waits half way, or an app that freezes, is
  /// seen as it was and not as a slow drift.
  mutating func look(_ t: Int, _ values: [Int]) {
    if !isEmpty && t - endMs > Self.lookMs { add(t - 1, tolerance.indices.map { last($0) }) }
    add(t, values)
  }

  /// Keeps the newest point: nothing else is coming.
  mutating func close() {
    if pending { keepNewest() }
  }

  /// Goes on with the points of a closed series that began after this one ended; false, and nothing
  /// changes, when it did not.
  mutating func append(_ other: MotionSeries) -> Bool {
    guard other.tolerance == tolerance, !isEmpty, !other.isEmpty, other.startMs > endMs else { return false }
    close()
    points += other.points
    return true
  }

  /// `[t, v0, …, Δt, Δv0, …]`: the first point, with its time counted from `originMs`, and then what
  /// each one adds to the one before.
  func numbers(originMs: Int) -> [Int] {
    points.indices.map { at in
      if at >= width { return points[at] - points[at - width] }
      return at == 0 ? points[0] - originMs : points[at]
    }
  }

  private func fits(_ since: Double, _ values: [Int]) -> Bool {
    let from = points.count - width + 1
    return tolerance.indices.allSatisfy { i in
      let slope = Double(values[i] - points[from + i]) / since
      return slope >= low[i] && slope <= high[i]
    }
  }

  private mutating func keepNewest() {
    points.append(contentsOf: newest)
    pending = false
    for i in tolerance.indices {
      low[i] = -.infinity
      high[i] = .infinity
    }
  }

  private mutating func keep(_ t: Int, _ values: [Int]) {
    points.append(t)
    points.append(contentsOf: values)
  }
}
