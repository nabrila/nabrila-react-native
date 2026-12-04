import Foundation

/// The folder for the screenshot and the replay video until they are sealed. JavaScript only ever
/// holds a `ref`, a plain file name; it can never point at another folder. It is the temporary
/// folder: what is left from an earlier run is not valid any more and is deleted at start.
struct Attachments {
  let directory: URL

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
  }

  func deleteAll() {
    for name in (try? FileManager.default.contentsOfDirectory(atPath: directory.path)) ?? [] {
      try? FileManager.default.removeItem(at: directory.appendingPathComponent(name))
    }
  }
}
