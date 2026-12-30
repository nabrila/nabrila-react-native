import Foundation

/// The folder for the screenshot and the replay video until they are sealed. JavaScript only ever
/// holds a `ref`, a plain file name; it can never point at another folder. It is the temporary
/// folder: what is left from an earlier run is not valid any more and is deleted at start.
struct Attachments {
  let directory: URL
  private let shots = Shots()

  init(directory: URL) { self.directory = directory }

  static func inTemporary() -> Attachments {
    Attachments(directory: FileManager.default.temporaryDirectory.appendingPathComponent("nabrila-attachments", isDirectory: true))
  }

  /// A new, empty file for a capture, named `<kind>-<uuid>.<extension>`.
  func create(kind: String, ext: String) throws -> (ref: String, url: URL) {
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    let ref = "\(kind)-\(UUID().uuidString).\(ext)"
    return (ref, directory.appendingPathComponent(ref))
  }

  /// The file behind `ref`. Rejects anything that is not a plain name.
  func file(_ ref: String) throws -> URL {
    if ref.isEmpty || ref.contains("/") || ref.contains("\\") || ref == "." || ref == ".." {
      throw NativeFailure(code: "io", message: "not an attachment ref: \(ref)")
    }
    return directory.appendingPathComponent(ref)
  }

  /// Makes `jpeg` travel instead of the PNG of the screenshot `ref`, which is still what the person sees
  /// and draws on; nil says that the PNG travels. In memory: the report already says how much it weighs,
  /// and the system can delete a file.
  func send(_ jpeg: Data?, insteadOf ref: String) { shots[ref] = jpeg ?? Data() }

  /// Whether a screenshot that nobody released travels as a PNG. The next one is the same with drawings on
  /// it: a screen of text stays as sharp with them.
  var holdsPng: Bool { shots.anyEmpty }

  /// What travels of the screenshot `ref`: its JPEG when it has one, or its PNG.
  func readShot(_ ref: String) throws -> Data {
    if let jpeg = shots[ref], !jpeg.isEmpty { return jpeg }
    return try read(ref)
  }

  /// The bytes behind `ref`; fails with `io` when they are gone.
  func read(_ ref: String) throws -> Data {
    let url = try file(ref)
    guard FileManager.default.fileExists(atPath: url.path) else {
      throw NativeFailure(code: "io", message: "attachment is gone: \(ref)")
    }
    return try Data(contentsOf: url)
  }

  func release(_ ref: String) throws {
    try? FileManager.default.removeItem(at: try file(ref))
    shots[ref] = nil
  }

  func deleteAll() {
    for name in (try? FileManager.default.contentsOfDirectory(atPath: directory.path)) ?? [] {
      try? FileManager.default.removeItem(at: directory.appendingPathComponent(name))
    }
    shots.removeAll()
  }
}

/// The JPEG of each screenshot by the ref of its PNG, empty when the PNG travels. Safe from any queue.
private final class Shots: @unchecked Sendable {
  private let lock = NSLock()
  private var kept: [String: Data] = [:]

  subscript(ref: String) -> Data? {
    get {
      lock.lock()
      defer { lock.unlock() }
      return kept[ref]
    }
    set {
      lock.lock()
      defer { lock.unlock() }
      kept[ref] = newValue
    }
  }

  var anyEmpty: Bool {
    lock.lock()
    defer { lock.unlock() }
    return kept.values.contains { $0.isEmpty }
  }

  func removeAll() {
    lock.lock()
    defer { lock.unlock() }
    kept.removeAll()
  }
}
