import UIKit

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

  /// The masks, the luma, the JPEG, and the frame added. False when it repeats the last one, and so
  /// was dropped; nil when there was nothing to add or nowhere to.
  func encode(_ capture: PendingCapture, keep: Bool = false) -> Bool? {
    guard let picture = capture.shot.finish(), let cg = picture.cgImage,
      let jpeg = picture.jpegData(compressionQuality: capture.quality)
    else { return nil }
    let frame = ReplayFrame(atMs: capture.shot.time.ms, bytes: jpeg, width: cg.width, height: cg.height)
    lock.lock()
    defer { lock.unlock() }
    return generation == capture.generation ? buffer?.add(frame, keep: keep) : nil
  }

  func frames() -> [ReplayFrame] {
    lock.lock()
    defer { lock.unlock() }
    return buffer?.frames ?? []
  }
}
