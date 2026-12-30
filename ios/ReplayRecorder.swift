import UIKit

/// How the replay records; the same options and defaults as `NabrilaReplay` in the Flutter SDK.
struct ReplayConfig {
  var frameIntervalMs = 1000.0
  var maxFrames = 120
  var maxMemoryBytes = 6_000_000
  var maxSide = 1440.0
  var imageQuality = 45.0
  var videoQuality = 0.5
  var maskAllText = false
  var maskAllImages = false

  var masks: MaskOptions { MaskOptions(text: maskAllText, images: maskAllImages) }
}

/// Calls `look` at every frame of the screen, for as long as it is kept.
@MainActor
private final class FrameLook {
  private final class Target: NSObject {
    let look: @MainActor () -> Void
    init(_ look: @escaping @MainActor () -> Void) { self.look = look }
    @MainActor @objc func framed() { look() }
  }

  private let link: CADisplayLink

  init(_ look: @escaping @MainActor () -> Void) {
    link = CADisplayLink(target: Target(look), selector: #selector(Target.framed))
    link.add(to: .main, forMode: .common)
  }

  deinit { link.invalidate() }
}

/// Keeps the last moments of the app as small masked JPEGs, in memory. It copies the app's own
/// window (`drawHierarchy`, through `ScreenCapture`), so the phone asks for no permission and
/// nothing outside the app is seen. A change is checked once per interval while the app is active, and
/// a picture that repeats the last one is dropped, so an idle app stores nothing. Something that moves
/// (`motion`) asks for more, within `ReplayPace`. Masks are painted on the copy, never on screen.
/// Frames never touch the disk or the network until a report takes them.
///
/// `start`, `stop`, `pause` and `resume` run on the main thread; the frames are read from any thread.
@MainActor
final class ReplayRecorder {
  /// Pictures are never above this density: past it they weigh more and show nothing else.
  static let mostDensity: CGFloat = 1.5

  /// Told how long, in ms, a picture has just held the main thread.
  var onOwnWork: (Double) -> Void = { _ in }
  private var config: ReplayConfig?
  private var timer: Timer?
  /// The next picture that something asked for.
  private var extra: Timer?
  private var pace = ReplayPace()
  /// How the app moves between two pictures.
  let motion = ReplayMotion()
  private let copier = WindowCopier()
  var windowCopies: Int { copier.copies }
  private var lastStamp: Int?
  private var paused = false
  /// Looks at every frame for the screens of the report, until they are gone.
  private var leavingReport: FrameLook?
  private var busy = false
  private var hold = TransitionHold(stepMs: 100, limitMs: 1500)
  private var retryPending = false
  /// Whether the last frame of a still screen had something hidden.
  private var settledHadMasks = false
  /// Ticks that took no frame because of what was on screen: one moving, a menu, a key that is lit.
  private(set) var skippedFrozen = 0
  /// The rule for a phone that struggles: `took` tells it what each capture cost.
  private var adaptation: ReplayAdaptation?
  /// Where what that rule learns about the phone is kept, if anywhere.
  private let paces: PaceStore?
  private var leaving: NSObjectProtocol?
  private var currentIntervalMs = 1000
  private let store = ReplayStore()
  private let encodeQueue = DispatchQueue(label: "com.nabrila.replay.jpeg", qos: .utility)

  init(paces: PaceStore? = nil) { self.paces = paces }

  /// When something held the replay back since it started, for the report.
  var held: PaceLog? { adaptation?.held }

  /// Safe to repeat: a second start while running changes nothing.
  func start(_ options: ReplayConfig) {
    if config != nil { return }
    config = options
    MaskWatcher.shared.start()
    store.reset(ReplayBuffer(maxFrames: options.maxFrames, maxBytes: options.maxMemoryBytes))
    hold.clear()
    settledHadMasks = false
    lastStamp = nil
    copier.restart()
    let interval = Int(max(options.frameIntervalMs, 100))
    adaptation = ReplayAdaptation(intervalMs: interval, paces: paces, queue: encodeQueue) {
      DeviceSignals.read(directory: FileManager.default.temporaryDirectory)
    }
    pace = ReplayPace(intervalMs: interval)
    leaving = NotificationCenter.default.addObserver(
      forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: nil
    ) { [weak self] _ in MainActor.assumeIsolated { self?.adaptation?.save() } }
    schedule(intervalMs: interval)
    motion.settled = { [weak self] in self?.wish(for: \.unseen) }
    motion.tapped = { [weak self] in
      self?.pace.idle = false
      DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(ReplayPace.afterTapMs)) {
        MainActor.assumeIsolated { self?.wish(for: \.tapped) }
      }
    }
    motion.scrolled = { [weak self] far in
      guard let self, let mode = self.adaptation?.mode, far >= self.pace.listStep(mode) else { return }
      self.wish(for: \.unseen)
    }
    resume()
  }

  private func schedule(intervalMs: Int) {
    timer?.invalidate()
    currentIntervalMs = intervalMs
    let timer = Timer(timeInterval: Double(intervalMs) / 1000, repeats: true) { [weak self] _ in
      MainActor.assumeIsolated { self?.tick() }
    }
    timer.tolerance = 0.1
    RunLoop.main.add(timer, forMode: .common)
    self.timer = timer
  }

