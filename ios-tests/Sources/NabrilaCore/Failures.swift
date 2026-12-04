import Foundation

/// A native step that failed, with the stable code the TypeScript side matches on:
/// `unsupported`, `capture_failed`, `too_large`, `io`, `network` or `timeout`.
struct NativeFailure: Error {
  let code: String
  var message: String? = nil

  /// Whatever went wrong, as a `NativeFailure` (never crashes the host app). `fallback` is the code
  /// for a failure that is not one of the known kinds, so each operation names its own.
  static func of(_ error: Error, fallback: String) -> NativeFailure {
    if let failure = error as? NativeFailure { return failure }
    if error is EnvelopeTooLarge { return NativeFailure(code: "too_large", message: "\(error)") }
    if let url = error as? URLError {
      let code = url.code == .timedOut ? "timeout" : (fallback == "network" ? "network" : "io")
      return NativeFailure(code: code, message: url.localizedDescription)
    }
    if let native = error as? NativeError {
      return NativeFailure(code: "io", message: native.message ?? native.code)
    }
    if error is CocoaError { return NativeFailure(code: "io", message: error.localizedDescription) }
    return NativeFailure(code: fallback, message: String(describing: error))
  }
}
