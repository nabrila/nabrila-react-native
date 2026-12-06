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
    try snapshot(maxSide: maxSide, maxScale: maxScale, options: options).finish()
  }

  /// The main-thread half of `render`: reads the view tree (the boxes to hide) and draws the window
  /// once. The masks are painted later, by `PendingShot.finish`, from the bitmap alone, so it can
  /// run on another queue.
  static func snapshot(maxSide: CGFloat, maxScale: CGFloat?, options: MaskOptions) throws -> PendingShot {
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
    let mark = nativeMark
    let found = scan(window, options: options, wantNative: mark != nil)
    let boxes = found.masks.compactMap { maskRect($0.convert($0.bounds, to: window), in: bounds) }
    let nativeBoxes = found.natives.compactMap { maskRect($0.convert($0.bounds, to: window), in: bounds) }
    let shot = renderer.image { _ in
      window.drawHierarchy(in: bounds, afterScreenUpdates: false)
    }
    return PendingShot(shot: shot, bounds: bounds, format: format, boxes: boxes, nativeBoxes: nativeBoxes, mark: mark)
  }

  private static func keyWindow() -> UIWindow? {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    let active = scenes.filter { $0.activationState == .foregroundActive } + scenes
    for scene in active {
      if let window = scene.windows.first(where: { $0.isKeyWindow }) ?? scene.windows.first { return window }
    }
    return nil
  }

  /// One walk of the visible views: every one named `maskName`, every text field, and with `options`
  /// every text and image (`masks`); and, when `wantNative`, every web view, map and video player.
  private static func scan(_ root: UIView, options: MaskOptions, wantNative: Bool) -> (masks: [UIView], natives: [UIView]) {
    var masks: [UIView] = []
    var natives: [UIView] = []
    visit(root, options, wantNative, &masks, &natives)
    return (masks, natives)
  }

  private static func visit(
    _ view: UIView, _ options: MaskOptions, _ wantNative: Bool, _ masks: inout [UIView], _ natives: inout [UIView]
  ) {
    if view.isHidden || view.alpha < 0.01 { return }
    if isMask(view, options) { masks.append(view) }
    if wantNative && isNativeView(view) { natives.append(view) }
    for child in view.subviews { visit(child, options, wantNative, &masks, &natives) }
  }

  /// React Native keeps `nativeID` as `nativeID` (Paper) or `nativeId` (Fabric).
  private static let nativeIdKeys: [(key: String, selector: Selector)] = [
    ("nativeID", Selector(("nativeID"))), ("nativeId", Selector(("nativeId"))),
  ]

  private static func isMask(_ view: UIView, _ options: MaskOptions) -> Bool {
    if view is UITextField || view is UITextView { return true }
    // The class name is only built when a wider option needs it.
    if options.text || options.images {
      let kind = String(describing: type(of: view))
      if options.text && (view is UILabel || kind.contains("Paragraph") || kind.contains("RCTText")) { return true }
      if options.images && (view is UIImageView || kind.contains("ImageComponentView")) { return true }
    }
    if view.accessibilityLabel == maskName || view.accessibilityIdentifier == maskName { return true }
    for id in nativeIdKeys where view.responds(to: id.selector) {
      if (view.value(forKey: id.key) as? String) == maskName { return true }
    }
    return false
  }
}

/// The window already drawn, with the boxes still to hide. It holds no view, only the bitmap and
/// numbers, so `finish` is safe on any queue and never touches what is on screen.
struct PendingShot: @unchecked Sendable {
  let shot: UIImage
  let bounds: CGRect
  /// Never changed after `snapshot` built it.
  let format: UIGraphicsImageRendererFormat
  let boxes: [CGRect]
  let nativeBoxes: [CGRect]
  let mark: NativeViewMark?

  /// The picture with the masks painted over; the bare picture when there is nothing to hide.
  func finish() -> UIImage {
    if boxes.isEmpty && nativeBoxes.isEmpty { return shot }
    let scale = format.scale
    return UIGraphicsImageRenderer(bounds: bounds, format: format).image { context in
      shot.draw(in: bounds)
      // Native views first: a `NabrilaMask` inside one still covers it entirely.
      if let mark {
        paintNativeViews(nativeBoxes, mark: mark, scale: scale, in: context.cgContext)
      }
      for box in boxes {
        argbColor(placeholderColor(meanLuma: meanLuma(in: box, scale: scale))).setFill()
        // Snap outward to whole pixels at format.scale so fractional DPI never leaves an unmasked edge.
        let minX = floor(box.minX * scale) / scale
        let minY = floor(box.minY * scale) / scale
        let maxX = ceil(box.maxX * scale) / scale
        let maxY = ceil(box.maxY * scale) / scale
        context.fill(CGRect(x: minX, y: minY, width: maxX - minX, height: maxY - minY))
      }
    }
  }

  /// Mean brightness of the part of the picture under `box`, on a coarse 8x8 grid.
  private func meanLuma(in box: CGRect, scale: CGFloat) -> Double {
    let pixels = CGRect(x: box.minX * scale, y: box.minY * scale, width: box.width * scale, height: box.height * scale).integral
    guard let cg = shot.cgImage?.cropping(to: pixels) else { return 255 }
    var rgba = [UInt8](repeating: 0, count: 8 * 8 * 4)
    let drawn = rgba.withUnsafeMutableBytes { raw -> Bool in
      guard
        let context = CGContext(
          data: raw.baseAddress, width: 8, height: 8, bitsPerComponent: 8, bytesPerRow: 32,
          space: lumaColorSpace,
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

/// One color space for every luma sample: creating it per box is a needless allocation.
private let lumaColorSpace = CGColorSpaceCreateDeviceRGB()
