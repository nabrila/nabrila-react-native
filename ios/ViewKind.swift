import UIKit

/// What the class of a view says about it. It is worked out once for each class: a screen has thousands
/// of views of a few classes, and reading the name of one is slow.
struct ViewKind {
  /// What a person types is always hidden.
  let isField: Bool
  let isText: Bool
  let isImage: Bool
  let isPicker: Bool
  /// What UIKit adds among the views of an app on its own account.
  let isSystem: Bool
  /// Where UIKit draws what a long press lifted, out of its place.
  let isPlatter: Bool
  /// An open menu.
  let isMenu: Bool
  /// What a compact date picker opens: a page with its calendar and, as it closes, the calendar alone.
  let isCalendar: Bool

  private init(_ kind: AnyClass) {
    // Without the module, which the classes in Swift have before their name.
    let name = String(describing: kind)
    let full = NSStringFromClass(kind)
    isField = kind.isSubclass(of: UITextField.self) || kind.isSubclass(of: UITextView.self)
    isText = kind.isSubclass(of: UILabel.self) || name.contains("Paragraph") || name.contains("RCTText")
    isImage = kind.isSubclass(of: UIImageView.self) || name.contains("ImageComponentView")
    isPicker = kind.isSubclass(of: UIDatePicker.self)
    // The ones in Swift, like the bar of tabs, are not: they are part of what an app shows.
    isSystem = full.hasPrefix("_UI")
    isCalendar = full.hasPrefix("_UIDatePicker") && (full.hasSuffix("ContainerView") || full.hasSuffix("PlatterView"))
    isPlatter = isSystem && full.hasSuffix("PlatterView") && !isCalendar
    isMenu = full.hasPrefix("_UIContextMenu") && full.hasSuffix("MenuView")
  }

  @MainActor private static var known: [ObjectIdentifier: ViewKind] = [:]

  @MainActor
  static func of(_ view: UIView) -> ViewKind {
    let kind: AnyClass = object_getClass(view) ?? type(of: view)
    if let known = known[ObjectIdentifier(kind)] { return known }
    let made = ViewKind(kind)
    known[ObjectIdentifier(kind)] = made
    return made
  }
}
