import UIKit

/// Draws the page as a card between its row and the whole screen. The card is left, top, width and height.
final class PointsCard {
    weak var scrim: UIView?
    weak var card: UIView?
    weak var middle: UIView?
    weak var top: UIView?
    weak var foot: UIView?
    /// Exact resets the corners and the mask of its views at each layout, so a view of our own holds the card and cuts it.
    let pane = PointsPane()
    private let wash = UIView()
    private var paper = UIColor.black
    /// How much of the page's height has to show before its lower part clears the words above it.
    private var footFrom = 0.44
    /// How far down the page its caption reaches, and the views that draw it.
    private var captionEnd = 0.0
    private var captions: [UIView] = []
    /// How little of the page can show before its lower part stops riding on the edge, so that it never passes over the caption.
    private var footEnd = 0.0
    private var isCentred = false
    /// How round the corners are while the page is a card.
    private static let radius = 40.0

    var isLaidOut: Bool {
        let hasParts = foot != nil && top != nil && middle != nil
        return hasParts && (card?.bounds.height ?? 0) > 0 && card?.window != nil
    }

    /// Whether the picture that the page opens on is ready to draw.
    func hasPicture(at page: Int) -> Bool {
        guard let art = middle?.named("art-\(page + 1)") else { return true }
        return Self.hasPixels(art.layer)
    }

    private static func hasPixels(_ layer: CALayer) -> Bool {
        layer.contents != nil || (layer.sublayers ?? []).contains(where: hasPixels)
    }

    func ready(in stage: UIView) {
        guard let card else { return }
        card.layoutIfNeeded()
        card.layer.displayIfNeeded()
        paper = PointsRow.tone(of: card) ?? .systemBackground
        pane.clipsToBounds = true
        pane.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        pane.layer.cornerCurve = .continuous
        // Exact may put its own views back in order around the pane.
        pane.layer.zPosition = 1
        pane.frame = stage.bounds
        if let scrim { stage.insertSubview(pane, aboveSubview: scrim) } else { stage.addSubview(pane) }
        pane.addSubview(card)
        wash.isUserInteractionEnabled = false
        card.insertSubview(wash, at: 0)
        scrim?.alpha = 0
    }

    /// Measures the point on screen before the page moves.
    func measure(page: Int, isZoomed: Bool, in size: CGSize) {
        guard let middle, let foot else { return }
        let sheet = middle.named("sheet-\(page + 1)")
        let words = middle.named("words-\(page + 1)")
        let middleTop = Double(middle.center.y - middle.bounds.height / 2)
        let tall = min(words?.bounds.height ?? 0, middle.named("lines-\(page + 1)")?.bounds.height ?? 0)
        let wordsTop = words.map { $0.convert($0.bounds, to: middle).minY } ?? 0
        captionEnd = middleTop + Double(wordsTop + tall)
        isCentred = sheet == nil
        let below = captionEnd + Double(foot.bounds.height)
        footFrom = isCentred ? 0.44 : max(0.44, min(0.9, below / Double(size.height)))
        footEnd = isCentred ? 0 : min(Double(size.height), below)
        let hasCaption = !isCentred && !isZoomed
        captions = hasCaption ? ["words", "sides"].compactMap { middle.named("\($0)-\(page + 1)") } : []
    }

    private static func smooth(_ from: Double, _ to: Double, _ x: Double) -> Double {
        let t = max(0, min(1, (x - from) / (to - from)))
        return t * t * (3 - 2 * t)
    }

