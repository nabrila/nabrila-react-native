import UIKit

/// A screenshot written to the attachments folder. `bytes` is what travels of it.
struct CapturedScreen {
  let ref: String
  let bytes: Int
  let width: Int
  let height: Int
}

/// Why there is no picture right now. There can be one in a moment.
enum NotYet: Error {
  /// Something hidden may be drawn out of its place (`ViewScan.isLifted`).
  case lifted
  /// Something inside a mask may be lit, for so long.
  case lit(ms: Int)
  /// Something hidden moves on its own (`ScreenBoxes.movedAlone`).
  case moving
  /// The window has nothing on screen yet.
  case undrawn

  /// Whether covering more is enough for a picture that cannot wait.
  var canBeCovered: Bool {
    switch self {
    case .lit, .moving: return true
    case .lifted, .undrawn: return false
    }
  }

  /// When it is worth trying again. A finger that is down, or a menu, can stay for long.
  var lookAgainMs: Int {
    if case .lit(let ms) = self { return min(max(ms, 1), 250) }
    return 250
  }
}

/// The screenshot of the app's windows with every `nabrila-mask` view painted over, from
/// `drawHierarchy(in:afterScreenUpdates:)`: it renders what the screen shows, video and maps
/// included. Must run on the main thread (it reads the view tree).
@MainActor
enum ScreenCapture {
  /// How maps, web views and video players are marked; nil marks nothing.
  static var nativeMark: NativeViewMark?

