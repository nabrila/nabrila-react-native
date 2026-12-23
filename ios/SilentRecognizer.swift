import UIKit
import UIKit.UIGestureRecognizerSubclass

/// Hears the fingers on a window and takes no part in what they do: it recognizes nothing, cancels nothing
/// and delays nothing.
@MainActor
class SilentRecognizer: UIGestureRecognizer {
  init() {
    super.init(target: nil, action: nil)
    cancelsTouchesInView = false
    delaysTouchesBegan = false
    delaysTouchesEnded = false
  }

  override func canPrevent(_ other: UIGestureRecognizer) -> Bool { false }
  override func canBePrevented(by other: UIGestureRecognizer) -> Bool { false }
  override func shouldRequireFailure(of other: UIGestureRecognizer) -> Bool { false }
  override func shouldBeRequiredToFail(by other: UIGestureRecognizer) -> Bool { false }

  /// To call when the last finger left. React Native's touch handler waits for every recognizer outside
  /// its view to fail before it lets go of a touch, so one that never fails would hold it. Failing cancels
  /// nothing.
  func letGo() { state = .failed }
}
