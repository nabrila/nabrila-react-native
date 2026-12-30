import UIKit

/// Settles one promise: a result, or a stable error `code` and `message`.
public typealias NabrilaDone = (Any?, String?, String?) -> Void

/// What `Nabrila.mm` calls. It only hands the work to its own classes (architecture.md, 3.17,
/// rule 5): the outbox and the store (shared core), `ScreenCapture`, `DeviceReader`, `HttpUpload`
/// and `sealToOutbox`. Every method answers off the main thread unless UIKit needs it, and every
/// error becomes a rejection with a stable code, never a crash of the host app.
@objc(NabrilaNative)
public final class NabrilaNative: NSObject {
  @objc public static let shared = NabrilaNative()

  private let queue = DispatchQueue(label: "com.nabrila.native", qos: .utility, attributes: .concurrent)
  private let outbox = OutboxFiles.inAppSupport()
  private let store = TextStore.inAppSupport()
  private let attachments = Attachments.inTemporary()
  private var recorder: ReplayRecorder?
  private var performance: PerformanceMeter?
  private var replayVideoQuality = 0.5
  private let taker: ReplayTaker

  private override init() {
    taker = ReplayTaker(attachments: attachments)
    super.init()
    queue.async { [outbox, attachments] in
      // Leftovers of a process killed mid-write/mid-encode, and captures nobody can ask for any more.
      outbox?.deleteLeftovers()
      attachments.deleteAll()
      VideoEncoder.deleteLeftovers()
    }
  }

  @objc public func deviceModel(_ done: @escaping NabrilaDone) {
    work(done, "io") { DeviceReader.model() }
  }

  @objc public func deviceInfo(_ done: @escaping NabrilaDone) {
    onMain(done, "io") { DeviceReader.info() }
  }

  @objc public func appInfo(_ done: @escaping NabrilaDone) {
    work(done, "io") { DeviceReader.app() }
  }

  @objc public func captureScreen(_ maxSide: Double, done: @escaping NabrilaDone) {
    let attachments = self.attachments
    let queue = self.queue
    DispatchQueue.main.async {
      MainActor.assumeIsolated {
        ScreenCapture.captureSettled(maxSide: CGFloat(maxSide), attachments: attachments, queue: queue) { result in
          self.settle(done, "capture_failed") {
            let shot = try result.get()
            return [
              "ref": shot.ref, "bytes": Double(shot.bytes), "width": Double(shot.width),
              "height": Double(shot.height),
            ] as [String: Any]
          }
        }
      }
    }
  }

  /// An empty ref means there is nothing to send. Recording stays paused until the replay is
  /// released, so the screens of the report are not recorded.
  @objc public func takeReplay(_ budgetBytes: Double, originMs: Double, done: @escaping NabrilaDone) {
    work(done, "io") {
      guard let frozen = try self.freeze(originMs) else { return Self.answer(nil) }
      var taken: TakenReplay?
      defer { if taken == nil { try? self.releaseReplay(frozen.ref) } }
      taken = try self.taker.pack(frozen.ref, budgetBytes: Self.safeInt(budgetBytes, fallback: 0))
      return Self.answer(taken)
    }
  }

  @objc public func freezeReplay(_ originMs: Double, done: @escaping NabrilaDone) {
    work(done, "io") {
      let frozen = try self.freeze(originMs)
      let times = frozen?.frames.map(\.atMs) ?? []
      return ["ref": frozen?.ref ?? "", "spanMs": Double((times.last ?? 0) - (times.first ?? 0))] as [String: Any]
    }
  }

  @objc public func packReplay(_ ref: String, budgetBytes: Double, done: @escaping NabrilaDone) {
    work(done, "io") {
      Self.answer(try self.taker.pack(ref, budgetBytes: Self.safeInt(budgetBytes, fallback: 0)))
    }
  }

