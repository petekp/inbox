import UIKit

/// The bar at the page's foot: OK and Comment, or the comment field.
final class PointsDock {
    private weak var view: UIView?
    private var isTyping = false

    init() {
        NotificationCenter.default.addObserver(self, selector: #selector(keyboardLeaves), name: UIResponder.keyboardWillHideNotification, object: nil)
    }

    func changed(_ view: UIView?, isTyping: Bool) {
        let isSame = self.view === view
        self.view = view
        guard self.isTyping != isTyping else { return }
        self.isTyping = isTyping
        if isSame { fadeOld() }
    }

    /// What the bar showed until now fades out, and then what replaces it comes in, so that their words never cross.
    private func fadeOld() {
        guard let view, let window = view.window else { return }
        let shown = view.layer.presentation()?.bounds ?? view.bounds
        let part = CGRect(x: 0, y: 0, width: shown.width, height: shown.height)
        guard part.height > 0, let old = view.resizableSnapshotView(from: part, afterScreenUpdates: false, withCapInsets: .zero) else { return }
        old.isUserInteractionEnabled = false
        old.layer.zPosition = 1
        view.addSubview(old)
        UIView.animate(withDuration: 0.08, delay: 0, options: [.curveEaseOut]) { old.alpha = 0 } completion: { _ in old.removeFromSuperview() }
        for part in view.subviews where part !== old {
            let entry = CAKeyframeAnimation(keyPath: "opacity")
            entry.values = [0, 0, 1]
            entry.keyTimes = [0, 0.35, 1]
            entry.duration = 0.2
            part.layer.add(entry, forKey: "entry")
        }
    }

    private struct Fall {
        let lift: CGFloat, duration: Double, curve: UInt, until: Double
    }

    private var fall: Fall?
    private var link: CADisplayLink?
    private lazy var watch = LayoutWatch { [weak self] in self?.settle() }

    @objc private func keyboardLeaves(_ note: Notification) {
        guard let view, let room = view.superview, !UIAccessibility.isReduceMotionEnabled else { return }
        let lift = room.bounds.height - (view.layer.presentation()?.frame.maxY ?? view.frame.maxY)
        let duration = note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double ?? 0.25
        let curve = note.userInfo?[UIResponder.keyboardAnimationCurveUserInfoKey] as? UInt ?? 7
        guard lift > 1, duration > 0 else { return }
        fall = Fall(lift: lift, duration: duration, curve: curve, until: CACurrentMediaTime() + 0.4)
        settle()
        guard fall != nil else { return }
        if watch.superview !== view { view.addSubview(watch) }
        watch.setNeedsLayout()
        link?.invalidate()
        let link = CADisplayLink(target: self, selector: #selector(tick))
        link.add(to: .main, forMode: .common)
        self.link = link
    }

    @objc private func tick() {
        if let fall, CACurrentMediaTime() > fall.until { self.fall = nil }
        settle()
        watch.setNeedsLayout()
        guard fall == nil else { return }
        link?.invalidate()
        link = nil
    }

    /// Exact puts the bar in its low place at once, during the keyboard's notice or some frames later.
    /// Before that frame is drawn, the bar goes back up, and then down with the keyboard.
    private func settle() {
        guard let fall, let view, let room = view.superview else { return }
        let isLow = room.bounds.height - view.frame.maxY < fall.lift - 1
        guard isLow else { return }
        self.fall = nil
        let low = view.transform
        let high = low.translatedBy(x: 0, y: -fall.lift)
        UIView.performWithoutAnimation { view.transform = high }
        UIView.animate(withDuration: fall.duration, delay: 0, options: [UIView.AnimationOptions(rawValue: fall.curve << 16), .allowUserInteraction]) { view.transform = low }
        // UIKit adds its animation to the place that the bar has. Exact can lift the bar once more on the way, and the bar would then stand twice as high.
        guard let made = view.layer.animation(forKey: "transform")?.mutableCopy() as? CABasicAnimation else { return }
        made.isAdditive = false
        made.fromValue = NSValue(caTransform3D: CATransform3DMakeAffineTransform(high))
        made.toValue = NSValue(caTransform3D: CATransform3DMakeAffineTransform(low))
        view.layer.removeAnimation(forKey: "transform")
        view.layer.add(made, forKey: "fall")
    }
}

/// Tells when a frame is about to be laid out, after every other change to it.
private final class LayoutWatch: UIView {
    private let told: () -> Void

    init(told: @escaping () -> Void) {
        self.told = told
        super.init(frame: .zero)
        isUserInteractionEnabled = false
    }

    @available(*, unavailable) required init?(coder: NSCoder) { nil }

    override func layoutSubviews() { told() }
}
