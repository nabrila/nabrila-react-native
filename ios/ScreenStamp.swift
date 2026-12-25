import AVFoundation
import UIKit

/// A change detector for the interval timer. Read the layer tree, including layers with no view:
/// a UIKit update is neither necessary nor sufficient for the contents of the window to change.
/// Nothing from the tree is retained. The stamp never leaves this recorder.
@MainActor
enum ScreenStamp {
  /// The stamp and how long the main thread took to read it, in milliseconds: it walks every layer, so
  /// it is part of what the replay costs the app, also when no picture is taken.
  static func timed() -> (stamp: Int?, ms: Double) {
    let began = DispatchTime.now()
    let stamp = current()
    return (stamp, Double(DispatchTime.now().uptimeNanoseconds - began.uptimeNanoseconds) / 1e6)
  }

  /// Nil when the renderer can change the picture without changing any of the properties below.
  static func current() -> Int? {
    let windows = AppWindows.shown()
    guard !windows.isEmpty else { return nil }
    var stamp = Hasher()
    for window in windows {
      guard include(window.layer, in: &stamp) else { return nil }
    }
    return stamp.finalize()
  }

  private static func include(_ layer: CALayer, in stamp: inout Hasher) -> Bool {
    stamp.combine(ObjectIdentifier(layer))
    stamp.combine(layer.isHidden)
    if layer.isHidden { return true }
    if layer.animationKeys()?.isEmpty == false || layer.needsDisplay() || layer.needsLayout()
      || layer is CAMetalLayer || layer is AVPlayerLayer || layer is AVSampleBufferDisplayLayer
      || layer is CAEmitterLayer || layer is CATiledLayer {
      return false
    }
    if let view = layer.delegate as? UIView {
      if isNativeView(view) { return false }
      stamp.combine(ViewScan.isNamed(view))
      // A label can redraw into the same backing store.
      if let label = view as? UILabel {
        stamp.combine(label.attributedText?.hash)
        stamp.combine(label.textColor?.hash)
        stamp.combine(label.font?.hash)
        stamp.combine(label.textAlignment.rawValue)
      }
      if let image = view as? UIImageView {
        if image.isAnimating { return false }
        stamp.combine(image.image.map { ObjectIdentifier($0) })
      }
    }
    withUnsafeBytes(of: layer.bounds) { stamp.combine(bytes: $0) }
    withUnsafeBytes(of: layer.position) { stamp.combine(bytes: $0) }
    withUnsafeBytes(of: layer.anchorPoint) { stamp.combine(bytes: $0) }
    stamp.combine(layer.zPosition)
    stamp.combine(layer.opacity)
    stamp.combine(layer.masksToBounds)
    stamp.combine(layer.cornerRadius)
    stamp.combine(layer.borderWidth)
    stamp.combine(layer.shadowOpacity)
    stamp.combine(layer.shadowRadius)
    withUnsafeBytes(of: layer.shadowOffset) { stamp.combine(bytes: $0) }
    withUnsafeBytes(of: layer.contentsRect) { stamp.combine(bytes: $0) }
    stamp.combine(layer.contentsScale)
    stamp.combine(layer.contentsGravity.rawValue)
    stamp.combine(layer.contents.map { ObjectIdentifier($0 as AnyObject) })
    stamp.combine(layer.backgroundColor.map { CFHash($0) })
    stamp.combine(layer.borderColor.map { CFHash($0) })
    stamp.combine(layer.shadowColor.map { CFHash($0) })
    withUnsafeBytes(of: layer.transform) { stamp.combine(bytes: $0) }
    withUnsafeBytes(of: layer.sublayerTransform) { stamp.combine(bytes: $0) }
    if let shape = layer as? CAShapeLayer {
      stamp.combine(shape.path.map { CFHash($0) })
      stamp.combine(shape.fillColor.map { CFHash($0) })
      stamp.combine(shape.strokeColor.map { CFHash($0) })
      stamp.combine(shape.lineWidth)
      stamp.combine(shape.strokeStart)
      stamp.combine(shape.strokeEnd)
    } else if let gradient = layer as? CAGradientLayer {
      withUnsafeBytes(of: gradient.startPoint) { stamp.combine(bytes: $0) }
      withUnsafeBytes(of: gradient.endPoint) { stamp.combine(bytes: $0) }
      stamp.combine(gradient.locations)
      for color in gradient.colors ?? [] { stamp.combine(CFHash(color as AnyObject)) }
    } else if let text = layer as? CATextLayer {
      stamp.combine((text.string as? NSObject)?.hash)
      stamp.combine(text.fontSize)
      stamp.combine(text.foregroundColor.map { CFHash($0) })
    }
    if let mask = layer.mask, !include(mask, in: &stamp) { return false }
    let children = layer.sublayers ?? []
    stamp.combine(children.count)
    for child in children where !include(child, in: &stamp) { return false }
    return true
  }
}
