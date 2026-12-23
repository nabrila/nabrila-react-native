import CoreGraphics

/// A screen on its way, at one frame. Boxes are in points of the window.
struct ScreenSample {
  var atMs: Int
  /// What moves on top, and how opaque it is, 0 to 1.
  var top: CGRect
  var opacity = 1.0
  /// The screen below.
  var below: CGRect?
  var belowOpacity = 1.0
  /// How dark the one below gets, 0 to 1.
  var shade = 0.0
  /// The main thread moves it, frame by frame: while that thread is busy the screen stands still.
  /// Core Animation goes on by itself.
  var stepped = false

  /// Whether what moves on top is in another place than in `other`, or is seen more or less.
  func isAway(from other: ScreenSample) -> Bool {
    let (a, b) = (top, other.top)
    return [a.minX - b.minX, a.minY - b.minY, a.width - b.width, a.height - b.height].contains { abs($0) >= 0.1 }
      || abs(opacity - other.opacity) >= 0.002
  }
}

/// Where both screens of a transition are when nothing moves.
struct ScreenRest {
  /// The one on top comes in; otherwise it leaves.
  let entering: Bool
  /// The one below still shows around the one on top: a sheet, a dialog.
  let overlay: Bool
  let top: CGRect
  /// What people see move: all of `top` or, when it is a clear page, what it paints.
  var box: CGRect
  let below: CGRect
}

extension MotionLog.Move {
  /// The movement seen in `samples`; nil when nothing moved. Lengths are in parts of `screen`, and
  /// a sample with something that cannot be measured is left out.
  init?(_ samples: [ScreenSample], _ rest: ScreenRest, in screen: CGSize) {
    func x(_ length: CGFloat) -> Int? { MotionLog.units(length, of: screen.width) }
    func y(_ length: CGFloat) -> Int? { MotionLog.units(length, of: screen.height) }
    guard let box = MotionLog.whole([x(rest.box.minX), y(rest.box.minY), x(rest.box.width), y(rest.box.height)])
    else { return nil }
    self.init(entering: rest.entering, box: box)
    func put(_ place: [Int], in series: inout MotionSeries, _ sample: ScreenSample) {
      sample.stepped ? series.look(sample.atMs, place) : series.add(sample.atMs, place)
    }
    var dark = false
    // Its first frames can show it where the animation ends: it is not on its way yet.
    let start = samples.last.flatMap { end in samples.firstIndex { $0.isAway(from: end) } } ?? 0
    for sample in samples.dropFirst(start) {
      let scale = scaleOf(sample.top, rest.top)
      let place = MotionLog.whole([
        x(sample.top.minX + (rest.box.minX - rest.top.minX) * scale),
        y(sample.top.minY + (rest.box.minY - rest.top.minY) * scale),
        MotionLog.parts(scale), MotionLog.parts(sample.opacity),
      ])
      guard let place, let shade = MotionLog.parts(sample.shade) else { continue }
      put(place, in: &top, sample)
      if let shown = sample.below {
        // The viewer moves a whole picture of the screen: this is the place of that picture.
        let scale = scaleOf(shown, rest.below)
        let place = MotionLog.whole([
          x(shown.minX - rest.below.minX * scale), y(shown.minY - rest.below.minY * scale),
          MotionLog.parts(scale), MotionLog.parts(sample.belowOpacity),
        ])
        if let place { put(place, in: &under, sample) }
      }
      put([shade], in: &dim, sample)
      dark = dark || shade > 2
    }
    if top.isEmpty { return nil }
    // To the viewer, a part of the screen without a shade is a page inside another one.
    let whole = box[2] > 9950 && box[3] > 9950
    if !rest.overlay && !(whole && dark) { dim = MotionSeries(dim.tolerance) }
  }
}

private func scaleOf(_ shown: CGRect, _ rest: CGRect) -> Double {
  rest.width > 0 ? shown.width / rest.width : 1
}
