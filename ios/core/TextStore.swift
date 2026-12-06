import Foundation

/// Small JSON state the SDK keeps between launches (`loop/sent.json`, `loop/config.json`): text
/// files in a private folder, out of backups. Names may have folders (`loop/sent.json`) but never
/// climb out of the store. Writes go through a temporary file and a rename.
struct TextStore {
  let directory: URL
  private static let tempSuffix = ".tmp"
  private static let folder = "nabrila-storage"

  init(directory: URL) {
    self.directory = directory
  }

  /// Application Support, excluded from backups. Nil when the system will not give the folder.
  static func inAppSupport() -> TextStore? {
    guard
      var url = try? FileManager.default.url(
        for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
    else { return nil }
    url.appendPathComponent(folder, isDirectory: true)
    do {
      #if os(iOS)
        let attributes: [FileAttributeKey: Any] = [
          .protectionKey: FileProtectionType.completeUntilFirstUserAuthentication
        ]
        try FileManager.default.createDirectory(
          at: url, withIntermediateDirectories: true, attributes: attributes)
        try? FileManager.default.setAttributes(attributes, ofItemAtPath: url.path)
      #else
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
      #endif
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try url.setResourceValues(values)
    } catch {
      return nil
    }
    return TextStore(directory: url)
  }

  /// The text of `name`, or nil when it is not there.
  func read(_ name: String) throws -> String? {
    let url = try file(name)
    var isDir: ObjCBool = false
    guard FileManager.default.fileExists(atPath: url.path, isDirectory: &isDir), !isDir.boolValue
    else { return nil }
    return String(decoding: try Data(contentsOf: url), as: UTF8.self)
  }

  func write(_ name: String, _ text: String) throws {
    let target = try file(name)
    try FileManager.default.createDirectory(
      at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
    let temp = target.deletingLastPathComponent()
      .appendingPathComponent(target.lastPathComponent + Self.tempSuffix)
    do {
      #if os(iOS)
        try Data(text.utf8).write(
          to: temp, options: .completeFileProtectionUntilFirstUserAuthentication)
      #else
        try Data(text.utf8).write(to: temp)
      #endif
      if FileManager.default.fileExists(atPath: target.path) {
        _ = try FileManager.default.replaceItemAt(target, withItemAt: temp)
      } else {
        try FileManager.default.moveItem(at: temp, to: target)
      }
    } catch {
      try? FileManager.default.removeItem(at: temp)
      throw error
    }
  }

  /// True when `name` existed.
  @discardableResult
  func remove(_ name: String) throws -> Bool {
    let url = try file(name)
    guard FileManager.default.fileExists(atPath: url.path) else { return false }
    try FileManager.default.removeItem(at: url)
    return true
  }

  private func file(_ name: String) throws -> URL {
    let parts = name.split(separator: "/", omittingEmptySubsequences: false)
    if name.isEmpty || name.contains("\\") || name.contains("\0") || name.hasSuffix(Self.tempSuffix)
      || parts.contains(where: { $0.isEmpty || $0 == "." || $0 == ".." })
    {
      throw NativeError(code: "store_name", message: name)
    }
    return directory.appendingPathComponent(name)
  }
}
