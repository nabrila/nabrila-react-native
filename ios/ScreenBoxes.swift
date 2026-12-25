import UIKit

/// What one reading of the views found: what to hide, in points of the picture, and the lists whose
/// movement may be measured.
@MainActor
struct ScreenBoxes {
  /// What the app named to hide it, and each one again to cover it whole.
  private(set) var named = MaskCovers()
  private var reaches: [(view: ObjectIdentifier, reach: MaskReach)] = []
  /// The rest of what is hidden: fields, texts, images, what fades.
  private var others = MaskCovers()
  private var backdrops = MaskCovers()
  private var natives = MaskCovers()
  /// Where each of the hidden ones is, in its own window.
  private var hidden: [ObjectIdentifier: [HiddenPlace]] = [:]
  private(set) var lists: [UIScrollView] = []
  /// Something hidden can be out of its place (`ViewScan.isLifted`).
  private(set) var isLifted = false

  /// Walks `windows`, which are in one picture: that of the first.
  init(of windows: [UIWindow], options: MaskOptions, wantNative: Bool) {
    guard let base = windows.first else { return }
    for window in windows {
      let found = ViewScan(window, options, wantNative: wantNative)
      let place = AppWindows.place(of: window, in: base)
      var places = ViewBoxes(window)
      func inPicture(_ box: CGRect?) -> CGRect? { box.flatMap { maskRect($0.applying(place), in: base.bounds) } }
      func add(_ covers: [(view: UIView, box: CGRect?)], to all: inout MaskCovers) {
        for cover in covers { inPicture(cover.box).map { all.add($0, of: ObjectIdentifier(cover.view)) } }
      }
      for mask in found.masks {
        let covers = places.covers(of: mask.view)
        for cover in covers { hidden[ObjectIdentifier(cover.view)] = places.whole[ObjectIdentifier(cover.view)] }
        guard mask.named else {
          add(covers, to: &others)
          continue
        }
        add(covers, to: &named)
        for reach in places.reaches(of: mask.view) {
          let seen = MaskReach(rest: inPicture(reach.rest), boxes: reach.boxes.compactMap(inPicture))
          reaches.append((ObjectIdentifier(mask.view), seen))
        }
      }
      for view in found.fading { add(places.covers(of: view), to: &others) }
      add(found.backdrops.map { ($0, places.box(of: $0)) }, to: &backdrops)
      add(found.natives.map { ($0, places.box(of: $0)) }, to: &natives)
      if window === AppWindows.measured(windows) { lists = found.lists }
      if found.isLifted { isLifted = true }
    }
  }

  /// Whether something hidden moved on its own from one look to the next: by an animation, a sheet, the
  /// keyboard. A copy of the window can be a frame older or newer than what the views say, so nobody
  /// knows where the copy has it.
  static func movedAlone(_ looks: [ScreenBoxes]) -> Bool {
    zip(looks, looks.dropFirst()).contains { before, now in
      now.hidden.contains { view, places in
        guard let were = before.hidden[view] else { return false }
        return zip(were, places).contains { wentAlone(from: $0, to: $1) }
      }
    }
  }

  /// The boxes to hide after several looks, the last one right before the copy. With `whole`, the ones of what
  /// the app named do not tell what is lit inside.
  static func masks(_ looks: [ScreenBoxes], whole: Bool) -> [CGRect] {
    let boxes = privateBoxes(looks, whole: whole)
    guard !boxes.isEmpty else { return [] }
    // UIKit does not expose the blur radius. Cover the entire effect when the path of a mask
    // crosses it, including the nearby pixels it can sample just outside its bounds.
    let effects = MaskCovers.all(looks.map(\.backdrops)).boxes
    return boxes + effects.filter { effect in
      let nearby = effect.insetBy(dx: -48, dy: -48)
      return boxes.contains { nearby.intersects($0) }
    }
  }

  private static func privateBoxes(_ looks: [ScreenBoxes], whole: Bool) -> [CGRect] {
    let others = MaskCovers.all(looks.map(\.others)).boxes
    if !whole { return MaskCovers.all(looks.map(\.named)).boxes + others }
    // All of them grown alike, whichever look they are from.
    var grown = wholeBoxes(looks.flatMap { $0.reaches.map(\.reach) })[...]
    let covers = looks.map { look in
      var covers = MaskCovers()
      for one in look.reaches { if let box = grown.removeFirst() { covers.add(box, of: one.view) } }
      return covers
    }
    return MaskCovers.all(covers).boxes + others
  }

  static func natives(_ looks: [ScreenBoxes]) -> [CGRect] { MaskCovers.all(looks.map(\.natives)).boxes }
}
