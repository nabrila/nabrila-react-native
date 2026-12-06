import UIKit

/// How the replay records; the same options and defaults as `NabrilaReplay` in the Flutter SDK.
struct ReplayConfig {
  var frameIntervalMs = 1000.0
  var maxFrames = 120
  var maxMemoryBytes = 4_000_000
  var maxSide = 960.0
  var imageQuality = 45.0
  var videoQuality = 0.5
  var maskAllText = false
  var maskAllImages = false
}

/// Keeps the last moments of the app as small masked JPEGs, in memory. It copies the app's own
/// window (`drawHierarchy`, through `ScreenCapture`), so the phone asks for no permission and
/// nothing outside the app is seen. A picture is taken once per interval while the app is active, and
/// a picture that repeats the last one is dropped, so an idle app stores nothing. Masks are painted on
/// the copy, never on screen. Frames never touch the disk or the network until a report takes them.
///
/// `start`, `stop`, `pause` and `resume` run on the main thread; the frames are read from any thread.
@MainActor
final class ReplayRecorder {
  private var config: ReplayConfig?
  private var timer: Timer?
  private var paused = false
  private var busy = false
  /// The rule for a phone that struggles (T-52): `tick` feeds it the time of each capture.
  private var governor = ReplayGovernor()
  private var currentIntervalMs = 1000
  private let signals = SignalsCache()
  private var signalsAt = Date.distantPast
  private let store = ReplayStore()
  private let encodeQueue = DispatchQueue(label: "com.nabrila.replay.jpeg", qos: .utility)

  var running: Bool { config != nil }

  /// Safe to repeat: a second start while running changes nothing.
  func start(_ options: ReplayConfig) {
    if config != nil { return }
    config = options
    store.reset(ReplayBuffer(maxFrames: options.maxFrames, maxBytes: options.maxMemoryBytes))
    paused = false
    // A smaller picture costs `drawHierarchy` the same (it converts the whole screen at its own
    // scale), so a slow phone gets fewer frames, not smaller ones.
    governor = ReplayGovernor(baseIntervalMs: Int(max(options.frameIntervalMs, 100)), sizeLowersCost: false)
    signals.set(Signals())
    signalsAt = .distantPast
    schedule(intervalMs: Int(max(options.frameIntervalMs, 100)))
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
    signals.set(fresh)
    return governor.mode(fresh).videoAllowed
  }

  func stop() {
    timer?.invalidate()
    timer = nil
    config = nil
    store.reset(nil)
  }

  /// The main-thread half of taking one frame right now, to be kept even when it repeats the last
  /// one: the moment the report was opened. Without it an app that did not change on screen would
  /// end with a single frame, and a video needs two (the Flutter SDK keeps a frame at every tap for
  /// the same reason). The caller must then call `keep` off the main thread, before `snapshot()`.
  func captureNow() -> PendingCapture? {
    let generation = store.currentGeneration()
    guard let options = config, let pending = snapshot(options, scale: governor.mode(signals.get()).scale) else {
      return nil
    }
    return PendingCapture(shot: pending, quality: CGFloat(options.imageQuality / 100), generation: generation)
  }

  /// The other half: masks, luma and JPEG on `encodeQueue`, and the frame added with `keep`. The
  /// queue is serial, so a `tick` encode already in flight ends first and its frame lands before
  /// this one. It blocks until the frame is in the store, so `snapshot()` right after sees it. Never
  /// call it on the main thread or from `encodeQueue`; the work on that queue never waits on main.
  nonisolated func keep(_ capture: PendingCapture) {
    let store = self.store
    encodeQueue.sync {
      let picture = capture.shot.finish()
      guard let cg = picture.cgImage, let jpeg = picture.jpegData(compressionQuality: capture.quality) else { return }
      store.add(
        ReplayFrame(atMs: Int(Date().timeIntervalSince1970 * 1000), bytes: jpeg, width: cg.width, height: cg.height),
        generation: capture.generation,
        keep: true)
    }
  }

