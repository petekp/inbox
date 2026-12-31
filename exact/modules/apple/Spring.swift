import UIKit

/// Values that move to their ends on a spring, and keep the speed a finger gave them.
struct Spring {
    var x: [Double]
    var speed: [Double]
    var target: [Double]
    var stiffness = 300.0
    var damping = 34.0
    /// How much harder each value is pulled than the first ones, so that it gets to its end sooner.
    var pull: [Double]
    /// How near its end a value is taken to be there.
    private let near: Double

    init(_ x: [Double], near: Double) {
        self.x = x
        self.near = near
        target = x
        speed = x.map { _ in 0 }
        pull = x.map { _ in 1 }
    }

    mutating func rest(at x: [Double]) {
        self.x = x
        target = x
        speed = x.map { _ in 0 }
    }

    /// Moves on by `passed` seconds, and tells whether every value is at its end.
    mutating func step(_ passed: Double) -> Bool {
        let steps = (passed / 0.002).rounded(.up)
        let time = passed / steps
        var isStill = true
        for i in x.indices {
            for _ in 0 ..< Int(steps) {
                speed[i] += (stiffness * pull[i] * (target[i] - x[i]) - damping * pull[i].squareRoot() * speed[i]) * time
                x[i] += speed[i] * time
            }
            let isNear = abs(target[i] - x[i]) < near && abs(speed[i]) < near * 20
            if !isNear { isStill = false }
        }
        if isStill { rest(at: target) }
        return isStill
    }
}

/// Calls `tick` before each frame while it runs, with the seconds since the frame before.
final class FrameClock: NSObject {
    var tick: (Double) -> Void = { _ in }
    private var link: CADisplayLink?
    private var last = 0.0

    var isRunning: Bool { link != nil }

    func start() {
        guard link == nil else { return }
        last = CACurrentMediaTime()
        let link = CADisplayLink(target: self, selector: #selector(frame))
        link.preferredFrameRateRange = CAFrameRateRange(minimum: 80, maximum: 120, preferred: 120)
        link.add(to: .main, forMode: .common)
        self.link = link
    }

    func stop() {
        link?.invalidate()
        link = nil
    }

    @objc private func frame(_ link: CADisplayLink) {
        let passed = min(0.064, max(0.001, link.targetTimestamp - last))
        last = link.targetTimestamp
        tick(passed)
    }
}

extension UIView {
    /// The view that the Contract gives this `testId`.
    func named(_ name: String) -> UIView? {
        if accessibilityIdentifier == name { return self }
        for child in subviews { if let found = child.named(name) { return found } }
        return nil
    }

    func descendants<Kind: UIView>(of kind: Kind.Type) -> [Kind] {
        subviews.flatMap { child in ((child as? Kind).map { [$0] } ?? []) + child.descendants(of: kind) }
    }
}