  private static func answer(_ taken: TakenReplay?) -> [String: Any] {
    [
      "ref": taken?.ref ?? "", "bytes": Double(taken?.bytes ?? 0), "metaJson": taken?.metaJson ?? "",
      "originMs": Double(taken?.originMs ?? 0),
    ]
  }

  /// Pauses the recording and freezes what it kept, with a picture of this moment while the app is
  /// still what is on screen. Nil, and the recording goes on, when there is nothing. Never on main.
  private func freeze(_ originMs: Double) throws -> FrozenReplay? {
    try taker.freezing { try freezeNow(originMs) }
  }

  private func freezeNow(_ originMs: Double) throws -> FrozenReplay? {
    // The disk is read here, off the main thread; with little left the report goes without video.
    let signals = DeviceSignals.read(directory: FileManager.default.temporaryDirectory)
    // Main only reads the view tree and draws the window; the masks and the JPEG of the frame
    // that marks this moment are made below, off the main thread.
    final class Moment: @unchecked Sendable {
      var recorder: ReplayRecorder?
      var pending: PendingCapture?
      var motion: MotionLog?
      var held: PaceLog?
      var videoQuality = 0.5
    }
    let moment = Moment()
    let ready = DispatchSemaphore(value: 0)
    DispatchQueue.main.async {
      MainActor.assumeIsolated {
        moment.videoQuality = self.replayVideoQuality
        guard let recorder = self.recorder, recorder.videoAllowed(signals) else {
          ready.signal()
          return
        }
        moment.recorder = recorder
        recorder.captureNow { pending in
          moment.pending = pending
          // Pausing lets go of whatever is moving, so the movement is whole.
          recorder.pause()
          moment.motion = recorder.motion.log
          moment.held = recorder.held
          ready.signal()
        }
      }
    }
    ready.wait()
    let recorder = moment.recorder
    let videoQuality = moment.videoQuality
    // `keep` returns once the frame is in the store, so `snapshot()` holds it.
    if let pending = moment.pending { recorder?.keep(pending) }
    let frames = recorder?.snapshot() ?? []
    var frozen: FrozenReplay?
    defer { if frozen == nil { resumeReplay() } }
    frozen = try taker.freeze(
      frames: frames, originMs: Self.safeInt(originMs, fallback: 0), videoQuality: videoQuality,
      motion: moment.motion, held: moment.held)
    return frozen
  }

  private func releaseReplay(_ ref: String) throws {
    if try taker.release(ref) { resumeReplay() }
  }

  /// Frames are taken only between `startReplay` and `stopReplay`; both are safe to repeat.
  @objc public func startReplay(_ options: [String: Any]) {
    func number(_ key: String, _ fallback: Double) -> Double {
      guard let raw = (options[key] as? NSNumber)?.doubleValue, raw.isFinite else { return fallback }
      return raw
    }
    var config = ReplayConfig()
    config.frameIntervalMs = max(number("frameIntervalMs", 1000), 100)
    config.maxFrames = max(Self.safeInt(number("maxFrames", 120), fallback: 120), 2)
    config.maxMemoryBytes = max(Self.safeInt(number("maxMemoryBytes", 6_000_000), fallback: 6_000_000), 200_000)
    config.maxSide = max(number("maxSide", 1440), 240)
    config.imageQuality = min(max(number("imageQuality", 45), 10), 100)
    config.videoQuality = min(max(number("videoQuality", 0.5), 0.05), 1)
    config.maskAllText = (options["maskAllText"] as? NSNumber)?.boolValue ?? false
    config.maskAllImages = (options["maskAllImages"] as? NSNumber)?.boolValue ?? false
    DispatchQueue.main.async {
      MainActor.assumeIsolated {
        self.replayVideoQuality = config.videoQuality
        let recorder = self.recorder ?? ReplayRecorder(paces: self.store.map(PaceStore.init))
        self.recorder = recorder
        recorder.onOwnWork = { [weak self] in self?.performance?.ownWork($0) }
        recorder.start(config)
      }
    }
  }

