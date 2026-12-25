import UIKit

/// Measures how the app uses its main thread, for the report (architecture.md, 3.19). It takes the
/// time at the ends of each turn of the main run loop, a couple of numbers, and only while a finger
/// or its inertia moves a list does it follow the frames of the screen. An app that is still has no
/// turns, and then nothing of this runs. What the JavaScript thread does is measured there
/// (`src/performance`), which asks for this with `read`.
@MainActor
final class PerformanceMeter {
  private var log = MainLog()
  private var samples: [[Int]] = []
  private var observer: CFRunLoopObserver?
  private var link: CADisplayLink?
  private var turnBegan: CFTimeInterval?
  private var frame: (began: CFTimeInterval, due: CFTimeInterval)?
  private var sampledAt = -Double.infinity
  private var leaving: [NSObjectProtocol] = []
  private var on = false
  private let queue = DispatchQueue(label: "com.nabrila.performance", qos: .utility)

  /// Safe to repeat.
  func start() {
    on = true
    resume()
  }

  func stop() {
    on = false
    pause()
    log = MainLog()
    samples = []
  }

  /// While the report is open nothing on the screen is the app's.
  func pause() {
    if let observer { CFRunLoopObserverInvalidate(observer) }
    observer = nil
    leaving.forEach(NotificationCenter.default.removeObserver)
    leaving = []
    rest()
  }

  func resume() {
    guard on, observer == nil else { return }
    let moments: CFRunLoopActivity = [.afterWaiting, .beforeTimers, .beforeWaiting]
    // Last of all, once Core Animation sent what changed (its observer is of order 2 000 000).
    let made = CFRunLoopObserverCreateWithHandler(nil, moments.rawValue, true, CFIndex.max) { [weak self] _, moment in
      MainActor.assumeIsolated { self?.turned(moment) }
    }
    CFRunLoopAddObserver(CFRunLoopGetMain(), made, .commonModes)
    observer = made
    // Out of sight iOS stops the thread, and that is no freeze.
    for name in [UIApplication.willResignActiveNotification, UIApplication.didBecomeActiveNotification] {
      leaving.append(
        NotificationCenter.default.addObserver(forName: name, object: nil, queue: nil) { [weak self] _ in
          MainActor.assumeIsolated { self?.rest() }
        })
    }
  }

  private func rest() {
    turnBegan = nil
    letGo()
  }

  private func letGo() {
    link?.invalidate()
    link = nil
    frame = nil
  }

  private func turned(_ moment: CFRunLoopActivity) {
    let now = CACurrentMediaTime()
    let scrolling = RunLoop.main.currentMode == .tracking
    if moment != .afterWaiting, let began = turnBegan, now - began >= MainLog.stallMs / 1000 {
      log.turn(from: wall(began), to: wall(now), scrolling: scrolling)
    }
    turnBegan = moment == .beforeWaiting ? nil : now
    if scrolling, link == nil {
      let made = CADisplayLink(target: MeterTarget(self), selector: #selector(MeterTarget.frame(_:)))
      made.add(to: .main, forMode: .common)
      link = made
    } else if !scrolling, link != nil {
      letGo()
    }
    if now - sampledAt >= 10 { sample(now) }
  }

  fileprivate func framed(_ link: CADisplayLink) {
    if let frame {
      log.scrolled(before: wall(frame.began), due: wall(frame.due), at: wall(link.timestamp))
    }
    frame = (link.timestamp, link.targetTimestamp)
  }

  /// The replay held the main thread for `ms`, until now.
  func ownWork(_ ms: Double) {
    guard on else { return }
    let now = wall(CACurrentMediaTime())
    log.ownWork(from: now - ms, to: now)
  }

  private func wall(_ uptime: CFTimeInterval) -> Double {
    (Date().timeIntervalSince1970 - CACurrentMediaTime() + uptime) * 1000
  }

  private func sample(_ now: CFTimeInterval) {
    sampledAt = now
    queue.async { [weak self] in
      let row = Self.sampled()
      DispatchQueue.main.async { MainActor.assumeIsolated { self?.keep(row) } }
    }
  }

  private func keep(_ row: [Int]) {
    guard on else { return }
    samples.append(row)
    if samples.count > 40 { samples.removeFirst() }
  }

  nonisolated private static func sampled() -> [Int] {
    let use = ProcessUsage.read()
    let said = DeviceSignals.read()
    return [
      Int(Date().timeIntervalSince1970 * 1000), Int(use.cpuMicros ?? -1), Int(use.memoryBytes ?? -1),
      said.thermal, said.powerSave ? 1 : 0, said.lowMemory ? 1 : 0,
    ]
  }

  /// What was measured, as JSON; empty while off.
  func read() -> String {
    guard on else { return "" }
    var out = log.json
    out["pictures"] = false
    out["hz"] = UIScreen.main.maximumFramesPerSecond
    out["phoneClass"] = PhoneClass.read().rawValue
    var phone = samples
    if CACurrentMediaTime() - sampledAt >= 1 { phone.append(Self.sampled()) }
    out["phone"] = phone
    if let age = ProcessUsage.read().ageMicros {
      out["startedAt"] = Int(Date().timeIntervalSince1970 * 1000) - Int(age / 1000)
    }
    guard let data = try? JSONSerialization.data(withJSONObject: out) else { return "" }
    return String(decoding: data, as: UTF8.self)
  }
}

/// A display link holds its target: this one lets the meter go.
@MainActor
private final class MeterTarget: NSObject {
  private weak var meter: PerformanceMeter?

  init(_ meter: PerformanceMeter) { self.meter = meter }

  @objc func frame(_ link: CADisplayLink) {
    guard let meter else { return link.invalidate() }
    meter.framed(link)
  }
}
