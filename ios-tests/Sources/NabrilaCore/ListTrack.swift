import CoreGraphics

/// Two times this close, in ms, are of the same frame: the beat of the screen is known that well.
let sameFrameMs = 3

/// One movement of a list, from the offset it has in each frame of the screen to the distance its
/// content goes on screen. Times are epoch milliseconds: when the frame that shows an offset began.
struct ListTrack {
  /// The part of its way that a list may also go across: past this it goes at a slant.
  private static let slant = 0.05
  /// How far across, in points, is still the same line.
  private static let shake = 4.0

  private(set) var scroll: MotionLog.Scroll
  /// How much a point of the list's own offset, across and down, moves its content on screen along
  /// the axis: an inverted list (`scaleY: -1`), a scaled one and a turned one come out right.
  private let along: CGVector
  /// The same, but away from the axis.
  private let aside: CGVector
  /// In points.
  private let screen: CGSize
  private let began: CGPoint
  /// The newest offset, still to be written: another one can come within the same frame.
  private(set) var newest: (atMs: Int, offset: CGPoint)

  /// `across` and `down` are what a point of the offset moves the content on screen; `from` is where
  /// the list was until now. The axis is the one it moves along on screen. Nil when it moves at a
  /// slant, which one distance cannot tell, or when something cannot be measured.
  init?(
    id: Int, around: [Int] = [], visit: Int = 0, box: CGRect, in screen: CGSize, across: CGVector, down: CGVector,
    from: (atMs: Int, offset: CGPoint), to offset: CGPoint
  ) {
    let by = CGPoint(x: offset.x - from.offset.x, y: offset.y - from.offset.y)
    let went = CGVector(dx: by.x * across.dx + by.y * down.dx, dy: by.x * across.dy + by.y * down.dy)
    let vertical = abs(went.dy) >= abs(went.dx)
    guard let place = Self.place(box, in: screen),
      min(abs(went.dx), abs(went.dy)) <= max(abs(went.dx), abs(went.dy)) * Self.slant
    else { return nil }
    scroll = MotionLog.Scroll(id: id, around: around, visit: visit, vertical: vertical, box: place)
    let (x, y) = (CGVector(dx: across.dx, dy: down.dx), CGVector(dx: across.dy, dy: down.dy))
    (along, aside) = vertical ? (y, x) : (x, y)
    self.screen = screen
    began = from.offset
    newest = from
    if value(from.offset) == nil || value(offset) == nil { return nil }
    // What comes next can be a moment away, as when it jumps, and must not take its place.
    write()
  }

  private static func place(_ box: CGRect, in screen: CGSize) -> [Int]? {
    MotionLog.whole([
      MotionLog.units(box.minX, of: screen.width), MotionLog.units(box.minY, of: screen.height),
      MotionLog.units(box.width, of: screen.width), MotionLog.units(box.height, of: screen.height),
    ])
  }

  /// The list is at `offset` in the frame that began at `atMs`. Of the same frame, the last one stays.
  mutating func step(to offset: CGPoint, atMs: Int) {
    guard value(offset) != nil else { return }
    if atMs > newest.atMs + sameFrameMs { write() }
    newest = (max(atMs, newest.atMs), offset)
  }

  /// At `atMs` the screen still showed the newest offset: while the main thread is busy, with a
  /// picture for one, the list stands still, and then it jumps. Also when that comes a moment later.
  mutating func hold(until atMs: Int) {
    guard atMs > newest.atMs + sameFrameMs else { return }
    step(to: newest.offset, atMs: atMs)
    write()
  }

  /// Whether at `offset` it left the line it was going along: a picture made larger goes any way.
  func strays(at offset: CGPoint) -> Bool {
    let away = (offset.x - began.x) * aside.dx + (offset.y - began.y) * aside.dy
    let far = (offset.x - began.x) * along.dx + (offset.y - began.y) * along.dy
    return abs(away) > max(Self.shake, abs(far) * Self.slant)
  }

  /// How much of its own box its content went since it was at `offset`: past one, content went by
  /// that was never seen from there.
  func travelled(from offset: CGPoint) -> Double {
    guard let now = value(newest.offset), let before = value(offset) else { return 0 }
    return Double(abs(now - before)) / Double(max(scroll.box[scroll.vertical ? 3 : 2], 1))
  }

  /// How far, in points of the screen, it took what is in it since `atMs`, now that it is at `offset`.
  /// Its path is what whoever draws it goes by, so that is what says where it was.
  func went(since atMs: Int, to offset: CGPoint) -> CGVector {
    guard let now = value(offset) else { return .zero }
    let side = scroll.vertical ? screen.height : screen.width
    let far = CGFloat((Double(now) - ended().offset.at(atMs)) / 10_000) * side
    return scroll.vertical ? CGVector(dx: 0, dy: far) : CGVector(dx: far, dy: 0)
  }

  /// Whether it is so long that the rest goes on in another path. The newest offset still counts here.
  var isFull: Bool { scroll.offset.count >= MotionLog.maxScrollPoints - 1 }

  /// The path that goes on from the newest offset, now that this `box` of the list shows.
  func next(showing box: CGRect, around: [Int]) -> ListTrack? {
    guard let place = Self.place(box, in: screen) else { return nil }
    var next = self
    next.scroll = MotionLog.Scroll(
      id: scroll.id, around: around, visit: scroll.visit, vertical: scroll.vertical, box: place)
    return next
  }

  /// The whole path: the list stopped.
  func ended() -> MotionLog.Scroll {
    var last = self
    last.write()
    return last.scroll
  }

  private mutating func write() {
    if let value = value(newest.offset) { scroll.offset.look(newest.atMs, [value]) }
  }

  private func value(_ offset: CGPoint) -> Int? {
    MotionLog.units(offset.x * along.dx + offset.y * along.dy, of: scroll.vertical ? screen.height : screen.width)
  }
}