  /// Whether a video may be written with the phone as `fresh` says: with little free disk the
  /// report goes without one.
  func videoAllowed(_ fresh: Signals) -> Bool {
    adaptation?.heard(fresh)
    return adaptation?.mode.videoAllowed ?? true
  }

  func stop() {
    leavingReport = nil
    adaptation?.save()
    adaptation = nil
    leaving.map(NotificationCenter.default.removeObserver)
    leaving = nil
    timer?.invalidate()
    timer = nil
    extra?.invalidate()
    extra = nil
    config = nil
    store.reset(nil)
    motion.clear()
    copier.rest()
  }

  /// The main-thread half of taking one frame right now, to be kept even when it repeats the last
  /// one: the moment the report was opened. Without it an app that did not change on screen would
  /// end with a single frame, and a video needs two (the Flutter SDK keeps a frame at every tap for
  /// the same reason). `done` gets nil while a screen is moving. The caller must then call `keep`
  /// off the main thread, before `snapshot()`.
  func captureNow(_ done: @escaping @MainActor (PendingCapture?) -> Void) {
    let generation = store.currentGeneration()
    guard let options = config, !ScreenCapture.isMoving, !Self.showsReport else { return done(nil) }
    snapshot(options, scale: adaptation?.mode.scale ?? 1, waits: false) { taken in
      guard let shot = try? taken.get(), !ScreenCapture.isMoving else { return done(nil) }
      done(PendingCapture(shot: shot, quality: CGFloat(options.imageQuality / 100), generation: generation))
    }
  }

  /// The other half: masks, luma and JPEG on `encodeQueue`, and the frame added with `keep`. The
  /// queue is serial, so a `tick` encode already in flight ends first and its frame lands before
  /// this one. It blocks until the frame is in the store, so `snapshot()` right after sees it. Never
  /// call it on the main thread or from `encodeQueue`; the work on that queue never waits on main.
  nonisolated func keep(_ capture: PendingCapture) {
    _ = encodeQueue.sync { store.encode(capture, keep: true) }
  }

  /// Stops taking frames (while a report is open) and keeps them.
  func pause() {
    paused = true
    leavingReport = nil
    motion.rest()
    copier.rest()
    adaptation?.save()
  }

  /// Takes frames again, once the screens of the report are gone. It is let go of before React Native
  /// takes them away, and a copy shows the last frame drawn: a whole one has to go by without them,
  /// which is over when the second begins.
  func resume() {
    paused = true
    var clean = 0
    leavingReport = FrameLook { [weak self] in
      guard let self else { return }
      clean = Self.showsReport ? 0 : clean + 1
      guard clean == 2 else { return }
      self.leavingReport = nil
      self.lastStamp = nil
      self.paused = false
      if let config = self.config { self.motion.start(config.masks) }
    }
  }

  private static var showsReport: Bool {
    ScreenCapture.keyWindow()?.windowScene?.windows.contains(where: ViewScan.showsReport) ?? false
  }

  /// The network just answered the app: what it draws next is worth a picture.
  func answered() {
    guard config != nil, !paused else { return }
    pace.answered(nowMs: uptimeMs())
    // The one that is being taken says first whether anything changed.
    if !busy { wishForNews() }
  }

  nonisolated func snapshot() -> [ReplayFrame] { store.frames() }

  fileprivate func tick() {
    guard let options = config, let adaptation, !paused, !busy, UIApplication.shared.applicationState == .active
    else { return }
    let mode = adaptation.mode
    if mode.intervalMs != currentIntervalMs { schedule(intervalMs: mode.intervalMs) }
    adaptation.refreshIfDue()
    if mode.paused {
      lastStamp = nil
      copier.rest()
      return motion.rest()
    }
    motion.start(options.masks)
    let wait = pace.waitMs(nowMs: uptimeMs(), mode: mode)
    if wait > 0 { return wish(afterMs: wait) }
    let moving = ScreenCapture.isMoving
    if !moving {
      hold.clear()
    } else if let delay = hold.retry(nowMs: uptimeMs()) {
      skippedFrozen += 1
      return retry(afterMs: delay)
    }
    // Check before reading masks or allocating a bitmap. Taps, motion and retries still get
    // their picture. An opaque renderer or an animation always gets the normal cadence.
    // One of a screen on the move would not be kept.
    let look = moving ? (stamp: nil, ms: 0) : ScreenStamp.timed()
    if let stamp = look.stamp, stamp == lastStamp, !pace.unseen, !pace.tapped {
      pace.unchanged()
      adaptation.looked(look.ms)
      return
    }
    lastStamp = nil
    busy = true
    pace.began(nowMs: uptimeMs())
    // The one that something asked for is this one.
    extra?.invalidate()
    extra = nil
    // The one that comes with the interval counts from this one.
    timer?.fireDate = Date(timeIntervalSinceNow: Double(mode.intervalMs) / 1000)
    let generation = store.currentGeneration()
    // Only the window copy runs here; the masks, the luma and the JPEG are made on `encodeQueue`.
    snapshot(options, scale: mode.scale, waits: true) { [weak self] taken in
      self?.took(taken, options: options, generation: generation, moving: moving, look: look)
    }
  }

