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
    OutboxFiles.appSupportFolder(folder).map { TextStore(directory: $0) }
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
    try OutboxFiles.writeAtomically(Data(text.utf8), to: file(name))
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