  /// The report's PNG. It waits, without blocking the main thread, for a transition to end and for what
  /// the last touch lit to go out or something hidden to stop, and gives up after a second: what may
  /// still be lit is covered whole then, and what still moves with room around it. The main thread only reads the view tree and copies the window; the masks, the PNG and the
  /// file are made on `queue`, which also gets `done`.
  static func captureSettled(
    maxSide: CGFloat, attachments: Attachments, queue: DispatchQueue,
    hold: TransitionHold = TransitionHold(stepMs: 50, limitMs: 1000),
    done: @escaping (Result<CapturedScreen, Error>) -> Void
  ) {
    let waits = !hold.isOver(nowMs: uptimeMs())
    func later(_ reason: Error? = nil) {
      var hold = hold
      var delay = hold.retry(nowMs: uptimeMs())
      // The time ran out while something was lit or moved: the next one no longer waits for that.
      if delay == nil, waits, (reason as? NotYet)?.canBeCovered == true { delay = 0 }
      guard let delay else {
        let failure = NativeFailure(code: "capture_failed", message: "the screen did not settle")
        return queue.async { done(.failure(failure)) }
      }
      DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(delay)) {
        MainActor.assumeIsolated {
          captureSettled(maxSide: maxSide, attachments: attachments, queue: queue, hold: hold, done: done)
        }
      }
    }
    if isMoving { return later() }
    snapshotSoon(
      maxSide: maxSide, maxScale: nil, options: MaskOptions(), copier: WindowCopier(exact: true),
      waits: waits
    ) { taken in
      // A transition that started meanwhile: wait for it too.
      if isMoving { return later() }
      if case .failure(let error) = taken, error is NotYet { return later(error) }
      queue.async { done(taken.flatMap { shot in Result { try write(shot, attachments: attachments) } }) }
    }
  }

  nonisolated private static func write(_ shot: PendingShot, attachments: Attachments) throws -> CapturedScreen {
    guard let picture = shot.finish(), let png = picture.pngData(), let cg = picture.cgImage else {
      throw NativeFailure(code: "capture_failed", message: "PNG encoding failed")
    }
    // The viewer refuses a PNG of more than 8 bits per channel (wide-color screens give 16).
    guard pngBitDepth(png) == 8 else {
      throw NativeFailure(code: "capture_failed", message: "the PNG is not 8 bits per channel")
    }
    let made = try attachments.create(kind: "shot", ext: "png")
    do {
      try png.write(to: made.url)
    } catch {
      try? FileManager.default.removeItem(at: made.url)
      throw error
    }
    let jpeg = attachments.holdsPng ? nil : ScreenshotJpeg.insteadOf(pngBytes: png.count, image: cg)
    attachments.send(jpeg, insteadOf: made.ref)
    return CapturedScreen(ref: made.ref, bytes: jpeg?.count ?? png.count, width: cg.width, height: cg.height)
  }

  /// Whether a screen is coming or going in what a picture would show.
  static var isMoving: Bool { AppWindows.shown().contains(where: ScreenTransition.running) }

  /// Time from the first reading of the view tree to the last ones: a few display frames.
  private static let settleDelay = DispatchTimeInterval.milliseconds(46)
  /// What a change that just left for the screen takes to be in the copy too.
  private static let freshDelay = DispatchTimeInterval.milliseconds(4)
  /// What is covered around something hidden that never stops, in points: half as much again as the furthest
  /// that a copy was seen from its last readings.
  private static let movingRoom: CGFloat = 48
  /// Readings before the one that goes with the copy, at most.
  private static let mostReadings = 5

  /// Reads what is hidden now, copies the window a moment later and hides what any reading found. The
  /// copy shows the last frame put on screen, which can still hold a view that the tree no longer has (a
  /// modal just dismissed, a list just scrolled); the first reading covers it. It can also show the one
  /// before the last: a reading right before the copy knows where that one had a field that shakes.
  /// `motion` learns which lists there are and when a picture was taken, and tells when what the
  /// picture shows got on screen. `copier` picks how the window is copied; without one, the system
  /// resizes it. With `waits` it fails while something inside a mask may be lit, if it is worth waiting, and
  /// while something hidden moves on its own; without it, more is covered meanwhile.
  static func snapshotSoon(
    maxSide: CGFloat, maxScale: CGFloat?, options: MaskOptions, motion: ReplayMotion? = nil,
    copier: WindowCopier? = nil, waits: Bool = false,
    done: @escaping @MainActor (Result<PendingShot, Error>) -> Void
  ) {
    var earlier: [ScreenBoxes] = []
    var spentMs = 0.0
    /// Reads what is hidden and, `delay` later, copies the window or reads once more.
    func read(then delay: DispatchTimeInterval, left: Int) {
      let began = DispatchTime.now()
      let windows = AppWindows.shown()
      let now = ScreenBoxes(of: windows, options: options, wantNative: nativeMark != nil)
      motion?.found(now.lists)
      earlier.append(now)
      spentMs += elapsedMs(since: began)
      if let reason = notYet(earlier, in: windows.first, waits) { return done(.failure(reason)) }
      DispatchQueue.main.asyncAfter(deadline: .now() + delay) {
        MainActor.assumeIsolated {
          let isFirst = left == mostReadings
          if isFirst || left > 1 && motion?.isFresh == true { return read(then: freshDelay, left: left - 1) }
          let again = DispatchTime.now()
          var taken = Result {
            try snapshot(
              maxSide: maxSide, maxScale: maxScale, options: options, earlier: earlier, motion: motion,
              copier: copier, waits: waits)
          }
          if case .success(var shot) = taken {
            shot.mainMs = spentMs + elapsedMs(since: again)
            taken = .success(shot)
          }
          done(taken)
        }
      }
    }
    read(then: settleDelay, left: mostReadings)
  }

  private static func elapsedMs(since start: DispatchTime) -> Double {
    Double(DispatchTime.now().uptimeNanoseconds - start.uptimeNanoseconds) / 1e6
  }

  /// Why the last of `looks` allows no picture.
  private static func notYet(_ looks: [ScreenBoxes], in window: UIWindow?, _ waits: Bool) -> NotYet? {
    guard let found = looks.last else { return nil }
    if found.isLifted { return .lifted }
    if waits && ScreenBoxes.movedAlone(looks.suffix(2)) { return .moving }
    guard let window, !found.named.isEmpty else { return nil }
    let ms = MaskWatcher.shared.waitMs(for: found.named.boxes, in: window)
    return waits && ms > 0 ? .lit(ms: ms) : nil
  }

  /// The main-thread half of a picture: reads the view tree (the boxes to hide, with the ones of `earlier`)
  /// and draws the windows once, the screen's scale lowered so the longest side stays within
  /// `maxSide` pixels and never above `maxScale`. The masks are painted later, by
  /// `PendingShot.finish`, from the bitmap alone, so it can run on another queue.
  private static func snapshot(
    maxSide: CGFloat, maxScale: CGFloat?, options: MaskOptions, earlier: [ScreenBoxes], motion: ReplayMotion?,
    copier: WindowCopier?, waits: Bool
  ) throws -> PendingShot {
    let windows = AppWindows.shown()
    guard let window = windows.first else {
      throw NativeFailure(code: "capture_failed", message: "there is no window to capture")
    }
    let bounds = window.bounds
    guard bounds.width > 0, bounds.height > 0 else {
      throw NativeFailure(code: "capture_failed", message: "the window has no size")
    }
    let format = UIGraphicsImageRendererFormat.preferred()
    format.scale = captureScale(
      size: bounds.size, screenScale: min(window.screen.scale, maxScale ?? window.screen.scale), maxSide: maxSide)
    format.opaque = true
    // Standard range keeps the picture 8 bits per channel in sRGB; the automatic range gives a
    // 16-bit extended-range PNG on wide-color screens, which is three times as heavy and which the
    // viewer refuses.
    format.preferredRange = .standard
    let found = ScreenBoxes(of: windows, options: options, wantNative: nativeMark != nil)
    let looks = earlier + [found]
    if let reason = notYet(looks, in: window, waits) { throw reason }
    var boxes = ScreenBoxes.masks(looks, whole: MaskWatcher.shared.isLit)
    if !waits && ScreenBoxes.movedAlone(looks) { boxes = boxes.map { $0.insetBy(dx: -movingRoom, dy: -movingRoom) } }
    let nativeBoxes = ScreenBoxes.natives(looks)
    let now = PictureTime(sinceMs: epochMs())
    motion?.picturing()
    let copy = try (copier ?? WindowCopier()).copy(
      window, over: Array(windows.dropFirst()), hiding: boxes + nativeBoxes, as: format)
    return PendingShot(
      copy: copy, bounds: bounds, format: format, boxes: boxes,
      nativeBoxes: nativeBoxes, mark: nativeMark, time: motion?.pictured() ?? now)
  }

  static func keyWindow() -> UIWindow? {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    let active = scenes.filter { $0.activationState == .foregroundActive } + scenes
    for scene in active {
      if let window = scene.windows.first(where: { $0.isKeyWindow }) ?? scene.windows.first { return window }
    }
    return nil
  }
}