  /// How the screenshot and the replay mark maps, web views and video players (colors as 0xAARRGGBB). An
  /// empty `text` says that the SDK is off: nothing of it looks at the app from then on.
  @objc public func setNativeViewMark(
    _ veil: Double, edge: Double, label: Double, labelBackground: Double, text: String
  ) {
    let mark = NativeViewMark(
      veil: Self.safeUInt32(veil), edge: Self.safeUInt32(edge),
      label: Self.safeUInt32(label),
      labelBackground: Self.safeUInt32(labelBackground), text: text)
    DispatchQueue.main.async {
      MainActor.assumeIsolated {
        ScreenCapture.nativeMark = text.isEmpty ? nil : mark
        text.isEmpty ? MaskWatcher.shared.stop() : MaskWatcher.shared.start()
      }
    }
  }

  @objc public func stopReplay() {
    DispatchQueue.main.async { MainActor.assumeIsolated { self.recorder?.stop() } }
  }

  /// The JavaScript is gone, maybe with a report open, and this object outlives it.
  @objc public func forgetReplay() { taker.forget() }

  @objc public func replayAnswered() {
    DispatchQueue.main.async { MainActor.assumeIsolated { self.recorder?.answered() } }
  }

  /// Measures how the app uses its main thread, until `stopPerformance`, which forgets it.
  @objc public func startPerformance() {
    DispatchQueue.main.async {
      MainActor.assumeIsolated {
        let meter = self.performance ?? PerformanceMeter()
        self.performance = meter
        meter.start()
      }
    }
  }

  @objc public func stopPerformance() {
    DispatchQueue.main.async { MainActor.assumeIsolated { self.performance?.stop() } }
  }

  @objc public func pausePerformance() {
    DispatchQueue.main.async { MainActor.assumeIsolated { self.performance?.pause() } }
  }

  @objc public func resumePerformance() {
    DispatchQueue.main.async { MainActor.assumeIsolated { self.performance?.resume() } }
  }

  @objc public func readPerformance(_ done: @escaping NabrilaDone) {
    onMain(done, "io") { self.performance?.read() ?? "" }
  }

  @objc public func releaseAttachment(_ ref: String, done: @escaping NabrilaDone) {
    work(done, "io") {
      if ref.hasPrefix(ReplayTaker.refPrefix) { try self.releaseReplay(ref) } else { try self.attachments.release(ref) }
      return nil
    }
  }

  /// A `file://` address the screen can show for the screenshot behind `ref`.
  @objc public func attachmentUri(_ ref: String, done: @escaping NabrilaDone) {
    work(done, "io") {
      let url = try self.attachments.file(ref)
      guard FileManager.default.fileExists(atPath: url.path) else {
        throw NativeFailure(code: "io", message: "attachment is gone: \(ref)")
      }
      return url.absoluteString
    }
  }