  private func took(
    _ taken: Result<PendingShot, Error>, options: ReplayConfig, generation: Int, moving: Bool,
    look: (stamp: Int?, ms: Double)
  ) {
    busy = false
    guard config != nil, !paused else { return }
    if case .failure(let reason as NotYet) = taken {
      // What it was for is still wanted.
      skippedFrozen += 1
      pace.missed()
      return retry(afterMs: reason.lookAgainMs)
    }
    guard let pending = try? taken.get() else { return }
    // A transition may have started between the first reading and the copy.
    let left = !moving && ScreenCapture.isMoving
    // The snapshot may have waited several frames for the privacy reads. Only reuse the
    // original stamp if it still describes the screen at the end of the copy.
    let again = left || look.stamp == nil ? (stamp: nil, ms: 0) : ScreenStamp.timed()
    let stableStamp = again.stamp == look.stamp ? look.stamp : nil
    // What the capture cost the main thread is what the app felt, with the looks before and after it.
    // The governor asks what one usually costs, so it hears nothing of a way of copying that is only
    // being tried.
    let costMs = look.ms + pending.mainMs + again.ms
    pace.cost(costMs)
    onOwnWork(costMs)
    if copier.choice.tells(pending.copy.way) { adaptation?.captured(costMs - copier.trialMs) }
    if left {
      skippedFrozen += 1
      return retry(afterMs: hold.retry(nowMs: uptimeMs()) ?? hold.stepMs)
    }
    // A transition that never ends must not stop the replay of a screen with nothing to hide, but
    // no picture is better than a leak: none while something is, or was, hidden.
    if !moving {
      settledHadMasks = !pending.boxes.isEmpty
    } else if settledHadMasks || !pending.boxes.isEmpty {
      skippedFrozen += 1
      return
    }
    if let mode = adaptation?.mode { pace.taken(mode: mode) }
    busy = true
    let capture = PendingCapture(shot: pending, quality: CGFloat(options.imageQuality / 100), generation: generation)
    let store = self.store
    encodeQueue.async { [weak self] in
      let stored = store.encode(capture)
      DispatchQueue.main.async {
        MainActor.assumeIsolated {
          self?.busy = false
          guard let self, store.currentGeneration() == generation, !self.paused else { return }
          if stored != nil && !moving { self.lastStamp = stableStamp }
          self.pace.stored(repeated: stored == false)
          self.wishForNews()
        }
      }
    }
  }
}

extension ReplayRecorder {
  /// What the network answered is worth a picture, once the app has had the time to show it.
  fileprivate func wishForNews() {
    guard let mode = adaptation?.mode, let ms = pace.newsInMs(nowMs: uptimeMs(), mode: mode) else { return }
    wish(afterMs: ms)
  }

  /// Something is worth a picture (see `ReplayPace`), as soon as its pace allows.
  fileprivate func wish(for reason: WritableKeyPath<ReplayPace, Bool>) {
    guard let mode = adaptation?.mode else { return }
    pace[keyPath: reason] = true
    wish(afterMs: pace.waitMs(nowMs: uptimeMs(), mode: mode))
  }

  fileprivate func wish(afterMs: Int) {
    // The one that is tried again soon is for this too.
    guard config != nil, !paused, !retryPending else { return }
    let at = Date(timeIntervalSinceNow: Double(afterMs) / 1000)
    // A list on the move asks at every frame, and the pace counts whole milliseconds.
    if let extra, extra.isValid, extra.fireDate <= at + 0.002 { return }
    extra?.invalidate()
    let timer = Timer(fire: at, interval: 0, repeats: false) { [weak self] _ in
      MainActor.assumeIsolated {
        guard let self else { return }
        self.extra = nil
        self.busy ? self.wish(afterMs: 50) : self.tick()
      }
    }
    RunLoop.main.add(timer, forMode: .common)
    extra = timer
  }

  /// The next frame as soon as the screen is still, not a whole interval later.
  fileprivate func retry(afterMs: Int) {
    if retryPending { return }
    retryPending = true
    DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(afterMs)) { [weak self] in
      MainActor.assumeIsolated {
        self?.retryPending = false
        self?.tick()
      }
    }
  }

  /// The window in a moment, not yet masked (`PendingShot.finish` does that, on any queue).
  fileprivate func snapshot(
    _ options: ReplayConfig, scale: Double, waits: Bool,
    done: @escaping @MainActor (Result<PendingShot, Error>) -> Void
  ) {
    ScreenCapture.snapshotSoon(
      maxSide: max(CGFloat(options.maxSide * scale), 120), maxScale: Self.mostDensity, options: options.masks,
      motion: motion, copier: copier, waits: waits
    ) { [weak self] taken in
      // Told to rest while this one waited to be copied: nobody else would give its memory back.
      if let self, self.paused || self.config == nil || self.adaptation?.mode.paused == true { self.copier.rest() }
      done(taken)
    }
  }
}
