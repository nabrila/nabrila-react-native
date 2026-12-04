import Foundation

/// Base64 the way the link carries the key, and a reader that accepts what JavaScript may send.
enum Base64Url {
  /// The URL-safe alphabet with no padding.
  static func encode(_ data: Data) -> String {
    data.base64EncodedString()
      .replacingOccurrences(of: "+", with: "-")
      .replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "=", with: "")
  }

  /// Standard or URL-safe, with or without padding, whitespace ignored. Nil when it is not base64.
  static func decode(_ text: String) -> Data? {
    var clean =
      text.filter { !$0.isWhitespace && $0 != "=" }
      .replacingOccurrences(of: "-", with: "+")
      .replacingOccurrences(of: "_", with: "/")
    if clean.count % 4 == 1 { return nil }
    clean += String(repeating: "=", count: (4 - clean.count % 4) % 4)
    return Data(base64Encoded: clean)
  }
}
