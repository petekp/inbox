import UIKit

/// The pin of a comment about a place on a picture. Its tip is on the place, and it keeps its size as the picture zooms.
final class PicturePin: UIView {
    var spot: PictureSpot?
    /// From the finger that took the pin to the pin's tip.
    var took = CGVector.zero
    private let shape = CAShapeLayer()
    private let dot = CALayer()
    private var isHeld = false
    private var zoomScale: CGFloat = 1
    private static let size = CGSize(width: 30, height: 38)

    override init(frame: CGRect) {
        super.init(frame: CGRect(origin: .zero, size: Self.size))
        layer.anchorPoint = CGPoint(x: 0.5, y: 1)
        let (w, h) = (Self.size.width, Self.size.height)
        let path = UIBezierPath()
        path.move(to: CGPoint(x: w / 2, y: h))
        path.addCurve(to: CGPoint(x: 0, y: w / 2), controlPoint1: CGPoint(x: w * 0.36, y: h * 0.86), controlPoint2: CGPoint(x: 0, y: h * 0.68))
        path.addArc(withCenter: CGPoint(x: w / 2, y: w / 2), radius: w / 2, startAngle: .pi, endAngle: 0, clockwise: true)
        path.addCurve(to: CGPoint(x: w / 2, y: h), controlPoint1: CGPoint(x: w, y: h * 0.68), controlPoint2: CGPoint(x: w * 0.64, y: h * 0.86))
        shape.path = path.cgPath
        shape.fillColor = DeckColors.comment.cgColor
        shape.strokeColor = UIColor.black.withAlphaComponent(0.25).cgColor
        shape.lineWidth = 1
        shape.shadowColor = UIColor.black.cgColor
        shape.shadowOpacity = 0.45
        shape.shadowRadius = 5
        shape.shadowOffset = CGSize(width: 0, height: 3)
        shape.shadowPath = path.cgPath
        dot.frame = CGRect(x: w / 2 - 4, y: w / 2 - 4, width: 8, height: 8)
        dot.cornerRadius = 4
        dot.backgroundColor = UIColor(red: 0.2, green: 0.12, blue: 0, alpha: 1).cgColor
        layer.addSublayer(shape)
        layer.addSublayer(dot)
        accessibilityIdentifier = "picture-pin"
    }

    @available(*, unavailable) required init?(coder: NSCoder) { nil }

    func tip(in view: UIView) -> CGPoint { superview?.convert(center, to: view) ?? .zero }

    /// A finger takes the pin from a wider area than it draws.
    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool { bounds.insetBy(dx: -9, dy: -8).contains(point) }

    /// Follows the place the page's data gives, unless a finger holds the pin.
    func show(_ spot: PictureSpot?) {
        guard !isHeld else { return }
        let isNew = self.spot == nil && spot != nil
        let isGone = self.spot != nil && spot == nil
        self.spot = spot
        if isNew { land() }
        if isGone { leave() }
    }

    func keepSize(zoom: CGFloat) {
        zoomScale = max(0.2, zoom)
        guard !isHidden else { return }
        draw(isHeld ? 1.5 : 1)
    }

    private func draw(_ size: CGFloat) {
        transform = CGAffineTransform(scaleX: size / zoomScale, y: size / zoomScale)
    }

    private func land() {
        isHidden = false
        alpha = 1
        guard !UIAccessibility.isReduceMotionEnabled else { return draw(1) }
        draw(0.2)
        UIView.animate(withDuration: 0.34, delay: 0, usingSpringWithDamping: 0.6, initialSpringVelocity: 0, options: [.allowUserInteraction, .beginFromCurrentState]) { self.draw(self.isHeld ? 1.5 : 1) }
    }

    private func leave() {
        UIView.animate(withDuration: 0.14, delay: 0, options: [.beginFromCurrentState, .curveEaseIn]) {
            self.alpha = 0
            self.draw(0.4)
        } completion: { _ in
            if self.spot == nil { self.isHidden = true }
        }
    }

