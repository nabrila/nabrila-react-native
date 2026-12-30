import UIKit

/// Copies the window in the way that costs this phone's main thread less: all are tried on the first
/// pictures (`CopyChoice`).
@MainActor
final class WindowCopier {
  private(set) var copies = 0
  private(set) var choice = CopyChoice()
  /// What the last copy cost the main thread only to try a kept drawing next to it.
  private(set) var trialMs = 0.0
  private let canvas = WindowCanvas()
  private let exact: Bool
  private var trial = KeptTrial()
  /// The last one: only one at a time holds on to a whole screen.
  private weak var kept: KeptDrawing?
  /// Windows in one kept drawing, at most: each one is a whole screen in memory until the picture is made.
  private static let mostKept = 2

  /// `exact` for a picture that must come out equal, pixel by pixel, to the one that the system
  /// resizes: whole from the start and in its colors, which costs more than in the screen's own.
  init(exact: Bool = false) {
    self.exact = exact
    if exact {
      choice.failed(.kept)
      choice.failed(.resized)
    }
  }

  /// All the ways are on trial again.
  func restart() {
    choice = CopyChoice()
    trial = KeptTrial()
  }

  /// Gives the memory back while nothing is copied.
  func rest() { canvas.release() }

  /// `over` are the windows in front of it, and `hidden` the places in it that will be covered. Fails when it
  /// has nothing on screen yet.
  func copy(
    _ window: UIWindow, over: [UIWindow] = [], hiding hidden: [CGRect] = [], as format: UIGraphicsImageRendererFormat
  ) throws -> WindowCopy {
    copies += 1
    trialMs = 0
    choice.proved(trial.proofs)
    if trial.isBroken { choice.failed(.kept) }
    var refused = false
    if choice.next == .kept && over.count < Self.mostKept && kept?.isHeld != true {
      let began = CACurrentMediaTime()
      if let drawing = keep(window, over: over, hiding: hidden) {
        if over.isEmpty { took(began, .kept) }
        canvas.release()
        return .kept(drawing, trial)
      }
      refused = true
    }
    let way = choice.next == .kept ? choice.spare : choice.next
    let checks = choice.checksKept && over.isEmpty && kept?.isHeld != true
    // The memory can be with a picture that is still being made smaller: that one waits for nobody.
    if way == .native && !canvas.isLent {
      let began = CACurrentMediaTime()
      let wide = !exact && window.traitCollection.displayGamut == .P3
      if let loan = canvas.copy(window, over: over, in: wide ? CGColorSpace.displayP3 : CGColorSpace.sRGB) {
        if !loan.isDrawn { throw NotYet.undrawn }
        // There was something to draw, and it could not be kept.
        if refused { choice.failed(.kept) }
        if over.isEmpty { took(began, .native) }
        return .whole(loan)
      }
      choice.failed(.native)
    }
    let began = CACurrentMediaTime()
    guard let picture = Self.resized(window, over: over, as: format) else { throw NotYet.undrawn }
    if refused { choice.failed(.kept) }
    // More than one says nothing of what the next ones will cost.
    if over.isEmpty { took(began, .resized) }
    return checks ? check(window, hiding: hidden, picture) : .resized(picture)
  }

  /// `picture` with a kept drawing of the same instant, to compare them later. It is the picture that stays.
  private func check(_ window: UIWindow, hiding hidden: [CGRect], _ picture: UIImage) -> WindowCopy {
    let began = CACurrentMediaTime()
    defer { trialMs = (CACurrentMediaTime() - began) * 1000 }
    guard let drawing = keep(window, hiding: hidden) else {
      choice.failed(.kept)
      return .resized(picture)
    }
    took(began, .kept)
    return .checked(picture, drawing, trial)
  }

