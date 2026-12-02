import Foundation

/// The smallest native class, called from `Nabrila.mm` to prove the Swift bridge works. The real
/// work (capture, sealing, files, upload) goes into Swift classes like this one; the `.mm` only
/// reads arguments and hands them over.
@objc(NativeProbe)
public final class NativeProbe: NSObject {
  @objc public static func describe() -> String {
    return "ios-swift"
  }
}