    /// Holds the pin at `spot` under a finger, larger, so that it shows around the finger.
    func hold(at spot: PictureSpot) {
        let isNew = self.spot == nil || isHidden
        self.spot = spot
        guard !isHeld else { return }
        isHeld = true
        if isNew { return land() }
        UIView.animate(withDuration: 0.2, delay: 0, options: [.beginFromCurrentState, .curveEaseOut]) { self.draw(1.5) }
    }

    func letGo() {
        guard isHeld else { return }
        isHeld = false
        UIView.animate(withDuration: 0.3, delay: 0, usingSpringWithDamping: 0.65, initialSpringVelocity: 0, options: [.beginFromCurrentState]) { self.draw(1) }
    }
}

enum DeckColors {
    static let ok = UIColor(red: 0.498, green: 0.863, blue: 0.573, alpha: 1)
    static let okInk = UIColor(red: 0.027, green: 0.153, blue: 0.059, alpha: 1)
    static let comment = UIColor(red: 1, green: 0.682, blue: 0.259, alpha: 1)
    static let idle = UIColor(white: 1, alpha: 0.3)
}

/// The mark that lands on a picture the person said OK to.
final class OkMark: UIView {
    private static let side: CGFloat = 108

    static func land(on view: UIView, at middle: CGPoint) {
        let mark = OkMark(frame: CGRect(x: 0, y: 0, width: side, height: side))
        mark.center = middle
        view.addSubview(mark)
        mark.play()
    }

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        backgroundColor = DeckColors.ok
        layer.cornerRadius = frame.width / 2
        layer.shadowColor = UIColor.black.cgColor
        layer.shadowOpacity = 0.35
        layer.shadowRadius = 18
        layer.shadowOffset = CGSize(width: 0, height: 8)
        layer.shadowPath = UIBezierPath(ovalIn: bounds).cgPath
        let tick = UIImageView(image: UIImage(systemName: "checkmark", withConfiguration: UIImage.SymbolConfiguration(pointSize: 46, weight: .bold)))
        tick.tintColor = DeckColors.okInk
        tick.center = CGPoint(x: bounds.midX, y: bounds.midY)
        addSubview(tick)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { nil }

    private func play() {
        let isStill = UIAccessibility.isReduceMotionEnabled
        alpha = 0
        transform = isStill ? .identity : CGAffineTransform(scaleX: 0.4, y: 0.4)
        UIView.animate(withDuration: 0.08) { self.alpha = 1 }
        UIView.animate(withDuration: 0.36, delay: 0, usingSpringWithDamping: 0.55, initialSpringVelocity: 4) { self.transform = .identity }
        UIView.animate(withDuration: 0.2, delay: 0.42, options: [.curveEaseIn]) {
            self.alpha = 0
            if !isStill { self.transform = CGAffineTransform(scaleX: 1.12, y: 1.12) }
        } completion: { _ in self.removeFromSuperview() }
    }
}

