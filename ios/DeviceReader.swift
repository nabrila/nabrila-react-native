import UIKit

/// The phone and the app as the manifest describes them.
enum DeviceReader {
  /// "apple iphone14,2": the hardware identifier, matched by the remote replay switch, the same as
  /// the Flutter SDK. The Simulator reports the model it imitates.
  static func model() -> String {
    if let simulated = ProcessInfo.processInfo.environment["SIMULATOR_MODEL_IDENTIFIER"] {
      return "apple \(simulated)".lowercased()
    }
    var info = utsname()
    uname(&info)
    let machine = withUnsafeBytes(of: &info.machine) { raw in
      String(decoding: raw.prefix(while: { $0 != 0 }), as: UTF8.self)
    }
    return "apple \(machine)".lowercased()
  }

  /// Reads UIKit, so it runs on the main thread.
  @MainActor
  static func info() -> [String: Any] {
    let bounds = UIScreen.main.bounds
    return [
      "platform": "ios",
      "osVersion": "iOS \(UIDevice.current.systemVersion)",
      "logicalWidth": Double(bounds.width),
      "logicalHeight": Double(bounds.height),
      "pixelRatio": Double(UIScreen.main.scale),
      "textScaleFactor": Double(UIFontMetrics.default.scaledValue(for: 100) / 100),
      "locale": Locale.preferredLanguages.first ?? "",
    ]
  }

  static func app() -> [String: Any] {
    let bundle = Bundle.main
    let name =
      bundle.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String
      ?? bundle.object(forInfoDictionaryKey: "CFBundleName") as? String ?? ""
    return [
      "appName": name,
      "appVersion": bundle.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "",
      "buildNumber": bundle.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "",
    ]
  }
}