    private static func mix(_ a: UIColor, _ b: UIColor, _ t: Double) -> UIColor {
        var (r, g, bl, o): (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
        var (r2, g2, b2, o2): (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
        a.getRed(&r, green: &g, blue: &bl, alpha: &o)
        b.getRed(&r2, green: &g2, blue: &b2, alpha: &o2)
        let t = CGFloat(t)
        return UIColor(red: r + (r2 - r) * t, green: g + (g2 - g) * t, blue: bl + (b2 - bl) * t, alpha: 1)
    }

    /// How much of the way from the row's height to the whole screen `x` is.
    static func share(_ x: [Double], from row: PointsRow?, in size: CGSize) -> Double {
        let least = Double(row?.box.height ?? 0)
        return max(0, min(1, (x[3] - least) / (Double(size.height) - least)))
    }

    func draw(_ x: [Double], from row: PointsRow?, in size: CGSize) {
        let (left, up, w, h) = (x[0], x[1], x[2], x[3])
        let p = Self.share(x, from: row, in: size)
        let scale = max(0.01, w / Double(size.width))
        let isNearlyWhole = Self.smooth(0.93, 1, p)
        let rect = CGRect(x: left, y: up, width: max(1, w), height: max(1, h))
        let start = row == nil ? Self.radius : 0
        hold()
        pane.layer.cornerRadius = CGFloat((start + (Self.radius - start) * min(1, p * 3)) * (1 - isNearlyWhole))
        pane.frame = rect
        pane.bounds = rect
        pane.layer.borderWidth = 1 / max(1, pane.traitCollection.displayScale)
        let edge = Self.smooth(0, 0.08, p) * (1 - isNearlyWhole)
        pane.layer.borderColor = UIColor.label.resolvedColor(with: pane.traitCollection).withAlphaComponent(CGFloat(0.22 * edge)).cgColor
        wash.isHidden = false
        wash.frame = CGRect(origin: .zero, size: size)
        wash.backgroundColor = Self.mix(row?.tone ?? paper, paper, Self.smooth(0, 0.08, p))
        scrim?.alpha = CGFloat(p * 0.5)
        row?.words.alpha = CGFloat(1 - Self.smooth(0, 0.08, p))
        var lift = 0.0
        if isCentred, let middle {
            let tall = Double(middle.bounds.height)
            let room = max(0, h - (Double(size.height) - tall) * scale)
            lift = min(0, (room - tall * scale) / 2)
        }
        place(middle, x: left, y: up + lift, scale: scale, alpha: Self.smooth(0.04, 0.16, p))
        place(top, x: left, y: up, scale: scale, alpha: Self.smooth(0.35, 0.65, p))
        let captionAlpha = CGFloat(Self.smooth(captionEnd, captionEnd + 50, h / scale))
        for caption in captions { caption.alpha = captionAlpha }
        place(foot, x: left, y: up + max(h, footEnd * scale) - Double(size.height) * scale, scale: scale, alpha: Self.smooth(footFrom, footFrom + 0.1, h / scale / Double(size.height)))
    }

    /// Shows the page's point q at (x, y) + q * scale.
    private func place(_ view: UIView?, x: Double, y: Double, scale: Double, alpha: Double) {
        guard let view else { return }
        let middle = view.center
        let s = CGFloat(scale)
        view.transform = CGAffineTransform(a: s, b: 0, c: 0, d: s, tx: CGFloat(x) + middle.x * (s - 1), ty: CGFloat(y) + middle.y * (s - 1))
        view.alpha = CGFloat(alpha)
    }

    private func hold() {
        if let card, card.superview !== pane { pane.addSubview(card) }
    }

    /// Draws the page over the whole screen.
    func fill(_ size: CGSize) {
        hold()
        pane.layer.cornerRadius = 0
        pane.layer.borderWidth = 0
        pane.frame = CGRect(origin: .zero, size: size)
        pane.bounds = CGRect(origin: .zero, size: size)
        wash.isHidden = true
        scrim?.alpha = 0
        for caption in captions { caption.alpha = 1 }
        captions = []
        for view in [middle, top, foot] {
            view?.transform = .identity
            view?.alpha = 1
        }
    }
}

final class PointsPane: UIView {
    var escaped: () -> Void = {}

    /// VoiceOver's two-finger scrub goes back, as it does on a screen of iOS's own.
    override func accessibilityPerformEscape() -> Bool {
        escaped()
        return true
    }
}
