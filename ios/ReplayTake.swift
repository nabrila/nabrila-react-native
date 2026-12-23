import Foundation

/// A replay written to the attachments folder, ready for `sealToOutbox`.
struct TakenReplay {
  let ref: String
  let bytes: Int
  let metaJson: String
  /// Where the report's `tMs` count from: the first event, or the first picture when it is older.
  let originMs: Int
}

/// Freezes what the `ReplayRecorder` kept and packs it as the Flutter SDK does: an MP4 from the
/// shared `VideoEncoder`, or the single JPEGs when the encoder fails, hangs or is not worth
/// sending. Recording stays paused until the replay is released (`refPrefix` refs), so the screens
/// of the report are not recorded.
final class ReplayTaker: @unchecked Sendable {
  static let refPrefix = "replay-"
  private static let videoTimeout: TimeInterval = 8

  private let attachments: Attachments
  /// The encoder is not thread-safe and some phones' encoders hang (reported on HyperOS): one
  /// serial queue, and a bounded wait after which the report goes out with single frames.
  private let videoQueue = DispatchQueue(label: "com.nabrila.replay.video", qos: .utility)

  init(attachments: Attachments) {
    self.attachments = attachments
  }

  /// Nil when there is nothing to send. `pause` and `resume` are called when it freezes the
  /// recorder and when it finds nothing to send. `motion` is how the app moved between the frames and
  /// `held`, when something held the replay back.
  func take(
    frames: [ReplayFrame], budgetBytes: Int, originMs: Int, videoQuality: Double, motion: MotionLog? = nil,
    held: PaceLog? = nil
  ) throws -> TakenReplay? {
    if frames.isEmpty { return nil }
    let origin = originMs > 0 ? min(originMs, frames[0].atMs) : frames[0].atMs
    // Nothing before the first picture: there is nothing to move there.
    let moved = motion?.json(originMs: origin, sinceMs: frames[0].atMs)
    let pace = held?.json(originMs: origin, fromMs: frames[0].atMs, untilMs: epochMs())
    let packed = ReplayPacker.pack(
      frames: frames, originMs: origin, budget: budgetBytes, motion: moved, pace: pace
    ) { jpegs, times, width, height in
      self.encodeVideo(jpegs, times, width, height, quality: videoQuality)
    }
    guard let packed else { return nil }
    let made = try attachments.create(kind: "replay", ext: packed.isVideo ? "mp4" : "jpegs")
    do {
      try packed.blob.write(to: made.url)
    } catch {
      try? FileManager.default.removeItem(at: made.url)
      throw error
    }
    return TakenReplay(ref: made.ref, bytes: packed.blob.count, metaJson: packed.metaJson, originMs: origin)
  }

  private func encodeVideo(_ jpegs: [Data], _ times: [Int], _ width: Int, _ height: Int, quality: Double) -> Data? {
    final class Box: @unchecked Sendable { var data: Data? }
    let box = Box()
    let done = DispatchSemaphore(value: 0)
    videoQueue.async {
      box.data = try? VideoEncoder.encode(
        frames: jpegs, times: times, width: width, height: height, quality: quality)
      done.signal()
    }
    return done.wait(timeout: .now() + Self.videoTimeout) == .success ? box.data : nil
  }
}
