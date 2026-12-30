import Foundation

/// A replay written to the attachments folder, ready for `sealToOutbox`.
struct TakenReplay {
  let ref: String
  let bytes: Int
  let metaJson: String
  /// Where the report's `tMs` count from: the first event, or the first picture when it is older.
  let originMs: Int
}

/// What the replay kept until the report was opened. Nothing that is drawn later gets in: the frames
/// are pictures already masked, and `motion` and `held` are already written.
struct FrozenReplay {
  let ref: String
  /// Emptied once they are packed.
  var frames: [ReplayFrame]
  let originMs: Int
  let videoQuality: Double
  let motion: String?
  let held: String?
}

/// Freezes what the `ReplayRecorder` kept and packs it as the Flutter SDK does: an MP4 from the
/// shared `VideoEncoder`, or the single JPEGs when the encoder fails, hangs or is not worth
/// sending. The two halves are apart so that the report opens without waiting for the video.
/// Recording stays paused until the replay is released (`refPrefix` refs), whether or not there is a
/// video by then, so the screens of the report are not recorded.
final class ReplayTaker: @unchecked Sendable {
  static let refPrefix = "replay-"
  private static let videoTimeout: TimeInterval = 8

  private let attachments: Attachments
  /// The encoder is not thread-safe and some phones' encoders hang (reported on HyperOS): one
  /// serial queue, and a bounded wait after which the report goes out with single frames.
  private let videoQueue = DispatchQueue(label: "com.nabrila.replay.video", qos: .utility)
  /// Held by a write of its file and by its release, so that no file outlives the release.
  private let lock = NSLock()
  /// The one that keeps the recording paused. A report is made at a time: a new one replaces it.
  private var current: FrozenReplay?
  /// Between a freeze that began and its `current`: letting go of an older one resumes nothing.
  private var isFreezing = false

  init(attachments: Attachments) {
    self.attachments = attachments
  }

  /// Around everything a freeze does, from before the recording is paused.
  func freezing<T>(_ work: () throws -> T) rethrows -> T {
    locked { isFreezing = true }
    defer { locked { isFreezing = false } }
    return try work()
  }

  /// Nil when there is nothing to send. `motion` describes movement between frames and
  /// `held` records when something held the replay back.
  func freeze(
    frames: [ReplayFrame], originMs: Int, videoQuality: Double, motion: MotionLog? = nil, held: PaceLog? = nil
  ) throws -> FrozenReplay? {
    guard let first = frames.first else { return nil }
    let origin = originMs > 0 ? min(originMs, first.atMs) : first.atMs
    let frozen = FrozenReplay(
      ref: try attachments.create(kind: "replay", ext: "take").ref, frames: frames, originMs: origin,
      videoQuality: videoQuality,
      // Nothing before the first picture: there is nothing to move there.
      motion: motion?.json(originMs: origin, sinceMs: first.atMs),
      held: held?.json(originMs: origin, fromMs: first.atMs, untilMs: epochMs()))
    locked { current = frozen }
    return frozen
  }

  /// Nil when there is nothing to send, or when `ref` was released meanwhile.
  func pack(_ ref: String, budgetBytes: Int) throws -> TakenReplay? {
    guard let frozen = locked({ current }), frozen.ref == ref else { return nil }
    let packed = ReplayPacker.pack(
      frames: frozen.frames, originMs: frozen.originMs, budget: budgetBytes, motion: frozen.motion,
      pace: frozen.held
    ) { jpegs, times, width, height in
      self.encodeVideo(jpegs, times, width, height, of: frozen)
    }
    return try locked {
      guard current?.ref == ref else { return nil }
      current?.frames = []
      guard let packed else { return nil }
      try packed.blob.write(to: try attachments.file(ref))
      return TakenReplay(
        ref: ref, bytes: packed.blob.count, metaJson: packed.metaJson, originMs: frozen.originMs)
    }
  }

  /// Deletes the file of `ref`, or stops it from being made. False when another report still keeps
  /// the recording paused.
  func release(_ ref: String) throws -> Bool {
    try locked {
      try attachments.release(ref)
      guard current == nil || current?.ref == ref else { return false }
      current = nil
      return !isFreezing
    }
  }

  /// Lets go of a replay that nobody can ask for any more.
  func forget() {
    if let ref = locked({ current?.ref }) { _ = try? release(ref) }
  }

  private func locked<T>(_ work: () throws -> T) rethrows -> T {
    lock.lock()
    defer { lock.unlock() }
    return try work()
  }

  private func encodeVideo(
    _ jpegs: [Data], _ times: [Int], _ width: Int, _ height: Int, of frozen: FrozenReplay
  ) -> Data? {
    final class Box: @unchecked Sendable { var data: Data? }
    let box = Box()
    let done = DispatchSemaphore(value: 0)
    videoQueue.async {
      // With the report closed it stops, so the next one does not wait for this video.
      box.data = try? VideoEncoder.encode(
        frames: jpegs, times: times, width: width, height: height, quality: frozen.videoQuality,
        wanted: { self.locked { self.current?.ref == frozen.ref } })
      done.signal()
    }
    return done.wait(timeout: .now() + Self.videoTimeout) == .success ? box.data : nil
  }
}