  private func keep(_ window: UIWindow, over: [UIWindow] = [], hiding hidden: [CGRect]) -> KeptDrawing? {
    let bounds = window.bounds
    let places = hidden.map { $0.offsetBy(dx: -bounds.minX, dy: -bounds.minY) }
    let drawing = KeptDrawing(size: bounds.size, scale: window.screen.scale, hiding: places) { context in
      context.translateBy(x: -bounds.minX, y: -bounds.minY)
      UIGraphicsPushContext(context)
      defer { UIGraphicsPopContext() }
      return Self.draw(window, over: over, in: context)
    }
    kept = drawing
    return drawing
  }

  private func took(_ began: CFTimeInterval, _ way: CopyWay) {
    choice.took((CACurrentMediaTime() - began) * 1000, by: way)
    if choice.chosen == .resized { canvas.release() }
  }

  /// The system converts the whole window to the size and the colors of `format` as it draws. Nil when it
  /// has nothing on screen yet.
  static func resized(_ window: UIWindow, over: [UIWindow] = [], as format: UIGraphicsImageRendererFormat) -> UIImage? {
    let format = over.isEmpty ? format : clear(format)
    var isDrawn = false
    let picture = UIGraphicsImageRenderer(bounds: window.bounds, format: format).image { context in
      if !format.opaque {
        UIColor.black.setFill()
        context.fill(window.bounds)
      }
      isDrawn = draw(window, over: over, in: context.cgContext)
    }
    return isDrawn ? picture : nil
  }

  /// In a picture without transparency each window would leave nothing of the one behind.
  private static func clear(_ format: UIGraphicsImageRendererFormat) -> UIGraphicsImageRendererFormat {
    let clear = UIGraphicsImageRendererFormat.preferred()
    clear.scale = format.scale
    clear.preferredRange = format.preferredRange
    clear.opaque = false
    return clear
  }

  /// Draws the windows, each at its place. What cannot be drawn leaves what was there: false when that is the
  /// first one. One in front that is not on screen yet is not missed.
  fileprivate static func draw(_ window: UIWindow, over: [UIWindow], in context: CGContext) -> Bool {
    guard window.drawHierarchy(in: window.bounds, afterScreenUpdates: false) else { return false }
    for front in over {
      context.saveGState()
      context.concatenate(AppWindows.place(of: front, in: window))
      front.drawHierarchy(in: front.bounds, afterScreenUpdates: false)
      context.restoreGState()
    }
    return true
  }
}

/// The window as it was copied, before anything is hidden.
enum WindowCopy {
  case resized(UIImage)
  /// Still at the screen's own scale, in memory that is lent.
  case whole(WindowCanvas.Loan)
  /// Not converted yet.
  case kept(KeptDrawing, KeptTrial)
  /// The picture, and a kept drawing that still has to prove that it gives the same one.
  case checked(UIImage, KeptDrawing, KeptTrial)

  var way: CopyWay {
    switch self {
    case .resized, .checked: return .resized
    case .whole: return .native
    case .kept: return .kept
    }
  }

  /// At the size and in the colors of `format`; nil when there is no memory for it, or when a kept drawing is
  /// no longer what it was. Any queue will do.
  func picture(_ bounds: CGRect, as format: UIGraphicsImageRendererFormat) -> UIImage? {
    switch self {
    case .resized(let picture): return picture
    case .whole(let loan): return loan.picture(bounds, as: format)
    case .kept(let drawing, let trial):
      let made = drawing.picture(bounds, as: format)
      if made == nil { trial.broke() }
      return made
    case .checked(let picture, let drawing, let trial):
      trial.compare(drawing.picture(bounds, as: format)?.cgImage, with: picture.cgImage)
      return picture
    }
  }
}

extension KeptDrawing {
  /// At the size and in the colors of `format`, once; nil when it is no longer what it was.
  fileprivate func picture(_ bounds: CGRect, as format: UIGraphicsImageRendererFormat) -> UIImage? {
    var isRight = false
    let made = UIGraphicsImageRenderer(bounds: bounds, format: format).image { small in
      let context = small.cgContext
      // How the system itself resizes: all the ways give the same picture.
      context.interpolationQuality = .high
      context.translateBy(x: bounds.minX, y: bounds.minY)
      isRight = draw(in: context)
    }
    return isRight ? made : nil
  }
}

