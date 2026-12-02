import UIKit

/// What else is hidden besides the views named `maskName`. Text fields are always hidden (what a
/// person types is private); `text` and `images` widen it to every text and every image.
struct MaskOptions {
  var text = false
  var images = false
}

/// A screenshot written to the attachments folder.
struct CapturedScreen {
  let ref: String
  let bytes: Int
  let width: Int
  let height: Int
}

/// The screenshot of the key window with every `nabrila-mask` view painted over, from
/// `drawHierarchy(in:afterScreenUpdates:)`: it renders what the screen shows, video and maps
/// included. Must run on the main thread (it reads the view tree).
@MainActor
enum ScreenCapture {
  /// How maps, web views and video players are marked; nil marks nothing.
  static var nativeMark: NativeViewMark?

  static func capture(maxSide: CGFloat, attachments: Attachments) throws -> CapturedScreen {
    let picture = try render(maxSide: maxSide, maxScale: nil, options: MaskOptions())
    guard let png = picture.pngData(), let cg = picture.cgImage else {
      throw NativeFailure(code: "capture_failed", message: "PNG encoding failed")
    }
    // The viewer refuses a PNG of more than 8 bits per channel (wide-color screens give 16).
    guard pngBitDepth(png) == 8 else {
      throw NativeFailure(code: "capture_failed", message: "the PNG is not 8 bits per channel")
    }
    let made = try attachments.create(kind: "shot", ext: "png")
    do {
      try png.write(to: made.url)
    } catch {
      try? FileManager.default.removeItem(at: made.url)
      throw error
    }
    return CapturedScreen(ref: made.ref, bytes: png.count, width: cg.width, height: cg.height)
  }

  /// The key window drawn at the screen's scale, lowered so the longest side stays within
  /// `maxSide` pixels and never above `maxScale`, with every mask painted over.
  static func render(maxSide: CGFloat, maxScale: CGFloat?, options: MaskOptions) throws -> UIImage {
    guard let window = keyWindow() else {
      throw NativeFailure(code: "capture_failed", message: "there is no window to capture")
    }
    let bounds = window.bounds
    guard bounds.width > 0, bounds.height > 0 else {
      throw NativeFailure(code: "capture_failed", message: "the window has no size")
    }
    let format = UIGraphicsImageRendererFormat.preferred()
    format.scale = captureScale(
      size: bounds.size, screenScale: min(window.screen.scale, maxScale ?? window.screen.scale), maxSide: maxSide)
    format.opaque = true
    // Standard range keeps the picture 8 bits per channel in sRGB; the automatic range gives a
    // 16-bit extended-range PNG on wide-color screens, which is three times as heavy and which the
    // viewer refuses.
    format.preferredRange = .standard
    let renderer = UIGraphicsImageRenderer(bounds: bounds, format: format)
    let boxes = masks(in: window, options: options).compactMap {
      maskRect($0.convert($0.bounds, to: window), in: bounds)
    }

    let shot = renderer.image { _ in
      window.drawHierarchy(in: bounds, afterScreenUpdates: false)
    }
    let nativeBoxes = nativeMark == nil ? [] : nativeViews(in: window).compactMap {
      maskRect($0.convert($0.bounds, to: window), in: bounds)
    }
    // The masks are painted on the picture, not on the window, so the app never flickers.
    if boxes.isEmpty && nativeBoxes.isEmpty { return shot }
    return renderer.image { context in
      shot.draw(in: bounds)
      // Native views first: a `NabrilaMask` inside one still covers it entirely.
      if let mark = nativeMark {
        paintNativeViews(nativeBoxes, mark: mark, scale: format.scale, in: context.cgContext)
      }
      for box in boxes {
        color(placeholderColor(meanLuma: meanLuma(of: shot, in: box, scale: format.scale))).setFill()
        context.fill(box)
      }
    }
  }

  private static func keyWindow() -> UIWindow? {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    let active = scenes.filter { $0.activationState == .foregroundActive } + scenes
    for scene in active {
      if let window = scene.windows.first(where: { $0.isKeyWindow }) ?? scene.windows.first { return window }
    }
    return nil
  }

  /// Every visible view named `maskName`, every text field, and with `options` every text and image.
  private static func masks(in root: UIView, options: MaskOptions) -> [UIView] {
    var found: [UIView] = []
    func visit(_ view: UIView) {
      if view.isHidden || view.alpha < 0.01 { return }
      if isMask(view, options) { found.append(view) }
      view.subviews.forEach(visit)
    }
    visit(root)
    return found
  }

  /// Every visible web view, map and video player.
  private static func nativeViews(in root: UIView) -> [UIView] {
    var found: [UIView] = []
    func visit(_ view: UIView) {
      if view.isHidden || view.alpha < 0.01 { return }
      if isNativeView(view) { found.append(view) }
      view.subviews.forEach(visit)
    }
    visit(root)
    return found
  }

  private static func isMask(_ view: UIView, _ options: MaskOptions) -> Bool {
    if view is UITextField || view is UITextView { return true }
    let kind = String(describing: type(of: view))
    if options.text && (view is UILabel || kind.contains("Paragraph") || kind.contains("RCTText")) { return true }
    if options.images && (view is UIImageView || kind.contains("ImageComponentView")) { return true }
    if view.accessibilityLabel == maskName || view.accessibilityIdentifier == maskName { return true }
    // React Native keeps `nativeID` as `nativeID` (Paper) or `nativeId` (Fabric).
    for key in ["nativeID", "nativeId"] where view.responds(to: Selector(key)) {
      if (view.value(forKey: key) as? String) == maskName { return true }
    }
    return false
  }

  private static func color(_ argb: UInt32) -> UIColor {
    UIColor(
      red: CGFloat((argb >> 16) & 0xff) / 255, green: CGFloat((argb >> 8) & 0xff) / 255,
      blue: CGFloat(argb & 0xff) / 255, alpha: CGFloat((argb >> 24) & 0xff) / 255)
  }

  /// Mean brightness of the part of the picture under `box`, on a coarse 8x8 grid.
  private static func meanLuma(of image: UIImage, in box: CGRect, scale: CGFloat) -> Double {
    let pixels = CGRect(x: box.minX * scale, y: box.minY * scale, width: box.width * scale, height: box.height * scale).integral
    guard let cg = image.cgImage?.cropping(to: pixels) else { return 255 }
    var rgba = [UInt8](repeating: 0, count: 8 * 8 * 4)
    let drawn = rgba.withUnsafeMutableBytes { raw -> Bool in
      guard
        let context = CGContext(
          data: raw.baseAddress, width: 8, height: 8, bitsPerComponent: 8, bytesPerRow: 32,
          space: CGColorSpaceCreateDeviceRGB(),
          bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
      else { return false }
      context.interpolationQuality = .low
      context.draw(cg, in: CGRect(x: 0, y: 0, width: 8, height: 8))
      return true
    }
    guard drawn else { return 255 }
    var sum = 0.0
    for i in stride(from: 0, to: rgba.count, by: 4) {
      sum += 0.299 * Double(rgba[i]) + 0.587 * Double(rgba[i + 1]) + 0.114 * Double(rgba[i + 2])
    }
    return sum / 64
  }
}