/// One thin segment for each point along the top, which turns as the pages do.
final class DeckSegments: UIView {
    private var bars: [CALayer] = []
    private var points: [DeckFacts.Point] = []
    private var progress: CGFloat = 0
    var turned: (Int) -> Void = { _ in }

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        isAccessibilityElement = true
        accessibilityTraits = .adjustable
        accessibilityIdentifier = "picture-segments"
    }

    @available(*, unavailable) required init?(coder: NSCoder) { nil }

    func show(_ points: [DeckFacts.Point]) {
        if points.count != bars.count {
            bars.forEach { $0.removeFromSuperlayer() }
            bars = points.map { _ in CALayer() }
            for bar in bars {
                bar.cornerRadius = 1.5
                layer.addSublayer(bar)
            }
            setNeedsLayout()
        }
        self.points = points
        color(isAnimated: true)
    }

    func follow(_ progress: CGFloat) {
        self.progress = progress
        color(isAnimated: false)
    }

    // MARK: VoiceOver

    /// The only place that says how many points there are, and that turns a page with no picture.
    func words(for i: Int) -> String {
        guard points.indices.contains(i) else { return "" }
        let mark = ["ok": ", OK", "comment": ", commented", "changed": ", changed since you answered"][points[i].mark] ?? ""
        return "Point \(i + 1) of \(points.count), \(points[i].name)\(mark)"
    }

    override var accessibilityLabel: String? {
        get { words(for: min(max(0, Int(progress.rounded())), max(0, points.count - 1))) }
        set {}
    }

    override var accessibilityFrame: CGRect {
        get { UIAccessibility.convertToScreenCoordinates(bounds.insetBy(dx: 0, dy: -10), in: self) }
        set {}
    }

    override func accessibilityIncrement() { turned(1) }
    override func accessibilityDecrement() { turned(-1) }

    private func color(isAnimated: Bool) {
        CATransaction.begin()
        CATransaction.setAnimationDuration(0.22)
        CATransaction.setDisableActions(!isAnimated)
        for (i, bar) in bars.enumerated() where i < points.count {
            let own = points[i].mark == "ok" ? DeckColors.ok : points[i].mark == "comment" ? DeckColors.comment : DeckColors.idle
            let near = max(0, 1 - abs(CGFloat(i) - progress))
            bar.backgroundColor = Self.mix(own, .white, near).cgColor
        }
        CATransaction.commit()
    }

    private static func mix(_ a: UIColor, _ b: UIColor, _ share: CGFloat) -> UIColor {
        guard share > 0 else { return a }
        var (r, g, bl, o): (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
        var (r2, g2, b2, o2): (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
        a.getRed(&r, green: &g, blue: &bl, alpha: &o)
        b.getRed(&r2, green: &g2, blue: &b2, alpha: &o2)
        return UIColor(red: r + (r2 - r) * share, green: g + (g2 - g) * share, blue: bl + (b2 - bl) * share, alpha: o + (o2 - o) * share)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard !bars.isEmpty else { return }
        let gap: CGFloat = bars.count > 24 ? 2 : 4
        let wide = max(1, (bounds.width - gap * CGFloat(bars.count - 1)) / CGFloat(bars.count))
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        for (i, bar) in bars.enumerated() { bar.frame = CGRect(x: CGFloat(i) * (wide + gap), y: 0, width: wide, height: 3) }
        CATransaction.commit()
    }
}

private final class GradientView: UIView {
    override class var layerClass: AnyClass { CAGradientLayer.self }
    var gradient: CAGradientLayer { layer as! CAGradientLayer }
}

/// Keeps the clock and the segments readable over a zoomed picture while its comment is typed.
final class DeckHead: UIView {
    override class var layerClass: AnyClass { CAGradientLayer.self }

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        alpha = 0
        (layer as? CAGradientLayer)?.colors = [0.82, 0.7, 0].map { UIColor(white: 0, alpha: $0).cgColor }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { nil }
}

/// The dark blurred copy of the picture, behind everything on the page, and close to black under the words. It turns from one picture to the next with the pages.
final class DeckVeil: UIView {
    private let under = UIImageView()
    private let over = UIImageView()
    private let dim = UIView()
    private let foot = GradientView()

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        backgroundColor = UIColor(white: 0.04, alpha: 1)
        dim.backgroundColor = .black
        dim.alpha = 0
        foot.gradient.colors = [0, 0.3, 0.82, 0.94].map { UIColor(white: 0, alpha: $0).cgColor }
        foot.gradient.locations = [0.1, 0.45, 0.76, 1]
        for view in [under, over, foot, dim] {
            view.frame = bounds
            view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            view.contentMode = .scaleAspectFill
            view.clipsToBounds = true
            addSubview(view)
        }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { nil }

    func show(_ here: UIImage?, _ next: UIImage?, share: CGFloat) {
        if under.image !== here { under.image = here }
        if over.image !== next { over.image = next }
        // With no next picture, the one here fades to the page's own dark.
        under.alpha = next == nil ? 1 - share : 1
        over.alpha = share
    }

    func setBare(_ isBare: Bool) { dim.alpha = isBare ? 0.6 : 0 }
}

extension UIScrollView {
    /// iOS 26 blurs what scrolls under the status bar, which draws a gray bar over a zoomed picture.
    func hideEdgeEffects() {
        guard #available(iOS 26, *) else { return }
        for edge in [topEdgeEffect, bottomEdgeEffect, leftEdgeEffect, rightEdgeEffect] { edge.isHidden = true }
    }
}