/// Memory for one copy of the window at the screen's own scale. In the screen's own colors the system
/// converts nothing while the main thread waits. The same memory serves every picture, one at a time:
/// `copy` lends it, and it is free again once the picture is made smaller, on another queue.
final class WindowCanvas: @unchecked Sendable {
  private let lock = NSLock()
  private var context: CGContext?
  private var lent = false

  var isLent: Bool {
    lock.lock()
    defer { lock.unlock() }
    return lent
  }

  /// Draws the window and the ones `over` it; nil while the memory is lent, or when there is none.
  @MainActor
  func copy(_ window: UIWindow, over: [UIWindow] = [], in colors: CFString) -> Loan? {
    let scale = window.screen.scale
    let bounds = window.bounds
    guard let context = lend(Int(ceil(bounds.width * scale)), Int(ceil(bounds.height * scale)), colors) else { return nil }
    // Where nothing gets drawn there must be nothing of the picture before.
    context.clear(CGRect(x: 0, y: 0, width: context.width, height: context.height))
    context.saveGState()
    // UIKit counts from the top.
    context.translateBy(x: 0, y: CGFloat(context.height))
    context.scaleBy(x: scale, y: -scale)
    context.translateBy(x: -bounds.minX, y: -bounds.minY)
    UIGraphicsPushContext(context)
    let isDrawn = WindowCopier.draw(window, over: over, in: context)
    UIGraphicsPopContext()
    context.restoreGState()
    return Loan(self, context, scale: scale, isDrawn: isDrawn)
  }

  /// Forgets the memory; a picture that has it keeps it until it is done.
  func release() {
    lock.lock()
    defer { lock.unlock() }
    context = nil
  }

  /// Eight bits per channel and no transparency, whatever the screen can show.
  private func lend(_ width: Int, _ height: Int, _ colors: CFString) -> CGContext? {
    lock.lock()
    defer { lock.unlock() }
    guard !lent, width > 0, height > 0 else { return nil }
    if context?.width != width || context?.height != height || context?.colorSpace?.name != colors {
      context = CGColorSpace(name: colors).flatMap {
        CGContext(
          data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: $0,
          bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)
      }
    }
    lent = context != nil
    return context
  }

  private func giveBack() {
    lock.lock()
    defer { lock.unlock() }
    lent = false
  }

  /// The memory while one picture has it. Only one queue uses it at a time.
  final class Loan: @unchecked Sendable {
    private let canvas: WindowCanvas
    private var context: CGContext?
    private let scale: CGFloat
    /// Whether the window had something on screen.
    let isDrawn: Bool
    private var made: UIImage?

    fileprivate init(_ canvas: WindowCanvas, _ context: CGContext, scale: CGFloat, isDrawn: Bool) {
      self.canvas = canvas
      self.context = context
      self.scale = scale
      self.isDrawn = isDrawn
    }

    deinit { giveBack() }

    /// The copy at the size and in the colors of `format`; the memory is free again afterwards.
    func picture(_ bounds: CGRect, as format: UIGraphicsImageRendererFormat) -> UIImage? {
      defer { giveBack() }
      guard made == nil, let whole = context?.makeImage() else { return made }
      made = UIGraphicsImageRenderer(bounds: bounds, format: format).image { small in
        // How the system itself resizes: the two ways give the same picture.
        small.cgContext.interpolationQuality = .high
        UIImage(cgImage: whole, scale: scale, orientation: .up).draw(at: bounds.origin)
      }
      return made
    }

    private func giveBack() {
      guard context != nil else { return }
      context = nil
      canvas.giveBack()
    }
  }
}
