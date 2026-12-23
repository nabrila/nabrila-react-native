import Foundation

/// One picture of the app, already masked and encoded. `atMs` is epoch milliseconds.
struct ReplayFrame {
  let atMs: Int
  let bytes: Data
  let width: Int
  let height: Int
  var format: String = "jpeg"
  /// When what the picture shows appeared, up to a second before the picture. Nil when nobody can
  /// tell.
  var changedAtMs: Int? = nil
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
    while !frames.isEmpty && (frames.count > maxFrames || bytes > maxBytes) {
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

  /// How much the aspect ratio of two frames may differ and still be the same screen (pixel
  /// rounding at each scale). Same in the Dart and Kotlin versions.
  static let aspectTolerance = 0.02

  private static func sameShape(_ f: ReplayFrame, _ last: ReplayFrame) -> Bool {
    if f.format != "jpeg" || f.width <= 0 || f.height <= 0 || last.width <= 0 || last.height <= 0 {
      return false
    }
    if (f.width > f.height) != (last.width > last.height) { return false }
    let ratio = Double(last.width) / Double(last.height)
    return abs(Double(f.width) / Double(f.height) - ratio) <= aspectTolerance * ratio
  }

  /// The newest frames that are JPEGs shaped like the last one: a rotation or a new aspect ratio
  /// starts over, but a smaller scale (the governor's steps) does not.
  static func sameShapeRun(_ frames: [ReplayFrame]) -> [ReplayFrame] {
    guard let last = frames.last, last.format == "jpeg", last.width > 0, last.height > 0 else {
      return []
    }
    var start = frames.count - 1
    while start > 0 && sameShape(frames[start - 1], last) { start -= 1 }
    return Array(frames[start...])
  }

  /// The biggest frame of `run` sets the video size (the first one on a tie): it gives the sharpest
  /// video, and a smaller frame is enlarged when encoded.
  static func videoSize(_ run: [ReplayFrame]) -> (width: Int, height: Int)? {
    guard let first = run.first else { return nil }
    let biggest = run.reduce(first) {
      Double($1.width) * Double($1.height) > Double($0.width) * Double($0.height) ? $1 : $0
    }
    return (biggest.width, biggest.height)
  }

  /// The newest `frames` whose bytes fit in `budget`, oldest first.
  static func framesWithin(_ frames: [ReplayFrame], budget: Int) -> [ReplayFrame] {
    guard budget > 0 else { return [] }
    var kept: [ReplayFrame] = []
    var used = 0
    for frame in frames.reversed() {
      if used + frame.bytes.count > budget { break }
      used += frame.bytes.count
      kept.append(frame)
    }
    return kept.reversed()
  }

  /// `originMs` is where `tMs` counts from (the oldest event), epoch milliseconds. `motion` is how the
  /// app moved between the frames and `pace` when something held the replay back, both already JSON
  /// (`MotionLog.json`, `PaceLog.json`). `encode` turns JPEG frames at times (ms from the first) into
  /// MP4 bytes, or returns nil / throws when it cannot.
  static func pack(
    frames: [ReplayFrame], originMs: Int, budget: Int, motion: String? = nil, pace: String? = nil,
    encode: (_ jpegs: [Data], _ times: [Int], _ width: Int, _ height: Int) throws -> Data?
  ) -> PackedReplay? {
    if frames.isEmpty || budget <= 0 { return nil }
    var run = sameShapeRun(frames)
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
    let more = (motion.map { #","motion":\#($0)"# } ?? "") + (pace.map { #","pace":\#($0)"# } ?? "")
    /// When what the picture shows appeared, only when somebody knows.
    func changed(_ frame: ReplayFrame) -> String {
      frame.changedAtMs.map { #","cMs":\#(max(0, $0 - originMs))"# } ?? ""
    }
    if let video {
      let points = run.indices.map {
        #"{"tMs":\#(max(0, run[$0].atMs - originMs)),"vMs":\#(video.times[$0])\#(changed(run[$0]))}"#
      }
      let meta =
        #"{"format":"mp4","bytes":\#(video.bytes.count),"width":\#(video.width),"height":\#(video.height),"frames":[\#(points.joined(separator: ","))]\#(more)}"#
      return PackedReplay(blob: video.bytes, metaJson: meta, isVideo: true)
    }
    let kept = framesWithin(frames, budget: budget)
    if kept.isEmpty { return nil }
    let totalBytes = kept.reduce(0) { $0 + $1.bytes.count }
    var blob = Data(capacity: totalBytes)
    for frame in kept { blob.append(frame.bytes) }
    let points = kept.map {
      #"{"tMs":\#(max(0, $0.atMs - originMs))\#(changed($0)),"bytes":\#($0.bytes.count),"format":\#(jsonString($0.format)),"width":\#($0.width),"height":\#($0.height)}"#
    }
    return PackedReplay(
      blob: blob, metaJson: #"{"format":"images","frames":[\#(points.joined(separator: ","))]\#(more)}"#,
      isVideo: false)
  }

  private static func jsonString(_ value: String) -> String {
    var out = "\""
    for scalar in value.unicodeScalars {
      switch scalar.value {
      case 0x22: out += "\\\""
      case 0x5c: out += "\\\\"
      case 0x00..<0x20: out += String(format: "\\u%04x", scalar.value)
      default: out.unicodeScalars.append(scalar)
      }
    }
    out += "\""
    return out
  }

  private struct Video {
    let bytes: Data
    let times: [Int]
    let width: Int
    let height: Int
  }

  private static func makeVideo(
    _ run: [ReplayFrame], _ encode: ([Data], [Int], Int, Int) throws -> Data?
  ) -> Video? {
    guard run.count >= 2, let size = videoSize(run) else { return nil }
    let times = videoTimes(run)
    guard let bytes = (try? encode(run.map(\.bytes), times, size.width, size.height)) ?? nil,
      !bytes.isEmpty
    else {
      return nil
    }
    return Video(bytes: bytes, times: times, width: size.width, height: size.height)
  }
}