  /// A link with the report key: kept off the person's other devices (no Universal Clipboard) and
  /// gone from the pasteboard after a few minutes.
  @objc public func copySensitive(_ text: String, done: @escaping NabrilaDone) {
    DispatchQueue.main.async {
      #if targetEnvironment(simulator)
        // `.localOnly` also stops the Simulator from handing the copy to the Mac's clipboard, so
        // the developer could not paste the link there. A Simulator is never a tester's phone.
        UIPasteboard.general.string = text
      #else
        UIPasteboard.general.setItems(
          [["public.utf8-plain-text": text]],
          options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(300)])
      #endif
      done(true, nil, nil)
    }
  }

  @objc public func sealToOutbox(
    _ name: String, manifestJson: String, pngRef: String, replayRef: String,
    done: @escaping NabrilaDone
  ) {
    work(done, "io") {
      let outbox = try self.requireOutbox()
      let sealed = try Nabrila_sealToOutbox(
        attachments: self.attachments, outbox: outbox, name: name, manifestJson: manifestJson,
        pngRef: pngRef, replayRef: replayRef)
      return [
        "key": sealed.key, "envelopeBytes": Double(sealed.envelopeBytes),
        "reportId": sealed.reportId,
      ] as [String: Any]
    }
  }

  @objc public func listOutbox(_ done: @escaping NabrilaDone) {
    work(done, "io") { try self.requireOutbox().list() }
  }

  @objc public func readOutboxText(_ file: String, done: @escaping NabrilaDone) {
    work(done, "io") {
      try self.requireOutbox().read(file).map { String(decoding: $0, as: UTF8.self) }
    }
  }

  @objc public func writeOutboxText(_ file: String, text: String, done: @escaping NabrilaDone) {
    work(done, "io") { try self.requireOutbox().write(file, Data(text.utf8)) }
  }

  @objc public func outboxFileExists(_ file: String, done: @escaping NabrilaDone) {
    work(done, "io") {
      try self.outboxURL(file).map { url in
        var isDir: ObjCBool = false
        return FileManager.default.fileExists(atPath: url.path, isDirectory: &isDir) && !isDir.boolValue
      } ?? false
    }
  }

  @objc public func removeOutboxFile(_ file: String, done: @escaping NabrilaDone) {
    work(done, "io") { _ = try self.requireOutbox().delete(file) }
  }

  /// `progress` hears the open connection take `bodyFile`, with `true` once it took all of it.
  @objc public func upload(
    _ method: String, url: String, headers: [[String: String]], bodyFile: String,
    bodyBase64: String, idleMs: Double, totalMs: Double, ceilingMs: Double,
    progress: @escaping (Bool) -> Void, done: @escaping NabrilaDone
  ) {
    let spec: UploadSpec
    do {
      guard let target = URL(string: url), ["http", "https"].contains(target.scheme?.lowercased() ?? "") else {
        throw NativeFailure(code: "network", message: "not an http url")
      }
      var body: UploadBody?
      if !bodyFile.isEmpty {
        guard let file = try outboxURL(bodyFile) else { throw NativeFailure(code: "io", message: "no outbox") }
        body = .file(file)
      } else if !bodyBase64.isEmpty {
        guard let bytes = Base64Url.decode(bodyBase64) else { throw NativeFailure(code: "io", message: "not base64") }
        body = .bytes(bytes)
      }
      spec = UploadSpec(
        method: method.uppercased(), url: target,
        headers: headers.map { ($0["name"] ?? "", $0["value"] ?? "") }, body: body,
        idleMs: idleMs, totalMs: totalMs, ceilingMs: ceilingMs)
    } catch {
      return fail(done, error, "io")
    }
    HttpUpload.send(spec, took: bodyFile.isEmpty ? nil : progress) { result in
      switch result {
      case .success(let reply):
        done(
          [
            "status": reply.status,
            "headers": reply.headers.map { ["name": $0.key, "value": $0.value] },
            "body": reply.body,
          ] as [String: Any], nil, nil)
      case .failure(let failure):
        done(nil, failure.code, failure.message)
      }
    }
  }

  /// Asks iOS for time to finish an upload if the tester leaves the app right after tapping Send;
  /// without it the app is frozen in seconds and the report waits for the next launch. `-1` when
  /// the system grants none.
  @objc public func beginBackground(_ done: @escaping NabrilaDone) {
    DispatchQueue.main.async {
      var id = UIBackgroundTaskIdentifier.invalid
      id = UIApplication.shared.beginBackgroundTask(withName: "nabrila-upload") {
        UIApplication.shared.endBackgroundTask(id)
      }
      done(id == .invalid ? -1.0 : Double(id.rawValue), nil, nil)
    }
  }

  @objc public func endBackground(_ task: Double, done: @escaping NabrilaDone) {
    DispatchQueue.main.async {
      if task.isFinite && task >= 0, let raw = Int(exactly: task.rounded(.towardZero)) {
        UIApplication.shared.endBackgroundTask(UIBackgroundTaskIdentifier(rawValue: raw))
      }
      done(nil, nil, nil)
    }
  }

  @objc public func readStorage(_ name: String, done: @escaping NabrilaDone) {
    work(done, "io") { try self.requireStore().read(name) }
  }

  @objc public func writeStorage(_ name: String, text: String, done: @escaping NabrilaDone) {
    work(done, "io") { try self.requireStore().write(name, text) }
  }

  @objc public func removeStorage(_ name: String, done: @escaping NabrilaDone) {
    work(done, "io") { _ = try self.requireStore().remove(name) }
  }

  /// Calls `onShake` (on the main thread) on every shake, from the same gesture iOS uses for
  /// "Undo". Starting again only replaces the callback.
  @objc public func startShake(_ onShake: @escaping () -> Void) {
    DispatchQueue.main.async { ShakeStream.shared.start(onShake) }
  }

  @objc public func stopShake() {
    DispatchQueue.main.async { ShakeStream.shared.stop() }
  }

  // MARK: - plumbing

  private func resumeReplay() {
    DispatchQueue.main.async { MainActor.assumeIsolated { self.recorder?.resume() } }
  }

  private func requireOutbox() throws -> OutboxFiles {
    guard let outbox else { throw NativeFailure(code: "io", message: "no outbox folder") }
    return outbox
  }

  private func requireStore() throws -> TextStore {
    guard let store else { throw NativeFailure(code: "io", message: "no storage folder") }
    return store
  }

  /// The outbox file a plain name points to (the outbox rejects anything but a plain name).
  private func outboxURL(_ name: String) throws -> URL? {
    if name.isEmpty || name.contains("/") || name.contains("\\") || name.contains("\0")
      || name == "." || name == ".."
    {
      throw NativeFailure(code: "io", message: "not a plain file name: \(name)")
    }
    return outbox?.directory.appendingPathComponent(name)
  }

  private func work(_ done: @escaping NabrilaDone, _ fallback: String, _ block: @escaping () throws -> Any?) {
    queue.async { self.settle(done, fallback, block) }
  }

  private func onMain(_ done: @escaping NabrilaDone, _ fallback: String, _ block: @escaping @MainActor () throws -> Any?) {
    DispatchQueue.main.async {
      MainActor.assumeIsolated { self.settle(done, fallback, block) }
    }
  }

  private func settle(_ done: NabrilaDone, _ fallback: String, _ block: () throws -> Any?) {
    do {
      let value = try block()
      done(value is Void ? nil : value, nil, nil)
    } catch {
      fail(done, error, fallback)
    }
  }

  private func fail(_ done: NabrilaDone, _ error: Error, _ fallback: String) {
    let failure = NativeFailure.of(error, fallback: fallback)
    done(nil, failure.code, failure.message)
  }

  /// Converts a JS `Double` into `Int` without trapping on `NaN`, `Infinity`, or out-of-range values.
  private static func safeInt(_ value: Double, fallback: Int) -> Int {
    guard value.isFinite else { return fallback }
    let truncated = value.rounded(.towardZero)
    if truncated >= Double(Int.max) { return Int.max }
    if truncated <= Double(Int.min) { return Int.min }
    return Int(truncated)
  }

  /// Converts an `0xAARRGGBB` JS `Double` into `UInt32` without trapping on non-finite values.
  private static func safeUInt32(_ value: Double) -> UInt32 {
    guard value.isFinite else { return 0 }
    let truncated = value.rounded(.towardZero)
    guard truncated >= Double(Int64.min) && truncated < Double(Int64.max) else { return 0 }
    return UInt32(truncatingIfNeeded: Int64(truncated))
  }
}

// `sealToOutbox` is also a method name above; this keeps the call unambiguous.
private func Nabrila_sealToOutbox(
  attachments: Attachments, outbox: OutboxFiles, name: String, manifestJson: String,
  pngRef: String, replayRef: String
) throws -> SealOutcome {
  try sealToOutbox(
    attachments: attachments, outbox: outbox, name: name, manifestJson: manifestJson,
    pngRef: pngRef, replayRef: replayRef, random: nil)
}
