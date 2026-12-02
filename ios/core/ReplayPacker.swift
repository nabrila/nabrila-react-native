import Foundation

/// One picture of the app, already masked and encoded. `atMs` is epoch milliseconds.
struct ReplayFrame {
  let atMs: Int
  let bytes: Data
  let width: Int
  let height: Int
  var format: String = "jpeg"
}

/// The last moments of the app as masked JPEGs, in memory. The oldest go first when there are more
/// than `maxFrames` or more than `maxBytes`. Same as the recorder of the Flutter SDK. Not
/// thread-safe: the caller serializes access.
struct ReplayBuffer {
  private(set) var frames: [ReplayFrame] = []
  private var bytes = 0
  let maxFrames: Int
  let maxBytes: Int

  init(maxFrames: Int, maxBytes: Int) {
    self.maxFrames = maxFrames
    self.maxBytes = maxBytes
  }

  /// Keeps `frame` unless it repeats the last one (same bytes) and `keep` is false. Returns false
  /// when it was dropped as a repeat.
  @discardableResult
  mutating func add(_ frame: ReplayFrame, keep: Bool = false) -> Bool {
    let same = frames.last.map { $0.bytes == frame.bytes } ?? false
    if same && !keep { return false }
    frames.append(frame)
    bytes += frame.bytes.count
    while frames.count > maxFrames || bytes > maxBytes {
      bytes -= frames.removeFirst().bytes.count
    }
    return true
  }

  mutating func clear() {
    frames.removeAll()
    bytes = 0
  }
}

/// The replay as one file's bytes and the manifest's `replay` as JSON.
struct PackedReplay {
  let blob: Data
  let metaJson: String
  let isVideo: Bool
}

/// Packs frozen frames the way `_packReplay` does in the Flutter SDK: an MP4 when the encoder works
/// and it is worth sending, else the single JPEGs that fit. The report is never lost because of the
/// replay: a failing encoder is a fallback, not an error.
enum ReplayPacker {
  /// Longest pause the video shows; the real time of each frame stays in the report.
  static let maxVideoGapMs = 1500

  /// Where each frame goes in the video: real gaps, with idle ones shortened.
  static func videoTimes(_ frames: [ReplayFrame]) -> [Int] {
    var t = 0
    return frames.enumerated().map { i, frame in
      if i > 0 { t += min(max(frame.atMs - frames[i - 1].atMs, 1), maxVideoGapMs) }
      return t
    }
  }

  /// The newest frames that are JPEGs of the size of the last one (a rotation starts over).
  static func sameSizeRun(_ frames: [ReplayFrame]) -> [ReplayFrame] {
    guard let last = frames.last, last.format == "jpeg" else { return [] }
    var start = frames.count - 1
    while start > 0 {
      let f = frames[start - 1]
      if f.format != "jpeg" || f.width != last.width || f.height != last.height { break }
      start -= 1
    }
    return Array(frames[start...])
  }

  /// The newest `frames` whose bytes fit in `budget`, oldest first.
  static func framesWithin(_ frames: [ReplayFrame], budget: Int) -> [ReplayFrame] {
    var kept: [ReplayFrame] = []
    var used = 0
    for frame in frames.reversed() {
      if used + frame.bytes.count > budget { break }
      used += frame.bytes.count
      kept.append(frame)
    }
    return kept.reversed()
  }

  /// `originMs` is where `tMs` counts from (the oldest event), epoch milliseconds. `encode` turns
  /// JPEG frames at times (ms from the first) into MP4 bytes, or returns nil / throws when it cannot.
  static func pack(
    frames: [ReplayFrame], originMs: Int, budget: Int,
    encode: (_ jpegs: [Data], _ times: [Int], _ width: Int, _ height: Int) throws -> Data?
  ) -> PackedReplay? {
    if frames.isEmpty { return nil }
    var run = sameSizeRun(frames)
    var video = makeVideo(run, encode)
    // Too long for the budget: keep halving to the newest frames.
    while let current = video, current.bytes.count > budget {
      let fewer = run.count / 2
      if fewer < 2 {
        video = nil
      } else {
        run = Array(run.suffix(fewer))
        video = makeVideo(run, encode)
      }
    }
    // Some encoders ignore the quality asked for; a video heavier than its own frames is not worth it.
    if let current = video, current.bytes.count > run.reduce(0, { $0 + $1.bytes.count }) { video = nil }
    if let video, let last = run.last {
      let points = run.indices.map { #"{"tMs":\#(run[$0].atMs - originMs),"vMs":\#(video.times[$0])}"# }
      let meta =
        #"{"format":"mp4","bytes":\#(video.bytes.count),"width":\#(last.width),"height":\#(last.height),"frames":[\#(points.joined(separator: ","))]}"#
      return PackedReplay(blob: video.bytes, metaJson: meta, isVideo: true)
    }
    let kept = framesWithin(frames, budget: budget)
    if kept.isEmpty { return nil }
    let blob = kept.reduce(into: Data()) { $0.append($1.bytes) }
    let points = kept.map {
      #"{"tMs":\#($0.atMs - originMs),"bytes":\#($0.bytes.count),"format":"\#($0.format)","width":\#($0.width),"height":\#($0.height)}"#
    }
    return PackedReplay(
      blob: blob, metaJson: #"{"format":"images","frames":[\#(points.joined(separator: ","))]}"#,
      isVideo: false)
  }

  private struct Video {
    let bytes: Data
    let times: [Int]
  }

  private static func makeVideo(
    _ run: [ReplayFrame], _ encode: ([Data], [Int], Int, Int) throws -> Data?
  ) -> Video? {
    guard run.count >= 2, let last = run.last else { return nil }
    let times = videoTimes(run)
    guard let bytes = (try? encode(run.map(\.bytes), times, last.width, last.height)) ?? nil else {
      return nil
    }
    return Video(bytes: bytes, times: times)
  }
}