  /// Stops taking frames (while a report is open) and keeps them.
  func pause() { paused = true }
  func resume() { paused = false }

  nonisolated func snapshot() -> [ReplayFrame] { store.frames() }

  private func tick() {
    guard let options = config, !paused, !busy, UIApplication.shared.applicationState == .active else { return }
    let mode = governor.mode(signals.get())
    if mode.intervalMs != currentIntervalMs { schedule(intervalMs: mode.intervalMs) }
    readSignalsIfDue()
    if mode.paused { return }
    let startedAt = DispatchTime.now()
    // Only the window copy runs here; the masks, the luma and the JPEG are made on `encodeQueue`.
    guard let pending = snapshot(options, scale: mode.scale) else { return }
    // What the capture cost the main thread is what the app felt: the governor sees it.
    governor.captured(Double(DispatchTime.now().uptimeNanoseconds - startedAt.uptimeNanoseconds) / 1e6)
    busy = true
    let quality = CGFloat(options.imageQuality / 100)
    let store = self.store
    let generation = store.currentGeneration()
    encodeQueue.async { [weak self] in
      defer { DispatchQueue.main.async { MainActor.assumeIsolated { self?.busy = false } } }
      let picture = pending.finish()
      guard let cg = picture.cgImage, let jpeg = picture.jpegData(compressionQuality: quality) else { return }
      store.add(
        ReplayFrame(
          atMs: Int(Date().timeIntervalSince1970 * 1000), bytes: jpeg, width: cg.width, height: cg.height),
        generation: generation)
    }
  }
}

extension ReplayRecorder {
  /// The system is asked every few seconds and off the main thread, never on every frame.
  fileprivate func readSignalsIfDue() {
    guard abs(Date().timeIntervalSince(signalsAt)) >= 10 else { return }
    signalsAt = Date()
    let cache = signals
    encodeQueue.async { cache.set(DeviceSignals.read(directory: FileManager.default.temporaryDirectory)) }
  }

  /// The window now, not yet masked (`PendingShot.finish` does that, on any queue). Never above
  /// 1x: the replay needs the layout, not the sharpness.
  fileprivate func snapshot(_ options: ReplayConfig, scale: Double) -> PendingShot? {
    try? ScreenCapture.snapshot(
      maxSide: max(CGFloat(options.maxSide * scale), 120), maxScale: 1,
      options: MaskOptions(text: options.maskAllText, images: options.maskAllImages))
  }
}

/// A frame taken on the main thread and still to be masked and encoded (see `ReplayRecorder.keep`).
struct PendingCapture: Sendable {
  let shot: PendingShot
  let quality: CGFloat
  let generation: Int
}

/// The frames, behind a lock: the recorder adds from a queue and a report reads from another.
final class ReplayStore: @unchecked Sendable {
  private let lock = NSLock()
  private var buffer: ReplayBuffer?
  /// Incremented on every reset so an in-flight JPEG encode from an earlier session is dropped.
  private var generation = 0

  func currentGeneration() -> Int {
    lock.lock()
    defer { lock.unlock() }
    return generation
  }

  func reset(_ buffer: ReplayBuffer?) {
    lock.lock()
    defer { lock.unlock() }
    generation &+= 1
    self.buffer = buffer
  }

  func add(_ frame: ReplayFrame, generation expected: Int, keep: Bool = false) {
    lock.lock()
    defer { lock.unlock() }
    guard generation == expected else { return }
    buffer?.add(frame, keep: keep)
  }

  func frames() -> [ReplayFrame] {
    lock.lock()
    defer { lock.unlock() }
    return buffer?.frames ?? []
  }
}

/// The last signals read, behind a lock: a queue writes them and the main thread reads them.
final class SignalsCache: @unchecked Sendable {
  private let lock = NSLock()
  private var value = Signals()

  func set(_ signals: Signals) {
    lock.lock()
    defer { lock.unlock() }
    value = signals
  }

  func get() -> Signals {
    lock.lock()
    defer { lock.unlock() }
    return value
  }
}
